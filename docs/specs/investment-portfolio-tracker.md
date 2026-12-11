# Specification: Investment Portfolio Tracker (MVP)

- **Slug**: `investment-portfolio-tracker`
- **Track**: `greenfield`
- **Context**: `greenfield`
- **Status**: `Finalized for Architecture`
- **Date**: `2026-12-11`
- **UI Surface Assessment**: `Visual UI In Scope: true`

---

## 1. Problem Statement & Goal

Individual investors in Poland and Europe who hold multi-asset portfolios across multiple brokers (e.g., XTB, mBank, IKE/IKZE tax-advantaged accounts, and crypto exchanges) lack a unified, privacy-respecting web application that accurately computes portfolio valuation, multi-currency FX impact, and realized vs. unrealized P&L from an immutable transaction ledger.

**Goal**: Deliver a production-grade, SaaS-ready web application (MVP) that tracks stocks, ETFs, and cryptocurrencies across priority markets (GPW/WSE, Xetra, LSE, NYSE, NASDAQ, and major crypto pairs) with strict per-tenant data isolation (PostgreSQL Row-Level Security), centralized market-data caching, and a Privacy-by-Design administration model.

---

## 2. Scope Boundaries

### In Scope (MVP)

1. **Transaction Ledger (Core Engine)**
   - Ledger-first architecture: holdings, current quantities, and weighted-average cost basis are derived dynamically from transactions rather than stored as editable static balances.
   - Multi-lot support for repeated purchases/sales of the same instrument.
   - Supported transaction types: `BUY`, `SELL`, `DIVIDEND`, `WHT` (Withholding Tax), `FEE`, `SPLIT`.
   - Transaction attributes: timestamp (date & time in UTC with display timezone), instrument (`ISIN` + `ticker`), quantity (high-precision fractional support for XTB fractional shares and crypto), unit price, transaction currency, historical FX rate to base currency (`PLN` default) on transaction date, commission/fee, logical account/broker, and optional note.
   - Logical accounts: user-configurable accounts seeded/preset for `XTB`, `mBank`, `IKE`, `IKZE`, `Crypto`, plus a virtual aggregated `All` portfolio view.

2. **Central Instrument Dictionary, Taxonomy & User Overrides**
   - Global instrument dictionary keyed by `ISIN` (where applicable) and canonical `ticker` + `MIC`:
     - **Asset Class**: `ETF`, `Stocks`, `Cryptocurrencies`, `Bonds`, `Commodities`, `Cash`.
     - **Market / Exchange (MIC)**: `XWAR` (GPW/WSE), `XETR` (Xetra), `XLON` (LSE), `XNYS` (NYSE), `XNAS` (NASDAQ), `CRYPTO`.
     - **Geography**: explicit distinction between **Listing Country** (e.g., `IE` / `DE` for a UCITS ETF on Xetra) and **Exposure Country / Region** (e.g., `Global`, `US`, `Emerging Markets`, `Poland`).
     - **Instrument Currency**: ISO-4217 code (`PLN`, `EUR`, `USD`, `GBP`, etc.).
   - Per-user metadata overrides (e.g., override exposure region, asset class, or display alias for an instrument without mutating the global dictionary).
   - Custom user tags (many-to-many per instrument/position, e.g., `retirement`, `dividend`, `core`).

3. **Data Import & Export (CSV / Broker Files)**
   - Universal CSV export and import containing the complete flat transaction history for backup/portability.
   - Interactive column-mapping wizard for arbitrary CSV files, plus built-in broker presets for **XTB** (`.csv` / `.xlsx`) and **mBank** (`.csv`) exports (with fallback to the interactive column mapper if broker export headers change).
   - Idempotent deduplication via deterministic row fingerprint hash (e.g., SHA-256 of `account_id + timestamp + instrument_key + type + normalized_quantity + normalized_unit_price + currency`).
   - Dry-run preview showing new rows, skipped duplicates, and row-level validation errors before committing.

4. **Basic Portfolio Analytics & Privacy Mode**
   - Current portfolio valuation in base currency (`PLN`) and native instrument currency.
   - **P&L Decomposition**: explicit separation of **Price Return** (asset price change in native currency) vs. **FX Impact** (exchange rate change between transaction date and valuation date).
   - **Realized vs. Unrealized P&L**: clear separation between open-position unrealized P&L and closed/partially-closed realized P&L (plus net dividends after `WHT` and `FEE`).
   - Allocation charts (donut/bar) and multi-dimensional filtering across: Asset Class, Market (MIC), Exposure Country/Region, Currency, Logical Account/Broker, and Custom Tags.
   - **Privacy Mode**: one-click global toggle in the header that masks all monetary figures (`***`) while keeping percentage allocations, percentage returns, and chart proportions visible.

5. **Market Data & FX Sync Architecture**
   - Centralized background cache/worker syncing only the distinct set of active instruments held across all users (eliminating per-user external API fan-out).
   - Cadence: every 15–60 minutes during equity market hours, periodic sync for 24/7 crypto, and daily business-day sync for FX rates.
   - **Adapter Pattern**: clean provider interfaces decoupling domain logic from external data vendors:
     - Equities & ETFs: Yahoo Finance (MVP `$0`) with clean swap path to EODHD / Twelve Data.
     - Crypto: CoinGecko API or Binance Public API.
     - FX Rates: NBP API (`api.nbp.pl`) for official `PLN` mid-rates.
   - Stale-data transparency: display last-updated timestamp and visual warning badge when quotes/FX exceed freshness thresholds; fall back gracefully to last cached close.

6. **Multi-Tenancy, Authentication & Privacy-by-Design Admin Role**
   - Authentication (MVP): email + password (Argon2id or bcrypt via Better Auth) with a configurable **invite-only registration** gate. (Google OAuth and TOTP 2FA are deferred to Phase 1.5; auth schema remains ready for them.)
   - Hard tenant isolation: PostgreSQL **Row-Level Security (RLS)** enforced on `user_id` across every tenant-owned table in Neon PostgreSQL.
   - **Admin Role (Privacy by Design)**:
     - **Zero default access** to any user's portfolio, transactions, accounts, custom tags, or overrides (enforced at both API and DB/RLS layers).
     - Permitted capabilities in MVP:
       1. Global Instrument Dictionary management (create/edit/verify instruments, MICs, exposure taxonomy).
       2. Data Health Monitoring (sync job status, stale/missing tickers, provider error rates, manual re-sync trigger).
       3. Access Management (user status activate/suspend, invite code generation/revocation, plan tier `Free`/`Pro` & resource limits).
       4. Immutable `admin_audit_logs` recording all administrative mutations.
     - Time-limited, user-consented impersonation is explicitly deferred to Phase 2.

---

### Out of Scope (Phase 2 / Non-Goals)

- **Advanced Performance Metrics**: XIRR (Money-Weighted Return / MWR) and TWR (Time-Weighted Return).
- **Tax Accounting**: FIFO tax-lot queue and Polish PIT-38 tax report generation.
- **Historical Time-Series Charts**: Daily historical portfolio value vs. invested capital curves.
- **Rebalancing Calculator**: Target allocation weights, drift alerts, and buy/sell order suggestions.
- **Dedicated Dividend Module**: Forward dividend calendar, annual dividend summaries, and Yield on Cost (YoC).
- **Non-Market Manual Assets**: Polish retail treasury bonds (`EDO`, `COI`, `TOS`), manual real estate, or uninvested cash-balance tracking.
- **Inter-Account Transfers**: `TRANSFER_IN` / `TRANSFER_OUT` transactions moving lots between brokers while preserving cost basis.
- **Live Broker API Sync**: Direct brokerage API/OAuth polling from XTB or mBank.
- **Auth Enhancements (Phase 1.5)**: Google OAuth social sign-in, TOTP 2FA enrollment/verification, and Admin 2FA reset.
- **Admin Consented Impersonation (Phase 2)**: Time-limited, user-consented support impersonation tokens.
- **Billing & Subscriptions Checkout**: Stripe/payment processing (MVP stores plan tier and quota limits only).
- **Native Mobile Applications**: iOS/Android native builds (MVP is a responsive web app).

---

### UI Surface Assessment

- **Visual UI In Scope**: `true`
- **Candidate UI Modules**:
  - `auth-access` — Authentication, Registration, Invite Gate & Account Security Settings
  - `portfolio-dashboard` — Portfolio Overview KPIs, Price vs. FX P&L Breakdown, Allocation Charts & Privacy Mode Toggle
  - `holdings-explorer` — Open & Closed Positions Table with Multi-Dimensional Filters & Account Switcher
  - `transaction-ledger` — Transaction Ledger Table, Manual Lot Entry/Edit Drawer & Split/Dividend Handling
  - `csv-import-export` — CSV/XLSX Broker Import Wizard, Column Mapper, Deduplication Preview & Universal Export
  - `instrument-taxonomy` — Instrument Detail Drawer, Per-User Metadata Overrides & Custom Tag Manager
  - `admin-console` — Privacy-by-Design Admin Console (Global Instrument Dictionary, Market Data Health & User Access/Invites)

---

## 3. Actors, Permissions & Security Boundaries

| Actor | Permitted Actions | Explicitly Denied / Boundary Enforcement |
| :--- | :--- | :--- |
| **Unauthenticated Guest** | View login/register pages; submit credentials or valid invite code; trigger password reset. | Any access to `/api/*` portfolio, ledger, analytics, or admin endpoints (`401 Unauthorized`). |
| **Investor (`USER` — `Free` / `Pro`)** | Full CRUD on own `accounts`, `transactions`, `user_instrument_overrides`, `tags`; read global `instruments`, `market_quotes`, `fx_rates`; run CSV import/export; toggle Privacy Mode; manage own profile & password. | Read/write any other tenant's data (enforced by PostgreSQL RLS `user_id = current_setting(...)` + server authz -> `404`/`403`); access `/admin/*` or `/api/admin/*` (`403 Forbidden`); mutate global instrument dictionary. |
| **Administrator (`ADMIN`)** | CRUD on global `instruments`; view `sync_jobs` / `market_quotes` health & trigger global sync; view user directory metadata (`id`, `email`, `status`, `tier`, `created_at`); activate/suspend users; issue/revoke invite codes; inspect `admin_audit_logs`. | **Zero default access** to user `transactions`, `accounts`, `holdings`, `user_instrument_overrides`, `tags`, or monetary portfolio values. Database RLS policies explicitly do **not** grant `ADMIN` bypass on tenant portfolio tables. |
| **Market Sync Worker (`SERVICE_ROLE`)** | Read distinct active `instrument_id` list (non-PII, non-tenant-attributed); upsert `market_quotes`, `fx_rates`, and `sync_jobs`. | No read/write access to user PII, credentials, or individual transaction rows. |

---

## 4. User Journeys / Functional Flows

### Primary Flows
1. **Onboarding & Invite-Gated Sign-Up**: User enters email, password (and invite code when invite-only mode is enabled) -> account is created with default base currency (`PLN`) and optional starter logical accounts -> redirected to empty-state Dashboard with CTA to add first transaction or import CSV.
2. **Manual Transaction Recording & Dynamic Valuation**: User opens Transaction Ledger -> selects Account (`XTB`), Instrument (`IWDA.AS` / `IE00B4L5Y983`), Type (`BUY`), Date/Time, Fractional Quantity (`12.3456`), Unit Price (`92.50 EUR`), FX Rate (`4.3120 PLN/EUR`, auto-prefilled from NBP cache for that date if available, manually editable), and Fee -> saves -> system recomputes open position quantity, weighted-average cost basis (in `EUR` and `PLN`), unrealized price return, and FX impact.
3. **CSV / Broker File Import**: User uploads XTB `.xlsx`/`.csv`, mBank `.csv`, or Universal `.csv` -> selects preset or maps columns -> system parses rows, resolves instruments against Global Dictionary (flagging unknown tickers for mapping), computes idempotency hashes, and displays dry-run summary (`N new`, `M duplicates skipped`, `K errors`) -> user confirms -> valid new rows are persisted atomically.
4. **Portfolio Analytics & Multi-Dimensional Filtering**: User views Portfolio Dashboard -> switches Account (`All` vs. `IKE` vs. `XTB`), filters by Asset Class (`ETF`), Exposure (`US`), Currency (`USD`), or Tag (`retirement`) -> KPIs (Total Value, Invested Capital, Unrealized P&L split into Price vs. FX, Realized P&L) and Allocation Charts update deterministically -> toggling **Privacy Mode** immediately masks all currency amounts across Dashboard, Holdings, and Ledger while preserving percentages.
5. **User Taxonomy Override & Tagging**: User opens an instrument drawer (e.g., an ETF listed in Germany `XETR` with `Global` exposure) -> adds custom tag `retirement` and overrides exposure label if desired -> changes apply only to this user's analytics without affecting other tenants.
6. **Centralized Market Data Sync**: Scheduled worker queries distinct active instruments -> dispatches batch requests via Provider Adapters (Equities/ETFs, Crypto, NBP FX) -> writes normalized quotes & FX rates to central cache + records job telemetry -> all users immediately see refreshed valuations on next read.
7. **Admin Governance (Privacy by Design)**: Admin signs into Admin Console -> adds/updates an instrument's ISIN/MIC/exposure in Global Dictionary, inspects stale quote alerts in Data Health, or issues an invite code / suspends an abusive account -> every mutation writes an immutable entry to `admin_audit_logs`; Admin has no UI route or API permission to inspect any user's holdings or transactions.

### Edge & Error Flows
- **Oversell Protection**: Attempting to record a `SELL` whose quantity exceeds the held quantity in that logical account at that timestamp returns `422 Unprocessable Entity` with a clear validation message (preventing negative holdings).
- **Stock Split (`SPLIT`) Handling**: Recording a `SPLIT` (e.g., `10:1` ratio) adjusts cumulative open lot quantity (`qty * ratio`) and per-unit cost basis (`avg_cost / ratio`) while keeping total invested cost basis unchanged.
- **Missing or Stale Market Data**: If an external provider fails or rate-limits, the sync job logs the error, preserves the previous cached quote, and the UI displays a `Stale Quote` indicator with the last known timestamp rather than crashing or showing `0.00`.
- **Missing Historical FX Rate (Weekend/Holiday)**: When a transaction falls on a weekend/holiday without an NBP publication, the system auto-suggests the most recent preceding business-day NBP rate and allows manual override.
- **Cross-Tenant Access Attempt**: A user submitting another tenant's `transaction_id` or `account_id` receives `404 Not Found` (or empty result set via RLS), never leaking existence or data.
- **Admin Portfolio Access Attempt**: An `ADMIN` calling tenant portfolio endpoints for another `user_id` receives `403 Forbidden` (and DB RLS blocks any cross-tenant query).

---

## 5. Acceptance Criteria (Traceability Source)

- **AC-01 (Ledger Dynamic Positions & Fractional Precision)**: Given an authenticated user with logical account `XTB`, When the user records two `BUY` transactions for the same instrument (`qty: 0.12345678 @ 100.00 USD, FX 4.00` and `qty: 0.87654322 @ 120.00 USD, FX 4.20`), Then the holdings calculation returns exact quantity `1.00000000`, exact weighted-average cost in native currency and `PLN` using fixed-point decimal arithmetic with zero floating-point rounding drift, and persists both lots.
- **AC-02 (Supported Transaction Types & Oversell Validation)**: Given an open position of `5.00` shares in account `mBank`, When the user records a `SELL` of `2.00` shares, a `DIVIDEND` with associated `WHT`, and a `FEE`, Then realized P&L, net dividend income, and remaining open quantity (`3.00`) update accurately; and When the user attempts to `SELL` `4.00` shares (exceeding `3.00`), Then the API rejects the request with `422 Unprocessable Entity` and leaves the ledger unchanged.
- **AC-03 (Corporate Action SPLIT Recalculation)**: Given an open position of `2.00` shares with average cost `500.00 USD` (`1000.00 USD` total cost), When the user records a `SPLIT` transaction with ratio `4` (4-for-1), Then the computed open quantity becomes `8.00` shares, the average cost becomes `125.00 USD`, and total invested cost basis remains `1000.00 USD`.
- **AC-04 (Logical Accounts & Aggregated All View)**: Given transactions recorded across multiple logical accounts (`XTB`, `mBank`, `IKE`, `IKZE`, `Crypto`), When the user filters by a single account (e.g., `IKE`), Then only positions and P&L belonging to `IKE` are displayed; and When the user selects `All`, Then all accounts are aggregated accurately into a single portfolio view.
- **AC-05 (P&L Decomposition — Price Return vs. FX Impact)**: Given an open position bought for `100.00 USD` at `FX = 4.00 PLN/USD` (`400.00 PLN` cost) whose current price is `110.00 USD` at `FX = 4.50 PLN/USD` (`495.00 PLN` value), When the Portfolio Dashboard renders unrealized P&L in `PLN`, Then total unrealized P&L equals `+95.00 PLN`, decomposed accurately into Price Return and FX Impact whose sum equals `+95.00 PLN` (within `0.01 PLN` display rounding).
- **AC-06 (Realized vs. Unrealized P&L Separation)**: Given a portfolio containing both partially sold lots (closed portion) and remaining open lots, When the user views Portfolio Analytics, Then Unrealized P&L reflects only open quantities valued at latest market quotes while Realized P&L reflects only closed `SELL` transactions (net of fees) plus net `DIVIDEND - WHT`.
- **AC-07 (Central Taxonomy, User Overrides & Custom Tags)**: Given an instrument in the Global Dictionary with `listing_country = DE` (`XETR`) and `exposure_region = Global`, When User A overrides its exposure to `Developed Markets` and attaches tag `retirement`, Then User A's allocation charts and tag filters reflect `Developed Markets` and `retirement`, while User B continues to see the unmodified global value `Global` with no tags from User A.
- **AC-08 (Multi-Dimensional Allocation Charts & Filtering)**: Given a multi-asset portfolio spanning at least 2 asset classes, 2 markets (MICs), 2 currencies, and 2 accounts, When the user applies any combination of filters (Asset Class, MIC, Exposure Region, Currency, Account, Tag), Then both the allocation charts and holdings table recalculate weights to `100%` of the filtered subset.
- **AC-09 (Privacy Mode Toggle)**: Given an authenticated user viewing the Dashboard, Holdings, or Transaction Ledger, When the user activates Privacy Mode via the header toggle, Then all monetary currency values (portfolio value, cost basis, cash P&L, unit prices/totals) are masked in the DOM, while percentage allocations (`%`), percentage returns (`%`), and chart proportions remain visible and readable; and the preference persists across route navigation.
- **AC-10 (Universal CSV Export & Re-Import Idempotency)**: Given a user with `N` transactions, When the user exports the Universal CSV and immediately re-imports the exact same file, Then the import preview reports `0` new rows and `N` skipped duplicates based on deterministic row hashes, and committing inserts `0` duplicate transactions.
- **AC-11 (Broker Import Mapping & Partial Validation Handling)**: Given a CSV/XLSX upload containing valid rows, duplicate rows, and malformed rows (e.g., negative quantity or invalid date), When the user runs the import wizard (using a broker preset or custom column mapping), Then the preview isolates malformed rows with explicit row numbers and error reasons, skips duplicates, and allows committing only valid rows without corrupting existing ledger state.
- **AC-12 (Centralized Market Data Sync & Adapter Pattern)**: Given 10 users holding the same ticker `AAPL` across 10 portfolios, When the Market Sync Worker executes, Then the Equities Provider Adapter fetches `AAPL` **once** (not 10 times), updates the shared `market_quotes` cache, records a `SUCCESS` entry in `sync_jobs`, and all 10 users receive the updated quote on read.
- **AC-13 (Graceful Stale-Data Fallback)**: Given a provider outage or rate-limit error during a sync run, When the worker fails to fetch a ticker or FX rate, Then the failure is logged in `sync_jobs` (`PARTIAL` / `FAILED`), the last known cached quote/FX rate is preserved (never overwritten with null/zero), and the UI surfaces a visible `Stale Data` indicator with the last-updated timestamp.
- **AC-14 (Authentication & Invite-Only Enforcement)**: Given invite-only registration mode is enabled, When a guest attempts to register without a valid, unused invite code, Then registration is rejected with `403 Forbidden`; and When a guest registers with a valid invite code, Then the account is created, the invite code is marked consumed, and passwords are stored hashed with Argon2id/bcrypt (never plaintext).
- **AC-15 (Hard Multi-Tenant RLS Isolation)**: Given User A and User B both hold transactions and accounts in PostgreSQL, When User A queries the API or executes a database query under User A's session context attempting to read, update, or delete User B's `account_id`, `transaction_id`, or `tag_id`, Then PostgreSQL RLS and the API deny access (`404`/`403` / zero rows returned) with zero cross-tenant leakage.
- **AC-16 (Privacy-by-Design Admin Boundary & Audit Logging)**: Given an authenticated user with role `ADMIN`, When the Admin manages the Global Instrument Dictionary, inspects Data Health, or suspends a user account, Then the operation succeeds and writes an immutable record to `admin_audit_logs`; and When the Admin attempts to query any other user's portfolio, holdings, or transactions via API or standard DB role, Then access is denied (`403 Forbidden` / RLS block).
- **AC-17 (Responsive Layout & Accessibility Compliance)**: Given the web UI rendered at `390x844` (mobile), `768x1024` (tablet), and `1440x900` (desktop), When navigating Dashboard, Holdings, Ledger, Import, and Admin Console, Then there is zero horizontal page overflow (`scrollWidth <= clientWidth`), all numerical financial columns use `tabular-nums`, P&L states include non-color cues (`+`/`-` signs or directional icons), and automated WCAG 2.1 AA checks report zero critical/serious violations.

---

## 6. Data, Migration & Non-Functional Requirements

- **Confirmed Platform & Stack Constraints**:
  - **Application Stack**: Next.js (App Router, TypeScript fullstack).
  - **Database, ORM & Auth**: Neon PostgreSQL (with `FORCE ROW LEVEL SECURITY`) + Drizzle ORM + Better Auth (vendor-neutral, full SQL/RLS control, `$0` free tier).
  - **Hosting & Price-Sync Scheduler**: Vercel (Web + API Route Handlers) + Vercel Cron / GitHub Actions scheduled sync (`$0` MVP tier).
- **Data / Schema Impact (Greenfield Relational Schema — PostgreSQL)**:
  - **Global Tables (non-tenant)**: `instruments` (ISIN, ticker, MIC, asset_class, listing_country, exposure_region, currency, provider_symbol_map), `market_quotes` (instrument_id, price, currency, as_of, source), `fx_rates` (base_currency, quote_currency, rate, rate_date, source), `sync_jobs` (provider, status, fetched_count, failed_count, error_summary, started_at, finished_at), `invite_codes`, `admin_audit_logs`.
  - **Tenant Tables (RLS-protected on `user_id`)**: `users` (profile, base_currency, role, tier, status), `accounts` (name, broker_type, currency), `transactions` (account_id, instrument_id, type, executed_at, quantity, unit_price, currency, fx_rate_to_base, fee, split_ratio, import_hash, notes), `user_instrument_overrides`, `tags`, `instrument_tags`.
  - **Numeric Precision**: All quantities stored as `NUMERIC(20, 10)`, unit prices & FX rates as `NUMERIC(20, 8)`, monetary fees/totals as `NUMERIC(20, 4)`. All financial arithmetic performed using arbitrary-precision decimal libraries (e.g., `decimal.js` / `big.js` or PostgreSQL `NUMERIC`), never IEEE-754 floating-point math.
- **Performance & Reliability**:
  - Portfolio dashboard valuation and aggregation query: `< 500ms` p95 for a tenant with up to `5,000` transactions.
  - CSV import dry-run & commit: `< 5s` for `2,000` rows.
  - Market sync worker implements bounded concurrency, per-provider timeouts (`<= 10s`), and exponential backoff on HTTP `429`/`5xx`.
- **Security**:
  - PostgreSQL RLS enabled and `FORCE ROW LEVEL SECURITY` applied to all tenant tables.
  - Strict input validation (Zod or equivalent) on all API endpoints and CSV parsers; CSV formula injection sanitization (`=`, `+`, `-`, `@` prefix escaping on export).
  - HTTP security headers (CSP, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `SameSite` HttpOnly session cookies).
  - Zero external API keys or DB service-role credentials exposed to browser bundles.
- **Observability (Logs / Metrics / Traces)**:
  - Structured JSON logging with correlation IDs and automated redaction of passwords, tokens, and PII.
  - Market sync health metrics surfaced in Admin Console (`last_sync_at`, `stale_instrument_count`, `provider_error_rate`).

---

## 7. Open Questions

None (all blocking product and architectural decisions resolved by stakeholder on 2026-12-11):

| # | Topic | Locked Stakeholder Decision |
| :--- | :--- | :--- |
| 1 | **Application Stack** | **Next.js App Router (TypeScript fullstack)** |
| 2 | **Database, ORM & Auth** | **Neon PostgreSQL (RLS) + Drizzle ORM + Better Auth** (vendor-neutral, full SQL/RLS control, `$0` free tier) |
| 3 | **Hosting & Price-Sync Scheduler** | **Vercel (Web + API) + Vercel Cron / GitHub Actions** scheduled sync (`$0` MVP tier) |
| 4 | **MVP Auth Scope** | **Email + Password + Invite-Only gate** in MVP (Google OAuth & TOTP 2FA deferred to Phase 1.5) |
| 5 | **Broker CSV/XLSX Presets** | **Universal CSV + Interactive Column Mapper + built-in XTB (`.csv`/`.xlsx`) & mBank presets** in MVP |
| 6 | **Admin Role Scope** | **Defer time-limited user-consented impersonation to Phase 2** (MVP Admin strictly handles Global Dictionary, Data Health, Access/Invites, and immutable `admin_audit_logs`) |
