import {
  type AnalyticsSummaryDto,
  AnalyticsSummaryQuerySchema,
} from "@/features/analytics/contracts";
import { aggregatePortfolioAnalytics } from "@/features/analytics/server/aggregator";
import {
  getHoldings,
  type RepositoryOptions,
} from "@/features/ledger/server/repository";

export async function getAnalyticsSummary(
  userId: string,
  rawQuery: unknown,
  options?: RepositoryOptions
): Promise<AnalyticsSummaryDto> {
  const query = AnalyticsSummaryQuerySchema.parse(rawQuery);
  const holdingsSummary = await getHoldings(
    userId,
    {
      accountId: query.accountId,
      status: "all",
      assetClass: query.assetClass,
      mic: query.mic,
      exposureRegion: query.exposureRegion,
      currency: query.currency,
      tagId: query.tagId,
    },
    options
  );

  return aggregatePortfolioAnalytics(holdingsSummary, query);
}
