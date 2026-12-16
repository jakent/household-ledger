import { describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { firstPerson, makeTestApp } from "./harness";

describe("the identity interface", () => {
  it("is small: resolve a session, authenticate an agent, nothing else", () => {
    const t = makeTestApp();
    expect(Object.keys(createAuth({ db: t.db, config: t.config, now: () => t.clock.now }).identity).sort()).toEqual(["authenticateAgent", "resolveSession"]);
  });

  // M3: /mcp accepts bearer tokens only. A session cookie must never authenticate an agent request.
  it("authenticateAgent ignores a session cookie, even a valid one", async () => {
    const t = makeTestApp();
    const { browser } = await firstPerson(t);
    const auth = createAuth({ db: t.db, config: t.config, now: () => t.clock.now });
    const cookie = `hl_session=${browser.cookies.get("hl_session")}`;
    expect(auth.identity.authenticateAgent(new Request("https://x.test/mcp", { headers: { cookie } }))).toBeNull();
    expect(auth.identity.authenticateAgent(new Request("https://x.test/mcp", { headers: { cookie, authorization: `Bearer ${browser.cookies.get("hl_session")}` } }))).toBeNull();
  });
});
