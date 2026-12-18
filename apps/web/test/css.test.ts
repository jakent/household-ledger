import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(import.meta.dirname, "../src/global.css"), "utf8");

/** The declaration of `property` in the rule whose selector is exactly `selector`. */
function declared(selector: string, property: string): string {
  const esc = selector.replace(/[.[\]"=()]/g, "\\$&");
  for (const rule of css.matchAll(new RegExp(`(?:^|[}\\s])${esc}\\s*\\{([^}]*)\\}`, "gm"))) {
    const m = new RegExp(`(?:^|;|\\s)${property}:\\s*([^;]+)`).exec(rule[1]!);
    if (m) return m[1]!.trim();
  }
  throw new Error(`no ${property} on ${selector}`);
}

const channel = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("colour contrast (WCAG AA: 4.5:1 for text)", () => {
  it.each([".pill.flag", ".pill.draft", ".pill.agent", ".pill.sched"])("%s", (selector) => {
    expect(contrast(declared(selector, "color"), declared(selector, "background"))).toBeGreaterThanOrEqual(4.5);
  });

  it("a disabled button's text on its flat background", () => {
    const bg = css.match(/--chip: (#[0-9a-f]{6})/)![1]!;
    expect(contrast(declared(".btn:disabled, .btn.ok:disabled, .btn.flag:disabled, .btn.danger:disabled", "color"), bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("the Home badge's white text", () => {
    const bg = css.match(/--flag-strong: (#[0-9a-f]{6})/)![1]!;
    expect(contrast("#ffffff", bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("an Entry's owe and owed colours on a card", () => {
    expect(contrast(declared(".entry-part.owe", "color").split(";")[0]!, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(declared(".entry-part.owed", "color"), "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });
});

describe("touch targets and zoom", () => {
  it("chips and Note buttons are at least 44px tall", () => {
    expect(declared(".chip", "min-height")).toBe("44px");
    expect(declared(".touch", "min-height")).toBe("44px");
  });

  it("inputs are at least 16px, so iOS does not zoom the page", () => {
    expect(declared("input, select, textarea", "font-size")).toBe("max(16px, var(--rem))");
  });

  it("the root follows the phone's own text size", () => {
    expect(css).toMatch(/^html \{[^}]*font: 100% system-ui[^}]*font: -apple-system-body;/m);
  });
});

describe("long titles", () => {
  it("an Entry or Schedule title keeps its words whole beside the amount: it asks for room first, and the amount wraps below", () => {
    expect(declared(".title-row > .grow", "flex")).toBe("1 1 calc(12 * var(--rem))");
    expect(declared(".title-row > .grow", "overflow-wrap")).toBe("break-word");
    expect(declared(".entry-title", "overflow-wrap")).toBe("break-word");
  });
});

describe("links", () => {
  const color = (name: string, scope = ":root") => declared(scope, `--${name}`);

  it("read as links without an underline: semibold, and the link colour at least 3:1 against the text around them", () => {
    expect(declared("a:not([class]), .link", "text-decoration")).toBe("none");
    expect(declared("a:not([class]), .link", "font-weight")).toBe("600");
    expect(contrast(color("us"), color("ink"))).toBeGreaterThanOrEqual(3);
    expect(contrast(color("us"), "#ffffff")).toBeGreaterThanOrEqual(4.5);
  });

  it("are underlined again in higher contrast, where the link colour is too close to the text", () => {
    expect(declared('html[data-contrast="true"] a:not([class]), html[data-contrast="true"] .link', "text-decoration")).toBe("underline");
  });

  it("are tall enough to tap where they stand alone: Back and the links under a list", () => {
    expect(declared(".back, .more a", "min-height")).toBe("44px");
  });
});
