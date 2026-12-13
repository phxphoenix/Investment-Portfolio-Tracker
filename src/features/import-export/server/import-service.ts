import crypto from "node:crypto";
import { getRuntimePool } from "@/db/client";
import {
  executeWithTenantContext,
  type QueryClientLike,
} from "@/db/rls";
import {
  type ColumnMapping,
  CommitCandidateItemSchema,
  CommitImportJsonSchema,
  type ImportCommitResponseDto,
  type ImportPreset,
  type ImportPreviewResponseDto,
  type ImportPreviewRowDto,
  type ImportRowValidationError,
  MAX_IMPORT_ROWS,
  PreviewImportJsonSchema,
} from "@/features/import-export/contracts";
import {
  type RawTabularRow,
  readTabularCsvText,
  readTabularImportFile,
  type TabularReadResult,
} from "@/features/import-export/server/file-reader";
import {
  mapRawRowsToCandidates,
  type ParsedRowCandidate,
} from "@/features/import-export/server/parsers";
import {
  CreateTransactionSchema,
  type NormalizedTransactionFields,
} from "@/features/ledger/contracts";
import { formatScale } from "@/features/ledger/server/decimal-math";
import { computeTransactionImportHash } from "@/features/ledger/server/import-hash";
import {
  type LedgerEventInput,
  replayAccountInstrumentLedger,
} from "@/features/ledger/server/lot-replay";
import type { RepositoryOptions } from "@/features/ledger/server/repository";
import { ApiError } from "@/lib/api-error";
import type { BrokerType, MarketMic } from "@/lib/contracts/common";
import { withSpan } from "@/lib/otel";

export interface PreviewImportFileInput {
  kind: "file";
  buffer: Buffer;
  fileName: string;
  preset: ImportPreset;
  defaultAccountId?: string;
  columnMapping?: ColumnMapping;
}

export interface PreviewImportJsonInput {
  kind: "json";
  body: unknown;
}

export type PreviewImportInput =
  | PreviewImportFileInput
  | PreviewImportJsonInput;

export type CommitImportInput =
  | {
      kind: "file";
      buffer: Buffer;
      fileName: string;
      preset: ImportPreset;
      defaultAccountId?: string;
      columnMapping?: ColumnMapping;
    }
  | {
      kind: "json";
      body: unknown;
    };

interface AccountDbRow {
  id: string;
  name: string;
  broker_type: BrokerType;
  currency: string;
}

interface InstrumentDbRow {
  id: string;
  isin: string | null;
  ticker: string;
  mic: MarketMic;
  name: string;
  currency: string;
  provider_symbol_map: Record<string, string> | null;
}

interface FxRateDbRow {
  base_currency: string;
  quote_currency: string;
  rate: string;
  rate_date: Date | string;
}

interface ExistingBucketTxRow {
  id: string;
  account_id: string;
  instrument_id: string;
  type: LedgerEventInput["type"];
  executed_at: Date | string;
  quantity: string;
  unit_price: string;
  currency: string;
  fx_rate_to_base: string;
  fee: string;
  split_ratio: string | null;
  created_at: Date | string;
}

function toRateDateString(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

function toIsoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function normalizeSymbolVariants(rawSymbol: string): string[] {
  const upper = rawSymbol.trim().toUpperCase();
  const variants = new Set<string>([upper]);

  if (upper.endsWith(".PL")) {
    variants.add(`${upper.slice(0, -3)}.WA`);
    variants.add(upper.slice(0, -3));
  }
  if (upper.endsWith(".US")) {
    variants.add(upper.slice(0, -3));
  }
  if (upper.endsWith(".UK")) {
    variants.add(`${upper.slice(0, -3)}.L`);
    variants.add(upper.slice(0, -3));
  }
  if (upper.endsWith(".NL")) {
    variants.add(`${upper.slice(0, -3)}.AS`);
    variants.add(upper.slice(0, -3));
  }
  if (upper === "BTC" || upper === "BTCUSD" || upper === "BTC/USD") {
    variants.add("BTC-USD");
  }
  if (upper === "ETH" || upper === "ETHUSD" || upper === "ETH/USD") {
    variants.add("ETH-USD");
  }
  if (upper === "SOL" || upper === "SOLUSD" || upper === "SOL/USD") {
    variants.add("SOL-USD");
  }

  return [...variants];
}

function buildInstrumentResolver(instruments: readonly InstrumentDbRow[]) {
  const byIsinMic = new Map<string, InstrumentDbRow>();
  const byIsin = new Map<string, InstrumentDbRow[]>();
  const byTickerMic = new Map<string, InstrumentDbRow>();
  const byTicker = new Map<string, InstrumentDbRow[]>();
  const byProviderSymbol = new Map<string, InstrumentDbRow[]>();

  for (const inst of instruments) {
    const tickerUpper = inst.ticker.toUpperCase();
    byTickerMic.set(`${tickerUpper}|${inst.mic}`, inst);
    const tList = byTicker.get(tickerUpper) ?? [];
    tList.push(inst);
    byTicker.set(tickerUpper, tList);

    if (inst.isin) {
      const isinUpper = inst.isin.toUpperCase();
      byIsinMic.set(`${isinUpper}|${inst.mic}`, inst);
      const iList = byIsin.get(isinUpper) ?? [];
      iList.push(inst);
      byIsin.set(isinUpper, iList);
    }

    if (inst.provider_symbol_map) {
      for (const mappedVal of Object.values(inst.provider_symbol_map)) {
        if (typeof mappedVal === "string" && mappedVal.trim().length > 0) {
          const symUpper = mappedVal.trim().toUpperCase();
          const pList = byProviderSymbol.get(symUpper) ?? [];
          pList.push(inst);
          byProviderSymbol.set(symUpper, pList);
        }
      }
    }
  }

  return (
    symbol: string | null,
    isin: string | null,
    mic: MarketMic | null
  ): { instrument: InstrumentDbRow | null; error?: string } => {
    const isinUpper = isin ? isin.trim().toUpperCase() : null;
    const symUpper = symbol ? symbol.trim().toUpperCase() : null;

    if (isinUpper) {
      if (mic) {
        const exact = byIsinMic.get(`${isinUpper}|${mic}`);
        if (exact) return { instrument: exact };
      }
      const matches = byIsin.get(isinUpper) ?? [];
      if (matches.length === 1) return { instrument: matches[0]! };
      if (matches.length > 1 && symUpper) {
        const narrowed = matches.find(
          (m) => m.ticker.toUpperCase() === symUpper
        );
        if (narrowed) return { instrument: narrowed };
      }
      if (matches.length > 1) {
        return {
          instrument: null,
          error: `ISIN "${isinUpper}" matches multiple exchange listings; specify MIC.`,
        };
      }
    }

    if (symUpper) {
      const variants = normalizeSymbolVariants(symUpper);

      if (mic) {
        for (const v of variants) {
          const exact = byTickerMic.get(`${v}|${mic}`);
          if (exact) return { instrument: exact };
        }
      }

      for (const v of variants) {
        const tMatches = byTicker.get(v) ?? [];
        if (tMatches.length === 1) return { instrument: tMatches[0]! };
        if (tMatches.length > 1) {
          return {
            instrument: null,
            error: `Ticker "${symUpper}" is ambiguous across exchanges; specify MIC or ISIN.`,
          };
        }
      }

      for (const v of variants) {
        const pMatches = byProviderSymbol.get(v) ?? [];
        if (pMatches.length === 1) return { instrument: pMatches[0]! };
      }
    }

    return {
      instrument: null,
      error: `Unknown instrument "${symUpper ?? isinUpper ?? ""}" — not found in Global Dictionary.`,
    };
  };
}

function resolveAccountForRow(
  row: ParsedRowCandidate,
  preset: ImportPreset,
  accounts: readonly AccountDbRow[],
  defaultAccountId?: string
): { account: AccountDbRow | null; error?: string } {
  if (row.accountName) {
    const target = row.accountName.trim().toLowerCase();
    const match = accounts.find((a) => a.name.trim().toLowerCase() === target);
    if (!match) {
      return {
        account: null,
        error: `Account "${row.accountName}" does not exist in your portfolio.`,
      };
    }
    return { account: match };
  }

  if (defaultAccountId) {
    const match = accounts.find((a) => a.id === defaultAccountId);
    if (!match) {
      return {
        account: null,
        error: "Selected default target account was not found.",
      };
    }
    return { account: match };
  }

  if (preset === "xtb" || preset === "mbank") {
    const expectedBroker: BrokerType = preset === "xtb" ? "XTB" : "MBANK";
    const brokerMatches = accounts.filter(
      (a) => a.broker_type === expectedBroker
    );
    if (brokerMatches.length === 1) {
      return { account: brokerMatches[0]! };
    }
  }

  if (accounts.length === 1) {
    return { account: accounts[0]! };
  }

  return {
    account: null,
    error: "Target account is required (specify account_name or select a target account).",
  };
}

function findPrecedingFxRate(
  fxRates: readonly FxRateDbRow[],
  currency: string,
  baseCurrency: string,
  executedAtIso: string
): string | null {
  if (currency === baseCurrency) return "1";
  const targetDate = executedAtIso.slice(0, 10);

  let bestDate = "";
  let bestRate: string | null = null;
  for (const fx of fxRates) {
    if (
      fx.base_currency.toUpperCase() !== currency ||
      fx.quote_currency.toUpperCase() !== baseCurrency
    ) {
      continue;
    }
    const rateDate = toRateDateString(fx.rate_date);
    if (rateDate <= targetDate && rateDate >= bestDate) {
      bestDate = rateDate;
      bestRate = fx.rate;
    }
  }
  return bestRate;
}

async function fetchExistingHashesSet(
  client: QueryClientLike,
  hashes: string[]
): Promise<Set<string>> {
  if (hashes.length === 0) return new Set();
  const res = await client.query<{ import_hash: string }>(
    `SELECT import_hash
     FROM public.transactions
     WHERE import_hash = ANY($1::text[])`,
    [hashes]
  );
  return new Set(res.rows.map((r) => r.import_hash));
}

async function fetchExistingBuckets(
  client: QueryClientLike,
  pairs: Array<{ accountId: string; instrumentId: string }>
): Promise<Map<string, LedgerEventInput[]>> {
  const map = new Map<string, LedgerEventInput[]>();
  if (pairs.length === 0) return map;

  const accountIds = [...new Set(pairs.map((p) => p.accountId))];
  const instrumentIds = [...new Set(pairs.map((p) => p.instrumentId))];

  const res = await client.query<ExistingBucketTxRow>(
    `SELECT id, account_id, instrument_id, type, executed_at, quantity,
            unit_price, currency, fx_rate_to_base, fee, split_ratio, created_at
     FROM public.transactions
     WHERE account_id = ANY($1::uuid[])
       AND instrument_id = ANY($2::uuid[])
     ORDER BY executed_at ASC, created_at ASC, id ASC`,
    [accountIds, instrumentIds]
  );

  for (const row of res.rows) {
    const key = `${row.account_id}|${row.instrument_id}`;
    const list = (map.get(key) ?? []);
    list.push({
      id: row.id,
      accountId: row.account_id,
      instrumentId: row.instrument_id,
      type: row.type,
      executedAt: toIsoString(row.executed_at),
      createdAt: toIsoString(row.created_at),
      quantity: row.quantity,
      unitPrice: row.unit_price,
      currency: row.currency,
      fxRateToBase: row.fx_rate_to_base,
      fee: row.fee,
      splitRatio: row.split_ratio,
    });
    map.set(key, list);
  }

  return map;
}

async function evaluateCandidatesInTenantTx(
  client: QueryClientLike,
  userId: string,
  params: {
    fileName: string;
    preset: ImportPreset;
    tabular: TabularReadResult;
    defaultAccountId?: string;
    columnMapping?: ColumnMapping;
  }
): Promise<ImportPreviewResponseDto> {
  const userRes = await client.query<{ base_currency: string }>(
    `SELECT base_currency FROM public.users WHERE id = $1 LIMIT 1`,
    [userId]
  );
  const baseCurrency = (userRes.rows[0]?.base_currency ?? "PLN").toUpperCase();

  const accountsRes = await client.query<AccountDbRow>(
    `SELECT id, name, broker_type, currency
     FROM public.accounts
     ORDER BY created_at ASC`
  );
  const accounts = accountsRes.rows;

  if (
    params.defaultAccountId &&
    !accounts.some((a) => a.id === params.defaultAccountId)
  ) {
    throw new ApiError({
      status: 404,
      code: "ACCOUNT_NOT_FOUND",
      title: "Account Not Found",
      detail: "The selected target account does not exist.",
    });
  }

  const instrRes = await client.query<InstrumentDbRow>(
    `SELECT id, isin, ticker, mic, name, currency, provider_symbol_map
     FROM public.instruments
     WHERE is_active = true`
  );
  const resolveInstrument = buildInstrumentResolver(instrRes.rows);

  const fxRes = await client.query<FxRateDbRow>(
    `SELECT base_currency, quote_currency, rate, rate_date
     FROM public.fx_rates
     ORDER BY rate_date DESC`
  );
  const fxRates = fxRes.rows;

  const { suggestedMapping, appliedMapping, candidates } =
    mapRawRowsToCandidates({
      headers: params.tabular.headers,
      rows: params.tabular.rows,
      preset: params.preset,
      columnMapping: params.columnMapping,
    });

  interface ResolvedStage {
    row: ParsedRowCandidate;
    errors: ImportRowValidationError[];
    account: AccountDbRow | null;
    instrument: InstrumentDbRow | null;
    normalized: NormalizedTransactionFields | null;
    importHash: string | null;
  }

  const staged: ResolvedStage[] = [];
  const candidateHashes: string[] = [];

  for (const row of candidates) {
    const errors = [...row.errors];
    const accLookup = resolveAccountForRow(
      row,
      params.preset,
      accounts,
      params.defaultAccountId
    );
    if (accLookup.error) {
      errors.push({
        field: "accountId",
        code: "ACCOUNT_RESOLUTION_ERROR",
        message: accLookup.error,
      });
    }

    const instrLookup =
      row.symbol || row.isin
        ? resolveInstrument(row.symbol, row.isin, row.mic)
        : { instrument: null };
    if (instrLookup.error) {
      errors.push({
        field: "instrumentId",
        code: "INSTRUMENT_NOT_FOUND",
        message: instrLookup.error,
      });
    }

    const currency = (
      row.currency ??
      instrLookup.instrument?.currency ??
      ""
    ).toUpperCase();

    let fxRateToBase = row.fxRateToBase;
    if (!fxRateToBase && row.type === "SPLIT") {
      fxRateToBase = "1";
    } else if (!fxRateToBase && currency && row.executedAt) {
      const resolvedFx = findPrecedingFxRate(
        fxRates,
        currency,
        baseCurrency,
        row.executedAt
      );
      if (resolvedFx) {
        fxRateToBase = resolvedFx;
      } else {
        errors.push({
          field: "fxRateToBase",
          code: "MISSING_FX_RATE",
          message: `Missing FX rate for ${currency}/${baseCurrency} on ${row.executedAt.slice(0, 10)}.`,
        });
      }
    }

    let normalized: NormalizedTransactionFields | null = null;
    let importHash: string | null = null;

    if (
      errors.length === 0 &&
      accLookup.account &&
      instrLookup.instrument &&
      row.type &&
      row.executedAt &&
      currency
    ) {
      const rawCandidate = {
        accountId: accLookup.account.id,
        instrumentId: instrLookup.instrument.id,
        type: row.type,
        executedAt: row.executedAt,
        quantity: row.quantity ?? "0",
        unitPrice: row.unitPrice ?? "0",
        currency,
        fxRateToBase: fxRateToBase ?? undefined,
        fee: row.fee ?? "0",
        splitRatio: row.splitRatio ?? null,
        notes: row.notes ?? null,
      };

      const parsed = CreateTransactionSchema.safeParse(rawCandidate);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          errors.push({
            field: issue.path.join(".") || "row",
            code: issue.code.toUpperCase(),
            message: issue.message,
          });
        }
      } else {
        normalized = parsed.data;
        importHash = computeTransactionImportHash({
          accountId: normalized.accountId,
          executedAt: normalized.executedAt,
          instrumentId: normalized.instrumentId,
          type: normalized.type,
          quantity: formatScale(normalized.quantity, 10),
          unitPrice: formatScale(normalized.unitPrice, 8),
          currency: normalized.currency,
          fee: formatScale(normalized.fee, 4),
          splitRatio: normalized.splitRatio
            ? formatScale(normalized.splitRatio, 8)
            : null,
        });
        normalized.importHash = importHash;
        candidateHashes.push(importHash);
      }
    }

    staged.push({
      row,
      errors,
      account: accLookup.account,
      instrument: instrLookup.instrument,
      normalized,
      importHash,
    });
  }

  const existingHashes = await fetchExistingHashesSet(client, candidateHashes);
  const seenFileHashes = new Set<string>();

  // Identify candidate items that are neither structurally erroneous nor duplicates
  const bucketPairsMap = new Map<
    string,
    { accountId: string; instrumentId: string }
  >();
  const nonDupStages: Array<{
    stageIndex: number;
    bucketKey: string;
    event: LedgerEventInput;
  }> = [];

  const previewItems: ImportPreviewRowDto[] = staged.map((s, idx) => {
    const inst = s.instrument;
    const acc = s.account;

    if (s.errors.length > 0 || !s.normalized || !s.importHash) {
      return {
        rowNumber: s.row.rowNumber,
        status: "ERROR",
        executedAt: s.row.executedAt,
        ticker: inst?.ticker ?? s.row.symbol,
        isin: inst?.isin ?? s.row.isin,
        mic: inst?.mic ?? s.row.mic,
        type: s.row.type,
        quantity: s.row.quantity,
        unitPrice: s.row.unitPrice,
        currency: s.row.currency ?? inst?.currency ?? null,
        fxRateToBase: s.row.fxRateToBase,
        fee: s.row.fee,
        splitRatio: s.row.splitRatio,
        accountId: acc?.id ?? null,
        accountName: acc?.name ?? s.row.accountName,
        instrumentId: inst?.id ?? null,
        notes: s.row.notes,
        importHash: s.importHash,
        duplicateReason: null,
        errors: s.errors,
        candidate: null,
      };
    }

    if (existingHashes.has(s.importHash)) {
      return {
        rowNumber: s.row.rowNumber,
        status: "DUPLICATE",
        executedAt: s.normalized.executedAt,
        ticker: inst?.ticker ?? s.row.symbol,
        isin: inst?.isin ?? s.row.isin,
        mic: inst?.mic ?? s.row.mic,
        type: s.normalized.type,
        quantity: s.normalized.quantity,
        unitPrice: s.normalized.unitPrice,
        currency: s.normalized.currency,
        fxRateToBase: s.normalized.fxRateToBase,
        fee: s.normalized.fee,
        splitRatio: s.normalized.splitRatio,
        accountId: acc?.id ?? null,
        accountName: acc?.name ?? s.row.accountName,
        instrumentId: inst?.id ?? null,
        notes: s.normalized.notes ?? null,
        importHash: s.importHash,
        duplicateReason:
          "Skipped — deterministic SHA-256 import_hash already exists in ledger",
        errors: [],
        candidate: null,
      };
    }

    if (seenFileHashes.has(s.importHash)) {
      return {
        rowNumber: s.row.rowNumber,
        status: "DUPLICATE",
        executedAt: s.normalized.executedAt,
        ticker: inst?.ticker ?? s.row.symbol,
        isin: inst?.isin ?? s.row.isin,
        mic: inst?.mic ?? s.row.mic,
        type: s.normalized.type,
        quantity: s.normalized.quantity,
        unitPrice: s.normalized.unitPrice,
        currency: s.normalized.currency,
        fxRateToBase: s.normalized.fxRateToBase,
        fee: s.normalized.fee,
        splitRatio: s.normalized.splitRatio,
        accountId: acc?.id ?? null,
        accountName: acc?.name ?? s.row.accountName,
        instrumentId: inst?.id ?? null,
        notes: s.normalized.notes ?? null,
        importHash: s.importHash,
        duplicateReason:
          "Skipped — duplicate row within the same uploaded file",
        errors: [],
        candidate: null,
      };
    }

    seenFileHashes.add(s.importHash);
    const bucketKey = `${s.normalized.accountId}|${s.normalized.instrumentId}`;
    bucketPairsMap.set(bucketKey, {
      accountId: s.normalized.accountId,
      instrumentId: s.normalized.instrumentId,
    });
    nonDupStages.push({
      stageIndex: idx,
      bucketKey,
      event: {
        id: `preview-${String(s.row.rowNumber).padStart(6, "0")}`,
        accountId: s.normalized.accountId,
        instrumentId: s.normalized.instrumentId,
        type: s.normalized.type,
        executedAt: s.normalized.executedAt,
        createdAt: new Date(idx).toISOString(),
        quantity: formatScale(s.normalized.quantity, 10),
        unitPrice: formatScale(s.normalized.unitPrice, 8),
        currency: s.normalized.currency,
        fxRateToBase: formatScale(s.normalized.fxRateToBase, 8),
        fee: formatScale(s.normalized.fee, 4),
        splitRatio: s.normalized.splitRatio
          ? formatScale(s.normalized.splitRatio, 8)
          : null,
      },
    });

    return {
      rowNumber: s.row.rowNumber,
      status: "VALID_NEW",
      executedAt: s.normalized.executedAt,
      ticker: inst?.ticker ?? s.row.symbol,
      isin: inst?.isin ?? s.row.isin,
      mic: inst?.mic ?? s.row.mic,
      type: s.normalized.type,
      quantity: s.normalized.quantity,
      unitPrice: s.normalized.unitPrice,
      currency: s.normalized.currency,
      fxRateToBase: s.normalized.fxRateToBase,
      fee: s.normalized.fee,
      splitRatio: s.normalized.splitRatio,
      accountId: acc?.id ?? null,
      accountName: acc?.name ?? s.row.accountName,
      instrumentId: inst?.id ?? null,
      notes: s.normalized.notes ?? null,
      importHash: s.importHash,
      duplicateReason: null,
      errors: [],
      candidate: s.normalized,
    };
  });

  // Chronological oversell / split replay simulation per (accountId, instrumentId) bucket
  if (nonDupStages.length > 0) {
    const existingBuckets = await fetchExistingBuckets(client, [
      ...bucketPairsMap.values(),
    ]);

    const stagesByBucket = new Map<string, typeof nonDupStages>();
    for (const st of nonDupStages) {
      const list = stagesByBucket.get(st.bucketKey) ?? [];
      list.push(st);
      stagesByBucket.set(st.bucketKey, list);
    }

    for (const [bucketKey, bucketCandidates] of stagesByBucket.entries()) {
      const sortedCandidates = [...bucketCandidates].sort((a, b) => {
        const dt =
          new Date(a.event.executedAt).getTime() -
          new Date(b.event.executedAt).getTime();
        if (dt !== 0) return dt;
        return a.stageIndex - b.stageIndex;
      });

      const acceptedEvents: LedgerEventInput[] = [
        ...(existingBuckets.get(bucketKey) ?? []),
      ];

      for (const candidate of sortedCandidates) {
        try {
          replayAccountInstrumentLedger([...acceptedEvents, candidate.event]);
          acceptedEvents.push(candidate.event);
        } catch (err) {
          const item = previewItems[candidate.stageIndex]!;
          item.status = "ERROR";
          item.candidate = null;
          item.errors.push({
            field:
              err instanceof ApiError && err.code === "SPLIT_WITHOUT_OPEN_POSITION"
                ? "executedAt"
                : "quantity",
            code: err instanceof ApiError ? err.code : "OVERSELL_VIOLATION",
            message:
              err instanceof ApiError
                ? err.detail
                : "Transaction violates chronological lot balance.",
          });
        }
      }
    }
  }

  let newRows = 0;
  let duplicateRows = 0;
  let errorRows = 0;
  for (const item of previewItems) {
    if (item.status === "VALID_NEW") newRows += 1;
    else if (item.status === "DUPLICATE") duplicateRows += 1;
    else errorRows += 1;
  }

  return {
    fileName: params.fileName,
    preset: params.preset,
    detectedHeaders: params.tabular.headers,
    suggestedMapping,
    appliedMapping,
    totalRows: previewItems.length,
    newRows,
    duplicateRows,
    errorRows,
    items: previewItems,
  };
}

function buildTabularFromJsonRows(
  rawRows: Array<Record<string, unknown>>
): TabularReadResult {
  if (rawRows.length > MAX_IMPORT_ROWS) {
    throw new ApiError({
      status: 413,
      code: "ROW_LIMIT_EXCEEDED",
      title: "Row Limit Exceeded",
      detail: `Payload exceeds the maximum limit of ${MAX_IMPORT_ROWS.toLocaleString("en-US")} rows.`,
    });
  }
  const headerSet = new Set<string>();
  const rows: RawTabularRow[] = rawRows.map((cells, idx) => {
    for (const k of Object.keys(cells)) {
      headerSet.add(k);
    }
    return {
      rowNumber: idx + 1,
      cells,
    };
  });
  return {
    headers: [...headerSet],
    rows,
  };
}

export async function previewImport(
  userId: string,
  input: PreviewImportInput,
  options?: RepositoryOptions
): Promise<ImportPreviewResponseDto> {
  const pool = options?.pool ?? getRuntimePool();

  let fileName: string;
  let preset: ImportPreset;
  let defaultAccountId: string | undefined;
  let columnMapping: ColumnMapping | undefined;
  let tabular: TabularReadResult;

  if (input.kind === "file") {
    fileName = input.fileName;
    preset = input.preset;
    defaultAccountId = input.defaultAccountId;
    columnMapping = input.columnMapping;
    tabular = await readTabularImportFile({
      buffer: input.buffer,
      fileName: input.fileName,
      preset: input.preset,
    });
  } else {
    const parsed = PreviewImportJsonSchema.parse(input.body);
    fileName = parsed.fileName;
    preset = parsed.preset;
    defaultAccountId = parsed.defaultAccountId;
    columnMapping = parsed.columnMapping;
    tabular =
      parsed.csvText !== undefined
        ? readTabularCsvText({
            csvText: parsed.csvText,
            fileName: parsed.fileName,
            preset: parsed.preset,
          })
        : buildTabularFromJsonRows(parsed.rows ?? []);
  }

  return withSpan(
    "import.dry_run_preview",
    { preset, rowCount: tabular.rows.length },
    async () =>
      executeWithTenantContext(pool, userId, async (client) =>
        evaluateCandidatesInTenantTx(client, userId, {
          fileName,
          preset,
          tabular,
          defaultAccountId,
          columnMapping,
        })
      )
  );
}

async function lockAccountsInOrder(
  client: QueryClientLike,
  accountIds: string[]
): Promise<void> {
  const uniqueSorted = [...new Set(accountIds)].sort();
  for (const accId of uniqueSorted) {
    const res = await client.query<{ id: string }>(
      `SELECT id FROM public.accounts WHERE id = $1 FOR UPDATE`,
      [accId]
    );
    if (res.rows.length === 0) {
      throw new ApiError({
        status: 404,
        code: "ACCOUNT_NOT_FOUND",
        title: "Account Not Found",
        detail: "One or more target accounts do not exist.",
      });
    }
  }
}

async function verifyInstrumentsExist(
  client: QueryClientLike,
  instrumentIds: string[]
): Promise<void> {
  const unique = [...new Set(instrumentIds)];
  if (unique.length === 0) return;
  const res = await client.query<{ id: string }>(
    `SELECT id FROM public.instruments WHERE id = ANY($1::uuid[])`,
    [unique]
  );
  if (res.rows.length !== unique.length) {
    throw new ApiError({
      status: 404,
      code: "INSTRUMENT_NOT_FOUND",
      title: "Instrument Not Found",
      detail: "One or more referenced instruments do not exist in the catalog.",
    });
  }
}

export async function commitImport(
  userId: string,
  input: CommitImportInput,
  options?: RepositoryOptions
): Promise<ImportCommitResponseDto> {
  const pool = options?.pool ?? getRuntimePool();
  const nowIso = (options?.now ?? new Date()).toISOString();

  let tabularForFile: TabularReadResult | null = null;
  let fileParams: {
    fileName: string;
    preset: ImportPreset;
    defaultAccountId?: string;
    columnMapping?: ColumnMapping;
  } | null = null;

  let jsonCommitItems: unknown[] | null = null;
  let callerDuplicateCount = 0;
  let callerErrorCount = 0;

  if (input.kind === "file") {
    tabularForFile = await readTabularImportFile({
      buffer: input.buffer,
      fileName: input.fileName,
      preset: input.preset,
    });
    fileParams = {
      fileName: input.fileName,
      preset: input.preset,
      defaultAccountId: input.defaultAccountId,
      columnMapping: input.columnMapping,
    };
  } else {
    const parsed = CommitImportJsonSchema.parse(input.body);
    if ("items" in parsed) {
      jsonCommitItems = parsed.items;
      callerDuplicateCount = parsed.skippedDuplicateCount;
      callerErrorCount = parsed.errorCount;
    } else {
      tabularForFile = readTabularCsvText({
        csvText: parsed.csvText,
        fileName: parsed.fileName,
        preset: parsed.preset,
      });
      fileParams = {
        fileName: parsed.fileName,
        preset: parsed.preset,
        defaultAccountId: parsed.defaultAccountId,
        columnMapping: parsed.columnMapping,
      };
    }
  }

  return withSpan(
    "import.parse_and_commit",
    { mode: tabularForFile ? "tabular" : "items" },
    async () =>
      executeWithTenantContext(pool, userId, async (client) => {
        const validItems: Array<
          NormalizedTransactionFields & { importHash: string }
        > = [];
        let skippedDuplicateCount = callerDuplicateCount;
        let errorCount = callerErrorCount;

        if (tabularForFile && fileParams) {
          const preview = await evaluateCandidatesInTenantTx(client, userId, {
            ...fileParams,
            tabular: tabularForFile,
          });
          skippedDuplicateCount = preview.duplicateRows;
          errorCount = preview.errorRows;
          for (const item of preview.items) {
            if (item.status === "VALID_NEW" && item.candidate && item.importHash) {
              validItems.push({
                ...item.candidate,
                importHash: item.importHash,
              });
            }
          }
        } else if (jsonCommitItems) {
          const parsedCandidates: Array<
            NormalizedTransactionFields & { importHash: string }
          > = [];
          const hashesToCheck: string[] = [];

          for (const rawItem of jsonCommitItems) {
            const parsedItem = CommitCandidateItemSchema.safeParse(rawItem);
            if (!parsedItem.success) {
              errorCount += 1;
              continue;
            }
            const item = parsedItem.data;
            const hash = computeTransactionImportHash({
              accountId: item.accountId,
              executedAt: item.executedAt,
              instrumentId: item.instrumentId,
              type: item.type,
              quantity: formatScale(item.quantity, 10),
              unitPrice: formatScale(item.unitPrice, 8),
              currency: item.currency,
              fee: formatScale(item.fee, 4),
              splitRatio: item.splitRatio
                ? formatScale(item.splitRatio, 8)
                : null,
            });
            hashesToCheck.push(hash);
            parsedCandidates.push({
              ...item,
              importHash: hash,
            });
          }

          const existingHashes = await fetchExistingHashesSet(
            client,
            hashesToCheck
          );
          const seenBatchHashes = new Set<string>();

          for (const cand of parsedCandidates) {
            if (
              existingHashes.has(cand.importHash) ||
              seenBatchHashes.has(cand.importHash)
            ) {
              skippedDuplicateCount += 1;
            } else {
              seenBatchHashes.add(cand.importHash);
              validItems.push(cand);
            }
          }
        }

        if (validItems.length === 0) {
          return {
            importedCount: 0,
            skippedDuplicateCount,
            errorCount,
            importedIds: [],
          };
        }

        const touchedAccounts = validItems.map((i) => i.accountId);
        const touchedInstruments = validItems.map((i) => i.instrumentId);

        // Lock target accounts deterministically & verify instruments exist
        await lockAccountsInOrder(client, touchedAccounts);
        await verifyInstrumentsExist(client, touchedInstruments);

        // Authoritative chronological oversell / split replay check across all touched buckets
        const bucketPairs = new Map<
          string,
          { accountId: string; instrumentId: string }
        >();
        const newEventsByBucket = new Map<string, LedgerEventInput[]>();
        const preparedInserts = validItems.map((item, idx) => {
          const id = crypto.randomUUID();
          const bucketKey = `${item.accountId}|${item.instrumentId}`;
          bucketPairs.set(bucketKey, {
            accountId: item.accountId,
            instrumentId: item.instrumentId,
          });
          const list = newEventsByBucket.get(bucketKey) ?? [];
          list.push({
            id,
            accountId: item.accountId,
            instrumentId: item.instrumentId,
            type: item.type,
            executedAt: item.executedAt,
            createdAt: new Date(Date.now() + idx).toISOString(),
            quantity: formatScale(item.quantity, 10),
            unitPrice: formatScale(item.unitPrice, 8),
            currency: item.currency,
            fxRateToBase: formatScale(item.fxRateToBase, 8),
            fee: formatScale(item.fee, 4),
            splitRatio: item.splitRatio ? formatScale(item.splitRatio, 8) : null,
          });
          newEventsByBucket.set(bucketKey, list);
          return { id, item };
        });

        const existingBuckets = await fetchExistingBuckets(client, [
          ...bucketPairs.values(),
        ]);
        for (const [bucketKey, newEvents] of newEventsByBucket.entries()) {
          const existing = existingBuckets.get(bucketKey) ?? [];
          replayAccountInstrumentLedger([...existing, ...newEvents]);
        }

        // Batch insert with ON CONFLICT (user_id, import_hash) DO NOTHING
        const importedIds: string[] = [];
        const CHUNK_SIZE = 400;

        for (let offset = 0; offset < preparedInserts.length; offset += CHUNK_SIZE) {
          const chunk = preparedInserts.slice(offset, offset + CHUNK_SIZE);
          const values: unknown[] = [];
          const placeholders: string[] = [];

          for (const entry of chunk) {
            const { id, item } = entry;
            const baseIdx = values.length;
            values.push(
              id,
              userId,
              item.accountId,
              item.instrumentId,
              item.type,
              item.executedAt,
              formatScale(item.quantity, 10),
              formatScale(item.unitPrice, 8),
              item.currency,
              formatScale(item.fxRateToBase, 8),
              formatScale(item.fee, 4),
              item.splitRatio ? formatScale(item.splitRatio, 8) : null,
              item.importHash,
              item.notes ?? null,
              nowIso
            );
            placeholders.push(
              `($${baseIdx + 1}, $${baseIdx + 2}, $${baseIdx + 3}, $${baseIdx + 4}, $${baseIdx + 5}, $${baseIdx + 6}::timestamptz, $${baseIdx + 7}::numeric, $${baseIdx + 8}::numeric, $${baseIdx + 9}, $${baseIdx + 10}::numeric, $${baseIdx + 11}::numeric, $${baseIdx + 12}::numeric, $${baseIdx + 13}, $${baseIdx + 14}, $${baseIdx + 15}::timestamptz, $${baseIdx + 15}::timestamptz)`
            );
          }

          const insertRes = await client.query<{ id: string }>(
            `INSERT INTO public.transactions (
               id, user_id, account_id, instrument_id, type, executed_at,
               quantity, unit_price, currency, fx_rate_to_base, fee, split_ratio,
               import_hash, notes, created_at, updated_at
             ) VALUES ${placeholders.join(", ")}
             ON CONFLICT (user_id, import_hash) WHERE import_hash IS NOT NULL DO NOTHING
             RETURNING id`,
            values
          );

          for (const row of insertRes.rows) {
            importedIds.push(row.id);
          }
          const skippedInChunk = chunk.length - insertRes.rows.length;
          if (skippedInChunk > 0) {
            skippedDuplicateCount += skippedInChunk;
          }
        }

        return {
          importedCount: importedIds.length,
          skippedDuplicateCount,
          errorCount,
          importedIds,
        };
      })
  );
}
