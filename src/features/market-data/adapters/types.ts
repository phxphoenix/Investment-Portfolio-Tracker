import type { AssetClass, MarketMic } from "@/lib/contracts/common";

export interface MarketInstrumentTarget {
  instrumentId: string;
  ticker: string;
  mic: MarketMic;
  assetClass: AssetClass;
  currency: string;
  providerSymbolMap: Record<string, string>;
}

export interface NormalizedQuote {
  instrumentId: string;
  price: string;
  currency: string;
  previousClose: string | null;
  changePct: string | null;
  asOf: Date;
  source: string;
}

export interface NormalizedFxRate {
  baseCurrency: string;
  quoteCurrency: string;
  rate: string;
  rateDate: string;
  source: string;
  asOf: Date;
  isFallbackDate?: boolean;
}

export interface AdapterFailure {
  id: string;
  symbol: string;
  reason: string;
}

export interface AdapterBatchResult<T> {
  succeeded: T[];
  failed: AdapterFailure[];
}

export interface MarketDataProvider {
  readonly name: string;
  supports(instrument: MarketInstrumentTarget): boolean;
  fetchQuotes(
    instruments: MarketInstrumentTarget[]
  ): Promise<AdapterBatchResult<NormalizedQuote>>;
}

export interface FxRateProvider {
  readonly name: string;
  fetchLatestTable(
    currencies?: string[]
  ): Promise<AdapterBatchResult<NormalizedFxRate>>;
  fetchRateForDate(
    baseCurrency: string,
    quoteCurrency: string,
    date: string
  ): Promise<NormalizedFxRate | null>;
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit
) => Promise<Response>;

export interface HttpClientOptions {
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}
