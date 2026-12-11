import { eq, inArray, sql } from "drizzle-orm";
import { withSyncTransaction } from "@/db/client";
import { fxRates, instruments, marketQuotes, syncJobs } from "@/db/schema";
import { logger } from "@/lib/logger";
import { withSpan } from "@/lib/otel";
import { CryptoMarketAdapter } from "./adapters/crypto-market-adapter";
import { NbpFxAdapter } from "./adapters/nbp-fx-adapter";
import type {
  AdapterFailure,
  FxRateProvider,
  MarketDataProvider,
  MarketInstrumentTarget,
  NormalizedFxRate,
  NormalizedQuote,
} from "./adapters/types";
import { YahooFinanceAdapter } from "./adapters/yahoo-finance-adapter";
import type { SyncJobStatus, SyncJobType, SyncRunSummary } from "./contracts";

export interface CompleteSyncJobInput {
  jobId: string;
  status: SyncJobStatus;
  fetchedCount: number;
  failedCount: number;
  errorSummary: string | null;
  detailsJson: Record<string, unknown>;
}

export interface MarketSyncRepository {
  getActiveInstruments(): Promise<MarketInstrumentTarget[]>;
  createSyncJob(input: {
    jobType: SyncJobType;
    provider: string;
    triggeredBy: string;
  }): Promise<string>;
  upsertMarketQuotes(quotes: NormalizedQuote[]): Promise<void>;
  upsertFxRates(rates: NormalizedFxRate[]): Promise<void>;
  completeSyncJob(input: CompleteSyncJobInput): Promise<void>;
}

export interface MarketSyncDependencies {
  repo?: MarketSyncRepository;
  equitiesProvider?: MarketDataProvider;
  cryptoProvider?: MarketDataProvider;
  fxProvider?: FxRateProvider;
}

export interface RunMarketSyncOptions {
  jobType?: SyncJobType;
  triggeredBy?: string;
}

const DEFAULT_FX_CURRENCIES = ["USD", "EUR", "GBP", "CHF", "JPY", "CAD", "AUD"];

export function createPostgresSyncRepository(): MarketSyncRepository {
  return {
    async getActiveInstruments(): Promise<MarketInstrumentTarget[]> {
      return withSyncTransaction(async (db, client) => {
        const activeResult = await client.query<{ instrument_id: string }>(
          `SELECT instrument_id FROM public.get_distinct_active_instrument_ids()`
        );
        const ids = Array.from(
          new Set(activeResult.rows.map((r) => r.instrument_id))
        );
        if (ids.length === 0) {
          return [];
        }

        const rows = await db
          .select({
            id: instruments.id,
            ticker: instruments.ticker,
            mic: instruments.mic,
            assetClass: instruments.assetClass,
            currency: instruments.currency,
            providerSymbolMap: instruments.providerSymbolMap,
            isActive: instruments.isActive,
          })
          .from(instruments)
          .where(inArray(instruments.id, ids));

        return rows
          .filter((r) => r.isActive)
          .map((r) => ({
            instrumentId: r.id,
            ticker: r.ticker,
            mic: r.mic,
            assetClass: r.assetClass,
            currency: r.currency,
            providerSymbolMap: r.providerSymbolMap ?? {},
          }));
      });
    },

    async createSyncJob(input): Promise<string> {
      return withSyncTransaction(async (db) => {
        const [inserted] = await db
          .insert(syncJobs)
          .values({
            jobType: input.jobType,
            provider: input.provider,
            status: "RUNNING",
            triggeredBy: input.triggeredBy,
          })
          .returning({ id: syncJobs.id });
        return inserted!.id;
      });
    },

    async upsertMarketQuotes(quotes: NormalizedQuote[]): Promise<void> {
      if (quotes.length === 0) return;
      await withSyncTransaction(async (db) => {
        const now = new Date();
        await db
          .insert(marketQuotes)
          .values(
            quotes.map((q) => ({
              instrumentId: q.instrumentId,
              price: q.price,
              currency: q.currency,
              previousClose: q.previousClose,
              changePct: q.changePct,
              asOf: q.asOf,
              source: q.source,
              updatedAt: now,
            }))
          )
          .onConflictDoUpdate({
            target: marketQuotes.instrumentId,
            set: {
              price: sql`EXCLUDED.price`,
              currency: sql`EXCLUDED.currency`,
              previousClose: sql`EXCLUDED.previous_close`,
              changePct: sql`EXCLUDED.change_pct`,
              asOf: sql`EXCLUDED.as_of`,
              source: sql`EXCLUDED.source`,
              updatedAt: sql`EXCLUDED.updated_at`,
            },
          });
      });
    },

    async upsertFxRates(rates: NormalizedFxRate[]): Promise<void> {
      if (rates.length === 0) return;
      await withSyncTransaction(async (db) => {
        await db
          .insert(fxRates)
          .values(
            rates.map((r) => ({
              baseCurrency: r.baseCurrency,
              quoteCurrency: r.quoteCurrency,
              rate: r.rate,
              rateDate: r.rateDate,
              source: r.source,
              asOf: r.asOf,
            }))
          )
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
      });
    },

    async completeSyncJob(input: CompleteSyncJobInput): Promise<void> {
      await withSyncTransaction(async (db) => {
        await db
          .update(syncJobs)
          .set({
            status: input.status,
            fetchedCount: input.fetchedCount,
            failedCount: input.failedCount,
            errorSummary: input.errorSummary,
            detailsJson: input.detailsJson,
            finishedAt: new Date(),
          })
          .where(eq(syncJobs.id, input.jobId));
      });
    },
  };
}

function deduplicateTargets(
  targets: MarketInstrumentTarget[]
): MarketInstrumentTarget[] {
  const seen = new Map<string, MarketInstrumentTarget>();
  for (const target of targets) {
    if (!seen.has(target.instrumentId)) {
      seen.set(target.instrumentId, target);
    }
  }
  return Array.from(seen.values());
}

function resolveProviderLabel(jobType: SyncJobType): string {
  switch (jobType) {
    case "EQUITIES_ETF":
      return "yahoo_finance";
    case "CRYPTO":
      return "crypto_composite";
    case "FX":
      return "nbp_table_a";
    case "FULL":
      return "yahoo_finance,crypto_composite,nbp_table_a";
  }
}

export async function runMarketSync(
  options: RunMarketSyncOptions = {},
  deps: MarketSyncDependencies = {}
): Promise<SyncRunSummary> {
  const jobType = options.jobType ?? "FULL";
  const triggeredBy = options.triggeredBy ?? "cron";
  const repo = deps.repo ?? createPostgresSyncRepository();
  const equitiesProvider = deps.equitiesProvider ?? new YahooFinanceAdapter();
  const cryptoProvider = deps.cryptoProvider ?? new CryptoMarketAdapter();
  const fxProvider = deps.fxProvider ?? new NbpFxAdapter();

  return withSpan(
    "market_sync.run",
    { "market_sync.job_type": jobType, "market_sync.triggered_by": triggeredBy },
    async () => {
      const startedAt = new Date();
      const jobId = await repo.createSyncJob({
        jobType,
        provider: resolveProviderLabel(jobType),
        triggeredBy,
      });

      try {
        const rawActive =
          jobType === "FX" ? [] : await repo.getActiveInstruments();
        const activeInstruments = deduplicateTargets(rawActive);

        const equityTargets =
          jobType === "FULL" || jobType === "EQUITIES_ETF"
            ? activeInstruments.filter((inst) => equitiesProvider.supports(inst))
            : [];
        const cryptoTargets =
          jobType === "FULL" || jobType === "CRYPTO"
            ? activeInstruments.filter((inst) => cryptoProvider.supports(inst))
            : [];

        const shouldFetchFx = jobType === "FULL" || jobType === "FX";
        const fxCurrencies = Array.from(
          new Set([
            ...DEFAULT_FX_CURRENCIES,
            ...activeInstruments
              .map((i) => i.currency.toUpperCase())
              .filter((c) => c !== "PLN"),
          ])
        );

        const [equityResult, cryptoResult, fxResult] = await Promise.all([
          equityTargets.length > 0
            ? equitiesProvider.fetchQuotes(equityTargets)
            : Promise.resolve({ succeeded: [], failed: [] }),
          cryptoTargets.length > 0
            ? cryptoProvider.fetchQuotes(cryptoTargets)
            : Promise.resolve({ succeeded: [], failed: [] }),
          shouldFetchFx
            ? fxProvider.fetchLatestTable(fxCurrencies)
            : Promise.resolve({ succeeded: [], failed: [] }),
        ]);

        const allQuotes = [
          ...equityResult.succeeded,
          ...cryptoResult.succeeded,
        ];
        const quoteFailures: AdapterFailure[] = [
          ...equityResult.failed,
          ...cryptoResult.failed,
        ];

        // AC-13: Only upsert succeeded quotes & FX rates; failed entries keep their last cached values.
        if (allQuotes.length > 0) {
          await repo.upsertMarketQuotes(allQuotes);
        }
        if (fxResult.succeeded.length > 0) {
          await repo.upsertFxRates(fxResult.succeeded);
        }

        const fetchedTotal = allQuotes.length + fxResult.succeeded.length;
        const failedTotal = quoteFailures.length + fxResult.failed.length;

        let status: SyncJobStatus = "SUCCESS";
        if (failedTotal > 0 && fetchedTotal > 0) {
          status = "PARTIAL";
        } else if (failedTotal > 0 && fetchedTotal === 0) {
          status = "FAILED";
        }

        const failedTickers = quoteFailures.map((f) => ({
          instrumentId: f.id,
          symbol: f.symbol,
          reason: f.reason,
        }));

        const errorSummary =
          failedTotal > 0
            ? `${failedTotal} fetch failure(s): ${[...quoteFailures, ...fxResult.failed]
                .slice(0, 5)
                .map((f) => `${f.symbol} (${f.reason})`)
                .join(", ")}`
            : null;

        await repo.completeSyncJob({
          jobId,
          status,
          fetchedCount: fetchedTotal,
          failedCount: failedTotal,
          errorSummary,
          detailsJson: {
            activeInstrumentCount: activeInstruments.length,
            fetchedQuotesCount: allQuotes.length,
            failedQuotesCount: quoteFailures.length,
            fetchedFxCount: fxResult.succeeded.length,
            failedFxCount: fxResult.failed.length,
            failedTickers,
            fxFailures: fxResult.failed,
          },
        });

        const finishedAt = new Date();
        logger.info("market_sync_completed", {
          jobId,
          jobType,
          status,
          activeInstrumentCount: activeInstruments.length,
          fetchedQuotesCount: allQuotes.length,
          failedQuotesCount: quoteFailures.length,
          fetchedFxCount: fxResult.succeeded.length,
          failedFxCount: fxResult.failed.length,
          durationMs: finishedAt.getTime() - startedAt.getTime(),
        });

        return {
          jobId,
          jobType,
          status,
          activeInstrumentCount: activeInstruments.length,
          fetchedQuotesCount: allQuotes.length,
          failedQuotesCount: quoteFailures.length,
          fetchedFxCount: fxResult.succeeded.length,
          failedFxCount: fxResult.failed.length,
          failedTickers,
          startedAt: startedAt.toISOString(),
          finishedAt: finishedAt.toISOString(),
        };
      } catch (err) {
        const reason =
          err instanceof Error ? err.message : "Unhandled market sync error";
        await repo
          .completeSyncJob({
            jobId,
            status: "FAILED",
            fetchedCount: 0,
            failedCount: 1,
            errorSummary: reason,
            detailsJson: { fatalError: reason },
          })
          .catch(() => {});
        throw err;
      }
    }
  );
}
