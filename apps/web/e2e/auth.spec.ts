import { expect, test, type Page } from "@playwright/test";

/** Chromium's virtual authenticator stands in for a phone's passkey: no test-only server code. */
async function addVirtualAuthenticator(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
}

test("the first Person registers with the setup token, signs out and signs back in with the passkey", async ({ page }) => {
  await addVirtualAuthenticator(page);
  await page.goto("/");
  await expect(page.getByText("Not signed in")).toBeVisible();

  await page.getByLabel("Setup token").fill("e2e-setup-token-0123456789");
  await page.getByLabel("Your name").fill("Avery");
  await page.getByLabel("Party").selectOption({ label: "Riverside" });
  await page.getByRole("button", { name: "Register" }).click();
  await expect(page.getByText("Signed in as Avery")).toBeVisible();

  await page.reload();
  await expect(page.getByText("Signed in as Avery")).toBeVisible();
  await expect(page.getByLabel("Setup token")).toHaveCount(0); // setup closes once a Person exists

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByText("Not signed in")).toBeVisible();

  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Signed in as Avery")).toBeVisible();
});
