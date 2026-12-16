# Schema

From [Data model](https://github.com/jakent/household-ledger/issues/6) and [Sign-in and long-lived sessions](https://github.com/jakent/household-ledger/issues/7). SQLite via Drizzle and better-sqlite3.

Conventions: ids are text ULIDs; money is integer cents (USD only, no currency column); timestamps are UTC ISO strings; ledger dates (`date`, `due_date`) are local `YYYY-MM-DD` in the Household time zone. Top-level tables carry `household_id`; child rows reach their Household through their parent. Soft delete is `deleted_at` plus a History row.

## Household and people

| Table | Columns |
|---|---|
| `household` | id, name, time_zone (IANA, e.g. `America/New_York`), created_at |
| `party` | id, household_id, name |
| `person` | id, household_id, party_id, display_name, text_size (0–3), bold, high_contrast, deactivated_at, created_at |

## Ledger

**`category`**: id, household_id, name, archived_at. Never deleted.

**`category_share`**: (category_id, party_id) PK, rule columns (below). One row per Party; when an Expense is written, the payer's row is ignored and the payer takes the remainder.

Rule columns, shared by `category_share`, `schedule_share` and `share`: `rule` (`fraction` | `amount`), `numerator`, `denominator` (fraction), `amount_cents` (amount). A check allows exactly one of the shapes, with 0 ≤ numerator ≤ denominator, denominator > 0 and amount_cents ≥ 0.

**`entry`**: Expenses and Settlements.
- id, household_id, kind (`expense` | `settlement`), status (`draft` | `confirmed`)
- payer_party_id (the sender, for a Settlement), paid_by_person_id (optional), payee_party_id (Settlement only)
- date, amount_cents (> 0), description
- category_id, schedule_id, due_date (Expense only, optional)
- settlement_method (`venmo` | `zelle` | `cash` | `other`, Settlement only, optional)
- Source: source_agent, source_chat, ynab_transaction_id, duplicate_reason, source_import (JSON of the raw Splitwise row)
- created_by_person_id (null for Schedule and import), created_channel (`ui` | `mcp` | `schedule` | `import`), confirmed_by_person_id, confirmed_at, created_at, updated_at, deleted_at

Checks: `amount_cents > 0`; an Expense has no `payee_party_id` or `settlement_method`; a Settlement has a `payee_party_id` different from its payer and no `category_id`, `schedule_id` or `due_date`.

Indexes:
- unique `(household_id, ynab_transaction_id)` where `deleted_at IS NULL AND duplicate_reason IS NULL AND ynab_transaction_id IS NOT NULL`
- unique `(schedule_id, due_date)` where `deleted_at IS NULL AND due_date IS NOT NULL`
- `(household_id, date)`

**`share`**: (entry_id, party_id) PK, rule columns, owed_cents. One row per Party of the Household on every Expense, the payer included; the payer's row is the remainder. Settlements have no Share rows. The payer's row has no rule of its own (it is the remainder), but the rule columns are required, so it stores the placeholder fraction `0/1`. A test (not a trigger) makes sure the rows add up to amount_cents.

**`note`**: id, entry_id, author_person_id, channel, body, created_at, edited_at, deleted_at. A deleted Note keeps its row.

**`flag`**: id, entry_id, raised_by_person_id, raised_at, note_id (required), resolved_by_person_id, resolved_at, resolution_note_id. Unique `(entry_id)` where `resolved_at IS NULL`.

## Schedules

**`schedule`**: id, household_id, description, amount_cents, payer_party_id, category_id, day_of_month (1–28), first_due_date, post_from (see [schedules.md](schedules.md)), end_kind (`none` | `count` | `date` | `total`), end_count, end_date, end_total_cents, paused_at, created_at, updated_at, deleted_at.

**`schedule_share`**: (schedule_id, party_id) PK, rule columns.

**`schedule_skip`**: (schedule_id, due_date) PK.

## History

**`history`**: id, household_id, subject_kind (`entry` | `schedule` | `note` | `category`), subject_id, action (`create` | `edit` | `confirm` | `discard` | `delete` | `restore` | `link` | `unlink` | `flag` | `resolve` | `pause` | `resume` | `skip`), actor_person_id (nullable), channel, at, before_json, after_json (Shares included), reason (e.g. a duplicate override). Append-only: no update or delete (enforced by the M1 `HouseholdDb`, which is its only writer; M0 has no trigger).

## Auth

| Table | Columns |
|---|---|
| `passkey` | id (credential id), person_id, public_key, counter, transports, name, created_at, last_used_at |
| `session` | token_hash PK, person_id, passkey_id, label, created_at, last_used_at, expires_at |
| `agent_token` | id, person_id, name, token_hash, created_at, last_used_at, revoked_at |
| `invite` | id, token_hash, household_id, party_id, person_id (set for a recovery link), display_name, kind (`invite` | `recovery` | `operator_recovery`), created_by_person_id (null for operator), expires_at, used_at, cancelled_at |

## Never stored

The Balance, a Schedule's paid so far, Ended, and its next Due date are always derived.
