# Household Ledger

An agent-first replacement for Splitwise: shared expenses between the Parties of a Household, fixed-amount Schedules, agent tools that draft Expenses from real spending, and a mobile-first UI for checking and flagging.

Vocabulary: `GLOSSARY.md`. Use its terms in code, tests, issues and PRs.

## Planning

Planning lives in GitHub Issues: the issue labeled `wayfinder:map` lists every decision; each is settled in its own ticket. Architecture-level choices also get an ADR in `docs/adr/`. The destination is a build-ready spec in `docs/spec/`.

## Data stays out of the repo

This repo is public. Real expenses, balances, Splitwise exports, names and credentials are never committed. Fixtures use made-up people and amounts.

## Agent skills

### Issue tracker

GitHub Issues on jakent/household-ledger; the map holds every decision ticket as a sub-issue. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the root; the spec in `docs/spec/`.

## Commits

No Co-Authored-By or "Generated with" attribution lines on commits or PRs.

## Building

The spec is in `docs/spec/` (build order in its README). How agents build it (roles, test-first, modularity): `docs/agents/building.md`.
