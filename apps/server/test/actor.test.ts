import { describe, expect, it } from "vitest";
import { householdDb } from "../src/db/household";
import { makeWorld } from "./fixtures";
import { refusal } from "./helpers";

describe("the actor", () => {
  const w = makeWorld();
  const build = (actor: Record<string, unknown>) => () => householdDb(w.db, w.householdId, actor as never);
  const avery = w.person("Avery");

  it("accepts each valid shape", () => {
    expect(build({ channel: "ui", personId: avery })).not.toThrow();
    expect(build({ channel: "mcp", personId: avery, agentName: "Claude" })).not.toThrow();
    expect(build({ channel: "schedule", personId: null })).not.toThrow();
    expect(build({ channel: "import", personId: null })).not.toThrow();
  });

  it("refuses ui without a Person", () => {
    expect(refusal(build({ channel: "ui", personId: null })).code).toBe("invalid_input");
  });

  it("refuses mcp without a Person or an agent name", () => {
    expect(refusal(build({ channel: "mcp", personId: null, agentName: "Claude" })).code).toBe("invalid_input");
    expect(refusal(build({ channel: "mcp", personId: avery })).code).toBe("invalid_input");
    expect(refusal(build({ channel: "mcp", personId: avery, agentName: "  " })).code).toBe("invalid_input");
  });

  it("refuses schedule and import with a Person", () => {
    expect(refusal(build({ channel: "schedule", personId: avery })).code).toBe("invalid_input");
    expect(refusal(build({ channel: "import", personId: avery })).code).toBe("invalid_input");
  });

  it("refuses an unknown channel", () => {
    expect(refusal(build({ channel: "sms", personId: avery })).code).toBe("invalid_input");
  });
});
