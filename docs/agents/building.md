# Building

How agents turn the spec into code, and how changes reach production.

## Roles
- **Coordinator** (Opus, the main session): chooses the next slice, writes the builder's brief, reviews, merges, keeps the spec, tickets and map in step, and runs production operations.
- **Builder** (Sonnet subagent, own worktree): builds one slice, test-first, and opens a PR. Works only in its worktree: never checks out a branch in the main checkout.
- **Reviewer** (separate subagent): reviews each PR against the spec and this page before merge, including deliberate breaks to find behaviour no test catches, and periodically sweeps the whole codebase for drift and shallow modules.

The coordinator states assumptions instead of asking, and comes back to the owner only with pivotal decisions.

## Rules for every slice
1. **Test-driven.** Use the `tdd` skill: red → green → refactor, one behaviour at a time. No production code without a failing test first. Tests go through public interfaces, not internals.
2. **Modular.** Use the `codebase-design` vocabulary: deep modules with small interfaces, seams where things will change (auth method, clock, storage, the CSV format). Domain logic is pure (`packages/shared`) and knows nothing of HTTP, MCP or SQL. One module owns each table (`HouseholdDb`); HTTP routes, MCP tools and operator commands are thin adapters over the same services.
3. **Spec first.** Read the milestone in `docs/spec/README.md`, the pages it links, and their tickets. When the spec is silent on something that matters, stop and report it; don't decide it silently in code. When code departs from the spec, update the spec in the same PR.
4. **Glossary terms** in code, tests and PRs (`GLOSSARY.md`). New terms go in the glossary first.
5. **No real data.** Fixtures use made-up People, Parties and amounts. The production domain, ids, amounts and exports never appear in this repo, its issues or PRs.
6. **Commits and PRs**: no Co-Authored-By or "Generated with" lines. The PR body says what was built, which spec sections it covers, the tests, and any spec question raised.
7. CI (typecheck + test + image smoke test) must be green.

## Review budget
One review per PR, plus at most one focused re-review of the fix commit; more only while a must-fix remains. At most two agents run at once. A trivial PR (a few lines of config or docs) may be reviewed by the coordinator directly; say so in the PR.

## Merging and deploying
Every merge to `main` deploys to production (`release.yml`: tests, image to GHCR, dispatch to the private infra repo). So the coordinator merges only when:
1. CI on the PR has finished green (`gh pr checks <n> --watch`, never while pending), and
2. the review is clean.

After merging, the coordinator confirms the Release run on `main`, the infra Deploy run, and `/healthz` through the proxy. A failure is fixed or rolled back before other work. The deploy token is shared with another app; "Bad credentials" in the dispatch step means it expired and the owner must regenerate it.

## Production operations
Run by the coordinator over SSH on the droplet, with `docker compose exec -T household-ledger node dist/operator.js <command>` ([server.md](../spec/server.md)).
- **Dry run first.** Commands that write (`import-splitwise`, `link-schedule`) run without `--commit`, the output is checked against what was expected, and only then with `--commit`.
- **Owner's say-so.** Writes to production data happen only when the owner asked for that outcome in the conversation.
- **Private files.** An export is copied to a temporary directory on the droplet and into the container only for the command, then deleted from both. It is never committed or pasted into issues.
- **After a write**, run `restore-test` to confirm the backup has it.
- **Until cutover** from Splitwise, only the import adds Entries, so the import can still be replaced (`undo-import`, then import a newer export, then re-run `link-schedule`). See [import.md](../spec/import.md).
