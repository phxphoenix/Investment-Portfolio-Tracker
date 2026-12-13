import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { withTenantTransaction } from "@/db/client";
import { HoldingsExplorerView } from "@/features/holdings/components";
import type {
  AccountDto,
  HoldingsSummaryResponseDto,
} from "@/features/ledger/contracts";
import {
  getHoldings,
  listAccounts,
} from "@/features/ledger/server/repository";
import type { TagDto } from "@/features/taxonomy/contracts";
import { listUserTags } from "@/features/taxonomy/server/repository";
import { getOptionalSession } from "@/lib/auth-guards";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Holdings Explorer",
};

function createEmptyHoldingsSummary(
  baseCurrency: string
): HoldingsSummaryResponseDto {
  return {
    baseCurrency,
    accountId: "all",
    status: "open",
    totalMarketValueBase: "0.0000",
    totalCostBasisBase: "0.0000",
    totalUnrealizedPnlBase: "0.0000",
    totalUnrealizedPriceReturnBase: "0.0000",
    totalUnrealizedFxImpactBase: "0.0000",
    totalRealizedPnlBase: "0.0000",
    totalNetDividendsBase: "0.0000",
    hasStaleData: false,
    staleCount: 0,
    items: [],
  };
}

export default async function HoldingsPage() {
  const session = await getOptionalSession().catch(() => null);
  if (!session) {
    redirect("/login");
  }

  let initialHoldings = createEmptyHoldingsSummary(session.user.baseCurrency);
  let accounts: AccountDto[] = [];
  let tags: TagDto[] = [];
  let initialError: string | null = null;

  try {
    const [holdingsData, accountsData, tagsData] = await Promise.all([
      getHoldings(session.user.id, { accountId: "all", status: "open" }),
      listAccounts(session.user.id),
      withTenantTransaction(session.user.id, (db) =>
        listUserTags(db, session.user.id)
      ),
    ]);
    initialHoldings = holdingsData;
    accounts = accountsData;
    tags = tagsData;
  } catch {
    initialError = "Failed to recompute portfolio holdings. Try reloading.";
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
      <HoldingsExplorerView
        initialHoldings={initialHoldings}
        accounts={accounts}
        tags={tags}
        initialError={initialError}
      />
    </AppShell>
  );
}
