# MCP tools

From [MCP tool surface and Draft-confirm flow](https://github.com/jakent/household-ledger/issues/8). Streamable HTTP at `/mcp`, `@modelcontextprotocol/sdk`, authenticated by agent token ([auth.md](auth.md)). The token's Person is the actor (channel `mcp`) and the confirmer. No tool takes an "acting as" argument.

Ids, not names, for Parties, Categories, Schedules and Entries. Amounts are integer cents in and out; previews also show dollars. Errors are MCP tool errors with a stable `code` and a message the agent can relay.

## Read (`readOnlyHint: true`)
| Tool | Returns |
|---|---|
| `get_household` | Parties, People (with Party), Categories with default Shares, Household time zone, the caller's Person and Party |
| `get_balance` | The Balance for each pair of Parties, from the caller's Party's point of view, plus the number of Drafts and open Flags |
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
