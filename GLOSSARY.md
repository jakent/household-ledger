# Household Ledger

Tracks money owed between the parties who share a home's costs, so that what each side owes the other is always visible and agents can record spending as it happens.

## People and parties

**Household**:
The whole circle of people sharing costs, and the boundary around all of its records. A Household holds Parties, and nothing is shared between Households.
_Avoid_: Group, tenant, account

**Party**:
One side of a Balance inside a Household: a group of one or more People who share money as one unit (a couple, say). Money between People of the same Party is never tracked.
_Avoid_: Side, team, group

**Person**:
Someone with their own login who belongs to exactly one Party. A Person is recorded as payer, author, confirmer or flagger, but is never a side of a Balance.
_Avoid_: User, member, account

**Invite**:
A single-use link one Person gives another so they can join a Party and sign in. A recovery link is the same thing for an existing Person who has lost every way to sign in: it keeps who they are and their History.
_Avoid_: Signup, registration, account creation

## Money

**Expense**:
A cost paid by one Party, with Shares saying how much of it each Party owes. Expenses come from Schedules, from People in the UI, or from agents.
_Avoid_: Bill, charge, transaction

**Share**:
The part of an Expense that one Party owes, written as a fraction of the total (1/2) or as an exact amount ($50).
_Avoid_: Percentage, adjustment, portion

**Category**:
A named kind of Expense (Utilities, Cleaning) with default Shares that a new Expense starts from.
_Avoid_: Tag, type

**Schedule**:
A rule that posts a fixed-amount Expense on the same day each month, starting from a first due date. Expenses it posts, and any other Expenses linked to it, count toward it. A Schedule can be paused, can skip a due date, and can end after a set number of Expenses, on a set date, or once its linked Expenses reach a set total.
_Avoid_: Recurring expense, subscription, template

**Due date**:
A date on which a Schedule should post an Expense. Each due date produces at most one Expense, dated that day, even if it is posted late.
_Avoid_: Run, occurrence, billing date

**Entry**:
An Expense or a Settlement: anything that moves the Balance. Drafts, Sources, Flags, Notes and History all attach to Entries.
_Avoid_: Record, transaction, item

**Settlement**:
A recorded payment from one Party to another (usually through a payment app) that reduces the Balance by its actual amount.
_Avoid_: Settle-up, payment, reimbursement

**Balance**:
What one Party owes another, derived from every Expense and Settlement between them.
_Avoid_: Total, debt

**Opening Balance**:
The Balance carried over from Splitwise at cutover, together with the imported Splitwise history.
_Avoid_: Starting balance, migration

## Trust and audit

**Draft**:
An Expense or Settlement an agent has prepared but a Person has not yet confirmed. It does not affect the Balance.
_Avoid_: Pending, proposal

**Source**:
Where an Expense or Settlement came from: the agent and chat that drafted it, and the YNAB transaction it was taken from, if any. Entries a Person types in by hand have no Source.
_Avoid_: Origin, metadata

**Flag**:
A Person's mark on an Expense or Settlement saying it looks wrong, explained by a Note and open until another Person resolves it.
_Avoid_: Dispute, report, comment

**Note**:
A remark a Person or agent adds to an Expense or Settlement, kept in a thread with its author and time. Only its author can edit or delete it, and both are recorded in History.
_Avoid_: Comment, memo, description

**History**:
The record of every change to an Entry, Schedule or Note: who changed it, when, through what (the UI, an agent, a Schedule, the import), and its values before and after. Deleted Entries stay in History.
_Avoid_: Log, changelog

## Keeping the record

**Snapshot**:
A complete, consistent copy of the database taken while the app runs, for backups. Restoring one replaces the whole database with it; nothing is merged.
_Avoid_: Dump, export, backup file

**Export**:
A spreadsheet file of the Household's confirmed Entries, with what each Party owes on each, that any Person can download. It is for reading; nothing reads it back in.
_Avoid_: Report, download, backup
