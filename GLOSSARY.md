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
A rule that posts a fixed-amount Expense on a repeating date, optionally ending after a set count or total.
_Avoid_: Recurring expense, subscription, template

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
A Person's mark on an Expense or Settlement saying it looks wrong, open until another Person resolves it.
_Avoid_: Dispute, report, comment

**History**:
The record of every change to an Expense or Settlement: who changed it, when, and its values before and after. Deleted entries stay in History.
_Avoid_: Log, changelog
