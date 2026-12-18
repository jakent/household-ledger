import { devices, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

/**
 * Screenshots of every page for a PR, on the e2e server's throwaway database:
 * made-up data only. Not part of the test suite: `pnpm screenshots` runs it.
 */
const OUT = process.env.SHOTS_DIR ?? "screenshots";
mkdirSync(OUT, { recursive: true });

test("screenshots", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ ...devices["Pixel 7"], baseURL });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto("/");
  await page.getByLabel("Setup token").fill("e2e-setup-token-0123456789");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Your name").fill("Avery");
  await page.getByLabel("Party").selectOption({ label: "Riverside" });
  await page.getByRole("button", { name: "Register" }).click();
  // "All square" shows only once the Balance has loaded and is empty.
  await page.getByRole("region", { name: "Balance" }).getByText("All square").waitFor();

  const origin = { origin: baseURL! };
  const parties = (await (await page.request.get("/api/account/household")).json()).parties as { id: string }[];
  const half = { rule: "fraction", numerator: 1, denominator: 2 };
  const category = await (await page.request.post("/api/categories", { headers: origin, data: { name: "Groceries", shares: { [parties[0]!.id]: half, [parties[1]!.id]: half } } })).json();
  const today = new Date().toISOString().slice(0, 10);
  let first = "";
  for (const [description, amountCents] of [["Weekly shop", 8437], ["Electric bill", 6000], ["Cleaning supplies", 2350]] as const) {
    const e = await (await page.request.post("/api/entries", { headers: origin, data: { kind: "expense", date: today, description, amountCents, payerPartyId: parties[0]!.id, categoryId: category.id } })).json();
    first ||= e.id;
  }
  // A repayment Schedule a quarter paid, so its progress shows on Home, Schedules and its detail.
  const d = new Date();
  const nextDue = new Date(d.getFullYear(), d.getMonth() + (d.getDate() > 10 ? 1 : 0), 10).toLocaleDateString("en-CA");
  const roof = await (await page.request.post("/api/schedules", { headers: origin, data: { description: "Roof repayment", amountCents: 25000, payerPartyId: parties[0]!.id, categoryId: category.id, dayOfMonth: 10, firstDueDate: nextDue, end: { kind: "total", totalCents: 100000 } } })).json();
  await page.request.post("/api/entries", { headers: origin, data: { kind: "expense", date: today, description: "Roof repayment", amountCents: 25000, payerPartyId: parties[0]!.id, categoryId: category.id, scheduleId: roof.id, dueDate: nextDue } });
  const pages: [string, string][] = [["home", "/"], ["activity", "/activity"], ["entry", `/entries/${first}`], ["add", "/add"], ["settlement", "/add?kind=settlement"], ["schedules", "/schedules"], ["schedule", `/schedules/${roof.id}`], ["settings", "/settings"]];
  for (const [size, step] of [["default", 0], ["largest", 3]] as const) {
    await page.request.patch("/api/me/preferences", { headers: origin, data: { textSize: step } });
    for (const [name, path] of pages) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await page.screenshot({ path: join(OUT, `${name}--${size}.png`), fullPage: true });
    }
  }
  await context.close();
});
