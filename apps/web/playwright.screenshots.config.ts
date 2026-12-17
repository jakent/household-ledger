import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

/** `pnpm screenshots`: the e2e server and made-up data, running e2e/pages.shots.ts only, for a PR's screenshots. */
export default defineConfig({
  ...base,
  testMatch: /.*\.shots\.ts$/,
  reporter: "list",
  projects: base.projects!.filter((p) => p.name === "ledger").map((p) => ({ ...p, testMatch: /.*\.shots\.ts$/ })),
  webServer: [base.webServer![1]!],
});
