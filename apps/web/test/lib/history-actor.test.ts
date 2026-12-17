import type { HistoryView } from "@hl/shared";
import { describe, expect, it } from "vitest";
import { makeLabels } from "../../src/lib/labels";
import { historyActor } from "../../src/lib/history";
import { AVERY } from "../fakeApi";

const labels = makeLabels({ id: "h", name: "H", timeZone: "UTC", categories: [], parties: [{ id: "p", name: "Riverside", people: [{ id: AVERY, displayName: "Avery" }] }] });
const row = (over: Partial<HistoryView>): HistoryView => ({ id: "h1", subjectKind: "entry", subjectId: "e", action: "create", actorPersonId: AVERY, channel: "ui", at: "2026-12-10T12:00:00Z", before: null, after: {}, reason: null, ...over });

describe("historyActor", () => {
  it("names the Person for the UI", () => expect(historyActor(row({}), labels, null)).toBe("Avery"));
  it("names the agent an agent acted through, from the snapshot", () => {
    expect(historyActor(row({ channel: "mcp", after: { sourceAgent: "claude-chat" } }), labels, null)).toBe("Avery via claude-chat");
  });
  it("falls back to the Entry's agent, then to a plain agent", () => {
    expect(historyActor(row({ channel: "mcp" }), labels, "claude-chat")).toBe("Avery via claude-chat");
    expect(historyActor(row({ channel: "mcp" }), labels, null)).toBe("Avery via an agent");
  });
  it("names the Schedule and the import", () => {
    expect(historyActor(row({ channel: "schedule", actorPersonId: null }), labels, null)).toBe("The Schedule");
    expect(historyActor(row({ channel: "import", actorPersonId: null }), labels, null)).toBe("The import");
  });
});
