# JSON API

The routes under `/api` that the web UI calls ([ui.md](ui.md)). Each is a thin adapter: the body or query is validated with a zod schema from `packages/shared/src/api.ts` (strict: an unknown field is refused), then one `householdDb` call ([ledger.md](ledger.md)), then JSON. Response shapes are in `packages/shared/src/views.ts`. Account and auth routes are in [auth.md](auth.md); **Schedule routes are not here yet.**

## Rules for every route
- Private routes need the session cookie (else 401 `unauthenticated`). A write (anything but GET/HEAD) must carry this app's `Origin` (else 403 `not_permitted`). Bodies are JSON, at most 64 KB.
- Amounts are integer cents, dates `YYYY-MM-DD`, ids strings. Invalid input is 400 `invalid_input` with `details.fields`; never a 500.
- Errors are `{code, message, details}`. Statuses: 400 `invalid_input`, `invalid_shares`, `no_shares_and_no_category`, `wrong_kind`, `payer_change_needs_shares`; 403 `not_note_author`, `cannot_resolve_own_flag`; 404 `not_found` (also for another Household's ids); 409 `duplicate_ynab_transaction` (`details.entry` is the holding Entry), `not_a_draft`, `not_confirmed`, `not_deleted`, `entry_deleted`, `not_linked`, `schedule_due_taken`, `flag_on_draft`, `flag_already_open`, `category_archived`, `category_in_use`.
- Written by a Person in the UI, an Entry is confirmed at once; only agents write Drafts.

## Household and display
| Route | Body / query | Result | Errors |
|---|---|---|---|
| `GET /api/me` | | `{person: {id, householdId, partyId, displayName}, household: {id, name, timeZone}}` | 401 |
| `GET /api/household` | | `{id, name, timeZone, parties: [{id, name, people: [{id, displayName}]}], categories: Category[]}` (Categories not archived) | 401 |
| `GET /api/me/preferences` | | `{textSize 0-3, bold, highContrast}` | 401 |
| `PATCH /api/me/preferences` | any of `textSize`, `bold`, `highContrast` | the preferences | 400 |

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
| `GET /api/balance` | `?assumeConfirmed=id,id` (preview; writes nothing) | `{pairs: [{debtorPartyId, creditorPartyId, cents}], draftCount, openFlagCount}` | 400, 404 |
| `GET /api/needs-a-look` | | `{drafts: Entry[], flagged: Entry[]}` (newest first, at most 200 each) | |

## Entries
"Latest Entries" is `GET /api/entries?limit=5` (add `status=confirmed` to leave Drafts out).

| Route | Body / query | Result | Errors |
|---|---|---|---|
| `GET /api/entries` | `text, kind, status, hasOpenFlag, hasSourceAgent, hasNotes, categoryId, scheduleId, dateFrom, dateTo, includeDeleted, cursor, limit` ([ledger.md § Search](ledger.md#search)) | `{entries: Entry[], nextCursor \| null}` | 400 |
| `GET /api/entries/:id` | | Entry with `notes`, `flags`, `history` (Shares and Source are on the Entry) | 404 |
| `POST /api/entries` | Expense `{kind: "expense", date, amountCents, payerPartyId, description?, paidByPersonId?, categoryId?, shares?, scheduleId?, dueDate?, sourceChat?, ynabTransactionId?, duplicateReason?}` or Settlement `{kind: "settlement", date, amountCents, payerPartyId, payeePartyId, method?: venmo\|zelle\|cash\|other, description?, sourceChat?, ynabTransactionId?, duplicateReason?}` | 201 Entry | 400, 404, 409 `duplicate_ynab_transaction`, `schedule_due_taken` |
| `PATCH /api/entries/:id` | any of `date, amountCents, description, payerPartyId, paidByPersonId \| null, categoryId \| null, shares, reapplyCategoryDefaults, payeePartyId, settlementMethod \| null, sourceChat \| null, ynabTransactionId \| null, duplicateReason` | Entry | 400, 404, 409 |
| `POST /api/entries/:id/confirm` | | Entry | 404, 409 `not_a_draft` |
| `POST /api/entries/confirm` | `{ids: [1..200]}` | `{results: [{id, entry} \| {id, error: {code, message, details}}]}`; each in its own transaction | 400 |
| `POST /api/entries/:id/discard` | | Entry (Draft only) | 404, 409 `not_a_draft` |
| `DELETE /api/entries/:id` | | Entry, soft-deleted (confirmed only) | 404, 409 `not_confirmed` |
| `POST /api/entries/:id/restore` | `{duplicateReason?}` | Entry | 404, 409 `not_deleted`, `duplicate_ynab_transaction`, `schedule_due_taken` |
| `PUT /api/entries/:id/schedule` | `{scheduleId, dueDate?}` | Entry | 400, 404, 409 `schedule_due_taken` |
| `DELETE /api/entries/:id/schedule` | | Entry | 404, 409 `not_linked` |

## Notes and Flags
| Route | Body | Result | Errors |
|---|---|---|---|
| `POST /api/entries/:id/notes` | `{body}` | 201 Note | 400, 404 |
| `PATCH /api/notes/:id` | `{body}` | Note | 403 `not_note_author`, 404 |
| `DELETE /api/notes/:id` | | Note (body null) | 403, 404 |
| `POST /api/entries/:id/flag` | `{note}` | 201 Flag | 404, 409 `flag_on_draft`, `flag_already_open` |
| `POST /api/entries/:id/flag/resolve` | `{note?}` | Flag | 403 `cannot_resolve_own_flag`, 404 |
