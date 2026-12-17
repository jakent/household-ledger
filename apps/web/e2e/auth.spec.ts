import { expect, test, type Page } from "@playwright/test";

/** Chromium's virtual authenticator stands in for a phone's passkey: no test-only server code. */
async function addVirtualAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
}

test("the page loads with no Content-Security-Policy violation", async ({ page }) => {
  const violations: string[] = [];
  await page.addInitScript(() => {
    (window as unknown as { __csp: string[] }).__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __csp: string[] }).__csp.push(`${e.violatedDirective}: ${e.blockedURI}`));
  });
  page.on("console", (m) => /Content Security Policy|Content-Security-Policy/i.test(m.text()) && violations.push(m.text()));
  page.on("pageerror", (e) => violations.push(e.message));
  await page.goto("/");
  await expect(page.getByText("Not signed in")).toBeVisible();
  await page.waitForLoadState("networkidle");
  violations.push(...(await page.evaluate(() => (window as unknown as { __csp: string[] }).__csp)));
  expect(violations).toEqual([]);
});

test("a phone can install the app to its home screen", async ({ page }) => {
  await page.goto("/");
  const cdp = await page.context().newCDPSession(page);
  const manifest = await cdp.send("Page.getAppManifest");
  expect(manifest.url).toMatch(/\/manifest\.webmanifest$/);
  expect(manifest.errors).toEqual([]);
  const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
  // Playwright's contexts are incognito, where Chrome never installs; anything else is ours.
  expect(installabilityErrors.filter((e) => e.errorId !== "in-incognito")).toEqual([]);

  for (const [path, type] of [["/manifest.webmanifest", "application/manifest+json"], ["/apple-touch-icon.png", "image/png"], ["/icon.svg", "image/svg+xml"]] as const) {
    const res = await page.request.get(path);
    expect(res.headers()["content-type"], path).toContain(type);
  }
});

test("the first Person registers with the setup token, signs out and back in, and invites a second Person by a fragment link", async ({ page, browser, baseURL }) => {
  await addVirtualAuthenticator(page);
  await page.goto("/");
  await expect(page.getByText("Not signed in")).toBeVisible();

  await page.getByLabel("Setup token").fill("e2e-setup-token-0123456789");
  await expect(page.getByLabel("Party")).toHaveCount(0); // the Party names go only to whoever holds the token
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Your name").fill("Avery");
  await page.getByLabel("Party").selectOption({ label: "Riverside" });
  await page.getByRole("button", { name: "Register" }).click();
  await expect(page.getByRole("navigation", { name: "Tabs" })).toBeVisible();
  await expect(page.getByText("All square")).toBeVisible();

  await page.reload();
  await expect(page.getByText("All square")).toBeVisible();
  await expect(page.getByLabel("Setup token")).toHaveCount(0); // setup closes once a Person exists

  await page.getByRole("link", { name: /Settings/ }).click();
  await page.getByRole("button", { name: "Sign out of this device" }).click();
  await expect(page.getByText("Not signed in")).toBeVisible();

  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("All square")).toBeVisible();

  // An Invite link carries its token in the fragment, which the page removes.
  const res = await page.request.post("/api/account/invites", { headers: { origin: baseURL! }, data: { partyId: (await (await page.request.get("/api/account/household")).json()).parties[1].id, displayName: "Casey" } });
  expect(res.status()).toBe(201);
  const { link } = await res.json();
  expect(link).toMatch(/\/join#token=/);

  const casey = await browser.newContext({ baseURL });
  const phone = await casey.newPage();
  await addVirtualAuthenticator(phone);
  await phone.goto(link);
  await expect(phone.getByRole("heading", { name: "Join the Household" })).toBeVisible();
  expect(phone.url()).not.toContain("token");
  expect(phone.url()).not.toContain("#");
  await phone.getByRole("button", { name: "Join" }).click();
  await expect(phone.getByRole("navigation", { name: "Tabs" })).toBeVisible();
  await phone.getByRole("link", { name: /Settings/ }).click();
  await expect(phone.getByText("Signed in as Casey")).toBeVisible();
  await casey.close();
});
