import { expect, it } from "vitest";
import { z } from "zod";
import "../src/zod-config";

it("turns off zod's code generation, which the Content-Security-Policy would report", () => {
  expect(z.core.globalConfig.jitless).toBe(true);
});
