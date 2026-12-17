# Splitwise import

From [Splitwise CSV export](https://github.com/jakent/household-ledger/issues/2) (findings on branch `research/splitwise-csv-export`) and, by assumption, [Splitwise import and cutover](https://github.com/jakent/household-ledger/issues/11). Real exports and the mapping file are never committed.

## Command
`pnpm --filter server operator import-splitwise <export.csv> --map <mapping.json> [--commit]`, run against the server's database (locally, or in the container on the droplet).

- `mapping.json` (strict: unknown keys are refused):
  ```json
  {
    "people": { "<Splitwise column name>": "<party id>" },
    "persons": { "<Splitwise column name>": "<person id>" },
    "categories": { "<Splitwise category>": "<Category name>" }
  }
  ```
  `people` is required and every Person column of the export must be in it; an unmapped one aborts. `persons` is optional: it names the Household Person behind a column, so `paid_by_person_id` can be set. `categories` is optional; an unmapped Splitwise category goes to no Category, and a mapped name that is not a Category of the Household aborts (archived Categories are allowed).
- Without `--commit` it is a dry run: it parses, builds every Entry, prints counts, skipped rows and the reconciliation, and writes nothing.

## Parsing
RFC 4180, BOM stripped, English header required (`Date,Description,Category,Cost,Currency,…`). Currency must be USD throughout. Blank lines skipped. The `Total balance` row is found by its label in either `Date` or `Description`.

## Rows → Entries
For each row, each Party's net = the sum of its People's columns, in cents.
- `Category` = `Payment` with one Party positive: a **Settlement** from that Party to the other for the positive net.
- Otherwise, one Party positive: an **Expense** of `Cost`, paid by that Party; `paid_by_person_id` set if exactly one of its People has a positive column and that Person exists; the other Party's Share is an `amount` rule of −(its net); the payer takes the remainder.
- Every Party's net zero (same-Party rows, self-paid): skipped, and listed in the report.
- All imported Entries: confirmed, channel `import`, no actor, `source_import` = the raw row as JSON, date = the row's date.
- A description longer than `MAX_DESCRIPTION` (200) is cut to 199 characters plus `…`; the full text stays in `source_import`. The dry run lists every cut description. An empty description becomes the Splitwise category, or `Splitwise import` if that is empty too.

## Built (M5)
- `apps/server/src/import/csv.ts` (RFC 4180) and `splitwise.ts` (`planSplitwiseImport`, `renderReport`, the mapping schema) are pure: text and mapping in, a plan out. `import/run.ts` is the thin apply step; `db/household/import.ts` holds `importEntries` and `undoImport`, the only code that deletes History (`layers.test.ts` pins this).
- The dry run runs every write inside the transaction and rolls it back, so it fails exactly where `--commit` would (Party, Person and Category checks, limits).
- A Household Party that a row does not mention gets an `amount` rule of 0. A row with more than one paying Party, a Payment between other than two Parties, a row that does not sum to zero, a Cost below what the others owe, a bad date or amount, a Payment whose Cost differs from the paying Party's net (reported with its line), or a second `Total balance` row aborts the whole import. A blank person cell counts as 0.
- `undo-import` also removes Notes and Flags a Person added to imported Entries. Any non-import Entry (deleted or not) refuses it.
- Only the `import` channel may set `source_import`; other channels get `invalid_input`.
- Errors: `already_imported`, `import_undo_refused`, `import_failed` (carries the report).

## Reconciliation
The check runs on what was written: inside the write transaction (dry run and `--commit` alike), after the Entries are inserted, each Party's net is derived from the stored rows' Balance (the change the import made, so manual Entries already present do not disturb it) and compared to the `Total balance` cells; any difference rolls everything back, and the printed reconciliation is that result. The Balance derived from the imported Entries must equal, for each Party, the sum of its People's `Total balance` cells, to the cent. On a mismatch, or any parse error, nothing is written and the report shows the difference.

## All or nothing, once
`--commit` writes everything in one transaction. It is refused if any Entry with channel `import` already exists. `operator undo-import` hard-deletes every `import` Entry (and its Shares and History) in one transaction, refused once any non-import Entry exists, so it is for rehearsals before go-live only.

## Cutover (after the import)
- Create the real Schedules with first Due dates on the 1st after the Opening Balance. Their real amounts are private and never committed.
- Link imported Expenses to each Schedule with `operator link-schedule <schedule-id> --description <text> [--commit]`, so its paid so far and linked-Expenses list include payments made before the ledger took over. It matches confirmed, live, unlinked Expenses created by the `import` channel, in the Schedule's Household, whose description contains `<text>` (case-insensitive); Settlements never match. They are linked **without a Due date**, so no month is held and the clock is unaffected. Without `--commit` it is a dry run that prints the count, the total, the date range and that nothing was written; `--commit` links them all in one transaction, each recorded in History (channel `import`, no actor). Matching Expenses already linked to a Schedule are skipped and counted; zero matches is not an error; an unknown or deleted Schedule is `not_found`; only the import actor may do it (`not_permitted`). Re-running after a commit links nothing new. `undo-import` still works afterwards and removes the link History with the Entries.
