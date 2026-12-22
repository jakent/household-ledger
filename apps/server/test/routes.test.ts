import { describe, expect, it } from "vitest";
import { PUBLIC_ROUTES } from "../src/app";
import { backupRoutes, makeTestApp, mcpRoutes, privateRoutes, registeredRoutes, testEnv } from "./harness";

/** Calls a route with no session. Ids in the path become "x". */
async function anonymous(route: string) {
  const { app } = makeTestApp();
  const [method, path] = route.split(" ") as [string, string];
  const headers: Record<string, string> = { origin: testEnv.ORIGIN };
  if (method !== "GET") headers["content-type"] = "application/json";
  return app.request(path.replace(/:\w+/g, "x"), { method, headers, body: method === "GET" ? undefined : "{}" });
}

describe("route coverage", () => {
  it("has private routes to check", () => {
    expect(privateRoutes()).toEqual(expect.arrayContaining(["GET /api/me", "GET /api/account/devices", "DELETE /api/account/passkeys/:id"]));
  });

  it.each(privateRoutes())("%s refuses an anonymous request", async (route) => {
    expect((await anonymous(route)).status).toBe(401);
  });

  it("has the /mcp route, and it refuses an anonymous request with a Bearer challenge", async () => {
    expect(mcpRoutes()).toContain("POST /mcp");
    for (const route of mcpRoutes()) {
      const res = await anonymous(route);
      expect(res.status, route).toBe(401);
      expect(res.headers.get("www-authenticate"), route).toMatch(/^Bearer/);
    }
  });

  it("has the /backup route, and it refuses an anonymous request once a backup token is configured", async () => {
    expect(backupRoutes()).toContain("GET /backup/snapshot");
    const { app } = makeTestApp({ BACKUP_TOKEN_SHA256: "0".repeat(64) });
    for (const route of backupRoutes()) {
      const [method, path] = route.split(" ") as [string, string];
      const res = await app.request(path.replace(/:\w+/g, "x"), { method });
      expect(res.status, route).toBe(401);
    }
  });

  it.each([...PUBLIC_ROUTES])("public route %s exists", (route) => {
    expect(registeredRoutes()).toContain(route);
  });

  it("answers public routes without a session (never 401 from the session check)", async () => {
    for (const route of PUBLIC_ROUTES.filter((r) => r.startsWith("GET"))) expect((await anonymous(route)).status).toBe(200);
  });
});
