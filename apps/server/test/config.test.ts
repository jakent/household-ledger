import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config";

const base = { DATABASE_PATH: "/data/ledger.db", ORIGIN: "https://ledger.example.test" };

describe("loadConfig", () => {
  it("reads the environment and derives the relying party from ORIGIN", () => {
    const c = loadConfig({ ...base, PORT: "9000", SETUP_TOKEN: "a-long-enough-setup-token", WEB_DIST: "web/dist", MIGRATIONS_DIR: "drizzle" });
    expect(c).toMatchObject({
      databasePath: "/data/ledger.db",
      port: 9000,
      origin: "https://ledger.example.test",
      rpId: "ledger.example.test",
      setupToken: "a-long-enough-setup-token",
      webDist: "web/dist",
      migrationsDir: "drizzle",
      secureCookies: true,
    });
  });

  it("defaults the port, and leaves the optional settings unset", () => {
    const c = loadConfig(base);
    expect(c.port).toBe(8080);
    expect(c.setupToken).toBeUndefined();
    expect(c.webDist).toBeUndefined();
  });

  it("lets RP_ID override the hostname, as long as the origin is on that domain", () => {
    expect(loadConfig({ ...base, ORIGIN: "https://app.example.test", RP_ID: "example.test" }).rpId).toBe("example.test");
    expect(() => loadConfig({ ...base, ORIGIN: "https://app.example.test", RP_ID: "other.test" })).toThrow(/RP_ID/);
  });

  it("serves cookies over plain http only for localhost", () => {
    expect(loadConfig({ ...base, ORIGIN: "http://localhost:8080" }).secureCookies).toBe(false);
    expect(loadConfig({ ...base, ORIGIN: "http://ledger.example.test" }).secureCookies).toBe(true);
  });

  it("names the wrong settings, never their values", () => {
    const attempt = () => loadConfig({ DATABASE_PATH: "", ORIGIN: "not a url", SETUP_TOKEN: "short" });
    expect(attempt).toThrow(/DATABASE_PATH/);
    expect(attempt).toThrow(/ORIGIN/);
    expect(attempt).toThrow(/SETUP_TOKEN/);
    expect(attempt).not.toThrow(/not a url|short/);
  });

  it("in production requires ORIGIN, RP_ID and SETUP_TOKEN, naming the missing ones", () => {
    const prod = { ...base, NODE_ENV: "production" };
    const attempt = () => loadConfig(prod);
    expect(attempt).toThrow(/RP_ID/);
    expect(attempt).toThrow(/SETUP_TOKEN/);
    expect(() => loadConfig({ DATABASE_PATH: "/data/ledger.db", NODE_ENV: "production", RP_ID: "x.test", SETUP_TOKEN: "a-long-enough-setup-token" })).toThrow(/ORIGIN/);
    expect(loadConfig({ ...prod, RP_ID: "ledger.example.test", SETUP_TOKEN: "a-long-enough-setup-token" }).rpId).toBe("ledger.example.test");
  });

  it("takes an optional BACKUP_TOKEN_SHA256 of 64 lowercase hex characters, refusing anything else without echoing it", () => {
    const base = { DATABASE_PATH: ":memory:", ORIGIN: "https://ledger.example.test" };
    expect(loadConfig(base).backupTokenSha256).toBeUndefined();
    const hash = "ab".repeat(32);
    expect(loadConfig({ ...base, BACKUP_TOKEN_SHA256: hash }).backupTokenSha256).toBe(hash);
    for (const bad of ["AB".repeat(32), "ab".repeat(31), "zz".repeat(32), "made-up-plain-token-not-a-hash"]) {
      const attempt = () => loadConfig({ ...base, BACKUP_TOKEN_SHA256: bad });
      expect(attempt).toThrow(/BACKUP_TOKEN_SHA256/);
      try {
        attempt();
      } catch (e) {
        expect((e as Error).message).not.toContain(bad);
      }
    }
  });
});
