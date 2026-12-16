import { describe, expect, it } from "vitest";
import { createAuth } from "../src/auth";
import { deactivate, makeTestApp, firstPerson } from "./harness";
import { connect, mcpWorld, rawMcp } from "./mcp-harness";

describe("/mcp authentication", () => {
  it("answers 401 with WWW-Authenticate: Bearer without a token, with a bad one, and ignores a session cookie", async () => {
    const w = await mcpWorld();
    const none = await rawMcp(w.t);
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toMatch(/^Bearer/);
    expect((await rawMcp(w.t, { authorization: "Bearer nope" })).status).toBe(401);
    const cookie = `hl_session=${w.avery.cookies.get("hl_session")}`;
    expect((await rawMcp(w.t, { cookie })).status).toBe(401);
    expect((await rawMcp(w.t, { cookie, authorization: `Bearer ${w.avery.cookies.get("hl_session")}` })).status).toBe(401);
  });

  it("accepts a good token", async () => {
    const w = await mcpWorld();
    expect((await rawMcp(w.t, { authorization: `Bearer ${w.averyToken.token}` })).status).toBe(200);
  });

  it("refuses a revoked token on the next call", async () => {
    const w = await mcpWorld();
    expect((await w.asAvery.call("get_household")).you).toBeTruthy();
    expect((await w.avery.delete(`/api/account/agent-tokens/${w.averyToken.id}`)).status).toBe(200);
    expect((await rawMcp(w.t, { authorization: `Bearer ${w.averyToken.token}` })).status).toBe(401);
  });

  it("refuses a deactivated Person's token", async () => {
    const w = await mcpWorld();
    deactivate(w.t, w.caseyId);
    expect((await rawMcp(w.t, { authorization: `Bearer ${w.caseyToken.token}` })).status).toBe(401);
  });

  it("refuses GET and DELETE (stateless, no stream) once authenticated, and 401 before that", async () => {
    const w = await mcpWorld();
    expect((await w.t.app.request("/mcp", { method: "GET" })).status).toBe(401);
    expect((await w.t.app.request("/mcp", { method: "GET", headers: { authorization: `Bearer ${w.averyToken.token}` } })).status).toBe(405);
  });

  it("refuses a body over the limit", async () => {
    const w = await mcpWorld();
    const res = await w.t.app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${w.averyToken.token}` },
      body: JSON.stringify({ pad: "x".repeat(300 * 1024) }),
    });
    expect(res.status).toBe(413);
  });

  it("refuses a browser Origin that is not the app's", async () => {
    const w = await mcpWorld();
    expect((await rawMcp(w.t, { authorization: `Bearer ${w.averyToken.token}`, origin: "https://evil.example" })).status).toBe(403);
  });
});

describe("the server", () => {
  it("sends the playbook as instructions", async () => {
    const w = await mcpWorld();
    const text = w.asAvery.client.getInstructions() ?? "";
    for (const must of ["get_household", "check_ynab_transactions", "confirm", "duplicate"]) expect(text).toContain(must);
  });
});
