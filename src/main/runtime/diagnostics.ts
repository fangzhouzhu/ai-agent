const REDACTED = "[REDACTED]";
const MAX_STRING_LENGTH = 4000;
const MAX_ITEMS = 100;
const MAX_DEPTH = 8;
const MAX_NODES = 2000;
const PRIVATE_FIELD = /^(?:api[-_]?key|authorization|proxy[-_]?authorization|password|passwd|secret|client[-_]?secret|(?:access|refresh|id)[-_]?token|token|cookie|set[-_]?cookie|content|prompt|body|text|systemPrompt)$/i;

export function redactDiagnosticText(text: string): string {
  return text
    .replace(/\b(Bearer|Basic)\s+[a-z0-9._~+/=-]+/gi, "$1 [REDACTED]")
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, "$1[REDACTED]@")
    .replace(/([?&](?:api[-_]?key|token|access[-_]?token|refresh[-_]?token|secret|password)=)[^&#\s]*/gi, "$1[REDACTED]")
    .replace(/((?:["']?)(?:api[-_]?key|password|secret|access[-_]?token|refresh[-_]?token)(?:["']?)\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s,;}&#]+)/gi, "$1[REDACTED]");
}

// Diagnostics must never retain a reference to mutable application data.
// Bound traversal and avoid invoking getters while creating a JSON-safe copy.
export function sanitizeDiagnosticValue(value: unknown): unknown {
  const seen = new WeakSet<object>();
  let nodes = 0;
  function visit(item: unknown, depth: number): unknown {
    if (++nodes > MAX_NODES) return "[TRUNCATED]";
    if (typeof item === "string") {
      const clean = redactDiagnosticText(item);
      return clean.length > MAX_STRING_LENGTH ? `${clean.slice(0, MAX_STRING_LENGTH)}…[TRUNCATED]` : clean;
    }
    if (item === null || typeof item === "boolean" || typeof item === "number") return item;
    if (typeof item === "bigint") return String(item);
    if (typeof item !== "object") return String(item);
    if (depth >= MAX_DEPTH) return "[MAX_DEPTH]";
    if (seen.has(item)) return "[CIRCULAR]";
    seen.add(item);
    if (Array.isArray(item)) {
      const result: unknown[] = [];
      for (let i = 0; i < Math.min(item.length, MAX_ITEMS); i++) {
        const descriptor = Object.getOwnPropertyDescriptor(item, String(i));
        result.push(descriptor && "value" in descriptor ? visit(descriptor.value, depth + 1) : "[ACCESSOR]");
      }
      if (item.length > MAX_ITEMS) result.push("[TRUNCATED]");
      return result;
    }
    const result: Record<string, unknown> = Object.create(null);
    const keys = Object.getOwnPropertyNames(item);
    for (const key of keys.slice(0, MAX_ITEMS)) {
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      result[key] = PRIVATE_FIELD.test(key) ? REDACTED
        : descriptor && "value" in descriptor ? visit(descriptor.value, depth + 1) : "[ACCESSOR]";
    }
    if (keys.length > MAX_ITEMS) result.__truncated = true;
    return result;
  }
  try {
    return visit(value, 0);
  } catch {
    return "[UNAVAILABLE]";
  }
}
