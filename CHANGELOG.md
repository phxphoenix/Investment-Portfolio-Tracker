# Changelog

All notable changes to **Investment Portfolio Tracker** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.0] - 2026-12-12

Initial MVP release (`S1`–`S9`, `AC-01`–`AC-17`) engineered through the [`sdlc-skills-forge`](https://github.com/phxphoenix/sdlc-skills-forge) multi-agent SDLC pipeline.

### Added
- **Foundation, PostgreSQL RLS & Invite-Only Auth (`S1`, `AC-01`–`AC-02`)**:
  - Next.js 16 App Router fullstack foundation with TypeScript, Drizzle ORM, and dual PostgreSQL role separation (`app_runtime` with `NOBYPASSRLS` + `app_migrator` for DDL migrations/seeding; `FORCE ROW LEVEL SECURITY` on all tenant portfolio tables via `withTenantTransaction`).
  - Invite-only registration and Better Auth session management, including password rotation, active session revocation (`revoke_user_sessions` RPC), and account suspension enforcement.
  - Precision Dark Terminal design system (`docs/design/DESIGN.md`) with semantic CSS custom properties (`[data-theme="dark"]` default + `[data-theme="light"]` parity), `<MonetaryValue />` Privacy Mode DOM masking, and `tabular-nums` typography.
- **Decimal.js Transaction Ledger & FIFO/Lot Replay (`S2`, `AC-03`–`AC-05`)**:
  - Canonical decimal arithmetic (`decimal.js`, precision 28, `ROUND_HALF_UP`) across quantities, unit prices, FX rates, fees, stock splits, and cost-basis lots.
  - Multi-account ledger APIs (`BUY`, `SELL`, `DIVIDEND`, `FEE`, `SPLIT`, `CASH_DEPOSIT`, `CASH_WITHDRAWAL`) with deterministic oversell and split validation guards.
- **Market Data & NBP FX Sync (`S3`, `AC-06`–`AC-07`)**:
  - Yahoo Finance, cryptocurrency, and National Bank of Poland (NBP) FX rate adapters coordinated by a centralized sync orchestrator.
  - Protected daily cron endpoint (`/api/cron/market-sync` via `CRON_SECRET`) and live quote/FX status endpoints.
- **Instrument Taxonomy & Custom Tags (`S4`, `AC-08`–`AC-09`)**:
  - Per-user instrument classification overrides (`user_instrument_overrides`), custom user tags (`user_tags`, `instrument_tags`), and `/instruments` management UI.
- **Portfolio Analytics Dashboard & Holdings Explorer (`S5`, `AC-10`–`AC-11`)**:
  - Overview dashboard with total net worth, Price vs FX P&L decomposition, colorblind-safe allocation charts, benchmark/time-range comparisons, and holdings explorer.
- **Transaction Ledger UI & NBP FX-Prefilled Drawer (`S6`, `AC-04`, `AC-10`)**:
  - Filterable transaction ledger table and slide-over entry drawer with automatic NBP historical FX rate prefilling.
- **Zero-CVE Streaming `.xlsx`/`.csv` Import & Formula-Safe Export (`S7`, `AC-12`–`AC-13`)**:
  - XTB, mBank, and Universal CSV/XLSX import wizard with SHA-256 row deduplication, preview/commit flow, and CSV formula-injection neutralization on export.
  - Custom fail-closed streaming zlib `.xlsx` reader enforcing `MAX_IMPORT_COLUMNS=256` and prototype-safe cell objects (`Object.create(null)`) with zero third-party `.xlsx` parser CVEs.
- **Privacy-by-Design Admin Console (`S8`, `AC-14`–`AC-15`)**:
  - Dedicated `/admin` console for invite management, user lifecycle controls, instrument catalog administration, data-health sync triggers, and immutable audit logs—with zero access to tenant portfolio data in both API guards and PostgreSQL RLS policies.
- **Multi-Viewport E2E, Visual Parity & WCAG 2.1 AA Verification (`S9`, `AC-16`–`AC-17`)**:
  - Playwright E2E and `@axe-core/playwright` WCAG 2.1 AA test suite across `1440x900` desktop, `768x1024` tablet, and `390x844` mobile viewports in both Dark and Light themes (`51` passing checks).

### Security
- Enforced `FORCE ROW LEVEL SECURITY` with `app_runtime` (`NOSUPERUSER NOBYPASSRLS`) and transaction-scoped `SET LOCAL app.user_id` isolation (`24` passing PostgreSQL RLS & migration tests).
- Eliminated `exceljs` supply-chain CVE exposure via a fail-closed streaming `.xlsx` reader hardened against sparse-column DoS (`MAX_IMPORT_COLUMNS=256`) and prototype pollution (`0` production high/critical CVEs).
- Hardened `/admin` SSR session guard, session revocation on user suspension, and RFC 9457 `application/problem+json` error mapping (`400` on malformed JSON).
