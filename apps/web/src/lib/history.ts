import type { HistoryView } from "@hl/shared";
import type { Labels } from "./labels";

const agentOf = (snapshot: unknown) => {
  const name = (snapshot as { sourceAgent?: unknown } | null)?.sourceAgent;
  return typeof name === "string" && name ? name : null;
};

/** Who is behind a History row: the Person, "Avery via <agent>" for an agent, or the Schedule or import that wrote it. */
export function historyActor(h: HistoryView, labels: Labels, entryAgent: string | null): string {
  const person = h.actorPersonId ? labels.person(h.actorPersonId) : null;
  if (h.channel === "mcp") return `${person ?? "Someone"} via ${agentOf(h.after) ?? agentOf(h.before) ?? entryAgent ?? "an agent"}`;
  if (h.channel === "schedule") return person ? `${person} via the Schedule` : "The Schedule";
  if (h.channel === "import") return person ? `${person} via the import` : "The import";
  return person ?? "Someone";
}
