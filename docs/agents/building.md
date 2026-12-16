# Building

How builder agents turn the spec into code.

## Roles
- **Coordinator** (Opus, the main session): chooses the next slice, writes the builder's brief, reviews, merges, keeps the spec, tickets and map in step.
- **Builder** (Sonnet subagent, own worktree): builds one slice, test-first, and opens a PR.
- **Reviewer** (separate subagent): reviews each PR against the spec and this page before merge, and periodically sweeps the whole codebase for drift and shallow modules.

## Rules for every slice
1. **Test-driven.** Use the `tdd` skill: red → green → refactor, one behaviour at a time. No production code without a failing test first. Tests go through public interfaces, not internals.
2. **Modular.** Use the `codebase-design` vocabulary: deep modules with small interfaces, seams where things will change (auth method, clock, storage, the CSV format). Domain logic is pure (`packages/shared`) and knows nothing of HTTP, MCP or SQL. One module owns each table (`HouseholdDb`); HTTP routes and MCP tools are thin adapters over the same services.
3. **Spec first.** Read the milestone in `docs/spec/README.md`, the pages it links, and their tickets. When the spec is silent on something that matters, stop and report it; don't decide it silently in code. When code departs from the spec, update the spec in the same PR.
4. **Glossary terms** in code, tests and PRs (`GLOSSARY.md`). New terms go in the glossary first.
5. **No real data.** Fixtures use made-up People, Parties and amounts.
6. **Commits and PRs**: no Co-Authored-By or "Generated with" lines. The PR body says what was built, which spec sections it covers, the tests, and any spec question raised.
7. CI (typecheck + test) must be green.
