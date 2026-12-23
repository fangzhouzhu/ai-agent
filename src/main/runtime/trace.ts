import { randomUUID } from "node:crypto";
import type { AppError } from "./errors";
import { writeAppLog } from "./logger";
import { sanitizeDiagnosticValue } from "./diagnostics";

export type AgentTraceEvent =
  | { type: "request_end"; traceId: string; outcome: "done" | "aborted" | "failed"; at: number }
  | { type: "model_start"; traceId: string; model: string; messages: number; at: number }
  | { type: "model_end"; traceId: string; model: string; durationMs: number; at: number }
  | {
      type: "route_decision";
      traceId: string;
      route: string;
      routeMs: number;
      forcedAgent: boolean;
      at: number;
    }
  | { type: "first_token"; traceId: string; model: string; latencyMs: number; at: number }
  | { type: "tool_start"; traceId: string; tool: string; args: unknown; at: number }
  | {
      type: "tool_end";
      traceId: string;
      tool: string;
      durationMs: number;
      resultPreview: string;
      at: number;
    }
  | { type: "error"; traceId: string; error: AppError; at: number };

const traces = new Map<string, AgentTraceEvent[]>();
const MAX_TRACES = 100;
const MAX_EVENTS_PER_TRACE = 200;

function trimTraces(): void {
  while (traces.size > MAX_TRACES) {
    const firstKey = traces.keys().next().value;
    if (firstKey) traces.delete(firstKey);
  }
}

export function createTraceId(): string {
  const traceId = randomUUID();
  traces.set(traceId, []);

  trimTraces();

  return traceId;
}

export function recordTrace(event: AgentTraceEvent): void {
  const events = traces.get(event.traceId) ?? [];
  const sanitized = sanitizeDiagnosticValue(event) as AgentTraceEvent;
  events.push(sanitized);
  if (events.length > MAX_EVENTS_PER_TRACE) events.splice(0, events.length - MAX_EVENTS_PER_TRACE);
  traces.set(event.traceId, events);
  trimTraces();
  writeAppLog("info", "trace", `Recorded trace event: ${event.type}`, sanitized);
}

export function getTrace(traceId: string): AgentTraceEvent[] {
  return JSON.parse(JSON.stringify(traces.get(traceId) ?? [])) as AgentTraceEvent[];
}

export function listTraces(): Array<{
  traceId: string;
  startedAt: number;
  updatedAt: number;
  eventCount: number;
  lastEventType: AgentTraceEvent["type"];
}> {
  return Array.from(traces.entries())
    .map(([traceId, events]) => {
      const first = events[0];
      const last = events[events.length - 1] ?? first;
      return {
        traceId,
        startedAt: first?.at ?? 0,
        updatedAt: last?.at ?? 0,
        eventCount: events.length,
        lastEventType: last?.type ?? "error",
      };
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function previewTraceValue(value: unknown, maxLength = 500): string {
  const text =
    typeof value === "string"
      ? String(sanitizeDiagnosticValue(value))
      : JSON.stringify(sanitizeDiagnosticValue(value), null, 2) || String(value);
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}
