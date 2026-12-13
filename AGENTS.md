# Investment Portfolio Tracker — Engineering Conventions

## 1. Canonical Commands
- **Typecheck**: `npm run typecheck` (`tsc --noEmit`)
- **Lint**: `npm run lint` (`eslint .`)
- **Unit & Component Tests**: `npm run test` (`vitest run --project unit`)
- **PostgreSQL RLS & Migration Tests**: `npm run test:db` (`vitest run --project db`)
- **Playwright E2E & WCAG 2.1 AA Tests**: `npm run test:e2e` (`playwright test`)
- **Database Migrations & Seed**: `npm run db:migrate` / `npm run db:seed`
- **Production Build**: `npm run build` (`next build`)

## 2. Database & Row-Level Security (RLS) Rules
- Runtime traffic MUST connect via `DATABASE_URL` (`app_runtime`, `NOSUPERUSER NOBYPASSRLS`) — never `DIRECT_DATABASE_URL` (`app_migrator`).
- **Every** query or mutation touching tenant portfolio tables (`accounts`, `transactions`, `user_instrument_overrides`, `user_tags`, `instrument_tags`) MUST execute inside `withTenantTransaction(userId, fn)` (`src/db/rls.ts`), which issues `BEGIN` + `SELECT set_config('app.user_id', $1, true)` (`SET LOCAL`) inside an explicit transaction.
- Identity/governance/market-sync paths MUST use `withAuthTransaction`, `withAdminTransaction(scope, fn)`, or `withSyncTransaction(fn)` — never set `app.user_id` on behalf of another user.
- **Privacy-by-Design Admin**: `ADMIN` has zero access to tenant portfolio tables in both API guards and PostgreSQL RLS policies.

## 3. Financial Math & Input Validation Rules
- Use `decimal.js` (`Decimal.clone({ precision: 28, rounding: Decimal.ROUND_HALF_UP })`) for all quantities, unit prices, FX rates, cost basis, splits, and P&L calculations. Never perform financial arithmetic with IEEE-754 `number` floats.
- Store and transfer numeric financial amounts as canonical decimal strings (`NUMERIC(20,10)`, `NUMERIC(20,8)`, `NUMERIC(20,4)`).
- Validate every Route Handler and Server Action input on the server with Zod schemas (`src/lib/contracts/common.ts` & `src/features/<domain>/contracts.ts`) and return RFC 9457 `application/problem+json` errors (`src/lib/api-error.ts`).

## 4. Design System & UI Rules (`docs/design/DESIGN.md`)
- Consume semantic CSS custom properties from `src/styles/tokens.css` and Tailwind v4 `@theme inline` (`src/app/globals.css`) — never hardcode raw hex/slate/blue values in feature views.
- Support both `[data-theme="dark"]` (default) and `[data-theme="light"]`.
- Wrap all monetary figures in `<MonetaryValue />` (`src/components/ui/MonetaryValue.tsx`) so Privacy Mode masks text in the DOM (`***`) while keeping percentages (`%`) and chart ratios legible.
- Enforce `tabular-nums` on every numeric value and pair gain/loss colors with explicit `+`/`-` signs and directional indicators.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
