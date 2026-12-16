import { describe, expect, it } from "vitest";
import { DAY, firstPerson, makeTestApp } from "./harness";

const cookieExpiry = (cookies: string[]) => {
  const sc = cookies.find((c) => c.startsWith("hl_session="));
  const m = sc && /expires=([^;]+)/i.exec(sc);
  return m ? Date.parse(m[1]!) : undefined;
};

describe("the session cookie slides with the session", () => {
  it("re-issues hl_session with the new expiry whenever the session slides", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const first = cookieExpiry(browser.lastCookies);
    expect(first).toBe(t.clock.now + 60 * DAY);
    t.clock.now += 30 * DAY;
    expect((await browser.get("/api/me")).status).toBe(200);
    expect(cookieExpiry(browser.lastCookies)).toBe(t.clock.now + 60 * DAY);
  });

  it("does not re-issue it when signing out", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    await browser.post("/api/auth/logout");
    expect(browser.lastCookies.filter((c) => c.startsWith("hl_session="))).toHaveLength(1);
    expect(browser.cookies.has("hl_session")).toBe(false);
  });
});
