import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../src");
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : d.name.endsWith(".ts") ? [join(dir, d.name)] : []));
const outsideDb = () => files(SRC).filter((f) => !relative(SRC, f).startsWith("db/"));
const imports = (f: string) => [...readFileSync(f, "utf8").matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]!);

describe("layers", () => {
  it("only the db module imports the Drizzle tables or better-sqlite3", () => {
    const offenders = outsideDb().flatMap((f) =>
      imports(f).filter((s) => /(^|\/)schema$/.test(s) || /better-sqlite3/.test(s)).map((s) => `${relative(SRC, f)} imports ${s}`));
    expect(offenders).toEqual([]);
  });

  it("only the db module throws anything but a LedgerError for a refusal", () => {
    const declared = files(SRC).filter((f) => relative(SRC, f) !== "errors.ts")
      .flatMap((f) => [...readFileSync(f, "utf8").matchAll(/class (\w+) extends Error\b/g)].map((m) => `${relative(SRC, f)}: ${m[1]}`));
    expect(declared).toEqual([]);
  });

  it("History is only ever inserted: nothing updates it, and only the import's undo deletes it", () => {
    const offenders = (re: RegExp) => files(SRC).filter((f) => re.test(readFileSync(f, "utf8"))).map((f) => relative(SRC, f));
    expect(offenders(/\.update\(\s*t\.history\b/)).toEqual([]);
    expect(offenders(/\.delete\(\s*t\.history\b/)).toEqual(["db/household/import.ts"]);
  });

  it("only db/household/history.ts writes History rows", () => {
    const writers = files(SRC).filter((f) => /\.insert\(\s*t\.history\b/.test(readFileSync(f, "utf8"))).map((f) => relative(SRC, f));
    expect(writers).toEqual(["db/household/history.ts"]);
  });
});
