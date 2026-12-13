import { and, desc, eq, lte, sql } from "drizzle-orm";
import { withSyncTransaction, withTenantTransaction } from "@/db/client";
import { fxRates } from "@/db/schema";
import { ApiError } from "@/lib/api-error";
import { NbpFxAdapter } from "./adapters/nbp-fx-adapter";
import type { FxRateProvider } from "./adapters/types";
import type { FxRateLookupResponse, FxRateQuery } from "./contracts";
import { evaluateFxStaleness } from "./staleness";

function todayUtcIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function lookupFxRate(
  query: FxRateQuery,
  userId: string,
  fxProvider: FxRateProvider = new NbpFxAdapter()
): Promise<FxRateLookupResponse> {
  const base = query.currency.toUpperCase();
  const quote = query.quote.toUpperCase();
  const requestedDate = query.date ?? todayUtcIsoDate();

  // Short-circuit identical currency pairs (e.g. PLN -> PLN)
  if (base === quote) {
    return {
      baseCurrency: base,
      quoteCurrency: quote,
      rate: "1.00000000",
      rateDate: requestedDate,
      requestedDate,
      source: "identity",
      asOf: new Date(`${requestedDate}T12:00:00Z`).toISOString(),
      isFallbackDate: false,
      isStale: false,
    };
  }

  // 1. Check DB cache for exact or most recent preceding business-day rate
  const cached = await withTenantTransaction(userId, async (db) => {
    const rows = await db
      .select()
      .from(fxRates)
      .where(
        and(
          eq(fxRates.baseCurrency, base),
          eq(fxRates.quoteCurrency, quote),
          lte(fxRates.rateDate, requestedDate)
        )
      )
      .orderBy(desc(fxRates.rateDate))
      .limit(1);
    return rows[0] ?? null;
  });

  // If we have an exact date match in cache, return immediately
  if (cached && cached.rateDate === requestedDate) {
    return {
      baseCurrency: cached.baseCurrency,
      quoteCurrency: cached.quoteCurrency,
      rate: cached.rate,
      rateDate: cached.rateDate,
      requestedDate,
      source: cached.source,
      asOf: cached.asOf.toISOString(),
      isFallbackDate: false,
      isStale: false,
    };
  }

  // 2. Fetch from NBP with weekend/holiday lookback
  const live = await fxProvider.fetchRateForDate(base, quote, requestedDate);
  if (live) {
    // Persist into central cache under market_sync scope (best effort)
    await withSyncTransaction(async (db) => {
      await db
        .insert(fxRates)
        .values({
          baseCurrency: live.baseCurrency,
          quoteCurrency: live.quoteCurrency,
          rate: live.rate,
          rateDate: live.rateDate,
          source: live.source,
          asOf: live.asOf,
        })
        .onConflictDoUpdate({
          target: [
            fxRates.baseCurrency,
            fxRates.quoteCurrency,
            fxRates.rateDate,
          ],
          set: {
            rate: sql`EXCLUDED.rate`,
            source: sql`EXCLUDED.source`,
            asOf: sql`EXCLUDED.as_of`,
          },
        });
    }).catch(() => {});

    return {
      baseCurrency: live.baseCurrency,
      quoteCurrency: live.quoteCurrency,
      rate: live.rate,
      rateDate: live.rateDate,
      requestedDate,
      source: live.source,
      asOf: live.asOf.toISOString(),
      isFallbackDate: live.rateDate !== requestedDate,
      isStale: false,
    };
  }

  // 3. AC-13 Graceful fallback to last cached rate if NBP is unreachable
  if (cached) {
    return {
      baseCurrency: cached.baseCurrency,
      quoteCurrency: cached.quoteCurrency,
      rate: cached.rate,
      rateDate: cached.rateDate,
      requestedDate,
      source: cached.source,
      asOf: cached.asOf.toISOString(),
      isFallbackDate: cached.rateDate !== requestedDate,
      isStale: evaluateFxStaleness(cached.asOf),
    };
  }

  throw new ApiError({
    status: 404,
    code: "FX_RATE_NOT_FOUND",
    title: "FX Rate Not Found",
    detail: `No NBP exchange rate found for ${base}/${quote} on or before ${requestedDate}.`,
  });
}
