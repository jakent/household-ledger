import { execFileSync } from "node:child_process";
import { devices, expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";

/**
 * The core flows on a phone, against the real server, with two Persons of two
 * Parties (Avery of Riverside, Casey of Hilltop). Each test builds on the one
 * before, so the describe is serial.
 */
test.describe.configure({ mode: "serial" });

let avery: Page;
let casey: Page;
const contexts: BrowserContext[] = [];

async function phone(browser: Browser, baseURL: string) {
  const context = await browser.newContext({ ...devices["Pixel 7"], baseURL });
  contexts.push(context);
  const page = await context.newPage();
  // Chromium's virtual authenticator stands in for a phone's passkey.
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return page;
}

/** A tab in the bottom bar (the page also has links of its own). */
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Tabs" }).getByRole("link", { name: new RegExp(name) });

const seedDraft = (description: string, cents: number) =>
  execFileSync("pnpm", ["exec", "tsx", "e2e/draft.mts", process.env.E2E_LEDGER_DB!, "Avery", "claude-chat", description, String(cents), "Groceries"], { encoding: "utf8" }).trim();

/** Nothing sticks out sideways, scrolls sideways inside itself, or is clipped. */
async function expectNothingCut(page: Page) {
  const problems = await page.evaluate(() => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth > vw) out.push(`the page scrolls sideways (${document.documentElement.scrollWidth} > ${vw})`);
    for (const el of document.body.querySelectorAll("*")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (el.classList.contains("sr-only")) continue; // hidden on purpose, still read aloud
      const name = `<${el.tagName.toLowerCase()} class="${(el as HTMLElement).className}"> "${(el.textContent ?? "").trim().slice(0, 30)}"`;
      if (r.right > vw + 1 || r.left < -1) out.push(`${name} is outside the screen (${Math.round(r.left)}..${Math.round(r.right)} of ${vw})`);
      const cs = getComputedStyle(el);
      const input = ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
      if (!input && cs.display !== "inline" && el.scrollWidth > el.clientWidth + 1) out.push(`${name} overflows its box sideways`);
      if (!input && cs.display !== "inline" && cs.overflowY !== "visible" && el.scrollHeight > el.clientHeight + 1) out.push(`${name} is clipped vertically`);
      if (cs.textOverflow === "ellipsis") out.push(`${name} truncates with an ellipsis`);
    }
    return out;
  });
  expect(problems).toEqual([]);
}

/** The tab bar is one row, and the Home badge sits beside its label rather than over it. */
async function expectTabBarOneRow(page: Page, expectBadge: boolean) {
  const m = await page.getByRole("navigation", { name: "Tabs" }).evaluate((nav) => {
    const box = (el: Element | null) => { const r = el?.getBoundingClientRect(); return r ? { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height } : null; };
    const tabs = [...nav.querySelectorAll(".tab")].map(box);
    return { nav: box(nav)!, tabs, label: box(nav.querySelector(".tab .tab-label")), badge: box(nav.querySelector(".badge")) };
  });
  expect(m.tabs).toHaveLength(5);
  for (const t of m.tabs) expect(Math.abs(t!.top - m.tabs[0]!.top)).toBeLessThan(1);
  expect(m.nav.height).toBeLessThanOrEqual(m.tabs[0]!.height + 2);
  expect(m.nav.height).toBeLessThan(90); // one slim row, not a stack of them
  if (expectBadge) {
    expect(m.badge).not.toBeNull();
    const overlaps = m.badge!.left < m.label!.right - 0.5 && m.badge!.right > m.label!.left + 0.5 && m.badge!.top < m.label!.bottom - 0.5 && m.badge!.bottom > m.label!.top + 0.5;
    expect(overlaps).toBe(false);
  }
}

test.afterAll(async () => {
  for (const c of contexts) await c.close();
});

test("the first Person registers and sees a square Balance; a second joins by Invite", async ({ browser, baseURL }) => {
  avery = await phone(browser, baseURL!);
  await avery.goto("/");
  await avery.getByLabel("Setup token").fill("e2e-setup-token-0123456789");
  await avery.getByRole("button", { name: "Continue" }).click();
  await avery.getByLabel("Your name").fill("Avery");
  await avery.getByLabel("Party").selectOption({ label: "Riverside" });
  await avery.getByRole("button", { name: "Register" }).click();
  await expect(avery.getByText("All square")).toBeVisible();

  const parties = (await (await avery.request.get("/api/account/household")).json()).parties as { id: string; name: string }[];
  const res = await avery.request.post("/api/account/invites", { headers: { origin: baseURL! }, data: { partyId: parties.find((p) => p.name === "Hilltop")!.id, displayName: "Casey" } });
  const { link } = await res.json();
  casey = await phone(browser, baseURL!);
  await casey.goto(link);
  await casey.getByRole("button", { name: "Join" }).click();
  await expect(casey.getByText("All square")).toBeVisible();
});

test("a Category with a default Share is added in Settings", async () => {
  await tab(avery, "Settings").click();
  await avery.getByRole("button", { name: "Add a Category" }).click();
  await avery.getByLabel("Category name").fill("Groceries");
  for (const party of ["Hilltop", "Riverside"]) {
    await avery.getByLabel(`${party} numerator`).fill("1");
    await avery.getByLabel(`${party} denominator`).fill("2");
  }
  await avery.getByRole("button", { name: "Save Category" }).click();
  await expect(avery.getByRole("region", { name: "Household" }).getByText("Groceries")).toBeVisible();
});

test("an Expense takes its Category's default Share and moves the Balance", async () => {
  await tab(avery, "Add").click();
  await avery.getByLabel("Description").fill("Weekly shop");
  await avery.getByLabel("Amount").fill("84.37");
  await avery.getByLabel("Category").selectOption({ label: "Groceries" });
  await expect(avery.getByText("Hilltop will owe $42.18")).toBeVisible();
  await avery.getByLabel("Note (optional)").fill("Includes the farmers market");
  await avery.getByRole("button", { name: "Add Expense" }).click();
  await expect(avery.getByRole("heading", { name: "Weekly shop" })).toBeVisible();
  await expect(avery.getByText("Includes the farmers market")).toBeVisible();
  await tab(avery, "Home").click();
  await expect(avery.getByText("Hilltop owes you")).toBeVisible();
  await expect(avery.getByRole("region", { name: "Balance" }).getByText("$42.18")).toBeVisible();
});

test("an agent's Draft is confirmed, another is discarded", async () => {
  seedDraft("Electric bill", 6000);
  seedDraft("Wrong receipt", 1500);
  await avery.reload();
  const needs = avery.getByRole("region", { name: /Needs a look/ });
  await expect(needs.getByText("Electric bill")).toBeVisible();
  await expect(tab(avery, "Home").getByText("2")).toBeVisible();

  await needs.getByText("Wrong receipt").click();
  await expect(avery.getByText("Not in the Balance until a Person confirms it.")).toBeVisible();
  await avery.getByRole("button", { name: "Discard" }).click();
  await expect(avery.getByText("Electric bill")).toBeVisible();
  await expect(avery.getByText("Wrong receipt")).toHaveCount(0);

  await avery.getByRole("region", { name: /Needs a look/ }).getByText("Electric bill").click();
  await avery.getByRole("button", { name: "Confirm" }).click();
  await expect(avery.getByRole("button", { name: "Confirm" })).toHaveCount(0);
  await tab(avery, "Home").click();
  await expect(avery.getByRole("region", { name: "Needs a look (0)" }).getByText("Nothing needs a look.")).toBeVisible();
  await expect(avery.getByRole("region", { name: "Balance" }).getByText("$72.18")).toBeVisible(); // 42.18 + half of 60.00
});

test("one Person flags an Entry and the other resolves it", async () => {
  await casey.reload();
  await tab(casey, "Activity").click();
  await casey.getByText("Weekly shop").first().click();
  await casey.getByRole("button", { name: "Flag" }).click();
  await casey.getByLabel("What looks wrong?").fill("Was the farmers market shared?");
  await casey.getByRole("button", { name: "Flag it" }).click();
  await expect(casey.getByText("Flagged by Casey")).toBeVisible();
  await expect(casey.getByRole("button", { name: "Resolve Flag" })).toHaveCount(0);

  await tab(avery, "Home").click();
  await avery.reload();
  const needs = avery.getByRole("region", { name: /Needs a look/ });
  await needs.getByText("Weekly shop").click();
  await expect(avery.getByText("Flagged by Casey")).toBeVisible();
  await expect(avery.getByRole("region", { name: "Open Flag" }).getByText("Was the farmers market shared?")).toBeVisible();
  await avery.getByLabel("Resolution Note").fill("Yes, split");
  await avery.getByRole("button", { name: "Resolve Flag" }).click();
  await expect(avery.getByText("Flagged by Casey")).toHaveCount(0);
});

test("a Note is added to the thread", async () => {
  await avery.getByLabel("Add a Note").fill("Checked with the receipt");
  await avery.getByRole("button", { name: "Add Note" }).click();
  const added = avery.getByRole("listitem").filter({ hasText: "Checked with the receipt" });
  await expect(added).toBeVisible();
  // Its own buttons name it and are easy to hit.
  for (const name of [/Edit Note “Checked with the receipt”/, /Delete Note “Checked with the receipt”/]) {
    const box = (await added.getByRole("button", { name }).boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
});

test("Activity searches and filters", async () => {
  await tab(avery, "Activity").click();
  await expect(avery.getByText("Electric bill")).toBeVisible();
  await avery.getByRole("searchbox", { name: "Search" }).fill("weekly");
  await expect(avery.getByText("Electric bill")).toHaveCount(0);
  await expect(avery.getByText("Weekly shop").first()).toBeVisible();
  await avery.getByRole("searchbox", { name: "Search" }).fill("");
  for (const chip of await avery.getByRole("group", { name: "Filter" }).getByRole("button").all()) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  const search = await avery.getByRole("searchbox", { name: "Search" }).evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(search).toBeGreaterThanOrEqual(16); // under 16px, iOS zooms the page when it is focused
  await avery.getByRole("button", { name: "From agents" }).click();
  await expect(avery.getByText("Electric bill")).toBeVisible();
  await expect(avery.getByText("Weekly shop")).toHaveCount(0);
});

test("a Settlement is pre-filled with the Balance and brings it to square", async () => {
  await tab(casey, "Home").click();
  await casey.reload();
  await expect(casey.getByText("You owe Riverside")).toBeVisible();
  await casey.getByRole("link", { name: "Record Settlement" }).click();
  await expect(casey.getByLabel("Amount sent")).toHaveValue("72.18");
  await casey.getByRole("button", { name: "Record Settlement" }).click();
  await expect(casey.getByText("All square")).toBeVisible();
});

test("a Schedule is created and shows on Schedules and in Coming up", async () => {
  await tab(avery, "Schedules").click();
  await expect(avery.getByText("No Schedules yet.")).toBeVisible();
  await avery.getByRole("link", { name: "New Schedule" }).click();
  await avery.getByLabel("Description").fill("Internet");
  await avery.getByLabel("Amount").fill("80");
  await avery.getByLabel("Category").selectOption({ label: "Groceries" });
  await avery.getByLabel("Day of the month").fill("10");
  await expect(avery.getByText("Hilltop will owe $40.00 each time")).toBeVisible();
  await avery.getByRole("button", { name: "Create Schedule" }).click();
  await expect(avery.getByRole("heading", { name: "Internet" })).toBeVisible();
  await expect(avery.getByText("Hilltop owes Riverside $40.00")).toBeVisible();

  await tab(avery, "Schedules").click();
  const card = avery.getByRole("link", { name: /Internet/ });
  await expect(card.getByText(/^Next: /)).toBeVisible();
  await tab(avery, "Home").click();
  await expect(avery.getByRole("region", { name: "Coming up" }).getByText("Internet")).toBeVisible();
});

test("a Schedule is paused and resumed, and its next Due date skipped and restored", async () => {
  await tab(avery, "Schedules").click();
  await avery.getByRole("link", { name: /Internet/ }).click();
  await avery.getByRole("button", { name: "Pause" }).click();
  await expect(avery.getByText("Paused", { exact: true })).toBeVisible();
  await avery.getByRole("button", { name: "Resume" }).click();
  await expect(avery.getByRole("button", { name: "Pause" })).toBeVisible();

  const next = (await avery.getByText(/^Next: /).textContent())!;
  await avery.getByRole("button", { name: /^Skip / }).click();
  await expect(avery.getByRole("region", { name: "Due dates" }).getByText("Skipped")).toBeVisible();
  await expect(avery.getByText(/^Next: /)).not.toHaveText(next);
  await avery.getByRole("button", { name: /^Unskip / }).click();
  await expect(avery.getByText(/^Next: /)).toHaveText(next);
});

test("an Expense is linked to the Schedule at a Due date", async () => {
  await tab(avery, "Add").click();
  await avery.getByLabel("Description").fill("Internet bill");
  await avery.getByLabel("Amount").fill("80");
  await avery.getByLabel("Category").selectOption({ label: "Groceries" });
  await avery.getByLabel("Schedule").selectOption({ label: "Internet" });
  await expect(avery.getByLabel("Due date")).not.toHaveValue("");
  await avery.getByRole("button", { name: "Add Expense" }).click();
  await expect(avery.getByRole("heading", { name: "Internet bill" })).toBeVisible();
  await expect(avery.getByRole("link", { name: "Internet", exact: true })).toBeVisible();

  await avery.getByRole("link", { name: "Internet", exact: true }).click();
  await expect(avery.getByRole("region", { name: "Expenses" }).getByRole("link", { name: /Internet bill/ })).toBeVisible();
});

test("at the largest text size nothing is cut off on Home, Activity, Entry detail, Schedules, Add or Settings, and the tab bar stays one row", async () => {
  seedDraft("Late receipt", 1000); // so the Home badge has a count to sit beside
  await avery.reload();
  await tab(avery, "Settings").click();
  await avery.getByRole("radio", { name: "Largest" }).click();
  await expect(avery.locator("html")).toHaveAttribute("data-text-size", "3");
  await expectNothingCut(avery);

  await expectTabBarOneRow(avery, true);

  await tab(avery, "Home").click();
  await expect(avery.getByText("Latest")).toBeVisible();
  await expect(avery.getByText("Late receipt")).toBeVisible();
  await expectNothingCut(avery);
  await expectTabBarOneRow(avery, true);

  await tab(avery, "Activity").click();
  await expect(avery.getByText("Weekly shop").first()).toBeVisible();
  await expectNothingCut(avery);
  // The search placeholder is not cut off inside its box.
  const room = await avery.getByRole("searchbox", { name: "Search" }).evaluate((el: HTMLInputElement) => {
    const cs = getComputedStyle(el);
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - ctx.measureText(el.placeholder).width;
  });
  expect(room).toBeGreaterThanOrEqual(0);
  await expectTabBarOneRow(avery, true);

  await avery.getByText("Weekly shop").first().click();
  await expect(avery.getByRole("heading", { name: "Weekly shop" })).toBeVisible();
  await expectNothingCut(avery);

  await tab(avery, "Schedules").click();
  await expect(avery.getByRole("link", { name: /Internet/ })).toBeVisible();
  await expectNothingCut(avery);
  await avery.getByRole("link", { name: /Internet/ }).click();
  await expect(avery.getByRole("heading", { name: "Internet" })).toBeVisible();
  await expectNothingCut(avery);

  await tab(avery, "Add").click();
  await avery.getByLabel("Amount").fill("1234567.89");
  await avery.getByLabel("Category").selectOption({ label: "Groceries" });
  await expect(avery.getByText(/Hilltop will owe/)).toBeVisible();
  await expectNothingCut(avery);

  // The setting is saved on the Person: it survives a reload.
  await avery.reload();
  await expect(avery.locator("html")).toHaveAttribute("data-text-size", "3");
});
