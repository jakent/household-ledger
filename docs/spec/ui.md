# Web UI

From [Mobile-first UI for checking and flagging](https://github.com/jakent/household-ledger/issues/5): variant D of the prototype on branch `prototype/mobile-ui` (`prototype/mobile-ui/index.html?variant=D`) is the visual reference. React + Vite + TanStack Router and Query, served by the server.

## Tabs
Home (badge: Drafts + open Flags) · Activity · Schedules · Add · Settings.

- **Home**: dark header with the Balance ("You owe Party B $X" / "Party B owes you $X") and **Record Settlement**; **Needs a look** (Drafts, open Flags); **Coming up** (next Schedule postings; a repayment shows progress and amount left); the latest few Entries; link to Activity.
- **Activity**: search box, filter chips (All, Expenses, Settlements, Flagged, Drafts, From agents, With notes), Entries grouped by month, infinite scroll.
- **Schedules**: a card per Schedule (amount, who owes whom, next Due date, paid/left for a total). Detail: next Due dates, pause/resume, skip next, linked Expenses, create and edit (any Person).
- **Add**: Expense or Settlement.
  - Expense: amount, description, date (today), payer (caller's Party), paid by, Category (fills its default Share), Share override as fraction or amount, live "Party B will owe $Y", optional first Note, optional Schedule link.
  - Settlement: pre-filled with the full Balance and direction, editable (partial is fine), method (Venmo, Zelle, cash, other).
- **Entry detail**: amount, payer, Category, Shares, Schedule link, Source (or "entered by hand"), Notes thread, History, Flag / Edit / Delete (Restore when deleted). A Draft shows Confirm / Discard at the top. An open Flag shows its Note and, to anyone but the flagger, Resolve.
- **Settings**: Display (text size in 4 steps up to ~2×, from the phone's own size; bold; higher contrast; saved on the Person); Household (Categories and default Shares, editable; Parties and People read-only); Account ([auth.md](auth.md)).

## Rules
- Mobile-first; works one-handed on a phone; desktop is the same layout centred.
- At the largest text size everything reflows; no text is cut off (a Playwright check).
- Amounts are formatted from cents in one shared helper.

## As built (M4a: core; Schedules is the next slice)
- Routes: `/` Home, `/activity?q=&filter=`, `/entries/:id`, `/entries/:id/edit`, `/add?kind=expense|settlement`, `/schedules` (placeholder), `/settings` (Display, Household, Account on one page). Signed-out visitors see setup, sign-in, `/join#token=` and `/recover#token=` whatever the route.
- `apps/web/src/api/client.ts` is the only caller of `fetch`; hooks are in `api/hooks.ts`; Shares previews use `resolveShares`, money `formatCents`. The Share form sends `shares` only when the Person overrode the Category's defaults (or there is no Category).
- Display: text size 0-3 scales the device's own size by 1, 1.25, 1.5, 2 (`html[data-text-size]`); bold and contrast are data attributes too. Filter chips wrap instead of scrolling sideways, and at the two largest sizes the tab bar drops its icons.
- Signing out clears every cached read and returns to Home. Setup's Party names are requested only when the Person presses Continue.
- Tests: Vitest + Testing Library against a faked `fetch` (`apps/web/test`), Playwright on a phone viewport against the real server (`apps/web/e2e`; Drafts are seeded by `e2e/draft.mts` until the MCP route lands).
