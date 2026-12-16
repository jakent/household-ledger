# Schedules

From [Schedule behaviour](https://github.com/jakent/household-ledger/issues/4) and, by assumption, [Hosting, database and Schedule clock](https://github.com/jakent/household-ledger/issues/9).

## Due dates
- Monthly, on `day_of_month` (1–28), starting at `first_due_date`, in the Household time zone. On create, `first_due_date` must itself fall on `day_of_month` (`invalid_due_date`); a first Due date in the past is caught up by the clock. A Schedule has a Category (required, and not archived when chosen) and Share rules for the non-paying Parties, defaulting to the Category's.
- A Due date is **postable** when: it is ≥ `post_from`; it is ≤ today (Household time zone); it isn't in `schedule_skip`; the Schedule isn't paused, deleted or Ended; and no live Entry holds (schedule_id, due_date).

## Posting
- Each postable Due date gets one confirmed Expense dated on that Due date: the Schedule's amount, payer, Category and Share rules, channel `schedule`, no actor, no Source.
- With an end-by-total condition, the posting is `min(amount, total − paid so far)` and nothing posts once that is zero.
- Uniqueness on (schedule_id, due_date) is what prevents a double post. A clash is treated as "already posted", not as an error.

## The clock
In-process (`startClock`). It runs once at startup and then every 15 minutes, and posts every postable Due date for every Schedule, oldest first, one transaction per Expense (`postDue`). Each Expense is decided inside its own write transaction from what is stored at that moment, which is what makes two instances harmless: the second finds the Due date taken. A Due date that cannot be posted (its Shares no longer resolve for a shortened last amount, say) is reported in the run's `failures`; that Schedule waits at that date and the others go on. It needs no state of its own, so a crash, a restart or two instances are harmless. Its `now` is injectable for tests. "Today" is computed in the Household's time zone, which the clock reads from `household.time_zone`.

## Paid so far and Ended
- Paid so far = sum of `amount_cents` of the confirmed, non-deleted Expenses linked to the Schedule, as they now stand.
- Ended when: `count` and linked confirmed Expenses ≥ N; `date` and today > end_date; `total` and paid so far ≥ total. Derived, so unlinking can un-end it.
- The clock applies the end condition Due date by Due date, so a `date` end never loses a Due date on or before `end_date` that was not yet posted when the date passed; no Due date after it posts. Within one run, a count or total is applied as each Expense is posted.
- Skipped and paused Due dates don't count toward N (they produce no Expense).

## post_from
`post_from` is the earliest Due date the clock may post. It starts at `first_due_date` and moves forward when catch-up must not happen:
- **Resume** after a pause: `post_from` = the first Due date ≥ today. Paused months are never caught up.
- **Changing the end condition** of an Ended Schedule: `post_from` = the first Due date after today.
- Changing amount, Shares, payer, Category or day affects only future postings: `post_from` = the first Due date after today with the new day. A change of description alone leaves `post_from` alone. A payer change must give Shares again (`payer_change_needs_shares`). A day change drops skips that are no longer Due dates.

## Linking
Any Expense can be linked to at most one Schedule (with or without a Due date) and unlinked. Linking and unlinking go into History.
- A Due date given on create or link must be a real Due date of that Schedule: on its `day_of_month` and not before its `first_due_date` (`invalid_due_date` otherwise).
- A Draft holding a (Schedule, Due date) blocks the clock for that date, like any live Entry: it shows in Needs a look, and once it is discarded the next clock run posts the date as usual. No extra state is needed.

## Who
Any Person, in the UI only: create, edit (end condition included; `{ kind: "none" }` removes it), pause, resume, skip and unskip a Due date, delete (soft; the Expenses it posted stay linked and in the Balance). Any other channel (`mcp`, `schedule`, `import`) is refused with `not_permitted`; agents read Schedules and can link a Draft at drafting time.
- Pausing a paused Schedule, resuming one that is not paused, skipping a skipped Due date and unskipping one that is not skipped change nothing and write no History.
- A Due date to skip or unskip must be a real Due date of the Schedule that is today or later (`invalid_due_date`); skipping one already held by a live Entry is `schedule_due_taken`. Unskip is recorded in History as `edit` (there is no `unskip` action).
- History: `create`, `edit`, `pause`, `resume`, `skip`, `delete`, with the whole Schedule (Shares and skips) before and after.

## Preview
For each Schedule: next Due date and amount (respecting skips, the total remainder and Ended), paid so far, and the remaining amount, postings or end date, plus for a total the projected date of the last posting.
