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
- Routes: `/` Home, `/activity?q=&filter=`, `/entries/:id`, `/entries/:id/edit`, `/add?kind=expense|settlement`, `/schedules` (placeholder), `/settings` (Display, Household, Account on one page). Signed-out visitors see setup, sign-in, `/join#token=` and `/recover#token=` whatever the route. The two Entry routes remount per Entry (`remountDeps`), so nothing typed or armed for one Entry shows on another.
- `apps/web/src/api/client.ts` is the only caller of `fetch`. Reads are in `api/hooks.ts`; writes are a hook per resource (`api/writes.ts`: `useEntryActions(id)`, `useCreateExpense`, `useCreateSettlement`, `useUpdateEntry`, `useCategoryActions`; `api/account.ts`). Each write is an async function that resolves `true` or `false` and never rejects; its hook returns the last refusal, which the page shows in an alert. Which fields a form sends is decided in one place, `lib/entry-values.ts` (a new Entry, or only what an edit changed; the Shares go again when the payer changes or the Shares differ). The Settlement prefill and payee rule are `lib/settlement.ts` (on `balanceView`), what an Expense means for the caller is `lib/my-part.ts` (on `deriveBalances`).
- Reads stay fresh for 30 seconds; a ledger write invalidates `entries`, `entry`, `balance`, `needs-a-look`, `categories` and `household`, a Category write `categories` and `household`, an Account write `account`. Any 401 in mid-session resets `["me"]`, which returns to sign-in. Signing out empties the mutation cache and resets every read; leaving the app removes the `html[data-*]` Display attributes.
- Home shows a loading state until the Balance has loaded, and the error with Retry if it fails; "All square" only when the loaded pairs are empty. The header names the Parties ("Riverside ⇄ Hilltop"). **Needs a look (N)** always shows, with "Nothing needs a look." when empty; Latest leaves out Entries pinned there. Each Entry row shows, in colour, "you owe $X" or "owed to you $X" for the caller's Party (Expenses only; none for a Draft, deleted Entry or zero Share).
- Entry detail: a discarded Draft reads "Discarded" with no Restore, Confirm or Discard; a deleted Entry is read-only (no Note Edit, Delete or Add). The Flag panel shows the Flag's Note. History names the channel: "Avery via claude-chat" for an agent (the agent name is read from the row's snapshot, else the Entry's Source), "The Schedule", "The import". "← Back" goes back (Activity when the page was opened directly). A first Note an Add refused leaves the Expense created: the Expense page opens with the refusal and the Note ready to send again, so there is never a second Expense.
- Editing a Settlement starts from its own date, direction and method (including none) and sends only what changed.
- Display: the root takes the phone's own text size (`font: -apple-system-body`, 16px elsewhere); every length is a multiple of `--rem`, that size times the text-size step (0-3 scale 1, 1.25, 1.5, 2; `html[data-text-size]`). Bold and contrast are data attributes too. Filter chips wrap instead of scrolling sideways. The tab bar is always one row: its labels scale at most 1.25x, the icons go at the two largest sizes, and the Home count sits beside its label (the tab's name is "Home, N to look at"). Inputs are at least 16px (iOS does not zoom); chips and Note buttons are at least 44px tall; a disabled button is flat grey with 4.5:1 text; the pills are at least 4.5:1 (`test/css.test.ts`). Focus moves to the page's `h1` when a page appears.
- CSP: `src/zod-config.ts` is imported first and sets zod to jitless, so building schemas does not probe `new Function("")` against the server's Content-Security-Policy (a Playwright check watches the console and `securitypolicyviolation`).
- Setup's Party names are requested only when the Person presses Continue. A token or link shown once (agent token, Invite, recovery link) lives in the mutation, is dropped when Done is pressed (`reset`), and is never kept in the cache.
- Tests: Vitest + Testing Library against a faked `fetch` (`apps/web/test`), Playwright on a phone viewport against the real server (`apps/web/e2e`; Drafts are seeded by `e2e/draft.mts`).
