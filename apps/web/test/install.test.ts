import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const web = resolve(import.meta.dirname, "..");
const publicFile = (path: string) => resolve(web, "public", path.replace(/^\//, ""));
const page = () => new DOMParser().parseFromString(readFileSync(resolve(web, "index.html"), "utf8"), "text/html");
const href = (rel: string) => page().querySelector(`link[rel="${rel}"]`)?.getAttribute("href") ?? "";
const manifest = () => JSON.parse(readFileSync(publicFile(href("manifest")), "utf8"));

/** Width, height and colour type from a PNG's header; colour type 2 is RGB, with no transparency. */
function png(path: string) {
  const b = readFileSync(publicFile(path));
  expect(b.subarray(1, 4).toString("latin1")).toBe("PNG");
  return { size: `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`, colourType: b[25] };
}

describe("installing to the home screen", () => {
  it("opens on Home in its own window, named Household Ledger on iPhone and Android", () => {
    const m = manifest();
    expect(m).toMatchObject({ id: "/", start_url: "/", scope: "/", display: "standalone", name: "Household Ledger", short_name: "Household Ledger" });
    expect(page().querySelector('meta[name="apple-mobile-web-app-title"]')?.getAttribute("content")).toBe("Household Ledger");
  });

  it("has the icons Android needs, each the size it claims, one of them maskable", () => {
    const icons: { src: string; sizes: string; purpose: string }[] = manifest().icons;
    for (const i of icons) expect(png(i.src).size).toBe(i.sizes);
    expect(icons.filter((i) => i.purpose === "any").map((i) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    expect(icons.some((i) => i.purpose === "maskable" && i.sizes === "512x512")).toBe(true);
  });

  it("has an opaque 180px icon for iPhone, which shows transparency as black", () => {
    expect(png(href("apple-touch-icon"))).toEqual({ size: "180x180", colourType: 2 });
  });

  it("has a browser tab icon", () => {
    expect(href("icon")).not.toBe("");
    expect(existsSync(publicFile(href("icon")))).toBe(true);
  });
});
