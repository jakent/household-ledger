import { loadConfig } from "./config";
import { startServer } from "./server";

const config = loadConfig();
const server = await startServer(config);
console.log(`household-ledger listening on :${server.port} (${config.origin})`);

function shutdown() {
  void server.stop().then(() => process.exit(0));
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
