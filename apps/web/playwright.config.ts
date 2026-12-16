import { defineConfig, devices } from "@playwright/test";

/**
 * Runs against the real server serving the built web app, on a throwaway
 * database holding a made-up Household created with the operator command.
 */
const PORT = Number(process.env.E2E_PORT ?? 8791);
const DB = `/tmp/hl-e2e-${process.pid}.db`;
const env = {
  DATABASE_PATH: DB,
  PORT: String(PORT),
  ORIGIN: `http://localhost:${PORT}`,
  SETUP_TOKEN: "e2e-setup-token-0123456789",
  WEB_DIST: "dist",
  MIGRATIONS_DIR: "../server/drizzle",
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? "github" : "list",
  use: { baseURL: env.ORIGIN, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command:
      `rm -f ${DB} ${DB}-wal ${DB}-shm && ` +
      `tsx ../server/src/operator-cli.ts create-household --name "Test Household" --time-zone America/New_York --party Riverside --party Hilltop && ` +
      `tsx ../server/src/index.ts`,
    url: `${env.ORIGIN}/healthz`,
    reuseExistingServer: false,
    timeout: 60_000,
    env,
  },
});
