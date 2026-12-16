# Schedules

From [Schedule behaviour](https://github.com/jakent/household-ledger/issues/4) and, by assumption, [Hosting, database and Schedule clock](https://github.com/jakent/household-ledger/issues/9).

## Due dates
- Monthly, on `day_of_month` (1–28), starting at `first_due_date`, in the Household time zone. On create, `first_due_date` must itself fall on `day_of_month` (`invalid_due_date`); a first Due date in the past is caught up by the clock. A Schedule has a Category (required, and not archived when chosen) and Share rules for the non-paying Parties, defaulting to the Category's.
- A Due date (a month's, on the current `day_of_month`) is **postable** when: it is ≥ `post_from`; it is ≤ today (Household time zone); it isn't in `schedule_skip`; the Schedule isn't paused, deleted or Ended; there is **no `schedule_posting` row for its month**; and **no live Entry** (any status, a Draft included) is linked to the Schedule with a `due_date` in that month.
- Skips are set only by a Person. Nothing the clock or an Expense write does adds one.

## Posting
- Each postable Due date gets one confirmed Expense dated on that Due date: the Schedule's amount, payer, Category and Share rules, channel `schedule`, no actor, no Source.
- With an end-by-total condition, the posting is `min(amount, total − paid so far)` and nothing posts once that is zero.
- Double posting is prevented by the clock itself: each Expense is decided and written in one write transaction (SQLite `BEGIN IMMEDIATE`) that reads the Schedule and its Entries inside it, so a second run either waits and then finds the date taken, or went first. The unique index on (schedule_id, due_date) is only the backstop; a date already held is simply not postable, never an error.
- **Drafts are pending.** For the end condition, a Draft holding a (Schedule, Due date) counts as if confirmed: its amount toward a total and 1 toward a count (a Draft with no Due date does not). With total 1000, amount 300 and a Draft for January the clock posts 300, 300, 100, and confirming the Draft makes exactly 1000. Displayed paid so far stays confirmed-only.
- **The clock records each month it posts.** In the same transaction as the Expense it inserts a `schedule_posting` row (`schedule_id`, `month` `YYYY-MM`, `due_date`, `entry_id`, `posted_at`; PK (schedule_id, month)). The row stays whatever becomes of the Expense, so a posting that is deleted, unlinked or re-linked to another Schedule is never posted again, and a change of day cannot post a month twice. Restoring it, or linking it back, just re-checks `schedule_due_taken`.
- **A deleted or unlinked manual Expense or Draft frees its month** (it has no posting row), so the clock may then post it, as after a discard.
- Two clocks, or a rerun, give one posting row and one Expense per month: the primary key and the (schedule_id, due_date) unique index on `entry` are backstops.

## The clock
In-process (`startClock`, started with the server by `startServer` in `src/server.ts`, which on SIGTERM or SIGINT stops accepting connections, tells open keep-alive clients to close, cuts any connection still open after 10 seconds, then stops the clock and closes the database; a second signal exits at once. The clock starts only once the port is listening, so a failed start writes nothing). It runs once at startup and then every 15 minutes, and posts every postable Due date for every Schedule, oldest first, one transaction per Expense (`postDue`). Each Expense is decided inside its own write transaction from what is stored at that moment, which is what makes two instances harmless: the second finds the Due date taken. Any error with one Schedule (a `LedgerError` by its code, anything else as `internal`) is reported in the run's `failures`; that Schedule waits and the others go on, and the run never aborts. A posting that does not advance past the one just posted stops that Schedule with a failure rather than looping. The clock logs failures by default (Schedule id and code only). A Schedule's view carries `blockedReason` (`invalid_shares` when its next posting's Shares no longer resolve for the amount, e.g. a shortened last one). It needs no state of its own, so a crash, a restart or two instances are harmless. Its `now` is injectable for tests. "Today" is computed in the Household's time zone, which the clock reads from `household.time_zone`.

## Paid so far and Ended
- Paid so far = sum of `amount_cents` of the confirmed, non-deleted Expenses linked to the Schedule, as they now stand.
- Ended when: `count` and linked confirmed Expenses ≥ N; `date` and today > end_date and no missed Due date on or before it is still to post; `total` and paid so far ≥ total. Derived, so unlinking can un-end it. `ended` and the next Due date come from the same derivation, so a missed posting before a passed end date shows as next and the Schedule is not Ended until it is posted.
- The clock applies the end condition Due date by Due date, so a `date` end never loses a Due date on or before `end_date` that was not yet posted when the date passed; no Due date after it posts. Within one run, a count or total is applied as each Expense is posted.
- Skipped and paused Due dates don't count toward N (they produce no Expense).

## post_from
`post_from` is the earliest Due date the clock may post. It starts at `first_due_date` and moves forward when catch-up must not happen:
- **Resume** after a pause: `post_from` = the first Due date ≥ today, never earlier than the current `post_from`. Paused months are never caught up.
- **Changing the end condition** of an Ended Schedule: `post_from` = the first Due date after today.
- **Un-ending**: if a write to an Entry (edit amount, delete, unlink…) takes a Schedule from Ended to not Ended, `post_from` = the first Due date after today in the same transaction (History on the Schedule as `edit`). A total finished in April and edited down in December posts next in January, not May.
- Changing amount, Shares, payer, Category or day affects only future postings, once the Schedule has at least one `schedule_posting` row or linked Entry holding a Due date (fixing a typo before the first posting keeps the catch-up): `post_from` = the later of itself and the first Due date (with the new rule) after today. It never moves backwards on any change. There is no month bound: the recorded months stop a day change double posting (Feb 10 posted, day changed 10 to 20 on Feb 11: `post_from` is Feb 20, but February is recorded, so the next posting is Mar 20; the same if the Feb posting was deleted first). A change of description alone leaves `post_from` alone. A payer change must give Shares again (`payer_change_needs_shares`). A day change drops skips that are no longer Due dates. The `post_from` policy is the pure `nextPostFrom` in `@hl/shared`.

## Linking
Any Expense can be linked to at most one Schedule (with or without a Due date) and unlinked. Linking and unlinking go into History.
- A Due date given on create or link must be a real Due date of that Schedule: on its `day_of_month` and not before its `first_due_date` (`invalid_due_date` otherwise).
- A live Entry linked with a Due date, a Draft included, holds that Due date's month: the clock leaves the month alone. A Draft shows in Needs a look, and once it is discarded (or a manual Expense deleted or unlinked) the next clock run posts the month as usual.
- Deleting, unlinking, restoring or re-linking an Expense never touches skips or `post_from` (apart from un-ending). Create, link and restore re-check the Due date **by month**, as the clock and skips do, and refuse with `schedule_due_taken` when a live Entry linked to the Schedule holds a Due date in that month (a Draft included) or the Schedule has a `schedule_posting` row for it (whatever became of that Expense; the Expense the row names may itself be restored or re-linked to its month). So a manual Expense that held Feb 10, deleted, with the day then changed to 20 and the clock posting Feb 20, cannot be restored: February is covered. Likewise once the clock has posted a month and that Expense is deleted, no other Expense can be linked into the month: restore the posted one instead.

## Who
Any Person, in the UI only: create, edit (end condition included; `{ kind: "none" }` removes it), pause, resume, skip and unskip a Due date, delete (soft; the Expenses it posted stay linked and in the Balance). Any other channel (`mcp`, `schedule`, `import`) is refused with `not_permitted`; agents read Schedules and can link a Draft at drafting time.
- Pausing a paused Schedule, resuming one that is not paused, skipping a skipped Due date and unskipping one that is not skipped change nothing and write no History.
- A Due date to skip must be a real Due date of the Schedule, past or future (`invalid_due_date`); skipping a month that has a `schedule_posting` row or a live linked Entry is `schedule_due_taken`. Unskip needs a real Due date that is today or later. Unskip is recorded in History as `edit` (there is no `unskip` action).
- History: `create`, `edit`, `pause`, `resume`, `skip`, `delete`, with the whole Schedule (Shares and skips) before and after.

## Preview
For each Schedule: next Due date and amount (respecting skips, the total remainder and Ended), paid so far, and the remaining amount, postings or end date, plus for a total the projected date of the last posting.
