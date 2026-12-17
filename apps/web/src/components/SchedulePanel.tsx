import type { EntryView, ScheduleView } from "@hl/shared";
import { useState } from "react";
import { fullDate } from "../lib/format";
import { dueDateOptions } from "../lib/schedules";
import { ActionBar } from "./ActionBar";

interface Props {
  entry: EntryView;
  schedules: ScheduleView[];
  today: string;
  onLink: (scheduleId: string, dueDate?: string) => Promise<boolean>;
  onUnlink: () => Promise<boolean>;
}

/** Links an Expense to a Schedule at one of its Due dates, or unlinks it. Nothing for a Settlement. */
export function SchedulePanel({ entry, schedules, today, onLink, onUnlink }: Props) {
  const [scheduleId, setScheduleId] = useState("");
  const [dueDate, setDueDate] = useState("");
  if (entry.kind !== "expense") return null;
  if (entry.scheduleId) {
    return <ActionBar><button className="btn ghost" type="button" onClick={() => void onUnlink()}>Unlink from Schedule</button></ActionBar>;
  }
  const linked = schedules.find((s) => s.id === scheduleId);
  if (schedules.length === 0) return null;
  const choose = (id: string) => {
    setScheduleId(id);
    const s = schedules.find((x) => x.id === id);
    setDueDate(s?.next && dueDateOptions(s, today).includes(s.next.dueDate) ? s.next.dueDate : "");
  };
  return (
    <form className="card" onSubmit={(e) => (e.preventDefault(), linked && void onLink(linked.id, dueDate || undefined))}>
      <label className="field">Schedule
        <select value={scheduleId} onChange={(e) => choose(e.target.value)}>
          <option value="">Choose a Schedule</option>
          {schedules.map((s) => <option key={s.id} value={s.id}>{s.description}</option>)}
        </select>
      </label>
      {linked && (
        <label className="field">Due date
          <select value={dueDate} onChange={(e) => setDueDate(e.target.value)}>
            <option value="">No particular Due date</option>
            {dueDateOptions(linked, today).map((d) => <option key={d} value={d}>{fullDate(d)}</option>)}
          </select>
        </label>
      )}
      <button className="btn ghost" type="submit" disabled={!linked}>Link to Schedule</button>
    </form>
  );
}
