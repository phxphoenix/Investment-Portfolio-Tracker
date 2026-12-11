import { LedgerDecimal, toDecimal } from "@/features/ledger/server/decimal-math";

const STRICT_ISO_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/;

const DOT_OR_SLASH_DATE_PATTERN =
  /^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Normalizes ISO-8601, `YYYY-MM-DD HH:mm:ss`, `DD.MM.YYYY`, `DD/MM/YYYY`, or JS `Date`
 * into canonical UTC ISO-8601 millisecond format (`toISOString()`).
 * Rejects rollover dates such as `2026-11-31` or `2026-02-30`.
 */
export function normalizeDateInput(raw: unknown): string | null {
  if (raw instanceof Date) {
    if (Number.isNaN(raw.getTime())) return null;
    return raw.toISOString();
  }

  if (typeof raw !== "string") {
    return null;
  }

  const trimmed = raw.trim();
  if (!trimmed) return null;

  const isoMatch = STRICT_ISO_PATTERN.exec(trimmed);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    const hour = isoMatch[4] !== undefined ? Number(isoMatch[4]) : 0;
    const minute = isoMatch[5] !== undefined ? Number(isoMatch[5]) : 0;
    const second = isoMatch[6] !== undefined ? Number(isoMatch[6]) : 0;

    if (!isValidCalendarDate(year, month, day)) return null;
    if (hour > 23 || minute > 59 || second > 59) return null;

    // Normalize space separator to T and default missing offset to UTC Z
    let candidate = trimmed;
    if (candidate.length === 10) {
      candidate = `${candidate}T00:00:00.000Z`;
    } else {
      candidate = candidate.replace(" ", "T");
      if (!/(Z|[+-]\d{2}:?\d{2})$/.test(candidate)) {
        candidate = `${candidate}Z`;
      }
    }

    const parsed = new Date(candidate);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  const dmyMatch = DOT_OR_SLASH_DATE_PATTERN.exec(trimmed);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    const year = Number(dmyMatch[3]);
    const hour = dmyMatch[4] !== undefined ? Number(dmyMatch[4]) : 0;
    const minute = dmyMatch[5] !== undefined ? Number(dmyMatch[5]) : 0;
    const second = dmyMatch[6] !== undefined ? Number(dmyMatch[6]) : 0;

    if (!isValidCalendarDate(year, month, day)) return null;
    if (hour > 23 || minute > 59 || second > 59) return null;

    const dt = new Date(Date.UTC(year, month - 1, day, hour, minute, second, 0));
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }

  return null;
}

/**
 * Normalizes Polish/European (`1 234,56`, `1.234,56`) and Anglo (`1,234.56`, `1234.56`)
 * decimal representations into canonical ASCII decimal strings (`-?\d+(\.\d+)?`).
 */
export function normalizeDecimalInput(
  raw: unknown,
  opts?: { locale?: "pl" | "auto" }
): string | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    try {
      const dec = toDecimal(raw);
      return dec.toString();
    } catch {
      return null;
    }
  }

  if (typeof raw !== "string") return null;

  const locale = opts?.locale ?? "auto";
  // Strip outer whitespace and Unicode grouping spaces (space, NBSP, narrow NBSP, thin space)
  let s = raw.trim().replace(/[\s\u00A0\u202F\u2009]+/g, "");
  if (!s) return null;

  // Reject scientific notation or letters/symbols immediately
  if (!/^[+-]?[\d.,]+$/.test(s)) {
    return null;
  }

  let sign = "";
  if (s.startsWith("+")) {
    s = s.slice(1);
  } else if (s.startsWith("-")) {
    sign = "-";
    s = s.slice(1);
  }

  if (!s || !/\d/.test(s)) return null;

  const commaCount = (s.match(/,/g) ?? []).length;
  const dotCount = (s.match(/\./g) ?? []).length;

  let normalized = s;

  if (commaCount > 0 && dotCount > 0) {
    // Whichever separator appears last is the decimal point; earlier ones are thousands separators
    const lastComma = s.lastIndexOf(",");
    const lastDot = s.lastIndexOf(".");
    if (lastComma > lastDot) {
      normalized = s.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = s.replace(/,/g, "");
    }
  } else if (commaCount > 0) {
    if (commaCount > 1) {
      // Multiple commas can only be thousands grouping (e.g. 1,234,567)
      normalized = s.replace(/,/g, "");
    } else if (locale === "pl") {
      // Polish decimal separator
      normalized = s.replace(",", ".");
    } else {
      // Single comma in auto mode: treat comma as decimal separator (covers XTB/EU/PL)
      normalized = s.replace(",", ".");
    }
  } else if (dotCount > 1) {
    // Multiple dots can only be European thousands separators (e.g. 1.234.567)
    normalized = s.replace(/\./g, "");
  }

  if (!/^\d+(\.\d+)?$/.test(normalized)) {
    return null;
  }

  try {
    const dec = new LedgerDecimal(`${sign}${normalized}`);
    if (!dec.isFinite()) return null;
    if (dec.isZero()) return "0";
    // Preserve original fractional precision without trailing sign on zero
    return `${sign}${normalized}`;
  } catch {
    return null;
  }
}
