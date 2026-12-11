import { getRuntimePool } from "@/db/client";
import { executeWithTenantContext } from "@/db/rls";
import {
  ExportQuerySchema,
  type UniversalExportRow,
} from "@/features/import-export/contracts";
import { serializeUniversalCsv } from "@/features/import-export/server/csv-formula";
import {
  formatQuantity,
  formatScale,
  toDecimal,
} from "@/features/ledger/server/decimal-math";
import { computeTransactionImportHash } from "@/features/ledger/server/import-hash";
import type { RepositoryOptions } from "@/features/ledger/server/repository";
import type {
  BrokerType,
  MarketMic,
  TransactionType,
} from "@/lib/contracts/common";

interface ExportDbRow {
  id: string;
  account_id: string;
  account_name: string;
  account_broker_type: BrokerType;
  instrument_id: string;
  instrument_ticker: string;
  instrument_mic: MarketMic;
  instrument_isin: string | null;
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
  const minLen = dotIdx + 1 + minDecimals;
  while (end > minLen && fixed[end - 1] === "0") {
    end -= 1;
  }
  return fixed.slice(0, end);
}

function toIsoUtc(value: Date | string): string {
  return value instanceof Date
    ? value.toISOString()
    : new Date(value).toISOString();
}

export async function exportTransactionsCsv(
  userId: string,
  rawQuery: unknown = {},
  options?: RepositoryOptions
): Promise<{ csv: string; rowCount: number }> {
  const query = ExportQuerySchema.parse(rawQuery ?? {});
  const pool = options?.pool ?? getRuntimePool();

  return executeWithTenantContext(pool, userId, async (client) => {
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (query.accountId && query.accountId !== "all") {
      values.push(query.accountId);
      conditions.push(`t.account_id = $${values.length}`);
    }
    if (query.type) {
      values.push(query.type);
      conditions.push(`t.type = $${values.length}`);
    }
    if (query.from) {
      const fromIso =
        query.from.length === 10
          ? `${query.from}T00:00:00.000Z`
          : toIsoUtc(query.from);
      values.push(fromIso);
      conditions.push(`t.executed_at >= $${values.length}::timestamptz`);
    }
    if (query.to) {
      const toIso =
        query.to.length === 10
          ? `${query.to}T23:59:59.999Z`
          : toIsoUtc(query.to);
      values.push(toIso);
      conditions.push(`t.executed_at <= $${values.length}::timestamptz`);
    }

    const whereClause =
      conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    const res = await client.query<ExportDbRow>(
      `SELECT t.id, t.account_id, a.name AS account_name, a.broker_type AS account_broker_type,
              t.instrument_id, i.ticker AS instrument_ticker, i.mic AS instrument_mic,
              i.isin AS instrument_isin, i.name AS instrument_name,
              t.type, t.executed_at, t.quantity, t.unit_price, t.currency,
              t.fx_rate_to_base, t.fee, t.split_ratio, t.import_hash, t.notes
       FROM public.transactions t
       INNER JOIN public.accounts a ON a.id = t.account_id
       INNER JOIN public.instruments i ON i.id = t.instrument_id
       ${whereClause}
       ORDER BY t.executed_at ASC, t.created_at ASC, t.id ASC`,
      values
    );

    const exportRows: UniversalExportRow[] = res.rows.map((row) => {
      const executedAtIso = toIsoUtc(row.executed_at);
      const qtyDec = toDecimal(row.quantity);
      const priceDec = toDecimal(row.unit_price);
      const feeDec = toDecimal(row.fee);

      const canonicalHash =
        row.import_hash ??
        computeTransactionImportHash({
          accountId: row.account_id,
          executedAt: executedAtIso,
          instrumentId: row.instrument_id,
          type: row.type,
          quantity: formatScale(row.quantity, 10),
          unitPrice: formatScale(row.unit_price, 8),
          currency: row.currency,
          fee: formatScale(row.fee, 4),
          splitRatio: row.split_ratio
            ? formatScale(row.split_ratio, 8)
            : null,
        });

      return {
        executed_at: executedAtIso,
        account_name: row.account_name,
        broker_type: row.account_broker_type,
        ticker: row.instrument_ticker,
        mic: row.instrument_mic,
        isin: row.instrument_isin ?? "",
        instrument_name: row.instrument_name,
        type: row.type,
        quantity: qtyDec.isZero() ? "0" : formatQuantity(row.quantity),
        unit_price: priceDec.isZero()
          ? "0"
          : formatMinMaxScale(row.unit_price, 2, 8),
        currency: row.currency,
        fx_rate_to_base: formatMinMaxScale(row.fx_rate_to_base, 4, 8),
        fee: feeDec.isZero() ? "0" : formatMinMaxScale(row.fee, 2, 4),
        split_ratio: row.split_ratio
          ? formatMinMaxScale(row.split_ratio, 2, 8)
          : "",
        notes: row.notes ?? "",
        import_hash: canonicalHash,
      };
    });

    return {
      csv: serializeUniversalCsv(exportRows),
      rowCount: exportRows.length,
    };
  });
}
