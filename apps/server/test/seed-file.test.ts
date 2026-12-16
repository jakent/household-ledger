import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/client";
import { seedFile } from "../src/seed";

const tmp = () => join(mkdtempSync(join(tmpdir(), "hl-seed-")), "seed.db");

describe("seedFile", () => {
  it("creates a seeded database file", () => {
    const path = tmp();
    seedFile(path);
    const db = openDb(path);
    expect(db.$client.prepare("SELECT count(*) AS n FROM person").get()).toEqual({ n: 3 });
  });

  it("refuses to overwrite an existing file", () => {
    const path = tmp();
    writeFileSync(path, "precious");
    expect(() => seedFile(path)).toThrow(/--reset/);
  });

  it("replaces an existing file when reset", () => {
    const path = tmp();
    seedFile(path);
    seedFile(path, { reset: true });
    const db = openDb(path);
    expect(db.$client.prepare("SELECT count(*) AS n FROM household").get()).toEqual({ n: 1 });
  });
});
