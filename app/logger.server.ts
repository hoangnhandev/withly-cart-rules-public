/**
 * Safe runtime logger utility with automatic masking of sensitive keys and canary tokens (Red-Team R1).
 * Sanitizes strings, objects, and error stacks before emitting to stdout/stderr.
 */

const SENSITIVE_KEY_PATTERN = /token|secret|authorization|password|passwd|hmac|credential|api[-_]?key|canary/i;
const CANARY_OR_TOKEN_PATTERN = /(shpat_[a-zA-Z0-9_]+|shpca_[a-zA-Z0-9_]+|CANARY_[a-zA-Z0-9_]+|Bearer\s+[a-zA-Z0-9._-]+)/gi;

export function redactString(str: string): string {
  return str.replace(CANARY_OR_TOKEN_PATTERN, (match) => {
    if (match.toLowerCase().startsWith("bearer ")) {
      return "Bearer [REDACTED]";
    }
    const prefix = match.slice(0, 7);
    return `${prefix}***`;
  });
}

export function sanitizeValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return redactString(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (value instanceof Error) {
    return {
      name: redactString(value.name),
      message: redactString(value.message),
      stack: value.stack ? redactString(value.stack) : undefined,
    };
  }

  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }

  if (typeof value === "object") {
    const sanitizedObj: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitizedObj[key] = "[REDACTED]";
      } else {
        sanitizedObj[key] = sanitizeValue(val);
      }
    }
    return sanitizedObj;
  }

  return value;
}

export const safeLogger = {
  info(message: string, context?: unknown) {
    const safeMsg = redactString(message);
    if (context !== undefined) {
      console.log(safeMsg, sanitizeValue(context));
    } else {
      console.log(safeMsg);
    }
  },
  warn(message: string, context?: unknown) {
    const safeMsg = redactString(message);
    if (context !== undefined) {
      console.warn(safeMsg, sanitizeValue(context));
    } else {
      console.warn(safeMsg);
    }
  },
  error(message: string, context?: unknown) {
    const safeMsg = redactString(message);
    if (context !== undefined) {
      console.error(safeMsg, sanitizeValue(context));
    } else {
      console.error(safeMsg);
    }
  },
};

export default safeLogger;
