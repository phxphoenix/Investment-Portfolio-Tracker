# ADR-0003: Ledger-First Fixed-Point Math (`decimal.js`), Deterministic CSV/XLSX Deduplication, and Market Data Adapter Pattern

- **Status**: Accepted
- **Date**: 2026-12-11
- **Related Spec**: `docs/specs/investment-portfolio-tracker.md`

## Context
Financial portfolio accounting across fractional equities, ETFs, and cryptocurrencies (`0.12345678` units) in multiple currencies (`USD`, `EUR`, `GBP`, `PLN`) cannot tolerate IEEE-754 binary floating-point rounding drift. Furthermore, broker CSV/XLSX imports (XTB, mBank, universal CSV) require idempotent deduplication (`AC-10`, `AC-11`) and spreadsheet formula-injection protection, while external market/FX data sources must be decoupled behind swappable provider adapters with centralized deduplicated caching and stale-data resilience (`AC-12`, `AC-13`).

## Decision

### 1. Ledger-First Accounting & `decimal.js` Precision Discipline
- **Storage Types**: PostgreSQL stores `quantity` as `NUMERIC(20, 10)`, `unit_price` and `fx_rate_to_base` as `NUMERIC(20, 8)`, `fee` as `NUMERIC(20, 4)`, and `split_ratio` as `NUMERIC(20, 8)`. Values traverse Drizzle and JSON DTOs as canonical decimal strings (never JS `number`).
- **Arithmetic Engine**: All calculations use `decimal.js` configured with `precision: 28` and `Decimal.ROUND_HALF_UP` (`src/features/ledger/server/decimal-math.ts`).
- **Chronological Per-(Account, Instrument) Replay (`AC-01`, `AC-02`, `AC-03`, `AC-06`)**:
  - Transactions for `(account_id, instrument_id)` replay in ascending `(executed_at ASC, created_at ASC, id ASC)` order:
    - `BUY`: Increases open `qty += q`; increases native cost basis `costNative += q * unitPrice + fee` and base cost basis `costBase += (q * unitPrice + fee) * fxRate`.
    - `SELL`: Rejects with `422 Unprocessable Entity` (`OVERSELL_VIOLATION`) if `q > openQty` at that point in chronological order (both on create/edit/delete of any earlier transaction!). Computes `avgCostNative = costNative / openQty`, `avgCostBase = costBase / openQty`, realizes `realizedNative = (q * unitPrice - fee) - (q * avgCostNative)` and `realizedBase = (q * unitPrice - fee) * fxRate - (q * avgCostBase)`, and deducts proportional cost basis from the open lot (`openQty -= q`, `costNative -= q * avgCostNative`, `costBase -= q * avgCostBase`).
    - `SPLIT`: Multiplies `openQty *= splitRatio` while keeping `costNative` and `costBase` unchanged (halving/quartering unit average cost per `AC-03`). Rejects `SPLIT` when `openQty <= 0` or `splitRatio <= 0`.
    - `DIVIDEND`: Adds `unitPrice` (native) and `unitPrice * fxRate` (base) to `dividendIncome` / `realizedPnl` (`qty = 0` so share count is untouched).
    - `WHT`: Subtracts `unitPrice` (native) and `unitPrice * fxRate` (base) from `netDividends` / `realizedPnl`.
    - `FEE`: Subtracts `unitPrice` (native) and `unitPrice * fxRate` (base) from `realizedPnl` and `feesTotal`.
- **Exact P&L Decomposition Identity (`AC-05`)**:
  - For an open position with native cost basis $B_{\text{native}}$, base cost basis $B_{\text{base}}$, acquisition effective FX $\text{FX}_{\text{avg}} = B_{\text{base}} / B_{\text{native}}$, current native market value $V_{\text{native}} = Q \cdot P_{\text{now}}$, and current base value $V_{\text{base}} = V_{\text{native}} \cdot \text{FX}_{\text{now}}$:
    - $\text{Price Return (Base)} = (V_{\text{native}} - B_{\text{native}}) \cdot \text{FX}_{\text{avg}}$
    - $\text{FX Impact (Base)} = V_{\text{native}} \cdot (\text{FX}_{\text{now}} - \text{FX}_{\text{avg}})$
    - $\text{Total Unrealized P\&L (Base)} \equiv \text{Price Return (Base)} + \text{FX Impact (Base)} = V_{\text{base}} - B_{\text{base}}$ (exact algebraic identity, zero unattributed residual, and $\text{Price Return (Base)} / B_{\text{base}} \equiv \text{Price Return \%}$).

### 2. CSV/XLSX Parsing, SHA-256 Deduplication & Formula-Injection Protection
- **Libraries**: Use `papaparse` for RFC 4180 CSV parsing/serialization and `exceljs` for `.xlsx` parsing (avoiding legacy `xlsx`/SheetJS packages with known prototype-pollution/ReDoS CVEs). Enforce upload ceilings (`<= 5 MB`, `<= 10,000` rows per file).
- **Deterministic Row Fingerprint (`import_hash`)**:
  - Compute `SHA-256` over the canonical UTF-8 pipe-delimited string:
    `accountId|executedAtIsoUtcMs|instrumentId|type|qty(10dp)|unitPrice(8dp)|currency|fee(4dp)|splitRatio(8dp_or_empty)`
  - Store `import_hash` on both imported and manually created transactions backed by partial unique index `uq_transactions_user_import_hash (user_id, import_hash) WHERE import_hash IS NOT NULL`.
  - Universal CSV export serializes exact UTC ISO timestamps (`toISOString()`), ISIN/ticker+MIC, account name, and decimal strings so immediate re-import yields `0` new rows and `N` skipped duplicates (`AC-10`).
- **CSV Formula Injection Neutralization**:
  - On Universal CSV export, prefix any string field (`account_name`, `ticker`, `isin`, `instrument_name`, `notes`) whose raw or leading-whitespace-trimmed value starts with `=`, `+`, `-`, `@`, `\t`, or `\r` with a leading apostrophe `'` before CSV quoting.

### 3. Market Data & FX Adapter Pattern
- Define clean interfaces in `src/features/market-data/server/adapters/types.ts`:
  - `EquitiesMarketAdapter` (`YahooFinanceAdapter` for MVP; swappable for EODHD / Twelve Data)
  - `CryptoMarketAdapter` (`CoinGeckoAdapter` primary + `BinancePublicAdapter` fallback)
  - `FxRateAdapter` (`NbpFxAdapter` querying `api.nbp.pl` Table A with preceding business-day lookback up to 10 calendar days for weekends/holidays)
- Sync worker fetches the deduplicated active set via `get_distinct_active_instrument_ids()`, enforces bounded concurrency (`4`), `AbortSignal.timeout(10_000)`, exponential backoff on `429`/`5xx`, preserves last cached non-null `market_quotes` and `fx_rates` on partial/full outages, and logs telemetry in `sync_jobs` (`SUCCESS`, `PARTIAL`, `FAILED`).

## Alternatives Considered
1. **Integer Minor Units (Cents/Grosze) Only**:
   - *Pros*: Native integer math.
   - *Cons*: Breaks on fractional shares (`0.12345678`) and crypto (`10` decimal places), requiring multi-scale conversions and failing `AC-01`.
2. **Legacy `xlsx` (SheetJS OSS) npm Package**:
   - *Pros*: Popular API.
   - *Cons*: Unpatched advisory history on npm; `exceljs` provides actively maintained `.xlsx` reading.
3. **Direct Client-Side or Per-User Market Fetching**:
   - *Pros*: No background job needed.
   - *Cons*: Multiplies external rate-limit consumption by `N` users, leaks user portfolio holdings to third-party vendors, and breaks `AC-12`.

## Consequences
- **Positive**: Exact financial auditability to 10/8/4 decimal places; zero floating-point drift; idempotent CSV round-trips; spreadsheet-safe exports; zero-cost vendor-swappable market sync.
- **Trade-offs & Risks**: Chronological ledger replay on mutation requires reading all transactions for the affected `(account_id, instrument_id)` inside the same transaction; mitigated by composite index `(user_id, account_id, instrument_id, executed_at ASC)` and `< 5,000` tx latency target (`< 500ms` p95).
- **Compliance / Guardrails**: Unit tests MUST assert `Decimal` equality (`AC-01`..`AC-06`), oversell rollback (`422`), CSV formula-injection neutralization, Universal CSV round-trip (`0` duplicates), and NBP weekend fallback + stale quote preservation.
