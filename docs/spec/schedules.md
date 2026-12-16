# Schedules

From [Schedule behaviour](https://github.com/jakent/household-ledger/issues/4) and, by assumption, [Hosting, database and Schedule clock](https://github.com/jakent/household-ledger/issues/9).

## Due dates
- Monthly, on `day_of_month` (1–28), starting at `first_due_date`, in the Household time zone. On create, `first_due_date` must itself fall on `day_of_month` (`invalid_due_date`); a first Due date in the past is caught up by the clock. A Schedule has a Category (required, and not archived when chosen) and Share rules for the non-paying Parties, defaulting to the Category's.
- A Due date is **postable** when: it is ≥ `post_from`; it is ≤ today (Household time zone); it isn't in `schedule_skip`; the Schedule isn't paused, deleted or Ended; and no live Entry holds (schedule_id, due_date).

## Posting
- Each postable Due date gets one confirmed Expense dated on that Due date: the Schedule's amount, payer, Category and Share rules, channel `schedule`, no actor, no Source.
- With an end-by-total condition, the posting is `min(amount, total − paid so far)` and nothing posts once that is zero.
- Double posting is prevented by the clock itself: each Expense is decided and written in one write transaction (SQLite `BEGIN IMMEDIATE`) that reads the Schedule and its Entries inside it, so a second run either waits and then finds the date taken, or went first. The unique index on (schedule_id, due_date) is only the backstop; a date already held is simply not postable, never an error.
- **Drafts are pending.** For the end condition, a Draft holding a (Schedule, Due date) counts as if confirmed: its amount toward a total and 1 toward a count (a Draft with no Due date does not). With total 1000, amount 300 and a Draft for January the clock posts 300, 300, 100, and confirming the Draft makes exactly 1000. Displayed paid so far stays confirmed-only.
- **A removed posting stays removed.** Only a confirmed Expense created by the Schedule (channel `schedule`) that holds a Due date adds a `schedule_skip` for it, and only when it is deleted or unlinked from its Schedule, including re-linked to a *different* Schedule (History on the Schedule as `skip`). Restoring it or linking it back removes that skip (History `edit`). Re-linking to the same Schedule, on the same or another Due date, never skips; Drafts and manual Expenses never skip (discarding a Draft adds none).

## The clock
In-process (`startClock`). It runs once at startup and then every 15 minutes, and posts every postable Due date for every Schedule, oldest first, one transaction per Expense (`postDue`). Each Expense is decided inside its own write transaction from what is stored at that moment, which is what makes two instances harmless: the second finds the Due date taken. Any error with one Schedule (a `LedgerError` by its code, anything else as `internal`) is reported in the run's `failures`; that Schedule waits and the others go on, and the run never aborts. A posting that does not advance past the one just posted stops that Schedule with a failure rather than looping. The clock logs failures by default (Schedule id and code only). A Schedule's view carries `blockedReason` (`invalid_shares` when its next posting's Shares no longer resolve for the amount, e.g. a shortened last one). It needs no state of its own, so a crash, a restart or two instances are harmless. Its `now` is injectable for tests. "Today" is computed in the Household's time zone, which the clock reads from `household.time_zone`.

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
- Changing amount, Shares, payer, Category or day affects only future postings, once some live linked Entry holds a Due date (fixing a typo before the first posting keeps the catch-up): `post_from` = the first Due date (with the new day) that is after today **and** in a month after the latest Due date held by a live linked Entry, so a day change never posts a month twice (Feb 10 posted, day changed 10 to 20 on Feb 11: next posting is Mar 20). `post_from` never moves backwards on any change. A change of description alone leaves `post_from` alone. A payer change must give Shares again (`payer_change_needs_shares`). A day change drops skips that are no longer Due dates. The `post_from` policy is the pure `nextPostFrom` in `@hl/shared`.

## Linking
Any Expense can be linked to at most one Schedule (with or without a Due date) and unlinked. Linking and unlinking go into History.
- A Due date given on create or link must be a real Due date of that Schedule: on its `day_of_month` and not before its `first_due_date` (`invalid_due_date` otherwise).
- A Draft holding a (Schedule, Due date) blocks the clock for that date, like any live Entry: it shows in Needs a look, and once it is discarded the next clock run posts the date as usual. No extra state is needed.

## Who
Any Person, in the UI only: create, edit (end condition included; `{ kind: "none" }` removes it), pause, resume, skip and unskip a Due date, delete (soft; the Expenses it posted stay linked and in the Balance). Any other channel (`mcp`, `schedule`, `import`) is refused with `not_permitted`; agents read Schedules and can link a Draft at drafting time.
- Pausing a paused Schedule, resuming one that is not paused, skipping a skipped Due date and unskipping one that is not skipped change nothing and write no History.
- A Due date to skip must be a real Due date of the Schedule, past or future (`invalid_due_date`); skipping one held by a live Entry is `schedule_due_taken`. Unskip needs a real Due date that is today or later. Unskip is recorded in History as `edit` (there is no `unskip` action).
- History: `create`, `edit`, `pause`, `resume`, `skip`, `delete`, with the whole Schedule (Shares and skips) before and after.

## Preview
For each Schedule: next Due date and amount (respecting skips, the total remainder and Ended), paid so far, and the remaining amount, postings or end date, plus for a total the projected date of the last posting.
