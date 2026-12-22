import { createHash } from "node:crypto";
import { context, propagation, trace } from "@opentelemetry/api";
import { InMemorySpanExporter, SimpleSpanProcessor, type ReadableSpan } from "@opentelemetry/sdk-trace-base";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startTelemetry, startTelemetryFromEnv } from "../src/telemetry";
import { makeTestApp } from "./harness";
import { mcpWorld } from "./mcp-harness";

/**
 * Traces (docs/spec/server.md § Observability): what a span carries, and that
 * it carries nothing the logging rule keeps out of logs.
 */
const exporter = new InMemorySpanExporter();
let stop: () => Promise<void>;
beforeAll(() => {
  stop = startTelemetry({ serviceName: "test", spanProcessor: new SimpleSpanProcessor(exporter) });
});
afterAll(async () => {
  await stop();
  trace.disable();
  context.disable();
  propagation.disable();
});
beforeEach(() => exporter.reset());

const spans = () => exporter.getFinishedSpans();
const named = (prefix: string) => spans().filter((s) => s.name.startsWith(prefix));
/** Every name and attribute value of every span, as one string to search. */
const everything = () => JSON.stringify(spans().map((s: ReadableSpan) => [s.name, s.attributes]));

const CALLER_TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";
const CALLER_SPAN = "00f067aa0ba902b7";
const traceparent = `00-${CALLER_TRACE}-${CALLER_SPAN}-01`;

/** Avery's agent drafts an Expense whose description is easy to search for. */
async function withDraft() {
  const w = await mcpWorld();
  const drafted = await w.asAvery.call("draft_expenses", {
    items: [{ date: "2026-12-12", amount_cents: 4321, description: "Zebra groceries", payer_party_id: w.t.riverside, paid_by_person_id: w.averyId, category_id: w.utilities.id }],
  });
  return { ...w, entryId: drafted.items[0].entry_id as string };
}

describe("the Snapshot route's span", () => {
  it("is named by route and carries neither the backup token nor the Snapshot's hash", async () => {
    const token = "made-up-backup-token-for-span-test-0123456789";
    const t = makeTestApp({ BACKUP_TOKEN_SHA256: createHash("sha256").update(token).digest("hex") });
    const res = await t.app.request("/backup/snapshot", { headers: { authorization: `Bearer ${token}` } });
    expect(res.status).toBe(200);
    await res.arrayBuffer();
    await t.app.request("/backup/snapshot", { headers: { authorization: "Bearer made-up-wrong-token" } });
    expect(named("GET /backup/snapshot")).toHaveLength(2);
    expect(everything()).not.toContain(token);
    expect(everything()).not.toContain("made-up-wrong-token");
    expect(everything()).not.toContain(res.headers.get("x-snapshot-sha256")!);
  });
});

describe("request spans", () => {
  it("continue the caller's trace, named by route pattern, with the status", async () => {
    const w = await withDraft();
    exporter.reset();
    const res = await w.avery.fetch(`/api/entries/${w.entryId}`, { headers: { traceparent } });
    expect(res.status).toBe(200);
    const [span] = named("GET ");
    expect(span!.name).toBe("GET /api/entries/:id");
    expect(span!.spanContext().traceId).toBe(CALLER_TRACE);
    expect(span!.parentSpanContext?.spanId).toBe(CALLER_SPAN);
    expect(span!.attributes).toMatchObject({ "http.route": "/api/entries/:id", "http.response.status_code": 200 });
    expect(everything()).not.toContain(w.entryId);
  });

  it("start a new trace when there's no caller", async () => {
    const t = makeTestApp();
    await t.app.request("/api/auth/status");
    const [span] = named("GET ");
    expect(span!.spanContext().traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(span!.spanContext().traceId).not.toBe(CALLER_TRACE);
  });

  it("leave out query strings and tokens", async () => {
    const w = await mcpWorld();
    exporter.reset();
    await w.t.app.request("/api/me?secret=qu3ry", { headers: { authorization: `Bearer ${w.averyToken.token}` } });
    expect(everything()).not.toMatch(/qu3ry/);
    expect(everything()).not.toContain(w.averyToken.token);
  });

  it("skip /healthz, which Docker calls every 30 seconds", async () => {
    const t = makeTestApp();
    await t.app.request("/healthz");
    expect(spans()).toEqual([]);
  });

  it("put the trace id on the request's log line", async () => {
    const t = makeTestApp();
    await t.app.request("/healthz", { headers: { traceparent } }); // not traced: no id
    await t.app.request("/api/auth/status", { headers: { traceparent } });
    expect(t.logs).toEqual([
      expect.stringMatching(/^GET \/healthz 200 \d+ms$/),
      expect.stringMatching(new RegExp(`^GET /api/auth/status 200 \\d+ms trace=${CALLER_TRACE}$`)),
    ]);
  });
});

describe("SQLite spans", () => {
  it("time each statement inside the request, with its SQL and no values", async () => {
    const w = await withDraft();
    exporter.reset();
    await w.avery.fetch(`/api/entries/${w.entryId}`);
    const [request] = named("GET /api/entries");
    const queries = named("sqlite ");
    expect(queries.length).toBeGreaterThan(0);
    expect(queries.every((q) => q.parentSpanContext?.spanId === request!.spanContext().spanId)).toBe(true);
    expect(queries[0]!.attributes).toMatchObject({ "db.system.name": "sqlite", "db.operation.name": "select" });
    expect(everything()).not.toMatch(/Zebra|4321/);
  });

  it("aren't made outside a request", () => {
    const t = makeTestApp();
    exporter.reset();
    t.db.$client.prepare("select 1").get();
    expect(spans()).toEqual([]);
  });
});

describe("MCP tool spans", () => {
  it("name the tool, inside the /mcp request, without its arguments or result", async () => {
    const w = await mcpWorld();
    exporter.reset();
    const drafted = await w.asAvery.call("draft_expenses", {
      items: [{ date: "2026-12-12", amount_cents: 4321, description: "Zebra groceries", payer_party_id: w.t.riverside, paid_by_person_id: w.averyId, category_id: w.utilities.id }],
    });
    expect(drafted.items[0].ok).toBe(true);
    const [tool] = named("mcp.tool draft_expenses");
    expect(tool!.attributes).toEqual({ "mcp.tool.name": "draft_expenses" });
    const request = spans().find((s) => s.spanContext().spanId === tool!.parentSpanContext?.spanId);
    expect(request?.name).toBe("POST /mcp");
    expect(everything()).not.toMatch(/Zebra|4321/);
    expect(everything()).not.toContain(w.averyToken.token);
  });

  it("mark a refused call as failed", async () => {
    const w = await mcpWorld();
    exporter.reset();
    const res = await w.asAvery.call("get_entry", { entry_id: "no-such-entry" });
    expect(res).toHaveProperty("error");
    const [tool] = named("mcp.tool get_entry");
    expect(tool!.status.code).toBe(2); // SpanStatusCode.ERROR
  });
});

describe("startTelemetryFromEnv", () => {
  it("is off without an OTLP endpoint", async () => {
    await expect(startTelemetryFromEnv({}, "household-ledger")()).resolves.toBeUndefined();
  });
});
