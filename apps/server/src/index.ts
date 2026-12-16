import { loadConfig } from "./config";
import { startServer } from "./server";

const config = loadConfig();
const server = await startServer(config);
console.log(`household-ledger listening on :${server.port} (${config.origin})`);

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) process.exit(1); // a second signal: stop waiting
  shuttingDown = true;
  void server.stop().then(() => process.exit(0));
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
