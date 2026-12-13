# ADR-0002: PostgreSQL Fail-Closed Row-Level Security (RLS) and Privacy-by-Design Admin Isolation

- **Status**: Accepted
- **Date**: 2026-12-11
- **Related Spec**: `docs/specs/investment-portfolio-tracker.md`

## Context
The platform stores sensitive personal financial portfolios for multiple users while providing an `ADMIN` role to curate the global instrument dictionary, monitor market sync health, manage user access/tiers, and issue invite codes. Spec requirements `AC-15` and `AC-16` mandate **hard multi-tenant isolation** in PostgreSQL and **zero default visibility** for `ADMIN` users into any tenant's accounts, transactions, holdings, tags, or overrides—enforced independently at both the API layer and the PostgreSQL database layer.

## Decision
We implement a **fail-closed, transaction-scoped RLS architecture** combined with **composite tenant foreign keys** and **non-bypassable Privacy-by-Design Admin boundaries**:

1. **Strict Role Separation (`app_migrator` vs. `app_runtime`)**:
   - `app_migrator`: Owns tables and executes DDL migrations only (`DIRECT_DATABASE_URL`). Never used by Next.js runtime code.
   - `app_runtime`: Created with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`. Used by all application requests via Neon's transaction pooler (`DATABASE_URL`).
2. **Mandatory `ENABLE` + `FORCE ROW LEVEL SECURITY` on All Tenant Portfolio Tables**:
   - Applied to: `accounts`, `transactions`, `user_instrument_overrides`, `user_tags`, `instrument_tags`.
   - Each table has a single `AS RESTRICTIVE FOR ALL TO app_runtime` policy:
     ```sql
     USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
     WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
     ```
   - **Zero Escape Hatches**: Neither `app.system_scope`, nor `app.role = 'ADMIN'`, nor any service override can bypass RLS on these 5 tables. Unset or empty `app.user_id` evaluates to `NULL`, returning `0` rows on `SELECT`/`UPDATE`/`DELETE` and rejecting `INSERT` (`42501`).
   - **Composite Foreign Keys**: `transactions(account_id, user_id) -> accounts(id, user_id)` and `instrument_tags(tag_id, user_id) -> user_tags(id, user_id)` prevent cross-tenant entity linking at the constraint layer.
3. **Transaction-Local Context Wrappers (`src/db/client.ts`)**:
   - All tenant operations execute inside `withTenantTransaction(userId, fn)` which opens `BEGIN`, executes `SELECT set_config('app.user_id', $1, true)` (`SET LOCAL`), runs Drizzle queries, and commits/rolls back—ensuring zero context leakage across Neon transaction-pooled connections.
   - Specialized scoped wrappers (`withAuthTransaction`, `withAdminTransaction`, `withSyncTransaction`) set `set_config('app.system_scope', '<scope>', true)` exclusively for non-portfolio governance/cache tables (`users`, `sessions`, `auth_accounts`, `verifications`, `invite_codes`, `instruments`, `market_quotes`, `fx_rates`, `sync_jobs`, `admin_audit_logs`), leaving `app.user_id` unset so portfolio tables remain completely inaccessible.
4. **Non-PII Active Instrument Discovery for Market Sync**:
   - A `SECURITY DEFINER` function `public.get_distinct_active_instrument_ids()` owned by `app_migrator` (`SET search_path = public, pg_temp`) returns only `TABLE(instrument_id uuid)` (`SELECT DISTINCT instrument_id FROM transactions`), allowing the Market Sync Worker to batch-fetch active tickers without ever accessing `transactions`, `user_id`, quantities, or PII.
5. **Immutable Admin Audit Log**:
   - `admin_audit_logs` enables and forces RLS allowing only `SELECT` and `INSERT` when `app.system_scope IN ('admin_catalog', 'admin_directory')`, with **no** `UPDATE` or `DELETE` policy granted to `app_runtime`.
6. **API Boundary Enforcement**:
   - Tenant routes call `requireSession()` and pass `session.user.id` into `withTenantTransaction`.
   - Admin routes (`/api/admin/*`) call `requireAdmin()`, write an `admin_audit_logs` entry on every mutation, and never expose routes returning tenant portfolio data (`403 Forbidden` if `ADMIN` requests another tenant's portfolio resource).

## Alternatives Considered
1. **Application-Layer `WHERE user_id = ?` Filtering Only**:
   - *Pros*: Simpler query setup without transaction wrappers.
   - *Cons*: A single forgotten `WHERE` clause or join leaks multi-tenant financial records and fails `AC-15` / `AC-16` database-level isolation guarantees.
2. **Permissive `ADMIN` RLS Policy with Application-Only Block**:
   - *Pros*: Easier future support tooling.
   - *Cons*: Violates Privacy-by-Design defense-in-depth; if an admin route has a bug, DB RLS would permit reading user transactions.
3. **Session-Level `SET app.user_id = ...`**:
   - *Pros*: Works without wrapping single queries in transactions.
   - *Cons*: Unsafe under PgBouncer / Neon transaction pooling (`pool_mode = transaction`), where pooled backend connections bleed tenant state across requests.

## Consequences
- **Positive**: Mathematically fail-closed tenant isolation; guaranteed pool-reuse safety; true zero-access Privacy-by-Design Admin even under SQL-level inspection with `app_runtime`; immutable admin audit trail.
- **Trade-offs & Risks**: Every tenant DB operation must run inside `withTenantTransaction` (adding one lightweight `BEGIN`/`set_config`/`COMMIT` round-trip); admin and Better Auth flows must explicitly use `withAuthTransaction` / `withAdminTransaction` for `users`/`invite_codes`.
- **Compliance / Guardrails**: Integration tests MUST execute as `app_runtime` (`NOBYPASSRLS`) against real PostgreSQL—verifying cross-tenant read/write rejection, unset-context fail-closed behavior, `max: 1` pool reuse isolation, and `ADMIN` `403` / zero-row denial.
