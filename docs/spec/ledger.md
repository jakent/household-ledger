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

## Services (M1)
`HouseholdDb` (`apps/server/src/db/household/`) is built for one Household and one actor (`{ personId | null, channel, agentName? }`) and is the only module that queries ledger tables (`layers.test.ts`). HTTP routes and MCP tools are adapters over it. Every method runs in one transaction; History rows are written by one helper (`history.ts`) in that transaction and never updated or deleted.

- **Errors**: services *throw* `LedgerError` (`apps/server/src/errors.ts`) with a stable `code`, a message and structured `details`; a refused write stores nothing. Batches (`draft_expenses`) catch per item. Beyond the codes in [mcp-tools.md § Errors](mcp-tools.md#errors): `invalid_input`, `entry_deleted`, `not_deleted`, `not_confirmed` (delete/restore/flag-like actions that need a confirmed Entry), `wrong_kind` (link a Settlement), `not_linked`, `schedule_due_taken` (another live Entry covers that (Schedule, Due date); names it), `payer_change_needs_shares`, `actor_required` (Notes, Flags and confirm need a Person), `category_archived`, `category_in_use`, `invalid_due_date` (a Due date that is not on its Schedule's day or is before its first Due date), `not_permitted` (a Schedule write outside the UI).
- **Cross-Household ids** (Party, Person, Category, Schedule, Entry, Note, and Parties named in Shares) are `not_found`; so is constructing a `HouseholdDb` for an unknown Household or for an actor of another one.
- **The actor** is `ui` (a Person), `mcp` (a Person and the agent's name) or `schedule`/`import` (no Person); `householdDb()` refuses any other shape with `invalid_input`.
- **Paying Person**: `paid_by_person_id` must belong to the payer Party (`invalid_input`). Changing the payer clears it unless a new one is given.
- **Inputs checked before they reach the database**: a blank `ynab_transaction_id` is none; an unknown settlement method is `invalid_input`; an amount is 1 to 100,000,000,000 cents, a fraction's terms at most 1,000,000 (`invalid_shares`), `limit` a whole number 1 to 200 (never clamped), `assumeConfirmed` at most 200 ids, and `dateFrom`/`dateTo` real dates, all `invalid_input` otherwise.
- **No Source from the UI**: `sourceChat`, `ynabTransactionId` and `duplicateReason` on a create or an edit by a `ui` actor are `invalid_input` (a Person's entries have no Source); `mcp` and `import` may set them. A restore's `duplicateReason` is allowed from the UI.
- **No-op edits**: an edit (Entry or Category) that changes nothing writes no History row and leaves `updated_at` alone. An Entry change and its History row share one timestamp.
- **Agents** (`mcp` channel) edit, discard, link and unlink Drafts only (`editDraft` does an edit and a link or unlink in one transaction: all or nothing); on a confirmed Entry every such call is `not_a_draft`. They may add Notes, raise and resolve Flags, and confirm.
- **Soft delete**: a discarded Draft or deleted Entry keeps its row (`deleted_at`); only a confirmed one can be restored (`not_confirmed` otherwise), and a restore re-runs the YNAB and Due-date checks. A restore refused as a YNAB duplicate can be repeated with `duplicateReason` (recorded as History `reason`); a taken Due date cannot be overridden.
- **Notes on a deleted Entry** cannot be edited or deleted (`entry_deleted`).
- **Duplicate reason** is stored on the Entry and in History only when the YNAB id really was held; a reason given for a free id is dropped. Clearing the YNAB id clears the reason.
- **History snapshots** are the Entry as read (Shares and open Flag included), Note rows, or a Category with its default Shares. Raising a Flag writes a `create` for its Note then `flag` on the Entry; resolving writes `resolve`. An Entry's History includes its Notes' rows. Archiving and unarchiving a Category are `archive` and `unarchive`.
- **Deleted Notes** keep their row; views show `body: null`, History keeps the text.
- **Category defaults** need one rule for every Party of the Household.
- **Archived Categories** are hidden from the default list. `ui` and `mcp` cannot create an Expense in one or move an Expense to one (`category_archived`); existing Expenses and edits that leave the Category alone are unaffected, and `import` may still use one. A Category a live (non-deleted) Schedule uses cannot be archived (`category_in_use`). `unarchiveCategory` reverses it.
- **Near-duplicate**: `findNearDuplicates({ amountCents, date, exceptEntryId })` returns live Entries of any status with the same amount within 3 days either side.
- **Search** orders by date then id (newest first); the cursor is opaque. Amount matches the dollar text (`142.37` also matches `142`). `$` and `,` are dropped from words (`$1,234.50` matches), and case is folded for all of Unicode (`café` matches `CAFÉ NOIR`) by a `fold` function registered on the connection in `openDb`.
- **Balance preview**: `getBalance({ assumeConfirmed: [entryIds] })` returns the Balance as if those live Entries were confirmed (nothing is written; `draftCount` stays real). Unknown, foreign or deleted ids are refused.
- **Confirming a list and Needs a look** (added with the API): `confirmEntries(ids)` confirms each Draft in its own transaction and reports `{id, entry}` or `{id, error}` per id; `needsALook()` returns the Drafts and the Entries with an open Flag (newest first, at most 200 each).
