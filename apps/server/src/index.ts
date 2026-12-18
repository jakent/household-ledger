import { loadConfig } from "./config";
import { startServer } from "./server";
import { startTelemetryFromEnv } from "./telemetry";

// First, so the first request is traced: on only with OTEL_EXPORTER_OTLP_ENDPOINT.
const stopTelemetry = startTelemetryFromEnv(process.env, "household-ledger");
const config = loadConfig();
const server = await startServer(config);
console.log(`household-ledger listening on :${server.port} (${config.origin})`);

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) process.exit(1); // a second signal: stop waiting
  shuttingDown = true;
  // Then send the last buffered spans, but never wait on the collector for long.
  void server
    .stop()
    .then(() => Promise.race([stopTelemetry(), new Promise((done) => setTimeout(done, 2000))]))
    .finally(() => process.exit(0));
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
