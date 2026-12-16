# Ledger rules

From [Data model](https://github.com/jakent/household-ledger/issues/6), [Mobile-first UI](https://github.com/jakent/household-ledger/issues/5) and [MCP tool surface](https://github.com/jakent/household-ledger/issues/8).

## Shares and rounding
- A Share is a fraction (`1/2`) or an exact amount in cents. No percentages or adjustments.
- Resolved at write time: each non-paying Party's `owed_cents` = floor(amount × n / d) or its exact amount; the payer's row takes the remainder. If the non-payers' total is more than the amount, the write is refused.
- Leaving Shares out on a new Expense uses its Category's defaults; with no Category, that's an error. Changing a Category default never touches existing Expenses.
- Changing the amount re-resolves every Share from its rules. Changing the payer requires Shares to be given again (or the Category defaults to be reapplied explicitly).
- Imported Shares are `amount` rules with the exact cents.

## Balance
Derived for each pair of Parties from **confirmed, non-deleted** Entries:
- Expense paid by P: each other Party Q owes P its `owed_cents`.
- Settlement from Q to P: reduces what Q owes P by `amount_cents` (it can go past zero; the direction then flips).
The Opening Balance is just the sum of imported Entries.

## Drafts and confirming
- Agent writes (channel `mcp`) create Drafts. UI writes create confirmed Entries; a Schedule posting and an import write confirmed Entries.
- Confirm: Draft → confirmed, recording `confirmed_by_person_id` and `confirmed_at`. Any Person of the Household may confirm any Draft. Confirming twice is an error, not a no-op.
- Discard: Drafts only; it soft-deletes the Draft (freeing its YNAB id).
- No expiry.
- Agents edit only Drafts. Confirmed Entries are edited, deleted and restored in the UI only.

## YNAB duplicate rule
A write whose `ynab_transaction_id` is on another live Entry (any status) is refused with a `duplicate_ynab_transaction` error naming that Entry (id, kind, status, date, amount, description). Repeating it with `duplicate_reason` succeeds, and the reason goes into History. Deleted and discarded Entries don't count.

## Notes
- Thread per Entry; author and time. Only the author edits or deletes. A deleted Note leaves a marker. Edits and deletes go into History with the text before and after.
- A Note written through MCP has the token's Person as author and channel `mcp`.

## Flags
- Only on confirmed Entries; explained by a Note created with it. At most one open Flag per Entry.
- The Person who raised a Flag can't resolve it. Resolving may add a resolution Note.

## History
Every write to an Entry, Note, Schedule or Category appends a History row in the same transaction: actor (null for Schedule and import), channel, before and after snapshots.

## Search
One query string; every word must match (case-insensitive `LIKE`) at least one of: description, Category name, a live Note body, `source_chat`, paying Party name, a Note author's name, amount (`142.37`, also `142`) and date (`2026-12`). Covers imported Entries. Filters: kind, status, open Flag, has Source agent, has Notes, Category, Schedule, date range, include deleted. Newest first, cursor paginated.
