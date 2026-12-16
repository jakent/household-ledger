import { defineConfig, devices } from "@playwright/test";

/**
 * Runs against the real server serving the built web app, each project on its
 * own throwaway database holding a made-up Household created with the operator
 * command, in a phone viewport (the UI is mobile-first).
 */
// The config is loaded again in each worker: name the databases once, in the first process.
process.env.E2E_RUN ??= String(process.pid);
const server = (port: number, name: string) => {
  const db = `/tmp/hl-e2e-${name}-${process.env.E2E_RUN}.db`;
  const origin = `http://localhost:${port}`;
  return {
    db,
    origin,
    config: {
      command:
        `rm -f ${db} ${db}-wal ${db}-shm && ` +
        `tsx ../server/src/operator-cli.ts create-household --name "Test Household" --time-zone America/New_York --party Riverside --party Hilltop && ` +
        `tsx ../server/src/index.ts`,
      url: `${origin}/healthz`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: { DATABASE_PATH: db, PORT: String(port), ORIGIN: origin, SETUP_TOKEN: "e2e-setup-token-0123456789", WEB_DIST: "dist", MIGRATIONS_DIR: "../server/drizzle" },
    },
  };
};
const base = Number(process.env.E2E_PORT ?? 8791);
const auth = server(base, "auth");
const ledger = server(base + 1, "ledger");
// The ledger spec seeds Drafts straight into its database.
process.env.E2E_LEDGER_DB = ledger.db;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: { trace: "retain-on-failure" },
  projects: [
    { name: "auth", testMatch: /auth\.spec\.ts/, use: { ...devices["Pixel 7"], baseURL: auth.origin } },
    { name: "ledger", testMatch: /ledger\.spec\.ts/, use: { ...devices["Pixel 7"], baseURL: ledger.origin } },
  ],
  webServer: [auth.config, ledger.config],
});
