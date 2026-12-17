# MCP tools

From [MCP tool surface and Draft-confirm flow](https://github.com/jakent/household-ledger/issues/8). Streamable HTTP at `/mcp`, `@modelcontextprotocol/sdk`, authenticated by agent token ([auth.md](auth.md)). The token's Person is the actor (channel `mcp`) and the confirmer. No tool takes an "acting as" argument.

Ids, not names, for Parties, Categories, Schedules and Entries. Amounts are integer cents in and out; previews also show dollars. Errors are MCP tool errors with a stable `code` and a message the agent can relay.

## Read (`readOnlyHint: true`)
| Tool | Returns |
|---|---|
| `get_household` | Parties, People (with Party), Categories with default Shares, Household time zone, the caller's Person and Party |
| `get_balance` | The Balance for each pair of Parties, neutral and from the caller's Party's point of view (`you_owe_cents`, `you_text`), plus the number of Drafts and open Flags |
| `search_entries` | [ledger.md § Search](ledger.md#search) query and filters; cursor paginated |
| `get_entry` | One Entry with Shares, Source, Notes, Flags and History |
| `list_schedules` | Each Schedule with its preview ([schedules.md § Preview](schedules.md#preview)) |
| `check_ynab_transactions` | `ids[]` → for each, the live Entry holding it (id, status, date, amount, description) or null |

## Write
| Tool | Does |
|---|---|
| `draft_expenses` | `items[]` of {date, amount_cents, description, payer_party_id, paid_by_person_id?, category_id?, shares?, schedule_id?, due_date?, source_chat?, ynab_transaction_id?, duplicate_reason?}. Creates a Draft per item; returns a preview or an error per item (items succeed or fail independently), then the combined Balance after confirming all the new Drafts. |
| `draft_settlement` | {date, amount_cents, payer_party_id, payee_party_id, method?, description?, source_chat?, ynab_transaction_id?, duplicate_reason?} → preview |
| `edit_draft` | {entry_id, any draft field} → fresh preview. Drafts only. |
| `discard` | `entry_ids[]`. Drafts only. |
| `confirm` | `entry_ids[]` → a result for each (confirmed, or why not) and the Balance after |
| `add_note` | {entry_id, body} |
| `edit_note`, `delete_note` | Author-only (the token's Person) |
| `raise_flag` | {entry_id, note} on a confirmed Entry |
| `resolve_flag` | {entry_id, note?}; not by the Person who raised it |

`shares` is `[{party_id, fraction: "1/3"} | {party_id, amount_cents}]` for the non-paying Parties.

## Preview
Structured fields plus a `text` block the agent shows as-is:
```
Draft 01J…: Electric $142.37, paid by Party A (Sam), Utilities, 2026-12-12
  Party B owes $71.18 (1/2, Utilities default)
  Source: Claude, phone · "December YNAB review" · YNAB 8f2c…
  Balance: Party B owes Party A $210.00 → $281.18 after confirm
  ⚠ Possible duplicate: 01H… Electric $142.37 on 2026-12-11
```
Warnings: Category default used; linked Schedule and Due date; a near-duplicate (another live Entry with the same amount within ±3 days).

## Errors
`duplicate_ynab_transaction` (names the Entry), `not_a_draft`, `not_found`, `invalid_shares`, `no_shares_and_no_category`, `flag_on_draft`, `flag_already_open`, `cannot_resolve_own_flag`, `not_note_author`. The services add a few more (`invalid_input`, `entry_deleted`, `not_deleted`, `not_confirmed`, `wrong_kind`, `not_linked`, `schedule_due_taken`, `payer_change_needs_shares`, `actor_required`): see [ledger.md § Services](ledger.md#services-m1).

## Instructions (server `instructions`)
A short playbook: call `get_household` first; check YNAB ids with `check_ynab_transactions` before drafting; always show the preview `text` to the Person; call `confirm` only after the Person says yes in chat; never retry a duplicate without asking the Person for a reason. The full YNAB playbook is [Agent playbook](https://github.com/jakent/household-ledger/issues/10), still open.

The spec tells each Person to set `confirm` to "needs approval" in claude.ai's connector settings if they want to approve every confirm.

## As built (M3)
Code: `apps/server/src/mcp/` (`routes.ts` the `/mcp` route and its auth, `server.ts` the instructions and per-request server, `tools.ts` the tools as thin adapters over `HouseholdDb`, `previews.ts` gathers an Entry's preview inputs, `preview.ts` is the pure renderer, `convert.ts` and `errors.ts`). Departures and details:

- **Transport**: stateless streamable HTTP, JSON responses, a new server per request. Bearer token only (`identity.authenticateAgent`); 401 with `WWW-Authenticate: Bearer` for a missing, bad, revoked or deactivated token. `GET` and `DELETE` are 405. A browser `Origin` other than the app's is 403. The body limit is 256 KB; a batch holds at most 50 items or ids. Every `/mcp` response carries `Cache-Control: no-store`. Only `/mcp` (and `/mcp/`) answers; any other path, `/mcpx` and `/mcp/…` included, is 404 with or without a token.
- **Names**: inputs and outputs are snake_case (`entry_id`, `amount_cents`). `edit_note` and `delete_note` take `note_id` (not an Entry id). `discard` and `confirm` return `results[]` with `entry_id`, `ok`, and either `entry` or `error`.
- **Results** are one JSON text block. Errors are tool errors (`isError: true`) whose text is JSON `{code, message, details}`; anything that is not a refusal is `{code: "internal", message: "Something went wrong."}`. Malformed input is rejected by the SDK as a tool error with plain-text message.
- **Balance pairs** (`get_balance`, `confirm`, and a Draft's `preview.balance` and `draft_expenses` `balance`): `{debtor_party_id, creditor_party_id, cents, text}` (neutral) plus `you_owe_cents` (signed from the caller's Party: positive means you owe, negative means you are owed, `null` for a pair that does not include your Party) and `you_text` ("You (Hilltop) owe Riverside $15.00", "Riverside owes you (Hilltop) $15.00", or "You're square with Riverside"; settled pairs are normally left out, so the last is a fallback). `get_balance` also returns `your_party_id`, `draft_count` and `open_flag_count`. The preview `text` block stays neutral.
- **`get_entry`**: the Entry flat (the Source is `source_agent`, `source_chat`, `ynab_transaction_id`, `duplicate_reason`) with `shares`, `notes`, `flags`, `history`.
- **`edit_draft`** also takes `schedule_id` (a Schedule, or `null` to unlink) with `due_date`. It is one service call, `HouseholdDb.editDraft`, in one transaction: a `due_date` without a `schedule_id` is `invalid_input` before anything is written, and a refused link (`not_found`, `invalid_due_date`, `schedule_due_taken`) leaves the field edits unmade. A confirmed Entry is `not_a_draft` whatever is sent. It can also change the Draft's Source: `source_chat` and `ynab_transaction_id` (`null` clears either), under the same YNAB duplicate rule as `draft_expenses` (a held id is `duplicate_ynab_transaction` unless `duplicate_reason` is given). The UI cannot: its edit bodies have no Source fields and the service refuses them (`invalid_input`).
- **Preview** (`preview.text`, `preview.warnings[]`, `preview.balance {now, after}`, `preview.entry`): the summary line, one line per non-paying Party's Share (`1/2` or `exact`, then `<Category> default` when the Shares equal the Category's defaults), a `Source:` line (agent, `"chat"`, `YNAB id`; left out when none), one `Balance:` line per other Party involved (`now → after confirm`; the amount alone when the direction is unchanged), then `⚠` lines: Shares from the Category default, linked Schedule with Due date, and each near-duplicate. A confirmed Entry is "Entry", not "Draft", and has no Balance line. Warning codes: `category_default_used`, `linked_schedule`, `possible_duplicate`.
- **A created Draft is never reported as failed.** The preview is built after the write in its own `try`: if it fails the item is still `ok: true` with its `entry_id` and a `preview_error` instead of `preview` (the same for `draft_settlement` and `edit_draft`). A Balance that cannot be read gives `balance: null` and `balance_error` (in `draft_expenses` and `confirm`); the confirmations stand.
- **Settlement previews** show the description (`Settlement $50.00 "December rent", Hilltop paid Riverside (venmo), 2026-12-12`).
- **`draft_expenses`** returns `items[]` (`index`, `ok`, `entry_id` and `preview`, or `error`) and `balance {now, after}` where `after` assumes every Draft created by this call is confirmed. Each preview's own Balance line assumes only its Draft.
- **Limits** (tool schemas; larger input is rejected as `invalid_params`): `description` 200 characters, `source_chat` 500, `duplicate_reason` 500, a Note body (`add_note`, `edit_note`, `raise_flag`, `resolve_flag`) 2,000; a batch of 50 (`draft_expenses`, `discard`, `confirm`); 500 ids in `check_ynab_transactions`; `search_entries` `limit` 200.
- **Annotations**: reads are `readOnlyHint`; `confirm` and `discard` are `destructiveHint: true` (a Person's yes is needed for one, the other deletes); other writes are `destructiveHint: false`.
- **Server `instructions`** carry the playbook above; the full YNAB playbook is still [#10](https://github.com/jakent/household-ledger/issues/10).

## Spec questions
Settled in review of the M3 PR:
- **Category default is detected by value** (accepted, with a note). A Draft stores only its Shares, not that they came from the Category, so the preview says "default" whenever every non-paying Share equals the Category's current default (all of them, not some). A caller who typed the same Shares explicitly sees the same label. If it must be exact, the Entry needs a stored flag (a schema change).
- **`edit_draft` with a Schedule link is atomic**: see above.
- **Balance orientation**: caller's perspective, added beside the neutral pairs: `you_owe_cents` and `you_text`.
- **Batch and length limits** are as listed under Limits; the service-level bounds (if they differ) win.
