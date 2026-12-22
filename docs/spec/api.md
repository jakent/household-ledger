# JSON API

The routes under `/api` that the web UI calls ([ui.md](ui.md)). Each is a thin adapter: the body or query is validated with a zod schema from `packages/shared/src/api.ts` (strict: an unknown field is refused), then one `householdDb` call ([ledger.md](ledger.md)), then JSON. Response shapes (`MeView`, `HouseholdWithCategories`, `NeedsALook`, `ConfirmResult`, `DisplayPreferences`, the Entry, Category and Schedule views) are in `packages/shared/src/views.ts`; the service input types are derived from the request schemas in `api.ts`, so a renamed field fails typecheck. Account and auth routes are in [auth.md](auth.md); Schedules are in the section below; the rules are [schedules.md](schedules.md).

## Rules for every route
- Private routes need the session cookie (else 401 `unauthenticated`). A write (anything but GET/HEAD) must carry this app's `Origin` (else 403 `not_permitted`). Bodies are JSON, at most 64 KB, and a request with a body must say `Content-Type: application/json` exactly (a parameter such as `; charset=utf-8` is fine; `text/plain; x=application/json` is not), else 415 `unsupported_media_type`: a second guard beside the Origin check. The account and sign-in routes ([auth.md](auth.md)) follow the same rules: the same 415, and strict schemas (unknown field 400). A request with no body at all (resolve a Flag, restore) is fine.
- Amounts are integer cents, dates `YYYY-MM-DD`, ids strings. Invalid input is 400 `invalid_input` with `details.fields`; never a 500.
- Errors are `{code, message, details}`. Statuses: 400 `invalid_input`, `invalid_shares`, `no_shares_and_no_category`, `wrong_kind`, `payer_change_needs_shares`, `invalid_due_date`; 403 `not_note_author`, `cannot_resolve_own_flag`; 404 `not_found` (also for another Household's ids); 409 `duplicate_ynab_transaction` (`details.entry` is the holding Entry), `not_a_draft`, `not_confirmed`, `not_deleted`, `entry_deleted`, `not_linked`, `schedule_due_taken`, `flag_on_draft`, `flag_already_open`, `category_archived`, `category_in_use`; 415 `unsupported_media_type`.
- Limits, enforced in the service (so agents get them too) and stated in the schemas: an Entry or Share amount is 1 to 100,000,000,000 cents; a fraction's numerator and denominator are at most 1,000,000; `limit` is a whole number 1 to 200 (else 400, never clamped); `assumeConfirmed` and a confirm list name at most 200 ids; a Category name is at most 60 characters; a description (Entry or Schedule) is at most 200 characters and a Note body, Flag note or resolution note at most 2,000; a count end condition is 1 to 1,200 Expenses and a total end is 1 to 100,000,000,000 cents; every date, including `dateFrom` and `dateTo`, is a real calendar date.
- **No Source from the UI.** An Entry a Person types in has no Source ([GLOSSARY](../../GLOSSARY.md)): `sourceChat`, `ynabTransactionId` and `duplicateReason` are not in the create or edit bodies, and the service refuses them from a `ui` actor (400 `invalid_input`). Only agents (Drafts, [mcp-tools.md](mcp-tools.md)) and imports write them. A restore may still repeat with `duplicateReason` when a Draft or import holds the YNAB id.
- Written by a Person in the UI, an Entry is confirmed at once; only agents write Drafts.

## Household and display
| Route | Body / query | Result | Errors |
|---|---|---|---|
| `GET /api/me` | | `{person: {id, householdId, partyId, displayName}, household: {id, name, timeZone}}` | 401 |
| `GET /api/household` | | `{id, name, timeZone, parties: [{id, name, people: [{id, displayName}]}], categories: Category[]}` (Categories not archived) | 401 |
| `GET /api/me/preferences` | | `{textSize 0-3, bold, highContrast}` | 401 |
| `PATCH /api/me/preferences` | any of `textSize` (0-3), `bold`, `highContrast`; `{}` changes nothing and returns the current ones | the preferences | 400 |

## Categories
| Route | Body / query | Result | Errors |
|---|---|---|---|
| `GET /api/categories` | `?includeArchived=true` | `Category[]` | 400 |
| `POST /api/categories` | `{name, shares}`: a rule for every Party | 201 Category | 400 `invalid_shares` |
| `PATCH /api/categories/:id` | `{name?, shares?}` | Category | 400, 404 |
| `POST /api/categories/:id/archive` | | Category | 404, 409 `category_in_use` |
| `POST /api/categories/:id/unarchive` | | Category | 404 |

A rule is `{rule: "fraction", numerator, denominator}` or `{rule: "amount", amountCents}`.

## Balance and Needs a look
| Route | Body / query | Result | Errors |
|---|---|---|---|
| `GET /api/balance` | `?assumeConfirmed=id,id` (preview; writes nothing) | `{pairs: [{debtorPartyId, creditorPartyId, cents}], draftCount, openFlagCount}`; blank ids in the list are skipped, at most 200 | 400, 404 |
| `GET /api/needs-a-look` | | `{drafts: Entry[], flagged: Entry[]}`: every Draft and every Entry with an open Flag, newest first, at most 200 of each; deleted Entries are left out | |

## Entries
"Latest Entries" is `GET /api/entries?limit=5` (add `status=confirmed` to leave Drafts out).

| Route | Body / query | Result | Errors |
|---|---|---|---|
| `GET /api/entries` | `text, kind, status, hasOpenFlag, hasSourceAgent, hasNotes, categoryId, scheduleId, dateFrom, dateTo, includeDeleted, cursor, limit` ([ledger.md § Search](ledger.md#search)) | `{entries: Entry[], nextCursor \| null}` | 400 |
| `GET /api/entries/:id` | | Entry with `notes`, `flags`, `history` (Shares and Source are on the Entry) | 404 |
| `POST /api/entries` | Expense `{kind: "expense", date, amountCents, payerPartyId, description?, paidByPersonId?, categoryId?, shares?, scheduleId?, dueDate?}` or Settlement `{kind: "settlement", date, amountCents, payerPartyId, payeePartyId, method?: venmo\|zelle\|cash\|other, description?}` | 201 Entry | 400 (incl. `invalid_due_date`), 404, 409 `schedule_due_taken` |
| `PATCH /api/entries/:id` | any of `date, amountCents, description, payerPartyId, paidByPersonId \| null, categoryId \| null, shares, reapplyCategoryDefaults, payeePartyId, settlementMethod \| null` | Entry | 400, 404, 409 `entry_deleted` |
| `POST /api/entries/:id/confirm` | | Entry | 404, 409 `not_a_draft`, `entry_deleted` |
| `POST /api/entries/confirm` | `{ids: [1..200]}` | `{results: [{id, entry} \| {id, error: {code, message, details}}]}`; each in its own transaction | 400 |
| `POST /api/entries/:id/discard` | | Entry (Draft only) | 404, 409 `not_a_draft`, `entry_deleted` |
| `DELETE /api/entries/:id` | | Entry, soft-deleted (confirmed only) | 404, 409 `not_confirmed`, `entry_deleted` |
| `POST /api/entries/:id/restore` | `{duplicateReason?}` | Entry | 404, 409 `not_deleted`, `duplicate_ynab_transaction`, `schedule_due_taken` |
| `PUT /api/entries/:id/schedule` | `{scheduleId, dueDate?}` | Entry | 400 `invalid_due_date`, 404, 409 `schedule_due_taken`, `entry_deleted` |
| `DELETE /api/entries/:id/schedule` | | Entry | 404, 409 `not_linked`, `entry_deleted` |

## Export
The Household's confirmed, live Entries as a spreadsheet file ([GLOSSARY: Export](../../GLOSSARY.md)). From [Backups beyond Litestream](https://github.com/jakent/household-ledger/issues/34). Not a backup: that is the Snapshot ([server.md § Snapshot route](server.md#snapshot-route)).

| Route | Body / query | Result | Errors |
|---|---|---|---|
| `GET /api/export/entries.csv` | | CSV, `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="entries-<today in the Household time zone>.csv"` | 401 |

- **Rows**: every confirmed Entry that isn't deleted (what the Balance is made of), oldest first by `date`, then `created_at`, then id. No Drafts, no deleted Entries, no totals row.
- **Columns**, in order: `Date`, `Kind` (`Expense` / `Settlement`), `Description`, `Amount`, `Paid by Party`, `Paid by Person`, `Paid to Party` (Settlement), `Method` (Settlement), `Category`, `Schedule`, then one `<Party name> owes` per Party of the Household in the order of `GET /api/household` (an Expense's Share `owed_cents`; empty for a Settlement), then `Entered via` (`ui`, `mcp`, `schedule`, `import`), `Agent` (`source_agent`), `Confirmed at` (UTC ISO), `Entry id`.
- **Money** is a plain decimal with two places (`1234.50`): no `$`, no thousands separator, so a spreadsheet reads it as a number. One shared helper, `centsToDecimal` beside `formatCents` in `packages/shared/src/money.ts`.
- **Format**: RFC 4180 (comma, CRLF, a field with a comma, quote, CR or LF is quoted and its quotes doubled), UTF-8 with a byte-order mark so spreadsheets read accents, one header row.
- **Formula injection**: a text field (names, descriptions, Category and Schedule names) that starts with `=`, `+`, `-`, `@`, a tab or a CR gets a `'` in front, so a spreadsheet shows it as text and never runs it. Money, dates and ids are never prefixed.
- The Household is the session's, as everywhere; an Export has nothing of another Household.

## Notes and Flags
| Route | Body | Result | Errors |
|---|---|---|---|
| `POST /api/entries/:id/notes` | `{body}` | 201 Note | 400, 404, 409 `entry_deleted` |
| `PATCH /api/notes/:id` | `{body}` | Note | 403 `not_note_author`, 404, 409 `entry_deleted` |
| `DELETE /api/notes/:id` | | Note (body null) | 403, 404, 409 `entry_deleted` |
| `POST /api/entries/:id/flag` | `{note}` | 201 Flag | 404, 409 `flag_on_draft`, `flag_already_open`, `entry_deleted` |
| `POST /api/entries/:id/flag/resolve` | `{note?}` | Flag | 403 `cannot_resolve_own_flag`, 404, 409 `entry_deleted` |

## Schedules
Written by a Person in the UI only ([schedules.md § Who](schedules.md#who)); the routes are the UI's, so there is no agent path. The view is a `ScheduleView` (the stored Schedule, `end`, `skips`, `shares`, and the derived `paidSoFarCents`, `ended`, `next`, `upcoming` (the first 6 postings as `{dueDate, amountCents}`, `next` being the first; empty while paused or Ended), `remaining`, `projectedLastDate`, `blockedReason`, and the linked live Expenses as `expenses`). A Household's other Schedules, Categories, Parties and Share payers are 404, as everywhere.

| Route | Body | Result | Errors |
|---|---|---|---|
| `GET /api/schedules` | | `ScheduleView[]`, live Schedules oldest first | |
| `GET /api/schedules/:id` | | `ScheduleView` with `history` | 404 |
| `POST /api/schedules` | `{description, amountCents, payerPartyId, categoryId, dayOfMonth: 1..28, firstDueDate, shares?, end?}`; `end` is `{kind: "none"}`, `{kind: "count", count}`, `{kind: "date", date}` or `{kind: "total", totalCents}` | 201 `ScheduleView` | 400 (incl. `invalid_due_date`, `invalid_shares`), 404, 409 `category_archived` |
| `PATCH /api/schedules/:id` | any of `description, amountCents, payerPartyId, categoryId, dayOfMonth, shares, end` | `ScheduleView` | 400 (incl. `payer_change_needs_shares`, `invalid_shares`), 404, 409 `category_archived` |
| `POST /api/schedules/:id/pause` | | `ScheduleView` | 404 |
| `POST /api/schedules/:id/resume` | | `ScheduleView` | 404 |
| `POST /api/schedules/:id/skip` | `{dueDate}` | `ScheduleView` | 400 `invalid_due_date`, 404, 409 `schedule_due_taken` |
| `POST /api/schedules/:id/unskip` | `{dueDate}` | `ScheduleView` | 400 `invalid_due_date`, 404 |
| `DELETE /api/schedules/:id` | | `ScheduleView`, soft-deleted | 404 |
