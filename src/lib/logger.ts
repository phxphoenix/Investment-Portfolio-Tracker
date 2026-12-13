const SENSITIVE_KEY_PATTERN =
  /password|secret|token|cookie|authorization|invite|dsn|database_url|email/i;

const URL_CREDENTIALS_PATTERN =
  /\b(postgres(?:ql)?|https?):\/\/[^:\s/@]+:[^@\s/]+@/gi;

export type LogLevel = "debug" | "info" | "warn" | "error";

export interface LogRecord {
  timestamp: string;
  level: LogLevel;
  event: string;
  correlationId?: string;
  route?: string;
  actorRole?: string;
  durationMs?: number;
  [key: string]: unknown;
}

export function redactString(value: string): string {
  return value.replace(URL_CREDENTIALS_PATTERN, "$1://[REDACTED]@");
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (depth > 6) return "[MAX_DEPTH]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactString(value);
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, depth + 1));
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactString(value.message),
    };
  }
  const output: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      output[key] = "[REDACTED]";
    } else {
      output[key] = redactValue(val, depth + 1);
    }
  }
  return output;
}

function emit(level: LogLevel, event: string, meta?: Record<string, unknown>) {
  const entry: LogRecord = {
    timestamp: new Date().toISOString(),
    level,
    event,
    ...(meta ? (redactValue(meta) as Record<string, unknown>) : {}),
  };
  const line = JSON.stringify(entry);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export const logger = {
  debug(event: string, meta?: Record<string, unknown>) {
    if (process.env.NODE_ENV !== "production") {
      emit("debug", event, meta);
    }
  },
  info(event: string, meta?: Record<string, unknown>) {
    emit("info", event, meta);
  },
  warn(event: string, meta?: Record<string, unknown>) {
    emit("warn", event, meta);
  },
  error(event: string, meta?: Record<string, unknown>) {
    emit("error", event, meta);
  },
};
