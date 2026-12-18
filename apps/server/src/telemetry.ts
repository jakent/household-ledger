/**
 * Traces, sent over OTLP to the box's collector (docs/spec/server.md §
 * Observability). Off unless OTEL_EXPORTER_OTLP_ENDPOINT is set: then every
 * helper here is a no-op and costs next to nothing.
 *
 * What a span may carry follows the logging rule: method, route pattern,
 * status, timing, the SQL text (placeholders only, never values) and an MCP
 * tool's name. Never the raw path, a query string, headers, bodies, tool
 * arguments or results, or an error's message.
 */
import { context, propagation, SpanKind, SpanStatusCode, trace, type Span, type TextMapGetter } from "@opentelemetry/api";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor, NodeTracerProvider, type SpanProcessor } from "@opentelemetry/sdk-trace-node";
import type { MiddlewareHandler } from "hono";
import { routePath } from "hono/route";

const SCOPE = "household-ledger";
const tracer = () => trace.getTracer(SCOPE);

export interface TelemetryOptions {
  serviceName: string;
  /** Where spans go. Tests pass an in-memory exporter's processor. */
  spanProcessor: SpanProcessor;
}

/** Starts tracing for the process. Returns a stop that sends what's buffered. */
export function startTelemetry({ serviceName, spanProcessor }: TelemetryOptions): () => Promise<void> {
  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({ "service.name": serviceName }),
    spanProcessors: [spanProcessor],
  });
  provider.register(); // global tracer, W3C trace context, async context
  return () => provider.shutdown();
}

/**
 * Tracing from the environment: on when OTEL_EXPORTER_OTLP_ENDPOINT is set
 * (http://alloy:4318 on the box), named OTEL_SERVICE_NAME or `fallbackName`.
 */
export function startTelemetryFromEnv(env: NodeJS.ProcessEnv, fallbackName: string): () => Promise<void> {
  const endpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint) return async () => {};
  const exporter = new OTLPTraceExporter({ url: `${endpoint.replace(/\/$/, "")}/v1/traces` });
  return startTelemetry({ serviceName: env.OTEL_SERVICE_NAME || fallbackName, spanProcessor: new BatchSpanProcessor(exporter) });
}

/** The current trace's id, while a span is being recorded; for the request log line. */
export function currentTraceId(): string | undefined {
  const span = trace.getActiveSpan();
  return span?.isRecording() ? span.spanContext().traceId : undefined;
}

const headerGetter: TextMapGetter<Headers> = {
  get: (headers, key) => headers.get(key) ?? undefined,
  keys: (headers) => [...headers.keys()],
};

/** Ends a span as failed, naming only the error's kind: a message can carry data. */
const failed = (span: Span, err: unknown) =>
  span.setStatus({ code: SpanStatusCode.ERROR }).setAttribute("error.type", err instanceof Error ? err.name : "unknown");

/**
 * One server span per request, continuing the caller's trace (Caddy sends
 * `traceparent`), named by method and route pattern: `/api/entries/:id`, never
 * the path as sent. `/healthz` isn't traced: Docker's healthcheck calls it
 * every 30 seconds.
 */
export const traceRequests: MiddlewareHandler = async (c, next) => {
  if (c.req.path === "/healthz") return next();
  const parent = propagation.extract(context.active(), c.req.raw.headers, headerGetter);
  const span = tracer().startSpan(c.req.method, { kind: SpanKind.SERVER, attributes: { "http.request.method": c.req.method } }, parent);
  try {
    await context.with(trace.setSpan(parent, span), next);
  } catch (err) {
    failed(span, err);
    throw err;
  } finally {
    // After next(), the route that answered (a catch-all matched later doesn't count).
    const route = routePath(c);
    span.updateName(`${c.req.method} ${route}`);
    span.setAttributes({ "http.route": route, "http.response.status_code": c.res.status });
    if (c.res.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
    span.end();
  }
};

type Run = (...args: unknown[]) => unknown;

/** The part of a better-sqlite3 database this needs (only the db module imports better-sqlite3). */
interface Preparer {
  prepare: (source: string) => object;
}

/**
 * A span per SQLite statement run inside a traced request, with its SQL
 * (Drizzle sends values as parameters, so the text holds `?` and no data).
 * Statements outside a request (startup, the Schedule clock) aren't traced.
 */
export function traceStatements(sqlite: Preparer): void {
  const prepare = sqlite.prepare.bind(sqlite);
  sqlite.prepare = ((source: string) => {
    const statement = prepare(source);
    const operation = source.trimStart().split(/\s/, 1)[0]!.toLowerCase();
    const methods = statement as Record<string, Run>;
    ["run", "get", "all"].forEach((method) => {
      const original = methods[method]!.bind(statement);
      methods[method] = (...args) =>
        trace.getActiveSpan()?.isRecording()
          ? tracer().startActiveSpan(
              `sqlite ${operation}`,
              { kind: SpanKind.CLIENT, attributes: { "db.system.name": "sqlite", "db.operation.name": operation, "db.query.text": source } },
              (span) => {
                try {
                  return original(...args);
                } catch (err) {
                  failed(span, err);
                  throw err;
                } finally {
                  span.end();
                }
              },
            )
          : original(...args);
    });
    return statement;
  }) as typeof sqlite.prepare;
}

/** The part of McpServer this needs: registerTool(name, config, callback). */
interface ToolRegistry {
  registerTool: (name: string, config: never, callback: never) => unknown;
}

/**
 * A span per MCP tool call, named for the tool. Arguments and results are
 * left out; a result with `isError` marks the span failed.
 */
export function traceTools<S extends ToolRegistry>(server: S): S {
  const register = server.registerTool.bind(server) as (name: string, config: unknown, callback: Run) => unknown;
  server.registerTool = ((name: string, config: unknown, callback: Run) =>
    register(name, config, (...args) =>
      tracer().startActiveSpan(`mcp.tool ${name}`, { attributes: { "mcp.tool.name": name } }, async (span) => {
        try {
          const result = await callback(...args);
          if ((result as { isError?: boolean } | undefined)?.isError) span.setStatus({ code: SpanStatusCode.ERROR });
          return result;
        } catch (err) {
          failed(span, err);
          throw err;
        } finally {
          span.end();
        }
      }),
    )) as S["registerTool"];
  return server;
}
