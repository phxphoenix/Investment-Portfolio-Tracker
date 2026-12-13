import type { FetchLike, HttpClientOptions } from "./types";

const MAX_TIMEOUT_MS = 10_000;
const DEFAULT_TIMEOUT_MS = 8_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_BASE_DELAY_MS = 300;
const MAX_RETRY_AFTER_MS = 5_000;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

function parseRetryAfterMs(headerValue: string | null): number | null {
  if (!headerValue) return null;
  const seconds = Number(headerValue.trim());
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1_000, MAX_RETRY_AFTER_MS);
  }
  return null;
}

export interface FetchWithRetryRequestOptions extends HttpClientOptions {
  headers?: HeadersInit;
  method?: string;
}

export async function fetchWithRetry(
  url: string,
  options: FetchWithRetryRequestOptions = {}
): Promise<Response> {
  const fetchImpl: FetchLike = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = Math.min(
    Math.max(100, options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    MAX_TIMEOUT_MS
  );
  const maxRetries = Math.max(0, options.maxRetries ?? DEFAULT_MAX_RETRIES);
  const baseDelayMs = Math.max(10, options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS);
  const sleep = options.sleep ?? defaultSleep;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      const response = await fetchImpl(url, {
        method: options.method ?? "GET",
        headers: options.headers,
        signal,
      });

      if (!isRetryableStatus(response.status) || attempt === maxRetries) {
        return response;
      }

      const retryAfterMs = parseRetryAfterMs(
        response.headers.get("Retry-After")
      );
      const delayMs = retryAfterMs ?? baseDelayMs * 2 ** attempt;
      await sleep(delayMs);
    } catch (err) {
      lastError = err;
      if (attempt === maxRetries) {
        throw err;
      }
      const delayMs = baseDelayMs * 2 ** attempt;
      await sleep(delayMs);
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("HTTP request failed after retries");
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const limit = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current]!, current);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}
