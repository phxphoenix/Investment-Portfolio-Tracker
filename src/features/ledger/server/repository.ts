import crypto from "node:crypto";
import { z } from "zod";
import { getRuntimePool } from "@/db/client";
import {
  executeWithTenantContext,
  type QueryClientLike,
  type QueryPoolLike,
} from "@/db/rls";
import {
  type AccountDto,
  CreateAccountSchema,
  CreateTransactionSchema,
  type HoldingsSummaryResponseDto,
  IsoTimestampStringSchema,
  ListHoldingsQuerySchema,
  ListTransactionsQuerySchema,
  type TransactionDto,
  UpdateAccountSchema,
  UpdateTransactionSchema,
} from "@/features/ledger/contracts";
import {
  formatQuantity,
  formatScale,
  toDecimal,
  ZERO,
} from "@/features/ledger/server/decimal-math";
import {
  computeHoldingsSummary,
  type HoldingsAccountInput,
  type HoldingsFxInput,
  type HoldingsInstrumentInput,
  type HoldingsOverrideInput,
  type HoldingsQuoteInput,
  type HoldingsTagInput,
} from "@/features/ledger/server/holdings-service";
import { computeTransactionImportHash } from "@/features/ledger/server/import-hash";
import {
  type LedgerEventInput,
  replayAccountInstrumentLedger,
} from "@/features/ledger/server/lot-replay";
import { ApiError } from "@/lib/api-error";
import {
  type AssetClass,
  type BrokerType,
  type MarketMic,
  type TagColorToken,
  type TransactionType,
  UuidSchema,
} from "@/lib/contracts/common";
import { withSpan } from "@/lib/otel";

export interface RepositoryOptions {
  pool?: QueryPoolLike;
  now?: Date;
}

const CursorPayloadSchema = z.object({
  executedAt: IsoTimestampStringSchema,
  id: UuidSchema,
});

function toIsoString(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

function toRateDateString(value: Date | string): string {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }
  return String(value).slice(0, 10);
}

function formatMinMaxScale(
  value: string,
  minDecimals: number,
  maxDecimals: number
): string {
  const fixed = formatScale(value, maxDecimals);
  const dotIdx = fixed.indexOf(".");
  if (dotIdx === -1) return fixed;

  let end = fixed.length;
  const minLength = dotIdx + 1 + minDecimals;
  while (end > minLength && fixed[end - 1] === "0") {
    end -= 1;
  }
  return fixed.slice(0, end);
}

function trimDecimalString(value: string, scale: number): string {
  const fixed = formatScale(value, scale);
  return fixed.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
}

function getPgCode(err: unknown): string | null {
  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return null;
}

function encodeCursor(executedAt: Date | string, id: string): string {
  return Buffer.from(
    JSON.stringify({ executedAt: toIsoString(executedAt), id }),
    "utf8"
  ).toString("base64url");
}

function decodeCursor(raw: string): { executedAt: string; id: string } {
  try {
    const json = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    return CursorPayloadSchema.parse(json);
  } catch {
    throw new ApiError({
      status: 400,
      code: "INVALID_CURSOR",
      title: "Invalid Pagination Cursor",
      detail: "The supplied pagination cursor is malformed.",
    });
  }
}

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, "\\$&");
}

interface AccountDbRow {
  id: string;
  name: string;
  broker_type: BrokerType;
  currency: string;
  transaction_count?: number | string;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapAccountRow(row: AccountDbRow): AccountDto {
  return {
    id: row.id,
    name: row.name,
    brokerType: row.broker_type,
    currency: row.currency,
    transactionCount: Number(row.transaction_count ?? 0),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

interface JoinedTransactionDbRow {
  id: string;
  account_id: string;
  account_name: string;
  account_broker_type: BrokerType;
  instrument_id: string;
  instrument_ticker: string;
  instrument_isin: string | null;
  instrument_mic: MarketMic;
  instrument_name: string;
  type: TransactionType;
  executed_at: Date | string;
  quantity: string;
  unit_price: string;
  currency: string;
  fx_rate_to_base: string;
  fee: string;
  split_ratio: string | null;
  import_hash: string | null;
  notes: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

interface RawTransactionDbRow {
  id: string;
  account_id: string;
  instrument_id: string;
  type: TransactionType;
  executed_at: Date | string;
  quantity: string;
  unit_price: string;
  currency: string;
  fx_rate_to_base: string;
  fee: string;
  split_ratio: string | null;
  import_hash: string | null;
  notes: string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

function mapTransactionRow(row: JoinedTransactionDbRow): TransactionDto {
  const qty = toDecimal(row.quantity);
  const price = toDecimal(row.unit_price);
  const fx = toDecimal(row.fx_rate_to_base);
  const fee = toDecimal(row.fee);

  let totalNative = ZERO;
  if (row.type === "BUY") {
    totalNative = qty.mul(price).plus(fee);
  } else if (row.type === "SELL") {
    totalNative = qty.mul(price).minus(fee);
  } else if (row.type === "DIVIDEND") {
    totalNative = price.minus(fee);
  } else if (row.type === "WHT" || row.type === "FEE") {
    totalNative = price;
  }

  const totalBase = totalNative.mul(fx);

  return {
    id: row.id,
    accountId: row.account_id,
    accountName: row.account_name,
    accountBrokerType: row.account_broker_type,
    instrumentId: row.instrument_id,
    instrumentTicker: row.instrument_ticker,
    instrumentIsin: row.instrument_isin,
    instrumentMic: row.instrument_mic,
    instrumentName: row.instrument_name,
    type: row.type,
    executedAt: toIsoString(row.executed_at),
    quantity: formatQuantity(row.quantity),
    unitPrice: formatMinMaxScale(row.unit_price, 2, 8),
    currency: row.currency,
    fxRateToBase: formatMinMaxScale(row.fx_rate_to_base, 4, 8),
    fee: formatMinMaxScale(row.fee, 2, 4),
    splitRatio: row.split_ratio
      ? formatMinMaxScale(row.split_ratio, 2, 8)
      : null,
    importHash: row.import_hash,
    notes: row.notes,
    totalNative: formatScale(totalNative, 4),
    totalBase: formatScale(totalBase, 4),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function toLedgerEvent(row: RawTransactionDbRow): LedgerEventInput {
  return {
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
  };
}

async function fetchBucketTransactions(
  client: QueryClientLike,
  accountId: string,
  instrumentId: string
): Promise<LedgerEventInput[]> {
  const res = await client.query<RawTransactionDbRow>(
    `SELECT id, account_id, instrument_id, type, executed_at, quantity,
            unit_price, currency, fx_rate_to_base, fee, split_ratio,
            import_hash, notes, created_at, updated_at
     FROM public.transactions
     WHERE account_id = $1 AND instrument_id = $2
     ORDER BY executed_at ASC, created_at ASC, id ASC`,
    [accountId, instrumentId]
  );
  return res.rows.map(toLedgerEvent);
}

async function lockAccountsInOrder(
  client: QueryClientLike,
  accountIds: string[]
): Promise<
  Map<
    string,
    { id: string; name: string; brokerType: BrokerType; currency: string }
  >
> {
  const uniqueSorted = [...new Set(accountIds)].sort();
  const map = new Map<
    string,
    { id: string; name: string; brokerType: BrokerType; currency: string }
  >();

  for (const accId of uniqueSorted) {
    const res = await client.query<{
      id: string;
      name: string;
      broker_type: BrokerType;
      currency: string;
    }>(
      `SELECT id, name, broker_type, currency
       FROM public.accounts
       WHERE id = $1
       FOR UPDATE`,
      [accId]
    );
    const row = res.rows[0];
    if (!row) {
      throw new ApiError({
        status: 404,
        code: "ACCOUNT_NOT_FOUND",
        title: "Account Not Found",
        detail: "The specified account does not exist.",
      });
    }
    map.set(row.id, {
      id: row.id,
      name: row.name,
      brokerType: row.broker_type,
      currency: row.currency,
    });
  }
  return map;
}

async function verifyInstrumentExists(
  client: QueryClientLike,
  instrumentId: string
): Promise<{
  id: string;
  ticker: string;
  isin: string | null;
  mic: MarketMic;
  name: string;
}> {
  const res = await client.query<{
    id: string;
    ticker: string;
    isin: string | null;
    mic: MarketMic;
    name: string;
  }>(
    `SELECT id, ticker, isin, mic, name
     FROM public.instruments
     WHERE id = $1
     LIMIT 1`,
    [instrumentId]
  );
  const row = res.rows[0];
  if (!row) {
    throw new ApiError({
      status: 404,
      code: "INSTRUMENT_NOT_FOUND",
      title: "Instrument Not Found",
      detail: "The specified instrument does not exist in the catalog.",
    });
  }
  return row;
}

// ============================================================================
// Accounts CRUD
// ============================================================================

export async function listAccounts(
  userId: string,
  options?: RepositoryOptions
): Promise<AccountDto[]> {
  const pool = options?.pool ?? getRuntimePool();
  return executeWithTenantContext(pool, userId, async (client) => {
    const res = await client.query<AccountDbRow>(
      `SELECT a.id, a.name, a.broker_type, a.currency, a.created_at, a.updated_at,
              COUNT(t.id)::int AS transaction_count
       FROM public.accounts a
       LEFT JOIN public.transactions t ON t.account_id = a.id
       GROUP BY a.id, a.name, a.broker_type, a.currency, a.created_at, a.updated_at
       ORDER BY a.created_at ASC, a.name ASC`
    );
    return res.rows.map(mapAccountRow);
  });
}

export async function createAccount(
  userId: string,
  rawInput: unknown,
  options?: RepositoryOptions
): Promise<AccountDto> {
  const input = CreateAccountSchema.parse(rawInput);
  const pool = options?.pool ?? getRuntimePool();

  return executeWithTenantContext(pool, userId, async (client) => {
    try {
      const res = await client.query<AccountDbRow>(
        `INSERT INTO public.accounts (user_id, name, broker_type, currency)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, broker_type, currency, created_at, updated_at`,
        [userId, input.name, input.brokerType, input.currency]
      );
      return mapAccountRow({ ...res.rows[0]!, transaction_count: 0 });
    } catch (err) {
      if (getPgCode(err) === "23505") {
        throw new ApiError({
          status: 409,
          code: "ACCOUNT_NAME_CONFLICT",
          title: "Account Name Already Exists",
          detail: `An account named "${input.name}" already exists.`,
          errors: [
            {
              pointer: "/name",
              code: "ACCOUNT_NAME_CONFLICT",
              message: "Choose a unique account name.",
            },
          ],
        });
      }
      throw err;
    }
  });
}

export async function updateAccount(
  userId: string,
  accountId: string,
  rawInput: unknown,
  options?: RepositoryOptions
): Promise<AccountDto> {
  const validId = UuidSchema.parse(accountId);
  const input = UpdateAccountSchema.parse(rawInput);
  const pool = options?.pool ?? getRuntimePool();

  return executeWithTenantContext(pool, userId, async (client) => {
    const sets: string[] = ["updated_at = now()"];
    const values: unknown[] = [];

    if (input.name !== undefined) {
      values.push(input.name);
      sets.push(`name = $${values.length}`);
    }
    if (input.brokerType !== undefined) {
      values.push(input.brokerType);
      sets.push(`broker_type = $${values.length}`);
    }
    if (input.currency !== undefined) {
      values.push(input.currency);
      sets.push(`currency = $${values.length}`);
    }

    values.push(validId);
    const idPlaceholder = `$${values.length}`;

    try {
      const res = await client.query<AccountDbRow>(
        `UPDATE public.accounts
         SET ${sets.join(", ")}
         WHERE id = ${idPlaceholder}
         RETURNING id, name, broker_type, currency, created_at, updated_at`,
        values
      );
      const updated = res.rows[0];
      if (!updated) {
        throw new ApiError({
          status: 404,
          code: "ACCOUNT_NOT_FOUND",
          title: "Account Not Found",
          detail: "The requested account does not exist.",
        });
      }
      const countRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM public.transactions WHERE account_id = $1`,
        [validId]
      );
      return mapAccountRow({
        ...updated,
        transaction_count: countRes.rows[0]?.cnt ?? 0,
      });
    } catch (err) {
      if (getPgCode(err) === "23505") {
        throw new ApiError({
          status: 409,
          code: "ACCOUNT_NAME_CONFLICT",
          title: "Account Name Already Exists",
          detail: "An account with this name already exists.",
          errors: [
            {
              pointer: "/name",
              code: "ACCOUNT_NAME_CONFLICT",
              message: "Choose a unique account name.",
            },
          ],
        });
      }
      throw err;
    }
  });
}

export async function deleteAccount(
  userId: string,
  accountId: string,
  options?: RepositoryOptions
): Promise<{ id: string; deleted: true }> {
  const validId = UuidSchema.parse(accountId);
  const pool = options?.pool ?? getRuntimePool();

  return executeWithTenantContext(pool, userId, async (client) => {
    const existing = await client.query<{ id: string }>(
      `SELECT id FROM public.accounts WHERE id = $1 FOR UPDATE`,
      [validId]
    );
    if (existing.rows.length === 0) {
      throw new ApiError({
        status: 404,
        code: "ACCOUNT_NOT_FOUND",
        title: "Account Not Found",
        detail: "The requested account does not exist.",
      });
    }

    const txCheck = await client.query<{ id: string }>(
      `SELECT id FROM public.transactions WHERE account_id = $1 LIMIT 1`,
      [validId]
    );
    if (txCheck.rows.length > 0) {
      throw new ApiError({
        status: 409,
        code: "ACCOUNT_HAS_TRANSACTIONS",
        title: "Account Contains Transactions",
        detail:
          "Cannot delete an account that still contains transactions. Delete those transactions first.",
      });
    }

    await client.query(`DELETE FROM public.accounts WHERE id = $1`, [validId]);
    return { id: validId, deleted: true };
  });
}

// ============================================================================
// Transactions CRUD & Chronological Oversell / Split Replay
// ============================================================================

export async function listTransactions(
  userId: string,
  rawQuery: unknown,
  options?: RepositoryOptions
): Promise<{
  items: TransactionDto[];
  nextCursor: string | null;
  hasMore: boolean;
}> {
  const query = ListTransactionsQuerySchema.parse(rawQuery);
  const pool = options?.pool ?? getRuntimePool();

  return executeWithTenantContext(pool, userId, async (client) => {
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (query.accountId && query.accountId !== "all") {
      values.push(query.accountId);
      conditions.push(`t.account_id = $${values.length}`);
    }
    if (query.instrumentId) {
      values.push(query.instrumentId);
      conditions.push(`t.instrument_id = $${values.length}`);
    }
    if (query.type) {
      values.push(query.type);
      conditions.push(`t.type = $${values.length}`);
    }
    if (query.from) {
      const fromIso =
        query.from.length === 10
          ? `${query.from}T00:00:00.000Z`
          : toIsoString(query.from);
      values.push(fromIso);
      conditions.push(`t.executed_at >= $${values.length}::timestamptz`);
    }
    if (query.to) {
      const toIso =
        query.to.length === 10
          ? `${query.to}T23:59:59.999Z`
          : toIsoString(query.to);
      values.push(toIso);
      conditions.push(`t.executed_at <= $${values.length}::timestamptz`);
    }
    if (query.q && query.q.length > 0) {
      values.push(`%${escapeLikePattern(query.q)}%`);
      const p = `$${values.length}`;
      conditions.push(
        `(i.ticker ILIKE ${p} ESCAPE '\\' OR i.name ILIKE ${p} ESCAPE '\\' OR COALESCE(i.isin, '') ILIKE ${p} ESCAPE '\\' OR COALESCE(t.notes, '') ILIKE ${p} ESCAPE '\\')`
      );
    }
    if (query.cursor) {
      const decoded = decodeCursor(query.cursor);
      values.push(toIsoString(decoded.executedAt));
      const tsParam = `$${values.length}`;
      values.push(decoded.id);
      const idParam = `$${values.length}`;
      conditions.push(
        `(t.executed_at, t.id) < (${tsParam}::timestamptz, ${idParam}::uuid)`
      );
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    values.push(query.limit + 1);
    const limitParam = `$${values.length}`;

    const res = await client.query<JoinedTransactionDbRow>(
      `SELECT t.id, t.account_id, a.name AS account_name, a.broker_type AS account_broker_type,
              t.instrument_id, i.ticker AS instrument_ticker, i.isin AS instrument_isin,
              i.mic AS instrument_mic, i.name AS instrument_name,
              t.type, t.executed_at, t.quantity, t.unit_price, t.currency,
              t.fx_rate_to_base, t.fee, t.split_ratio, t.import_hash, t.notes,
              t.created_at, t.updated_at
       FROM public.transactions t
       INNER JOIN public.accounts a ON a.id = t.account_id
       INNER JOIN public.instruments i ON i.id = t.instrument_id
       ${whereClause}
       ORDER BY t.executed_at DESC, t.id DESC
       LIMIT ${limitParam}`,
      values
    );

    const hasMore = res.rows.length > query.limit;
    const sliced = hasMore ? res.rows.slice(0, query.limit) : res.rows;
    const last = sliced[sliced.length - 1];
    const nextCursor =
      hasMore && last ? encodeCursor(last.executed_at, last.id) : null;

    return {
      items: sliced.map(mapTransactionRow),
      nextCursor,
      hasMore,
    };
  });
}

export async function getTransactionById(
  userId: string,
  transactionId: string,
  options?: RepositoryOptions
): Promise<TransactionDto> {
  const validId = UuidSchema.parse(transactionId);
  const pool = options?.pool ?? getRuntimePool();

  return executeWithTenantContext(pool, userId, async (client) => {
    const res = await client.query<JoinedTransactionDbRow>(
      `SELECT t.id, t.account_id, a.name AS account_name, a.broker_type AS account_broker_type,
              t.instrument_id, i.ticker AS instrument_ticker, i.isin AS instrument_isin,
              i.mic AS instrument_mic, i.name AS instrument_name,
              t.type, t.executed_at, t.quantity, t.unit_price, t.currency,
              t.fx_rate_to_base, t.fee, t.split_ratio, t.import_hash, t.notes,
              t.created_at, t.updated_at
       FROM public.transactions t
       INNER JOIN public.accounts a ON a.id = t.account_id
       INNER JOIN public.instruments i ON i.id = t.instrument_id
       WHERE t.id = $1
       LIMIT 1`,
      [validId]
    );
    const row = res.rows[0];
    if (!row) {
      throw new ApiError({
        status: 404,
        code: "TRANSACTION_NOT_FOUND",
        title: "Transaction Not Found",
        detail: "The requested transaction does not exist.",
      });
    }
    return mapTransactionRow(row);
  });
}

export async function createTransaction(
  userId: string,
  rawInput: unknown,
  options?: RepositoryOptions
): Promise<TransactionDto> {
  const input = CreateTransactionSchema.parse(rawInput);
  const pool = options?.pool ?? getRuntimePool();
  const now = options?.now ?? new Date();

  return executeWithTenantContext(pool, userId, async (client) => {
    const accountMap = await lockAccountsInOrder(client, [input.accountId]);
    const account = accountMap.get(input.accountId)!;
    const instrument = await verifyInstrumentExists(client, input.instrumentId);

    const existingEvents = await fetchBucketTransactions(
      client,
      input.accountId,
      input.instrumentId
    );

    const newId = crypto.randomUUID();
    const candidateEvent: LedgerEventInput = {
      id: newId,
      accountId: input.accountId,
      instrumentId: input.instrumentId,
      type: input.type,
      executedAt: input.executedAt,
      createdAt: now.toISOString(),
      quantity: formatScale(input.quantity, 10),
      unitPrice: formatScale(input.unitPrice, 8),
      currency: input.currency,
      fxRateToBase: formatScale(input.fxRateToBase, 8),
      fee: formatScale(input.fee, 4),
      splitRatio: input.splitRatio ? formatScale(input.splitRatio, 8) : null,
    };

    await withSpan(
      "ledger.lot_replay",
      { operation: "create", txType: input.type },
      async () => {
        replayAccountInstrumentLedger([...existingEvents, candidateEvent]);
      }
    );

    const importHash =
      input.importHash ??
      computeTransactionImportHash({
        accountId: input.accountId,
        executedAt: input.executedAt,
        instrumentId: input.instrumentId,
        type: input.type,
        quantity: candidateEvent.quantity,
        unitPrice: candidateEvent.unitPrice,
        currency: input.currency,
        fee: candidateEvent.fee,
        splitRatio: candidateEvent.splitRatio,
      });

    try {
      const insertRes = await client.query<RawTransactionDbRow>(
        `INSERT INTO public.transactions (
           id, user_id, account_id, instrument_id, type, executed_at,
           quantity, unit_price, currency, fx_rate_to_base, fee, split_ratio,
           import_hash, notes, created_at, updated_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6::timestamptz,
           $7::numeric, $8::numeric, $9, $10::numeric, $11::numeric, $12::numeric,
           $13, $14, $15::timestamptz, $15::timestamptz
         )
         RETURNING id, account_id, instrument_id, type, executed_at, quantity,
                   unit_price, currency, fx_rate_to_base, fee, split_ratio,
                   import_hash, notes, created_at, updated_at`,
        [
          newId,
          userId,
          input.accountId,
          input.instrumentId,
          input.type,
          input.executedAt,
          candidateEvent.quantity,
          candidateEvent.unitPrice,
          input.currency,
          candidateEvent.fxRateToBase,
          candidateEvent.fee,
          candidateEvent.splitRatio,
          importHash,
          input.notes ?? null,
          now.toISOString(),
        ]
      );

      const inserted = insertRes.rows[0]!;
      return mapTransactionRow({
        ...inserted,
        account_name: account.name,
        account_broker_type: account.brokerType,
        instrument_ticker: instrument.ticker,
        instrument_isin: instrument.isin,
        instrument_mic: instrument.mic,
        instrument_name: instrument.name,
      });
    } catch (err) {
      if (getPgCode(err) === "23505") {
        throw new ApiError({
          status: 409,
          code: "DUPLICATE_TRANSACTION",
          title: "Duplicate Transaction",
          detail:
            "An identical transaction fingerprint already exists in your ledger.",
        });
      }
      throw err;
    }
  });
}

export async function updateTransaction(
  userId: string,
  transactionId: string,
  rawInput: unknown,
  options?: RepositoryOptions
): Promise<TransactionDto> {
  const validId = UuidSchema.parse(transactionId);
  const patch = UpdateTransactionSchema.parse(rawInput);
  const pool = options?.pool ?? getRuntimePool();

  return executeWithTenantContext(pool, userId, async (client) => {
    const existingRes = await client.query<RawTransactionDbRow>(
      `SELECT id, account_id, instrument_id, type, executed_at, quantity,
              unit_price, currency, fx_rate_to_base, fee, split_ratio,
              import_hash, notes, created_at, updated_at
       FROM public.transactions
       WHERE id = $1
       LIMIT 1`,
      [validId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new ApiError({
        status: 404,
        code: "TRANSACTION_NOT_FOUND",
        title: "Transaction Not Found",
        detail: "The requested transaction does not exist.",
      });
    }

    const nextType = patch.type ?? existing.type;
    const mergedRaw = {
      accountId: patch.accountId ?? existing.account_id,
      instrumentId: patch.instrumentId ?? existing.instrument_id,
      type: nextType,
      executedAt: patch.executedAt ?? toIsoString(existing.executed_at),
      quantity:
        patch.quantity !== undefined
          ? patch.quantity
          : trimDecimalString(existing.quantity, 10),
      unitPrice:
        patch.unitPrice !== undefined
          ? patch.unitPrice
          : trimDecimalString(existing.unit_price, 8),
      currency: patch.currency ?? existing.currency,
      fxRateToBase:
        patch.fxRateToBase !== undefined
          ? patch.fxRateToBase
          : trimDecimalString(existing.fx_rate_to_base, 8),
      fee:
        patch.fee !== undefined
          ? patch.fee
          : trimDecimalString(existing.fee, 4),
      splitRatio:
        patch.splitRatio !== undefined
          ? patch.splitRatio
          : existing.split_ratio
            ? trimDecimalString(existing.split_ratio, 8)
            : null,
      notes: patch.notes !== undefined ? patch.notes : existing.notes,
    };

    const merged = CreateTransactionSchema.parse(mergedRaw);
    const accountMap = await lockAccountsInOrder(client, [
      existing.account_id,
      merged.accountId,
    ]);
    const targetAccount = accountMap.get(merged.accountId)!;
    const targetInstrument = await verifyInstrumentExists(
      client,
      merged.instrumentId
    );

    const candidateEvent: LedgerEventInput = {
      id: validId,
      accountId: merged.accountId,
      instrumentId: merged.instrumentId,
      type: merged.type,
      executedAt: merged.executedAt,
      createdAt: toIsoString(existing.created_at),
      quantity: formatScale(merged.quantity, 10),
      unitPrice: formatScale(merged.unitPrice, 8),
      currency: merged.currency,
      fxRateToBase: formatScale(merged.fxRateToBase, 8),
      fee: formatScale(merged.fee, 4),
      splitRatio: merged.splitRatio ? formatScale(merged.splitRatio, 8) : null,
    };

    const bucketChanged =
      existing.account_id !== merged.accountId ||
      existing.instrument_id !== merged.instrumentId;

    await withSpan(
      "ledger.lot_replay",
      { operation: "update", txType: merged.type },
      async () => {
        if (bucketChanged) {
          const oldBucket = (
            await fetchBucketTransactions(
              client,
              existing.account_id,
              existing.instrument_id
            )
          ).filter((ev) => ev.id !== validId);
          replayAccountInstrumentLedger(oldBucket);

          const newBucket = await fetchBucketTransactions(
            client,
            merged.accountId,
            merged.instrumentId
          );
          replayAccountInstrumentLedger([...newBucket, candidateEvent]);
        } else {
          const bucket = await fetchBucketTransactions(
            client,
            merged.accountId,
            merged.instrumentId
          );
          const replaced = bucket.map((ev) =>
            ev.id === validId ? candidateEvent : ev
          );
          replayAccountInstrumentLedger(replaced);
        }
      }
    );

    const newImportHash = computeTransactionImportHash({
      accountId: merged.accountId,
      executedAt: merged.executedAt,
      instrumentId: merged.instrumentId,
      type: merged.type,
      quantity: candidateEvent.quantity,
      unitPrice: candidateEvent.unitPrice,
      currency: merged.currency,
      fee: candidateEvent.fee,
      splitRatio: candidateEvent.splitRatio,
    });

    try {
      const updateRes = await client.query<RawTransactionDbRow>(
        `UPDATE public.transactions
         SET account_id = $2,
             instrument_id = $3,
             type = $4,
             executed_at = $5::timestamptz,
             quantity = $6::numeric,
             unit_price = $7::numeric,
             currency = $8,
             fx_rate_to_base = $9::numeric,
             fee = $10::numeric,
             split_ratio = $11::numeric,
             import_hash = $12,
             notes = $13,
             updated_at = now()
         WHERE id = $1
         RETURNING id, account_id, instrument_id, type, executed_at, quantity,
                   unit_price, currency, fx_rate_to_base, fee, split_ratio,
                   import_hash, notes, created_at, updated_at`,
        [
          validId,
          merged.accountId,
          merged.instrumentId,
          merged.type,
          merged.executedAt,
          candidateEvent.quantity,
          candidateEvent.unitPrice,
          merged.currency,
          candidateEvent.fxRateToBase,
          candidateEvent.fee,
          candidateEvent.splitRatio,
          newImportHash,
          merged.notes ?? null,
        ]
      );

      const updated = updateRes.rows[0]!;
      return mapTransactionRow({
        ...updated,
        account_name: targetAccount.name,
        account_broker_type: targetAccount.brokerType,
        instrument_ticker: targetInstrument.ticker,
        instrument_isin: targetInstrument.isin,
        instrument_mic: targetInstrument.mic,
        instrument_name: targetInstrument.name,
      });
    } catch (err) {
      if (getPgCode(err) === "23505") {
        throw new ApiError({
          status: 409,
          code: "DUPLICATE_TRANSACTION",
          title: "Duplicate Transaction",
          detail:
            "Updating this transaction creates a duplicate of an existing transaction.",
        });
      }
      throw err;
    }
  });
}

export async function deleteTransaction(
  userId: string,
  transactionId: string,
  options?: RepositoryOptions
): Promise<{ id: string; deleted: true }> {
  const validId = UuidSchema.parse(transactionId);
  const pool = options?.pool ?? getRuntimePool();

  return executeWithTenantContext(pool, userId, async (client) => {
    const existingRes = await client.query<RawTransactionDbRow>(
      `SELECT id, account_id, instrument_id, type, executed_at, quantity,
              unit_price, currency, fx_rate_to_base, fee, split_ratio,
              import_hash, notes, created_at, updated_at
       FROM public.transactions
       WHERE id = $1
       LIMIT 1`,
      [validId]
    );
    const existing = existingRes.rows[0];
    if (!existing) {
      throw new ApiError({
        status: 404,
        code: "TRANSACTION_NOT_FOUND",
        title: "Transaction Not Found",
        detail: "The requested transaction does not exist.",
      });
    }

    await lockAccountsInOrder(client, [existing.account_id]);
    const remaining = (
      await fetchBucketTransactions(
        client,
        existing.account_id,
        existing.instrument_id
      )
    ).filter((ev) => ev.id !== validId);

    await withSpan(
      "ledger.lot_replay",
      { operation: "delete", txType: existing.type },
      async () => {
        replayAccountInstrumentLedger(remaining);
      }
    );

    await client.query(`DELETE FROM public.transactions WHERE id = $1`, [
      validId,
    ]);
    return { id: validId, deleted: true };
  });
}

// ============================================================================
// Holdings Valuation & Aggregation Query
// ============================================================================

export async function getHoldings(
  userId: string,
  rawQuery: unknown,
  options?: RepositoryOptions
): Promise<HoldingsSummaryResponseDto> {
  const query = ListHoldingsQuerySchema.parse(rawQuery);
  const pool = options?.pool ?? getRuntimePool();
  const now = options?.now ?? new Date();

  return executeWithTenantContext(pool, userId, async (client) => {
    if (query.accountId !== "all") {
      const accCheck = await client.query<{ id: string }>(
        `SELECT id FROM public.accounts WHERE id = $1 LIMIT 1`,
        [query.accountId]
      );
      if (accCheck.rows.length === 0) {
        throw new ApiError({
          status: 404,
          code: "ACCOUNT_NOT_FOUND",
          title: "Account Not Found",
          detail: "The specified account does not exist.",
        });
      }
    }

    const userRes = await client.query<{ base_currency: string }>(
      `SELECT base_currency FROM public.users WHERE id = $1 LIMIT 1`,
      [userId]
    );
    const baseCurrency = userRes.rows[0]?.base_currency ?? "PLN";

    const accountsRes = await client.query<{
      id: string;
      name: string;
      broker_type: BrokerType;
      currency: string;
    }>(`SELECT id, name, broker_type, currency FROM public.accounts`);
    const accounts: HoldingsAccountInput[] = accountsRes.rows.map((r) => ({
      id: r.id,
      name: r.name,
      brokerType: r.broker_type,
      currency: r.currency,
    }));

    const txParams: unknown[] = [];
    const txFilter =
      query.accountId !== "all"
        ? (txParams.push(query.accountId), `WHERE account_id = $1`)
        : "";
    const txRes = await client.query<RawTransactionDbRow>(
      `SELECT id, account_id, instrument_id, type, executed_at, quantity,
              unit_price, currency, fx_rate_to_base, fee, split_ratio,
              import_hash, notes, created_at, updated_at
       FROM public.transactions
       ${txFilter}
       ORDER BY executed_at ASC, created_at ASC, id ASC`,
      txParams
    );

    const transactions = txRes.rows.map(toLedgerEvent);
    const instrumentIds = [...new Set(transactions.map((t) => t.instrumentId))];

    if (instrumentIds.length === 0) {
      return computeHoldingsSummary(
        {
          baseCurrency,
          now,
          accounts,
          instruments: [],
          transactions: [],
          quotes: [],
          fxRates: [],
          overrides: [],
          tagsByInstrument: {},
        },
        {
          accountId: query.accountId,
          effectiveStatus: query.effectiveStatus,
          assetClass: query.assetClass,
          mic: query.mic,
          exposureRegion: query.exposureRegion,
          currency: query.currency,
          tagId: query.tagId,
        }
      );
    }

    const instrRes = await client.query<{
      id: string;
      ticker: string;
      isin: string | null;
      mic: MarketMic;
      name: string;
      asset_class: AssetClass;
      listing_country: string;
      exposure_region: string;
      currency: string;
    }>(
      `SELECT id, ticker, isin, mic, name, asset_class, listing_country, exposure_region, currency
       FROM public.instruments
       WHERE id = ANY($1::uuid[])`,
      [instrumentIds]
    );
    const instruments: HoldingsInstrumentInput[] = instrRes.rows.map((r) => ({
      id: r.id,
      ticker: r.ticker,
      isin: r.isin,
      mic: r.mic,
      name: r.name,
      assetClass: r.asset_class,
      listingCountry: r.listing_country,
      exposureRegion: r.exposure_region,
      currency: r.currency,
    }));

    const quotesRes = await client.query<{
      instrument_id: string;
      price: string;
      currency: string;
      previous_close: string | null;
      change_pct: string | null;
      as_of: Date | string;
      source: string;
    }>(
      `SELECT instrument_id, price, currency, previous_close, change_pct, as_of, source
       FROM public.market_quotes
       WHERE instrument_id = ANY($1::uuid[])`,
      [instrumentIds]
    );
    const quotes: HoldingsQuoteInput[] = quotesRes.rows.map((r) => ({
      instrumentId: r.instrument_id,
      price: r.price,
      currency: r.currency,
      previousClose: r.previous_close,
      changePct: r.change_pct,
      asOf: r.as_of,
      source: r.source,
    }));

    const fxRes = await client.query<{
      base_currency: string;
      quote_currency: string;
      rate: string;
      rate_date: Date | string;
      as_of: Date | string;
      source: string;
    }>(
      `SELECT DISTINCT ON (base_currency, quote_currency)
              base_currency, quote_currency, rate, rate_date, as_of, source
       FROM public.fx_rates
       ORDER BY base_currency, quote_currency, rate_date DESC, as_of DESC`
    );
    const fxRates: HoldingsFxInput[] = fxRes.rows.map((r) => ({
      baseCurrency: r.base_currency,
      quoteCurrency: r.quote_currency,
      rate: r.rate,
      rateDate: toRateDateString(r.rate_date),
      asOf: r.as_of,
      source: r.source,
    }));

    const overridesRes = await client.query<{
      instrument_id: string;
      alias_name: string | null;
      override_asset_class: AssetClass | null;
      override_exposure_region: string | null;
    }>(
      `SELECT instrument_id, alias_name, override_asset_class, override_exposure_region
       FROM public.user_instrument_overrides
       WHERE instrument_id = ANY($1::uuid[])`,
      [instrumentIds]
    );
    const overrides: HoldingsOverrideInput[] = overridesRes.rows.map((r) => ({
      instrumentId: r.instrument_id,
      aliasName: r.alias_name,
      overrideAssetClass: r.override_asset_class,
      overrideExposureRegion: r.override_exposure_region,
    }));

    const tagsRes = await client.query<{
      instrument_id: string;
      tag_id: string;
      name: string;
      color_token: TagColorToken;
    }>(
      `SELECT it.instrument_id, ut.id AS tag_id, ut.name, ut.color_token
       FROM public.instrument_tags it
       INNER JOIN public.user_tags ut ON ut.id = it.tag_id
       WHERE it.instrument_id = ANY($1::uuid[])
       ORDER BY ut.name ASC`,
      [instrumentIds]
    );
    const tagsByInstrument: Record<string, HoldingsTagInput[]> = {};
    for (const row of tagsRes.rows) {
      const list = (tagsByInstrument[row.instrument_id] ??= []);
      list.push({
        id: row.tag_id,
        name: row.name,
        colorToken: row.color_token,
      });
    }

    return withSpan(
      "ledger.lot_replay",
      { operation: "holdings", txCount: transactions.length },
      async () =>
        computeHoldingsSummary(
          {
            baseCurrency,
            now,
            accounts,
            instruments,
            transactions,
            quotes,
            fxRates,
            overrides,
            tagsByInstrument,
          },
          {
            accountId: query.accountId,
            effectiveStatus: query.effectiveStatus,
            assetClass: query.assetClass,
            mic: query.mic,
            exposureRegion: query.exposureRegion,
            currency: query.currency,
            tagId: query.tagId,
          }
        )
    );
  });
}
