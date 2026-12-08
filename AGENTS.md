# AGENTS.md — PierKeeper

PierKeeper manages municipal harbors. Each municipality has a path on `pierkeeper.com`, such as
`/provincetown`. The root serves the platform. Existing code identifiers still use the Harbor Master name.
This file applies to every tool. `CLAUDE.md` imports it.

## Start here

1. Work in your assigned checkout. Check `git status --short --branch` and the diff. Preserve other work.
2. Read `dev.local/HANDOFF.md` if it exists. Read the docs for the area you will change.
3. Start from the latest `origin/staging`. Follow the [Git workflow](docs/process/git-and-release.md).

## Working environment

Check app behavior on [live staging](https://staging.pierkeeper.com). Use the local app only when the user asks.
Keep changes local unless the user requests a commit, push, pull request, or deployment.

## Issues and the project board

The [tracker](https://staging.pierkeeper.com/admin/tracker) is the board. [GitHub Issues](https://github.com/arelplane/harbormaster/issues)
hold the work. The `status: <column>` label sets the board column.

- Build issues from **Ready**. Check who is working on the issue before you start.
- If the user names a ready issue, follow that priority.
- For queue work, follow the priority order in [How work moves](docs/process/lifecycle.md).
- Move the issue to **In progress** when work starts and **In review** when the change deploys to staging.
- A different session verifies the change on staging. Move the issue to **Done** after production deploys.
- Use `Fixes #NNN` in the commit for the issue. See [issue rules](docs/process/issues.md) and [staging verification](docs/process/verifying.md).

## Git and release workflow

### Hard rule: pull the latest from the remote before any change

Fetch `origin`. On an existing task branch, run `git pull --ff-only origin staging`. For a new task,
create your branch from `origin/staging`. Before you push, fetch again. Rebase only your own unpushed commits.
Stage your files by name. Never stash, discard, or stage another person's work.

### Hard rule: every change goes through staging first

Target pull requests to `staging`. Never commit on `master` or rewrite shared history.
Arel approves production promotion. `master` only fast-forwards to a checked commit on `origin/staging`.
Keep staging and production data and credentials separate. See the [release procedure](docs/process/git-and-release.md).

### Hard rule: all work is covered by tests

Add tests with code changes. A bug fix needs a test that fails before the fix. Commit, then run `scripts/check.sh`
on the clean tree before pushing. On a new commit, run it again. Never bypass a hook, skip a test, or lower coverage.
GitHub Actions run on demand. Run the security scans before production promotion.

## Non-negotiable conventions

Read the [numbered conventions](docs/architecture/conventions.md) before changing code. References to
“convention #N” use that list. These rules apply in every area:

- Get the municipality from the resolved URL path. Use `WithTenantTx` and forced row-level security for tenant data.
- The server decides authorization, spatial validation, and money. Keep secrets out of Git.
- Change OpenAPI first and run `make generate`. Use sqlc for queries. Apply schema changes with migrations and run `make schema`.
- Update the relevant docs in the same change. Update the README if setup or user commands change.

## How to write

Use [Simplified Technical English](docs/design-system/README.md#content-fundamentals) in replies, commits, comments, and docs.
Write short sentences in the active voice. Use one term for each meaning.

## Where to look

| Change | Read first |
|---|---|
| Code paths and tenancy | [Architecture overview](docs/architecture/overview.md) and the matching file in [docs/architecture](docs/architecture/) |
| UI and design | [Design system](docs/design-system/README.md), [Tideline brief](docs/design-system/brief.md), and [design handoff](docs/process/design-handoff.md) |
| Tests and the local setup | [Development](docs/architecture/development.md). Read `dev.local/README.md` if you use this Mac's setup. |
| Deployment and releases | [Railway](docs/architecture/deployment.md) and the [production checklist](docs/prod-launch-checklist.md) |
| Plans and unfinished work | [Specs and plans](docs/superpowers/) and the [roadmap](docs/roadmap.md) |

Update the matching design system docs when the UI changes. Keep this file and any local handoff short.
