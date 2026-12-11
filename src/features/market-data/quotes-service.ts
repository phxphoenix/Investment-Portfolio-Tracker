import { eq, inArray } from "drizzle-orm";
import { withTenantTransaction } from "@/db/client";
import { instruments, marketQuotes } from "@/db/schema";
import type { QuotesStatusSummary, QuoteWithStaleness } from "./contracts";
import {
  CRYPTO_STALE_THRESHOLD_MINUTES,
  EQUITY_STALE_THRESHOLD_MINUTES,
  evaluateQuoteStaleness,
  FX_STALE_THRESHOLD_HOURS,
} from "./staleness";

export async function getLatestQuotes(
  userId: string,
  instrumentIds?: string[]
): Promise<{ quotes: QuoteWithStaleness[]; summary: QuotesStatusSummary }> {
  const now = new Date();

  const rows = await withTenantTransaction(userId, async (db) => {
    const baseQuery = db
      .select({
        instrumentId: instruments.id,
        ticker: instruments.ticker,
        mic: instruments.mic,
        assetClass: instruments.assetClass,
        currency: instruments.currency,
        price: marketQuotes.price,
        quoteCurrency: marketQuotes.currency,
        previousClose: marketQuotes.previousClose,
        changePct: marketQuotes.changePct,
        asOf: marketQuotes.asOf,
        source: marketQuotes.source,
      })
      .from(instruments)
      .leftJoin(marketQuotes, eq(instruments.id, marketQuotes.instrumentId));

    if (instrumentIds && instrumentIds.length > 0) {
      return baseQuery.where(inArray(instruments.id, instrumentIds));
    }

    return baseQuery.where(eq(instruments.isActive, true)).limit(200);
  });

  let staleCount = 0;
  let oldestMs: number | null = null;
  let latestMs: number | null = null;

  const quotes: QuoteWithStaleness[] = rows.map((row) => {
    const staleness = evaluateQuoteStaleness(row.asOf, row.assetClass, now);
    if (staleness.isStale) {
      staleCount += 1;
    }
    if (row.asOf) {
      const ts = row.asOf.getTime();
      if (oldestMs === null || ts < oldestMs) oldestMs = ts;
      if (latestMs === null || ts > latestMs) latestMs = ts;
    }

    return {
      instrumentId: row.instrumentId,
      ticker: row.ticker,
      mic: row.mic,
      assetClass: row.assetClass,
      price: row.price ?? null,
      currency: row.quoteCurrency ?? row.currency,
      previousClose: row.previousClose ?? null,
      changePct: row.changePct ?? null,
      asOf: row.asOf ? row.asOf.toISOString() : null,
      source: row.source ?? null,
      isStale: staleness.isStale,
      ageMinutes: staleness.ageMinutes,
      staleReason: staleness.reason,
    };
  });

  return {
    quotes,
    summary: {
      hasStaleQuotes: staleCount > 0,
      staleCount,
      totalQuotes: quotes.length,
      oldestAsOf: oldestMs !== null ? new Date(oldestMs).toISOString() : null,
      latestAsOf: latestMs !== null ? new Date(latestMs).toISOString() : null,
      equityStaleThresholdMinutes: EQUITY_STALE_THRESHOLD_MINUTES,
      cryptoStaleThresholdMinutes: CRYPTO_STALE_THRESHOLD_MINUTES,
      fxStaleThresholdHours: FX_STALE_THRESHOLD_HOURS,
    },
  };
}

export async function getQuotesStatusSummary(
  userId: string
): Promise<QuotesStatusSummary> {
  const { summary } = await getLatestQuotes(userId);
  return summary;
}
