import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { withTenantTransaction } from "@/db/client";
import { PortfolioDashboardView } from "@/features/analytics/components";
import type { AnalyticsSummaryDto } from "@/features/analytics/contracts";
import { getAnalyticsSummary } from "@/features/analytics/server/service";
import type { AccountDto } from "@/features/ledger/contracts";
import { listAccounts } from "@/features/ledger/server/repository";
import type { TagDto } from "@/features/taxonomy/contracts";
import { listUserTags } from "@/features/taxonomy/server/repository";
import { getOptionalSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Portfolio Overview",
};

function createEmptyAnalyticsSummary(baseCurrency: string): AnalyticsSummaryDto {
  return {
    baseCurrency,
    filters: { accountId: "all" },
    kpis: {
      totalMarketValueBase: "0.0000",
      totalCostBasisBase: "0.0000",
      totalUnrealizedPnlBase: "0.0000",
      totalUnrealizedPnlPct: null,
      totalUnrealizedPriceReturnBase: "0.0000",
      totalUnrealizedPriceReturnPct: null,
      totalUnrealizedFxImpactBase: "0.0000",
      totalUnrealizedFxImpactPct: null,
      totalRealizedPnlBase: "0.0000",
      totalRealizedPnlPct: null,
      totalNetDividendsBase: "0.0000",
      openPositionsCount: 0,
      closedPositionsCount: 0,
    },
    allocations: {
      assetClass: [],
      mic: [],
      exposureRegion: [],
      currency: [],
      account: [],
    },
    stale: {
      hasStaleData: false,
      staleCount: 0,
      oldestQuoteAt: null,
      items: [],
    },
    topHoldings: [],
    availableFilters: {
      exposureRegions: [],
      currencies: [],
    },
  };
}

export default async function DashboardPage() {
  const session = await getOptionalSession().catch(() => null);
  if (!session) {
    redirect("/login");
  }

  let initialSummary = createEmptyAnalyticsSummary(session.user.baseCurrency);
  let accounts: AccountDto[] = [];
  let tags: TagDto[] = [];
  let initialError: string | null = null;

  try {
    const [summaryData, accountsData, tagsData] = await Promise.all([
      getAnalyticsSummary(session.user.id, { accountId: "all" }),
      listAccounts(session.user.id),
      withTenantTransaction(session.user.id, (db) =>
        listUserTags(db, session.user.id)
      ),
    ]);
    initialSummary = summaryData;
    accounts = accountsData;
    tags = tagsData;
  } catch {
    initialError =
      "Could not load portfolio summary from Neon PostgreSQL. Your ledger data is safe.";
  }

  return (
    <AppShell
      user={{
        id: session.user.id,
        name: session.user.name,
        email: session.user.email,
        role: session.user.role,
        baseCurrency: session.user.baseCurrency,
      }}
    >
      <PortfolioDashboardView
        initialSummary={initialSummary}
        accounts={accounts}
        tags={tags}
        initialError={initialError}
      />
    </AppShell>
  );
}
