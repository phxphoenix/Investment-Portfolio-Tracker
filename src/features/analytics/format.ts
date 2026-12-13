import type { AllocationDimension } from "@/features/analytics/contracts";
import type { AssetClass, MarketMic } from "@/lib/contracts/common";

export const ASSET_CLASS_LABELS: Record<AssetClass, string> = {
  ETF: "ETF",
  STOCK: "Stocks",
  CRYPTO: "Crypto",
  BOND: "Bonds",
  COMMODITY: "Commodities",
  CASH: "Cash",
};

export const MIC_LABELS: Record<MarketMic, string> = {
  XWAR: "XWAR (GPW)",
  XETR: "XETR (Xetra)",
  XLON: "XLON (LSE)",
  XNYS: "XNYS (NYSE)",
  XNAS: "XNAS (NASDAQ)",
  CRYPTO: "CRYPTO",
};

export const ALLOCATION_DIMENSION_LABELS: Record<AllocationDimension, string> = {
  assetClass: "Asset Class",
  mic: "Exchange",
  exposureRegion: "Exposure",
  currency: "Currency",
  account: "Broker",
};

export function formatMoneyAmount(
  decimalStr: string,
  options?: { signed?: boolean; decimals?: number }
): string {
  const decimals = options?.decimals ?? 2;
  const num = Number(decimalStr);
  if (!Number.isFinite(num)) return "0.00";

  const abs = Math.abs(num);
  const fixed = abs.toFixed(decimals);
  const [intPart = "0", fracPart] = fixed.split(".");
  const spacedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  const core = fracPart !== undefined ? `${spacedInt}.${fracPart}` : spacedInt;

  if (num < 0) return `-${core}`;
  if (options?.signed && num > 0) return `+${core}`;
  return core;
}

export function formatPercent(
  decimalStr: string | null | undefined,
  options?: { signed?: boolean; decimals?: number }
): string {
  if (decimalStr === null || decimalStr === undefined) return "0.00%";
  const decimals = options?.decimals ?? 2;
  const num = Number(decimalStr);
  if (!Number.isFinite(num)) return "0.00%";
  const abs = Math.abs(num).toFixed(decimals);
  if (num < 0) return `-${abs}%`;
  if (options?.signed && num > 0) return `+${abs}%`;
  return `${abs}%`;
}

export function getDeltaDirection(
  decimalStr: string | null | undefined
): "up" | "down" | "flat" {
  if (decimalStr === null || decimalStr === undefined) return "flat";
  const num = Number(decimalStr);
  if (!Number.isFinite(num) || num === 0) return "flat";
  return num > 0 ? "up" : "down";
}

export function formatQuantityDisplay(qtyStr: string): string {
  if (!qtyStr.includes(".")) return qtyStr;
  const trimmed = qtyStr.replace(/0+$/, "").replace(/\.$/, "");
  if (!trimmed.includes(".")) return `${trimmed}.00`;
  const [, frac = ""] = trimmed.split(".");
  if (frac.length < 2) return `${trimmed}0`;
  return trimmed;
}

export function formatStaleTimestamp(iso: string | null): string {
  if (!iso) return "No cached timestamp";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
