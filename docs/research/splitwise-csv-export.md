# Splitwise CSV export: contents and Balance reconstruction

Research for [#2](https://github.com/jakent/household-ledger/issues/2), feeding the data-model ticket (#6) and the Opening Balance import. Researched 2026-12-11.

Each claim is marked **Confirmed** (Splitwise's own help centre or API docs say it), **Corroborated** (no first-party statement, but several independent importers written against real exports agree) or **Inferred** (follows from the above; not stated anywhere). Splitwise does not publish a specification of the CSV, so the column layout is at best Corroborated. **Check it against one real export before the import ships** (locally; real exports are never committed).

## Answer in brief

- The export is a **net ledger**: one row per expense or payment, and per Person one column holding *paid − owed* for that row. Every row's Person columns sum to zero, and a closing `Total balance` row holds each Person's balance.
- **A Party's Balance can be rebuilt to the cent** by adding up the columns of the Party's People, provided that every cross-Party expense is in the exported group(s) and there is only one currency. Money between People of the same Party cancels out of that sum, which is the behaviour the ledger wants.
- The Party sum **cannot** be split back into Expenses with Shares and a single paying Person when both members of a Party paid, or when the row is not a simple split. That doesn't matter for the Balance, but it does for how imported history is shown.
- The export **lacks**: Splitwise ids, created/updated/deleted by and at, deleted expenses, edit history, notes, comments, receipts, recurring settings, split type, and who paid vs who owed. The API, or the JSON backup for Pro subscribers, has most of these.

## Which exports exist

- **Per group and per friendship only.** Web: open the group or friend, gear icon, "Export as spreadsheet". Mobile: scroll the header menu right, "Export". **Confirmed** ([KB: export data][kb-export], [KB: double-check balances][kb-check]).
- **No self-serve full-account CSV.** "Need a full account export? Contact us at support@splitwise.com". **Confirmed** ([KB: export data][kb-export]).
- **JSON backup of account data**: Pro subscribers only, on the web, under account settings, "Advanced features". **Confirmed** ([KB: export data][kb-export]). Its contents aren't documented. *Inferred*: it probably mirrors the API objects below.
- The API (`get_expenses` with `group_id` or `friend_id`) is the other first-party route, and it is far richer ([API docs][api]).

## Columns and rows

Layout (**Corroborated** by [spliit #22][spliit22], [spliit #342][spliit342], [Splitwise-CSV-Analytics][facc], and importers in [kostos][kostos], [settle][settle] and [sampolio][sampolio]):

```
Date,Description,Category,Cost,Currency,<Person A>,<Person B>,...
2026-01-02,Groceries,Groceries,60.00,USD,30.00,-30.00
2026-01-05,B paid A,Payment,30.00,USD,-30.00,30.00   (payer B is positive, recipient A negative)
...,Total balance,,,USD,<A balance>,<B balance>
```

- **Fixed columns**: `Date` (ISO `YYYY-MM-DD` in every example seen), `Description`, `Category`, `Cost` (the row's total), `Currency`. *Corroborated.* The help centre confirms the Cost column and the per-person columns ([KB][kb-check]).
- **One column per Person**, headed by their Splitwise display name. In a friendship export that's just the two of you. *Corroborated.* Display names aren't unique and can change. *Inferred.*
- **Sign**: positive when the Person paid for an expense or made a payment, negative when they borrowed money or received a payment. **Confirmed** ([KB: double-check balances][kb-check]). The value is *paid share − owed share* (*Corroborated*), the same as the API's `net_balance` ([API docs][api]). So each row sums to zero.
- **Amounts** have 2 decimal places, in the row's currency. In the API, `cost`, `paid_share` and `owed_share` are decimal strings "limited to 2 decimal places" (**Confirmed**, [API docs][api]). Splitwise has already decided where any odd cent goes, so the columns are exact and the importer never re-derives a rounding. *Inferred.*
- **Trailing `Total balance` row**: holds each Person's column sum (their balance in that group or friendship), one row per currency. *Corroborated.* **Where it sits varies between examples**: in some the label is in `Description` with a date in `Date`, in others it's in `Date`. Blank separator lines also appear. Parse it by finding the label in either cell, and use it as the import's reconciliation check.
- **Localisation**: Splitwise is reported to translate the header and the text cells into the account's language (e.g. `Datum,Beschreibung,...`, category "Zahlung"), while numbers and dates stay as they are. *Corroborated by one importer* ([kostos][kostos]). Pin the account to English for the export.
- Descriptions can contain commas and quotes, so use an RFC 4180 parser. Strip a BOM if there is one. *Corroborated.*

## How things appear

| Thing | In the export | Status |
|---|---|---|
| **Settle-up** (Settlement) | An ordinary row with `Category` = `Payment`. `Cost` is the amount; the payer's column is +amount and the recipient's −amount. Description is free text. | Sign Confirmed; `Payment` category Corroborated |
| **Multi-person split** | Only each Person's net. The split method (equal, exact, shares, percent, adjustment) isn't recorded; for a single payer it can be derived as *payer's share = Cost − payer's column*, *other's share = −column*. | Corroborated |
| **Several payers** | Several positive columns; who paid how much is lost (only paid − owed survives). | Corroborated |
| **Edits** | Only the current values. No edit history, no updated-at or updated-by. | Inferred (no column for it; the API has `updated_at`/`updated_by`) |
| **Deleted expenses** | Not in the export. Deleted expenses are restored from the activity feed, and restoring "will automatically recalculate and update the balances", so deleted ones don't count towards the balance. | Deletion behaviour Confirmed ([KB: restore][kb-restore]); not being in the export Inferred. A third-party API exporter shows deleted ones only as an option ([garrettdowd][garrett]). |
| **Simplify Debts** | No effect on the numbers. It "never changes anyone's total balance", only who pays whom. | **Confirmed** ([KB: simplify][kb-simplify]) |
| **Recurring expenses** | Each posted occurrence is a normal row; the schedule isn't exported. | Inferred |
| **Multiple currencies** | Rows keep their own currency; totals are per currency, with no conversion. | Corroborated. Out of scope for the ledger. |

## Can two Splitwise People grouped into one Party rebuild the Party Balance?

**Yes, for a single currency, if every cross-Party expense is in the exported group(s).**

- For each row, Party net = sum of its People's columns. The Party Balance is the sum of that over all rows, which is also the sum of those People's `Total balance` cells. Since every row sums to zero across Persons, with two Parties one Party's net is exactly minus the other's. *Inferred* (arithmetic on Corroborated facts).
- Expenses and payments **between two People of the same Party** add +x and −x inside the Party's sum and drop out. That matches "money between People of the same Party is never tracked". Import such rows as nothing, or skip them, rather than as Expenses.
- Sums are exact in integer cents, so it matches Splitwise to the cent. Check it against the `Total balance` row.
- **Scope risk.** A Splitwise group balance covers only that group's expenses. Expenses added between two friends outside any group live in the friendship, not the group. Whether a *friendship* export also contains the group expenses shared with that friend isn't documented. One user report says it doesn't ([search summary of feedback forum][fb]), so this is **unconfirmed**. If there are any non-group cross-Party expenses, the import needs the group export plus each cross-Party friendship export, deduplicated. The simplest rule for the import is "everything lives in one Splitwise group". Verify that with the real account (compare the friend balance shown in Splitwise with the group's `Total balance`).
- **History, not Balance**: turning a row back into an Expense with Shares and a paying Party is exact only when exactly one Party has a positive net. Then that Party is the payer, the other Party's Share is the exact amount −(its net), and Cost is the total. When the Party is a couple, *which* Person paid is known only if just one of them has a positive column. A row where both Parties are positive can't happen with two Parties (each row sums to zero). Rows with zero cross-Party effect, such as same-Party transfers or self-paid expenses, can be imported as nothing, or kept as zero-Share history.

## What the export lacks (the import must do without)

Everything below is in the API's expense object ([API docs][api]) but not in the CSV (absence **Corroborated** by the column set; the API fields are **Confirmed**):

- Splitwise ids (`id`, `group_id`, `friendship_id`, `expense_bundle_id`): no stable key, so re-importing can't deduplicate. Derive a key (date, description, cost, nets) or import once.
- Who created, updated or deleted an entry, and when (`created_by`/`created_at`, `updated_*`, `deleted_*`). The export's Date is the expense date, not the entry date (a feedback-forum request asks for the date entered; [fb]).
- Deleted expenses and edit history, so imported History starts at the import.
- Notes (`details`), `comments`, `receipt`.
- Recurring settings (`repeats`, `repeat_interval`: never, weekly, fortnightly, monthly, yearly) and their next date. Schedules must be re-created by hand.
- Per-Person `paid_share` / `owed_share` (only the net survives), and the split method.
- A category id (the category is a display name, possibly localised).
- Real Person identity: columns are display names.

**If any of that matters**, use the API (OAuth or an API key; `get_expenses?group_id=…`, paginated with `limit`/`offset`) or the Pro JSON backup. The API has every field above, including `users[].paid_share/owed_share/net_balance` and `payment: true` for settle-ups. Whether `get_expenses` returns deleted expenses isn't documented (`deleted_at` exists on the object).

## Sources

First-party:
- [Splitwise help centre: How do I export my Splitwise data?][kb-export]
- [Splitwise help centre: How can I double check my balances?][kb-check] (sign convention of the export columns)
- [Splitwise help centre: What is Simplify Debts?][kb-simplify]
- [Splitwise help centre: How can I restore a deleted expense?][kb-restore]
- [Splitwise API v3.0 docs][api]

Secondary (examples of real exports; importer fixtures are partly synthetic):
- Spliit import discussions with sample rows: [#22][spliit22], [#342][spliit342]
- [Splitwise-CSV-Analytics][facc]
- Importers: [kostos][kostos], [settle][settle], [sampolio][sampolio]
- [garrettdowd/splitwise_export][garrett] (API-based exporter)
- [Splitwise feedback forum][fb] (user reports; weakest evidence)

[kb-export]: https://kb.splitwise.com/account-issues/how-do-i-export-my-splitwise-data
[kb-check]: https://kb.splitwise.com/balances-and-expenses/how-can-i-double-check-my-balances
[kb-simplify]: https://kb.splitwise.com/balances-and-expenses/what-is-simplify-debts
[kb-restore]: https://kb.splitwise.com/balances-and-expenses/how-can-i-restore-a-deleted-expense
[api]: https://dev.splitwise.com/
[spliit22]: https://github.com/spliit-app/spliit/issues/22
[spliit342]: https://github.com/spliit-app/spliit/issues/342
[facc]: https://github.com/TheFacc/Splitwise-CSV-Analytics
[kostos]: https://github.com/shynewt/kostos/blob/main/src/lib/import/splitwise.ts
[settle]: https://github.com/ayushman46/settle/blob/main/src/features/importer/splitwise.ts
[sampolio]: https://github.com/machadolucas/sampolio/blob/main/src/lib/split-csv.ts
[garrett]: https://github.com/garrettdowd/splitwise_export
[fb]: https://splitwise.uservoice.com/forums/162446-general
