# ADR-0001: Fullstack Next.js App Router, Neon PostgreSQL, Drizzle ORM, and Better Auth Architecture

- **Status**: Accepted
- **Date**: 2026-12-11
- **Related Spec**: `docs/specs/investment-portfolio-tracker.md`

## Context
The Investment Portfolio Tracker MVP requires a `$0`-viable, production-grade fullstack web architecture capable of strict TypeScript contract sharing across client and server, multi-tenant PostgreSQL Row-Level Security (RLS), transactional financial ledger mutations, centralized scheduled market-data synchronization, and extensible email/password authentication with an invite-only registration gate (while remaining ready for Phase 1.5 Google OAuth and TOTP 2FA).

## Decision
We adopt a **unified Next.js App Router (TypeScript strict) monolith** deployed on Vercel, backed by **Neon PostgreSQL**, **Drizzle ORM (`drizzle-orm/pg-core`)**, and **Better Auth**:

1. **Application Layer (Next.js App Router, TypeScript `strict: true` + `noUncheckedIndexedAccess: true`)**:
   - Organize domain modules as file-disjoint vertical slices under `src/features/<domain>/` (`contracts.ts`, `server/`, `components/`, `hooks/`, `__tests__/`).
   - Keep `src/app/` routes thin; default to Server Components for authenticated reads and push `'use client'` strictly to interactive leaf components.
   - Validate all API payloads and Server Actions via shared Zod contracts and return RFC 9457 (`application/problem+json`) error envelopes from HTTP routes (`400`, `401`, `403`, `404`, `422`, `429`, `500`).
2. **Database & Pooling Topology (Neon PostgreSQL + Drizzle ORM)**:
   - Use two connection URLs with separated database roles:
     - `DIRECT_DATABASE_URL` (`app_migrator`, table owner) exclusively for Drizzle/SQL DDL migrations with `SET lock_timeout = '2s'` and `SET statement_timeout = '30s'`.
     - `DATABASE_URL` (Neon transaction-pooled endpoint using `app_runtime` with `NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`) exclusively for runtime queries inside explicit transaction wrappers (`set_config(..., true)`).
   - Map `drizzle-orm/pg-core` schemas cleanly in `src/db/schema.ts` with explicit safe column projections (never serializing credential hashes or raw ORM rows to RSC/client payloads).
3. **Authentication & Invite-Only Gate (Better Auth)**:
   - Use Better Auth with PostgreSQL Drizzle adapter storing `users`, `sessions`, `auth_accounts`, and `verifications` (keeping `auth_accounts` separate from brokerage `accounts` and Phase 1.5 ready for Google OAuth + TOTP 2FA).
   - Hash passwords using `bcryptjs` (`cost: 12`, zero native C++ build dependency across Windows/Vercel Linux) and issue `HttpOnly`, `SameSite=Lax`, `Secure` (prod) session cookies.
   - Enforce the invite-only registration gate inside Better Auth's server-side `hooks.before` / `databaseHooks.user.create` pipeline (as well as `/api/auth/register`) so direct calls to `/api/auth/sign-up/email` cannot bypass `invite_codes` validation and atomic consumption.
4. **Hosting & Market Sync Scheduling**:
   - Deploy web and API Route Handlers to Vercel (`$0` Hobby/Pro-compatible) and schedule centralized market/FX sync via Vercel Cron (`vercel.json`) and/or GitHub Actions calling `POST /api/cron/market-sync` authenticated by timing-safe `CRON_SECRET` Bearer verification.

## Alternatives Considered
1. **Separate Backend Service (NestJS/Fastify) + React SPA**:
   - *Pros*: Explicit backend boundary.
   - *Cons*: Doubles deployment surface, duplicates DTOs across repos/packages, increases `$0` hosting complexity, and slows vertical-slice delivery without adding MVP value.
2. **Managed Auth/DB-BaaS (Supabase Auth / Clerk + Supabase PostgREST)**:
   - *Pros*: Out-of-the-box Auth UI.
   - *Cons*: Introduces vendor lock-in and external MAU/seat costs, complicates custom transaction-local RLS context helpers and Privacy-by-Design Admin boundaries, and couples data access to third-party JWT claims.
3. **Prisma ORM**:
   - *Pros*: Mature schema DSL.
   - *Cons*: Heavier serverless cold-start bundle, weaker ergonomic fit for explicit PostgreSQL `set_config` transaction-local RLS wrappers and SQL-first `CONCURRENTLY` / `FORCE ROW LEVEL SECURITY` migrations compared to Drizzle ORM.

## Consequences
- **Positive**: End-to-end TypeScript + Zod type safety; zero external auth vendor fees; full SQL control over PostgreSQL RLS and `NUMERIC(20,10)` precision; clean parallel Vertical Slice DAG execution.
- **Trade-offs & Risks**: Serverless connection pooling requires strict discipline around transaction-local `set_config(..., true)` and disabling session-level state; Better Auth's built-in `/api/auth/sign-up/email` must be explicitly guarded by server hooks so invite-only enforcement cannot be sidestepped.
- **Compliance / Guardrails**: Enforce `strict: true` in `tsconfig.json`, startup env validation via `src/lib/env.ts`, security headers in `next.config.ts` (CSP, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`), and zero server secrets in `NEXT_PUBLIC_*`.
