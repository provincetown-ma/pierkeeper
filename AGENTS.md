# AGENTS.md — Harbor Master

This is the single instructions file for every agent and person working in this repository.
`CLAUDE.md` is only a one-line import of this file (`@AGENTS.md`), so Claude Code reads the
same text. Edit this file, never `CLAUDE.md`.

Multi-tenant SaaS platform for municipal harbor management. The first module is
**moorings**; tenancy, users, billing, and admin are reusable platform
infrastructure. Each tenant is a municipality served on its own hostname — today a
subdomain of the apex, such as `provincetown.harbormaster.boats`. The shared apex is
`harbormaster.boats`. A hostname is data (a `tenant_domains` row), so a municipality
can also use a domain of its own.

> **Keep this file up to date as the app evolves** — it is the contract for how we
> build. Treat updating it as part of every change, not an afterthought (see
> convention #12).


## Start each chat

1. Work from this repository root.
2. Check `git status --short --branch` and the current diff. Preserve existing work.
3. **Pull the latest from the remote before you change anything** (a hard rule, below):
   `git fetch origin` then `git pull --ff-only origin staging`. Work on top of it.
4. Read `dev.local/HANDOFF.md` when present. Verify its state against the checkout.
5. Read `dev.local/README.md` when using this Mac's local development setup.
6. Use a heading search to locate the relevant sections of this file.

This file is the single reference for agents and people: the start-here steps, then the
detailed architecture and conventions. It is large. Read "Git and release workflow" and the
non-negotiable conventions before code changes.
Read feature sections as the task requires. Avoid loading the entire file for each short task.
Specs and plans live under `docs/superpowers/`.
Read `docs/design-system/README.md` before you change UI. Update it in the same change when the look changes.

## Main code paths (the full tree is under "Architecture")

- `web/src/`: React pages and features.
- `web/src/nav/`: shared navigation, including the admin bar.
- `web/src/ui/` and `web/src/lib/`: shared controls and helpers.
- `packages/core/`: generated API types and the shared client.
- `openapi/openapi.yaml`: API contract.
- `backend/internal/`: Go services and handlers.
- `backend/queries/` and `backend/migrations/`: SQL queries and schema changes.

Keep API contracts synchronized with generated Go and TypeScript code. Use sqlc for database queries.
Resolve municipalities from the domain. Keep tenant queries inside `WithTenantTx` and preserve row-level security.
Use shared controls and helpers. The server controls authorization, spatial validation, and money.
Write short, direct sentences, as specified in "How to write" below.

## Working environment

Use the internet-accessible staging instance at https://staging.harbormaster.boats for testing and review.
Do not start or use a local development environment unless the user explicitly asks.
Source files may be edited in this checkout. Validate application behavior on the staging deployment.
This is the user's standing project preference, saved October 24, 2026.

## Local setup reference (only when explicitly requested)

The optional `dev.local/` directory is ignored by Git. It contains this Mac's setup and local tools.

- Inspect services: `./dev.local/dev status`.
- Start services: `./dev.local/dev start`. Keep that terminal session open.
- Stop API and frontend: `./dev.local/dev stop`.
- Read logs: `./dev.local/dev logs`.
- Frontend tests: `./dev.local/dev test-web`.
- Backend tests: `./dev.local/dev test-api`.
- Frontend build: `./dev.local/dev build`.
- Apply migrations: `./dev.local/dev migrate`.
- Regenerate API and SQL code: `./dev.local/dev generate`.

Reuse healthy services. Do not start duplicate servers or reset the database to begin a new chat.
Open `http://gloucester.localhost:5173/admin/permits?tab=queue` for the local admin interface.
The local setup uses demo data. See `dev.local/README.md` for accounts and service details.

## Finish each task

Run checks appropriate to the change. Inspect UI changes on live staging at relevant screen sizes.
Do not use the local application or database for validation unless the user explicitly asks.
Update this file when architecture, conventions, setup, or feature behavior changes.
Keep `dev.local/HANDOFF.md` short: current work, affected files, validation, and remaining work.
Treat the handoff as a current snapshot, not a growing transcript.
Keep changes local unless the user requests a commit, push, pull request, or deployment.

## Current status

This Mac's optional `dev.local/HANDOFF.md` records the current local work. Verify that snapshot against Git and the running services.

The product is **live in production** at `harbormaster.boats`, with a staging
environment at `staging.harbormaster.boats`. See "Deployment (Railway)".

**Delivered.** Each area has its own section in this file, marked "(built)". That
section is the detail; this list is only the map.

- The **multi-tenancy spine**, proven by the cross-tenant isolation test.
- **Auth** — one global identity per email, a membership per municipality, roles
  and permissions.
- **Geospatial** — harbors, restricted areas, mooring fields, moorings, depth
  surveys and sonar imagery.
- **Applications and permits** — apply, review, grant, waitlists, renewal,
  expiration, and issue a permit in person.
- **What a town sells** — permit types, inventory trees, vessels, applicant
  profiles and document requirements.
- **Money** — the charges ledger, invoices, Stripe Connect, card and bank
  payments, refunds, counter sales and the accounting reports.
- **Talking to people** — messages to customers, vessel conversations, the inbox
  and the action-item bells.
- **Running the platform** — the platform console, the admin audit log and the
  live activity feed.

**Not built yet.** The "Roadmap" section at the end of this file is the full list.
The largest items are finance slice 3b (cart and instant purchase), inventory
slices 2 to 4, tenant theming end to end, and the audit-log viewer.

**Specs/plans live in** `docs/superpowers/specs/` and `docs/superpowers/plans/`. **The design
system** (how the UI looks, reads and behaves) lives in `docs/design-system/`; read its
`README.md` before you change UI. **Design briefs** for one page or feature live in
`docs/designs/<feature>/`: a `README.md` that describes the design, and `canvas/`, a copy of
its Claude Design canvas. The live canvas linked from the README is the working copy.

## Git and release workflow

The working-environment preference is under "Working environment" at the top of this file.

### Hard rule: every change goes through staging first

**No change goes directly onto `master`. Only `staging` is promoted into `master`.** This
rule has no exceptions: features, fixes, urgent hotfixes, documentation, configuration,
dependency updates and reverts all take the same path. It binds every person and every
agent. A change that reaches `master` another way is a defect, even when the change is good.

- **Nobody commits on `master`.** Do all work on `staging` (or on a short-lived branch that
  merges into `staging`). The pre-commit hook refuses a commit while `master` is checked out.
- **`master` only receives commits that are already on `origin/staging`.** A push to
  `master` must be a fast-forward to a commit that `origin/staging` contains, and CI must
  have passed on that exact commit. The pre-push hook refuses anything else.
- **Never rewrite pushed history** of `master` or `staging`: no force push, no reset, no
  rebase of pushed commits. Fix a mistake with a new commit (`git revert`) on `staging`.
- **One release path, in this order:**
  1. **Finish on staging.** Every commit of the release is on `origin/staging`, Railway has
     deployed it to staging, and CI is green on the head commit.
  2. **Validate on staging.** Run the checks for the release (the matching sections of
     `docs/prod-launch-checklist.md`) and get the stakeholder's approval.
  3. **Open the promotion pull request** from `staging` into `master`:
     `gh pr create --base master --head staging --title "Release: <summary>"`. Its body lists
     the commits (`git log --oneline origin/master..origin/staging`), the issues that move to
     Done, and every production step (variables to set, migrations, manual checks). CI runs
     on the pull request. The pull request is the release record and the approval.
  4. **Complete it with a fast-forward:** `git push origin <green staging sha>:master`.
     GitHub then marks the pull request as merged by itself. **Never use GitHub's merge
     button** for a promotion (merge, squash or rebase): each one makes a new commit that CI
     did not run on, and it breaks the next fast-forward.
  5. **Verify production** (`/api/v1/health`, the deploy log), then move the issues to Done.
- **Urgent hotfix:** the same path, only faster. Commit the fix on `staging`, wait for CI and
  check it on staging, then promote. When `staging` also holds work that is not approved
  for production, `git revert` that work on `staging` first (pushed, CI green), then promote.
  Never cherry-pick onto `master`.
- **Rollback:** to stop the damage at once, redeploy the previous production deployment in
  Railway (this does not change `master`). Then fix forward or `git revert` on `staging` and
  promote the result through the normal path, so `master` again matches what runs.
- **`staging` must always contain `master`.** If `master` ever has a commit that `staging`
  lacks, merge `master` into `staging` first, then continue.
- **How it is enforced.** GitHub's free plan cannot protect a branch of a private
  repository, so GitHub does not block a direct push. The gates are local and on Railway:
  `.githooks/pre-commit` and `.githooks/pre-push` (enable once per clone:
  `git config core.hooksPath .githooks`), and Railway's Wait for CI on deploys. When the
  plan allows branch protection, require the `CI` checks and pull requests from `staging`
  on `master`, and block force pushes and deletion.

### Hard rule: pull the latest from the remote before any change

Other people and agents push to `staging` all day. Before you change anything (code,
documentation, configuration, the board), bring your checkout up to date.

- **Start of work:** `git fetch origin`, then `git pull --ff-only origin staging`. If the pull
  cannot fast-forward, stop and resolve it first (rebase only your own commits that are not
  pushed yet). Never start on a stale checkout.
- **Before every push:** `git fetch origin` again. If `origin/staging` moved, rebase your
  unpushed commits onto it (`git pull --rebase origin staging`), run the checks again, then
  push. Never force-push to make a push go through.
- **Before a promotion:** fetch, and promote only the commit that is the head of
  `origin/staging` with green CI.
- A shared checkout may hold another session's uncommitted work: never stage, stash or
  discard files you did not change. Stage your own paths by name (`git add <paths>`), never
  `git add -A` or `git commit -a`.

### Hard rule: all work is covered by tests

No change reaches `staging` without tests that prove it, and nothing reaches `master`
without CI green on the exact commit (convention #17 has the detail).

- **Every change ships its tests in the same commit or push.** New behavior gets tests that
  exercise it. A bug fix gets a test that fails before the fix and passes after it. A
  change to an endpoint, a query or a migration gets a backend test against PostGIS (a
  migration also gets its down test). A change to a page gets an integration test (RTL +
  MSW). Documentation-only and comment-only changes need no new test.
- **Coverage never goes down.** CI fails below the floors (`BACKEND_COVERAGE_MIN` in
  `.github/workflows/ci.yml`; `thresholds` in `web/vitest.config.ts`). Raise a floor when
  coverage rises. Never lower a floor, skip a test (`t.Skip`, `.skip`, `.only`), or delete a
  test to make a change pass. The only allowed skips are the existing environment gates (for
  example the live model test that needs a credential).
- **A test that fails at random is a defect to fix**, not to retry: find the race (an
  assertion that must wait for an effect, a request that arrives after its test ended) and
  fix it in the test or the code.
- **Run the checks before you push:** the backend tests for the packages you changed and
  the web suite (`pnpm --filter web exec vitest run --coverage`), the type check and the
  build. CI runs the complete set on every push; a red CI run on `staging` is fixed before
  any other work continues.

Harbor Master uses a **committed, staging-first** workflow. In-progress feature work is
committed and pushed to the `staging` branch as it develops so Railway can deploy it to
the isolated, production-like staging environment for realistic testing and so
non-technical stakeholders can review progress. A commit on `staging` is therefore
reviewable work, **not** evidence that the feature has been approved for production.

- **`staging` is the integration/review branch** and deploys to Railway's `staging`
  environment. Commit coherent increments there; it is normal for the worktree to be
  clean while substantial unapproved work exists in committed form.
- **`master` is the production branch** and deploys to Railway's `production`
  environment. Promote staging work to `master` only after automated checks, staging
  validation, and stakeholder approval are complete. Do not push work-in-progress
  directly to `master`.
- **Audit the unpromoted range, not only the working tree.** Start with `git status` and
  branch/upstream inspection. For a staging checkout, the normal review scope is
  `origin/master...HEAD` (or `origin/master...origin/staging` when reviewing the remote
  branch). Report staged, unstaged, and untracked files separately if any exist.
- **CI is the gate in front of both environments** (`.github/workflows/ci.yml`, workflow
  **CI**). It runs on every push to `staging` and `master` and on every pull request: the
  backend vet and the complete test suite against PostGIS, the web type check, the web tests,
  the production web build, and a check that the generated code matches the contract and
  the queries, **diff coverage** and the **security scans** (see "Automated checks on every
  change" below). **Coverage floors fail the run:** backend statements ≥ `BACKEND_COVERAGE_MIN`
  in `ci.yml` (all packages, integration tests included, generated code excluded,
  `scripts/coverage-gate.sh`); web lines, statements, branches and functions ≥ the
  `thresholds` in `web/vitest.config.ts`. Raise a floor when coverage rises. **Never lower a
  floor to make a change pass**; add the tests (convention #17).
  **Speed (CI runs only what changed).** The first job, `changes` (`scripts/ci-changes.sh`,
  tested by `scripts/ci-changes_test.sh`), compares the commit with the newest commit that
  passed CI and is its ancestor. Only the parts that changed since then run: `backend/` →
  the backend jobs; `web/` or `e2e/` → the web job; the contract, `packages/`, lockfiles,
  workflows, scripts and any unknown path → everything; `docs/`, `*.md` → nothing but gitleaks.
  So a docs-only commit, or a promotion to `master` of a commit already green on `staging`,
  passes in under a minute. Comparing with the last GREEN commit (not the previous push) is
  what keeps this safe: a newer push to `staging` cancels the older commit's run, and its
  changes are then tested and measured (diff coverage) in the newer run. To test everything
  whatever changed, run CI by hand (Actions → CI → Run workflow); a "Re-run" of a green run
  tests nothing. The backend suite runs as **4 parallel shards** (`scripts/backend-test-shard.sh`:
  `internal/api` in two, `internal/db`, the rest); the job **Coverage floor and the changed
  lines** joins their profiles, checks `BACKEND_COVERAGE_MIN` and runs diffcover. `go vet`
  runs in the contract job. Each shard keeps its own Go build cache, and the GDAL `.deb`
  files are cached (`~/apt-archives`), because the Ubuntu mirror sometimes sends them at a
  few kB/s. A `master` run is never cancelled.
  **Speed (Railway).** Railway builds only after CI passes. The Dockerfile keeps the Go
  module and build caches and the pnpm store in Railway cache mounts (id
  `s/<web service id>-<path>`), compiles Go at the same time as the SPA, and runs only
  `vite build` (CI already type-checked the commit). The watch patterns skip a push that
  changes only `docs/`, `*.md` or `.github/` (no deploy at all). **A secret change needs no
  CI:** Railway redeploys the commit that is already deployed, without waiting for CI; to
  skip even the rebuild, set the variable with `--skip-deploys` and then run
  `railway redeploy` (it reuses the image).
- **Nothing deploys without green CI.** Railway's **Wait for CI** (`checkSuites: true` in
  `.railway/railway.ts`) holds each deploy of both environments until the workflow finishes,
  and skips the deploy when it fails. GitHub's free plan cannot protect a branch of a private
  repository, so GitHub itself does not block a push. Two more gates cover that:
  - **`.githooks/pre-push`** refuses a push to `master` unless CI passed on that exact commit,
    and refuses any push that does not move `master` forward. Enable it once per clone:
    `git config core.hooksPath .githooks`.
  - **Promote only by fast-forward**, as "Hard rule: every change goes through staging first" above describes.
- **Every push moves the board** ("Issues and the project board" below). It is part of the
  push, not a follow-up:
  - After a push to `staging` deploys, move every issue the pushed commits work on to
    **Staging**, with a comment naming the commit. Say in the issue what production still
    needs, for example a missing variable.
  - After a push to `master` deploys, move every issue in **Staging** whose work is now in
    `master` to **Done** and close it, with a comment naming the commit. Check with
    `git log origin/master..origin/staging`: an issue whose commits are not listed there is
    on production.
  - The commands: `gh project item-list 3 --owner arelplane --format json` lists the items
    and their `status`; `gh project item-edit --id <item> --project-id <project>
    --field-id <Status field> --single-select-option-id <option>` moves one;
    `gh project field-list 3 --owner arelplane` gives the ids.
- Keep staging and production operationally separate: their databases, buckets,
  credentials, Stripe modes, and deployment variables must never be treated as
  interchangeable. See "Deployment (Railway)" below for the environment contract.


### Automated checks on every change

Contributors who are not engineers push code that their agents write. These checks run
without anyone asking, so each change is tested, scanned and read before production. Each
one says in plain words what is wrong. Do not turn a check off to make a change pass; fix the
change. Only CI blocks; the AI review advises.

| Check | Where | When | Blocks? |
|---|---|---|---|
| Tests, coverage floors, contract | `ci.yml` jobs backend, web, contract | every push to staging/master, every PR | yes (CI) |
| Diff coverage: ≥ `DIFF_COVERAGE_MIN` (80) % of the executable lines a change adds are covered | `ci.yml` job diff-coverage, "Coverage floor and the changed lines" (`backend/cmd/diffcover`) | same | yes (CI) |
| Secrets in the whole history (gitleaks) | `ci.yml` job security | same | yes (CI) |
| Known vulnerabilities the Go code reaches (govulncheck) | same | same | yes (CI) |
| Go security lint (gosec, `G115` off) | same | same | yes (CI) |
| npm packages with a high or critical advisory, development tools included (`pnpm audit`; a transitive fix the parent has not shipped is an `overrides` entry in `pnpm-workspace.yaml`) | same | same | yes (CI) |
| AI review of tests and security | `ai-review.yml` | every PR, every push to staging | no (a comment) |
| PR names its issue, stays under ~1,000 lines, master PRs come from staging | `pr-hygiene.yml` + `.github/pull_request_template.md` | every PR | yes (the PR check) |
| Smoke tests in a real browser on the deployed site | `smoke.yml` + `e2e/` | after every successful Railway deploy | no (the deploy is already live: fix forward on staging or roll back) |
| Dependency updates | `.github/dependabot.yml` | weekly, PRs into staging | n/a |
| Production alerts | `internal/alerts` ("Error reporting + observability") | always | n/a |

- **Diff coverage.** The run measures `PR base...head` for a pull request and, for a push,
  the lines added since the newest commit that passed CI (the `changes` job; a manual run
  or no green ancestor measures from the merge base with master). The report is in the run's summary. Only executable lines count: comments, blank
  lines, types and test files do not.
- **A gosec finding is fixed, or annotated where it is reviewed.** Write
  `// #nosec G204 -- <why this is safe>` on the reported line; the reason is required, and the
  AI review and a person read it. A gitleaks false positive goes in `.gitleaksignore` by its
  fingerprint (`gitleaks git --redact` prints it). A real secret is NEVER ignored: rotate it
  (the "Rotating every secret in Railway" runbook) and then remove it from the code.
- **AI review sign-in.** Preferred: workload identity federation, so no API key is stored.
  Set the repository variables `ANTHROPIC_FEDERATION_RULE_ID` and `ANTHROPIC_ORGANIZATION_ID`
  (plus `ANTHROPIC_SERVICE_ACCOUNT_ID` / `ANTHROPIC_WORKSPACE_ID` when the rule needs them).
  Fallback: the secret `ANTHROPIC_API_KEY`. With neither, the job says so and passes. The
  agent has read-only tools and writes `review.md`; a plain step posts it, so the agent cannot
  change the repository. Model: `claude-opus-5-5`.
- **Smoke tests** (`e2e/`, Playwright, `pnpm --filter @harbor/e2e smoke`). Public checks run
  everywhere: `/api/v1/health`, the harbor map, `/apply`, `/login`, the platform site. On
  staging and PR environments they also sign in with a **staging-only** test account
  (secrets `SMOKE_EMAIL` / `SMOKE_PASSWORD`) and open the resident's account pages. The
  account never exists on production and the workflow never passes it there. The tests only
  read: they create, pay and send nothing. Run them by hand with
  `SMOKE_TENANT_URL=https://provincetown.staging.harbormaster.boats pnpm --filter @harbor/e2e smoke`,
  or from the Actions tab (Smoke tests → Run workflow). When you add a main page, add it to
  `e2e/tests/`.
- **Small, issue-linked changes.** Every PR says `Fixes #N` or `Refs #N` (else the label
  `no-issue`), and changes at most about 1,000 lines not counting generated code, lockfiles
  and docs (else the label `large-change`, with the reason). A promotion PR (staging → master)
  is exempt from both. Fill in the template: what changes for the person, the issue, the
  tests, the checklist.
- **Dependabot** opens grouped minor/patch PRs into **staging** each Monday, and security
  updates at once. Each one goes through CI and staging like any other change.

## Issues and the project board

The backlog lives in **GitHub Issues** (`arelplane/harbormaster`) on the project board
**"HMDB Kanban"** (https://github.com/orgs/arelplane/projects/3). It replaced the shared
feature note on 2026-10-24. A non-technical co-founder also works from this board, so write
issues in plain words (Simplified Technical English, below).

- **Columns** are the board's `Status` field: Backlog → Ready → In progress → **Staging** →
  **Done**. (There is no review column; staging is where work is reviewed.) Put each new issue on the board and set its status. The board
  adds a new issue by itself, and it closes an issue that moves to Done (and moves a closed
  issue to Done).
- **The column says where the work is deployed. All contributors follow this rule:**
  - **Staging** = deployed to the staging environment, NOT on production. The issue stays
    OPEN. Move it to Staging as soon as the push to `staging` is deployed.
  - **Done** = deployed to production (promoted to `master`). Only then close the issue.
  - Never put work that is only on staging in Done. To check, compare the branches:
    `git log origin/master..origin/staging` lists the work that is not on production.
- **Priority is a label**, judged by what a town needs at launch:
  - `P1` **Needed to launch**: data safety, security and compliance, and the gaps a town
    hits in its first season (for example renewal notices, moving its existing records in).
  - `P2` **Soon after launch**: real work for the harbormaster that has a workaround today.
  - `P3` **Nice to have**.
  The board's own Priority field is an organization issue field and has no options, so do
  not use it. Every Backlog issue has exactly one priority label; work in Staging or Done
  has none.
- **Area labels** say what part of the product an issue touches (one or more): `security`,
  `data`, `billing`, `permits`, `maps`, `messaging`, `vessels`, `inventory`, `accounts`,
  `mobile`. Add one to each new issue.
- **The Backlog column is sorted by priority** (P1 at the top, then P2, then P3; inside a
  priority by issue number). Put a new issue in its place. Take work from the top.
- **Triage as you go.** When you create or pick up an issue, check the request against the
  code on `staging` before you file or start it. Then:
  - Already built → say in the issue what does it (the page or the feature name). If it
    is on production, close it (Done). If it is only on staging, keep it open in Staging.
  - Partly built → keep it open, add the `partly built` label, and say what exists and
    what is left.
  - Not built → Backlog, with a priority label, an area label, and any useful fact (for
    example a privacy concern).
  Merge duplicates into one issue and quote every original wording in it.
- **Keep the board current with the work.** Move an issue to In progress when you start.
  Write **`Fixes #12`** in the commit message:
  `master` is the default branch, so GitHub closes the issue only when the commit reaches
  `master`, which moves it to Done at the right time. When the work deploys to staging,
  move the issue to Staging by hand. Say in the issue if a production step is still open
  (for example a missing variable).

## Architecture

```
openapi/openapi.yaml   API contract — SOURCE OF TRUTH, versioned (/api/v1)
backend/               Go module (chi, pgx, sqlc, golang-migrate)
  cmd/server           HTTP server entrypoint
  cmd/migrate          applies embedded migrations
  cmd/diffcover        CI: the share of added lines that tests cover (internal/diffcover)
  internal/tenancy     injectable Resolver, request-context, middleware
  internal/db          pgx pool, WithTenantTx, sqlc output (gen/), migrations runner
  internal/api         oapi-codegen output (gen.go) + handlers + chi router
  internal/config      env config
  internal/testutil    integration-test DB setup (testcontainers | external DB)
  internal/slug        shared slug helpers (Valid / Slugify)
  internal/pgerr       Postgres error helpers (IsUniqueViolation)
  internal/alerts      production alert emails: health monitor, 5xx spike, browser-error spike
  internal/ratelimit   in-memory token bucket per key (the client-error endpoint)
  internal/ingest      async raster-ingest job Service + background Worker (windowed sonar ingest)
  internal/storage     durable upload staging (filesystem | S3) behind a Store interface
  internal/previewdb   loads the demo seed into a Railway PR environment (run by cmd/migrate)
  internal/raster      GDAL CLI wrapper (gdalinfo / gdal_translate windowing)
  internal/inventory   inventory trees (places a permit sells): pure tree helpers + service
  internal/insurance   reading a certificate of insurance into the policy form (Claude; limits; the pending row)
  internal/workloadid  the server's own OIDC issuer: Claude workload identity federation, no API key
  internal/sales       products, counter sales, customer accounts, billing the accounts
  internal/feed        the live activity feed: the kind catalog, Record/RecordNow, the read
  migrations/          ordered golang-migrate *.sql (embedded)
  queries/             raw SQL for sqlc
packages/core/         shared TS: generated OpenAPI types + typed api client
tools/codegen/         runs openapi-typescript on the TypeScript 6 compatibility package (make generate)
web/                   React + Vite + TS + React Router + Tailwind
  src/ui               shared UI primitives (PageShell, TextField, Button, Card)
  src/nav              the app navigation: AppLayout + the resident and admin bars (convention #20)
  src/inventory        the inventory browser, tree picker and admin builder parts
  src/lib              shared helpers (format, geojson+geo(), apiCall, slugify, formErrors)
  src/test             Vitest+RTL+MSW harness (renderWithProviders + MSW server)
docs/design-system/    the design system: brand book, tokens, component guides (convention #22)
docs/designs/          design briefs, one folder per page or feature (README + canvas copy)
e2e/                   Playwright smoke tests against a deployed site (.github/workflows/smoke.yml)
.github/               CI, security scans, AI review, PR hygiene, smoke tests, Dependabot
```

`packages/core` is the framework-agnostic shared layer (generated types + client +
validation). The web app consumes it today; a future Expo app could too. **No
web-specific UI goes in `packages/core`.** Native (Expo) is deferred until a real
need; do not share the UI layer.

## How to write (Simplified Technical English)

Write all chat replies, commit messages, code comments, and documentation in **Simplified
Technical English (ASD-STE100)**. The readers are municipal staff, not only engineers.

Rules:

- Write short sentences. Use a maximum of 20 words in a procedure. Use a maximum of 25
  words in a description.
- Write one instruction in one sentence.
- Use the active voice. Write "the server rejects the request", not "the request is
  rejected".
- Use the simple present tense when you can.
- Use one word for one meaning. Do not change "vessel" to "boat" in the same document.
- Do not use idioms, metaphors, or slang. Write "we did not find the cause", not "we drew
  a blank".
- Do not use more than three nouns together. Write "the status of the Stripe account", not
  "the Stripe account status value".
- Keep the articles. Write "the harbormaster", not "harbormaster".
- Write numbers and identifiers exactly. Do not abbreviate them.

This rule applies to new text. Do not rewrite old text only to change the style.

## Non-negotiable conventions

1. **OpenAPI spec first.** Change `openapi/openapi.yaml`, then regenerate BOTH ends
   (`make generate`). The contract never drifts. Go: oapi-codegen → `internal/api/gen.go`.
   TS: openapi-typescript → `packages/core/src/generated/schema.ts`, run from `tools/codegen`
   (it needs the TypeScript 6 compiler API; see "Toolchain versions").
   Go generation pins oapi-codegen v2.8.1 (the `go:generate` line in `internal/api/doc.go` and CI) to match the runtime dependency (`github.com/oapi-codegen/runtime` v1.8.0); move them together.
2. **sqlc is the DB boundary.** Write raw SQL in `queries/`, run `sqlc generate`. No
   ad-hoc stringly-typed SQL in handlers.
3. **Every tenant-scoped table carries `tenant_id`** and has RLS enabled + forced.
   Treat any unscoped tenant access as a defect.
4. **Tenant comes from the resolved domain only** — never from a client-supplied id,
   header, or body. Resolved once in `tenancy.Middleware`, carried in request context.
   Handlers read it via `tenancy.FromContext`; they MUST NOT read the `Host` header.
5. **Two-layer scoping.** App-layer queries run inside `db.Store.WithTenantTx`, which
   sets a transaction-local `app.current_tenant_id`; Postgres RLS is the backstop.
   The runtime DB role (`harbor_app`) is **non-superuser / NOBYPASSRLS** — never run
   the app as a superuser, or RLS is silently bypassed.
6. **Server is the source of truth** for spatial validation, authorization, and money.
   The client may preview/optimize UX but never decides these.
7. **Explicit state machines** for lifecycles (applications, payments) — no boolean soup.
8. **Security:** strict CORS, API key for programmatic access, validate/sanitize all
   input, permitted params only.
9. **Verbose and checkable beats clever and implicit.** A refusal must say WHAT was
   wrong: endpoints that validate a body return **`ErrorResponse { message, field }`** on
   400 (see `inputError`/`fieldPtr` in `internal/api/permit_handlers.go`), and
   `web/src/lib/apiCall.ts` prefers the server's message over the generic
   "Something went wrong" — `serverMessage`/`serverField` pin it to the named input.
   `apiCall` passes the **error** body to `onError` (openapi-fetch parses a non-2xx body
   into `error`, not `data`) and surfaces a **plain-text** body too. Returning a bare bool
   from a validator collapses every distinct rejection into one useless sentence; don't.
   **The generated strict-handler wrapper has its OWN error paths** — `NewStrictHandler(
   server, nil)` defaulted both to `http.Error(w, err.Error(), …)`: plain text, no log. A
   body that wouldn't bind (400) or any handler error (500) therefore reached the browser
   unparseable AND left no server-side trace, making every 500 in the whole API
   undiagnosable. `router.go` now uses **`NewStrictHandlerWithOptions`** with
   `RequestErrorHandlerFunc`/`ResponseErrorHandlerFunc` (plus the path/query
   `ErrorHandlerFunc`) that **log method + path + cause** and answer with the same
   `ErrorResponse` envelope via `writeAPIError`. Binding failures echo the rejected input
   (it's the caller's own); handler errors log detail but return a generic message so
   internals don't leak.
   See **"Error reporting + observability"** for the full framework — extend it rather than
   adding a parallel mechanism.
   **`GET /api/v1/health` checks its dependencies** — a trivial DB query AND
   `postgis_version()` — and returns **503** `{status, database, postgis, detail}` (plus a
   server log) when either fails. It used to return a hardcoded `"ok"`, which let a total
   PostGIS outage look green for hours while every map/permit/application read 500'd. A
   check that touches nothing verifies nothing. No `healthcheckPath` is configured on the
   Railway `web` service, so a 503 cannot deadlock deploys. Optimize for compile-time and
   query-time verification (strict Go, type-safe SQL, typed contract).
10. **Branding is data, never code.** Per-tenant name/colors/logo come from tenant
    config; no tenant identity is hardcoded in a component.
11. **Audit admin mutations** from the start (municipal/government product).
12. **Keep this file current.** AGENTS.md is the source of truth for how we build.
    Any change to architecture, conventions, commands, schema/migrations, the API
    contract, env/config, or the roadmap MUST update AGENTS.md in the *same* change —
    never as a follow-up. If you finish a task and AGENTS.md no longer matches
    reality, the task isn't done. Update the README too when user-facing setup or
    commands change.
13. **Every page sets a title.** New web pages MUST call `usePageTitle("…")`
    (`web/src/usePageTitle.ts`) as their first hook — it sets `document.title`,
    suffixed with the municipality name on a tenant host (else "HarborMaster"). A page
    without a title is unfinished. Link-preview decoration (favicon + Open Graph /
    Twitter `<meta>` + the `og-image.png`) lives in `web/index.html` + `web/public/`;
    the Go SPA handler (`internal/webui`) rewrites the title/description **per host** and
    **per path** so a shared link previews *where it leads*. It maps `r.URL.Path` to a
    page title + description via a `routeMeta` table (in `internal/webui/embed.go`)
    mirroring `web/src/App.tsx`'s routes — titles are the pages' `usePageTitle` strings,
    and dynamic `:id`/`:slug` detail routes collapse to their list title (static, no DB
    lookup) — so e.g. `/account/vessels` previews as "My vessels · Provincetown". The
    **root** `/` keeps the per-host marketing title ("Provincetown Harbor — moorings &
    permits"); **unknown paths** fall back to it; the **apex** (no tenant) uses
    `· HarborMaster`; `og:url` is the actual deep link (rebased to the request origin).
    **Maintenance:** when web routes are added/renamed, update `internal/webui`'s
    `routeTable` to keep it in sync with `App.tsx` + `usePageTitle`.
    The `og:image` itself is **generated per municipality** (name + brand color) at
    request time by `internal/webui/ogimage.go` (pure-Go `fogleman/gg` + embedded Go
    fonts — works in the distroless image), cached in-memory; the apex serves the static
    `og-image.png`.
14. **Transient feedback uses the flash system; persistent states stay inline.** Web pages
    surface *transient action results* (saved / couldn't save / load failed) via
    `useFlash()` (`web/src/flash/FlashProvider.tsx` — a portal-mounted top-center stack;
    success/info auto-dismiss ~4s, errors persist, click/× to dismiss; `FlashProvider`
    wraps the app in `App.tsx`). **Persistent/terminal states stay inline** — confirmations
    that replace a form, not-found bodies, **drawing instructions** (`AdminHarbor`'s `hint`),
    missing-token/verify states (the auth `Notice` component), and placement `reasons`. Forms
    show **field-level** errors via `web/src/lib/formErrors.tsx` (`useFormErrors()` +
    `fieldBorder()` + `<FieldError>`) — a red border + message per input, scroll-to-first
    on submit, plus a summary flash (see `AdminPermitTypes` as the reference). The permit-types
    editor has a **"Permit types / {name}" breadcrumb** for single ↔ all navigation.
15. **DRY — build for reuse from the start.** Anything used more than once is extracted, never
    copy-pasted: pages render through a shared shell/template, repeated UI is a component
    (`web/src/ui` primitives — `PageShell`, `TextField`/`Button`/`Card`, form partials), repeated
    logic is a helper (`web/src/lib/*` — `format` money/dates, `slugify`, `apiCall`; backend
    `internal/slug`, `internal/pgerr`). **Consume the generated contract types** (`@harbor/core`)
    in the web app — do NOT hand-redefine API shapes or `as never`-cast request bodies (that
    defeats the contract-first guarantee). When you write a second copy of anything, stop and
    extract the first. If a thing *will* be reused, design it reusable up front.
    **CRUD list→detail pages** use the shared master-detail convention, defined once:
    **`web/src/lib/useListDetail.ts`** (`{ key, isOpen, open, returnToList }` keyed on the route
    param) + **`web/src/ui/RowLink.tsx`** (whole-row click → the detail URL; `actions` sit outside
    the link). The convention: a row click opens the item (edit for editable entities, a **view** for
    non-editable ones like users); every detail has back-to-list nav (`PageShell.backLink` or a
    breadcrumb); a **single-form Save returns to the list** (`returnToList()`), while **multi-section
    detail pages save in place** (Municipality's branding/domains/invite). Reference: `AdminPermitTypes`
    (edit), `PersonPage` (view). Map workspaces + boater views are exempt.
    **One view per kind of data, in both contexts.** A person's data (profile, vessel,
    insurance) renders through **`web/src/people/`** — `ProfileForm` (one form: no `userId` →
    `PUT /me/profile`; with `userId` → an admin's `PUT /admin/users/{id}/profile`),
    `ProfileSummary`, `VesselCard`, `InsuranceSummary`/`InsuranceCard`, and the pure
    `display.ts` formatters — plus the shared `ui/DetailRow`. The personal pages, the user admin
    page and the permit record all use them; do not write a second vessel or profile view.
    **A record's facts use `ui/DetailGrid` + `DetailItem`** (a label ABOVE its value, two
    columns from `sm` up, an optional quieter `sub` line), not label-left/value-right rows,
    which force the eye across the card for every line. Dates show as "Sep 29, 2026" via
    `formatDay`/`formatPeriod` (`lib/format.ts`; read as a calendar day, never shifted by the
    time zone), never as raw ISO or with seconds.
16. **Sensitive data is never stored in the clear.** Passwords are **argon2id**
    (`internal/auth/password.go`); set-password/reset tokens are persisted as `token_hash` via
    `HashToken` (`internal/auth/tokens.go`) — the raw token only ever lives in the emailed link,
    never the DB (there's a test asserting this). Session cookies are opaque, host-scoped, and
    Postgres-backed (`scs`). Any new secret/credential/token follows the same rule: hash (or, when
    reversibility is genuinely required, encrypt) — never plaintext. Secrets live only in env/Railway
    vars, never git.
17. **All code ships with tests.** Every change — front and back end — includes tests as part of the
    same change; untested code isn't done. **Backend:** Go tests (`go test ./...`), integration tests
    against a real PostGIS via `internal/testutil` (the cross-tenant isolation test is the gate); new
    migrations get a down-reversibility test. **Frontend:** **integration tests**, not component unit
    tests — render a page with its real providers (`renderWithProviders`), mock the API with **MSW**,
    and assert on accessible roles/text with **React Testing Library** (RTL nudges accessible markup).
    Runner is **Vitest** (`pnpm --filter web test`). Use the `waitFor` pattern: wait for content to
    appear (spinner gone) before interacting or asserting. Unit-testing individual components is
    discouraged (low value, high maintenance). The gate is `go test ./...` + `pnpm --filter web test`
    + `pnpm --filter web build`.
    **The wait budget is set centrally, and 1000ms is not enough.** Testing Library's default
    `findBy*` timeout is 1s, but these are INTEGRATION tests: each mounts a page with its real
    providers and waits on an MSW round-trip, so on a quiet machine the median test already runs
    ~680ms with a p90 of ~1.4s. The suite therefore sat ON the default, and any load — a second
    suite, a database, a busy laptop — pushed a RANDOM subset over it. That produced failures
    that moved between files run to run (AdminFinances, Municipalities, PermitRecord, InvoicePage,
    Harbor nav) and passed when run alone, which is the signature of too tight a budget, NOT of
    broken pages. `src/test/setup.ts` sets `configure({ asyncUtilTimeout: 5000 })` and
    `vitest.config.ts` sets `testTimeout`/`hookTimeout` to 15000 (a test must outlive the longest
    wait inside it, or it dies before the useful "Unable to find X" + DOM dump is printed).
    This hides nothing: a wait ends the moment the element appears, so a passing test costs no
    extra time, and an element that never renders still never renders. **Do not "fix" a moving
    failure by retrying it or by adding a sleep** — measure the durations first.
    **Changed lines are measured too.** CI's diff-coverage step (`backend/cmd/diffcover`) fails a push or pull request when less than 80% of the executable lines it adds are covered by tests. The total floors stop coverage from falling; this stops new code from shipping untested while old code carries the total.
18. **A saved form must show it, not only flash it.** A flash disappears, and it leaves
    the form looking exactly as it did before, so the person cannot tell later whether the
    change was kept. Every form therefore changes state on success, by kind:
    - **Edit in place** (settings panels such as the convenience fee): the Save control is
      **`web/src/ui/SaveButton.tsx`**. It is disabled while the form matches what was last
      saved, reads "Saving…" in flight, and "Saved ✓" briefly afterwards. The page keeps a
      snapshot of the last accepted values and passes `dirty`. The disabled state is the
      lasting answer; the label is only the moment of confirmation.
    - **Add or create** (New invoice, Add a policy, Add a boat): collapse the form and show
      the new item in the list.
    - **Single-form detail page**: return to the list (`returnToList()`, convention #15).
    Do not leave a form unchanged after a successful save.
19. **Never nest a `<form>` inside another `<form>`.** HTML forbids it: a real browser's
    parser DROPS the inner form, so its `onSubmit` never fires and its submit button posts
    the OUTER form instead. React renders the nesting happily and **jsdom does not
    reproduce the parser fixup**, so clicking through in a unit test passes while the
    feature is broken in production — the inline vessel form inside the Apply form looked
    like it saved a boat while actually submitting the application, and `PolicyForm` inside
    `VesselForm` had the same latent defect. A form component that can be embedded takes an
    **`embedded`** prop and renders through **`web/src/ui/FormShell.tsx`** (a `<div>` when
    embedded, the submit button switching to `type="button"` + `onClick`); `VesselForm` and
    `PolicyForm` both do. Because jsdom can't catch the nesting by behavior, assert the
    structure directly — `expect(document.querySelectorAll("form form")).toHaveLength(0)` —
    which is the ONLY form of this check that fails on the bug.
20. **Navigation lives in one place: `web/src/nav/`, in two separate areas.** `AppLayout` is
    the layout route that frames EVERY page (`App.tsx`). The **resident area** has a sea-green
    top bar (`ResidentBar`): the municipality name (→ the map), **Map · Available · Apply · My permits**,
    a **balance button** (what the person owes here, → `/account/payments`; see "Payments page"), and an account menu (**My account · Payments · Messages · My profile · My vessels · My insurance · Sign out**). A visitor
    sees **Sign in · Create account**. An admin also sees a dark **Manage harbor** button
    with the open-applications count; it is the only door into the admin area. The **admin
    area** (every `/admin/*` path) has an ocean blue bar (`AdminBar`, "{municipality} · Management Panel",
    **← Exit admin** back to the map, Sign out) and a side menu (`AdminSidebar`, a drawer on
    a phone) grouped **Helm Station** (Logbook first, Issue a permit, Sell a Product [requires `sales.record`],
    Review Applications [the combined queue/waitlist/permit destination], Send Messages [every admin reads conversations;
    sending to groups requires `messages.send`]), **Manifest** (one named record index per inventory tree,
    Accounting, People, Vessels), and **Engine Room** (Harbor settings, Finances, Configure Permits,
    Manage Products, Manage Inventory, Set up Vessels, Edit Applications), plus **Platform**
    (Municipalities) for a platform super-admin. The Management Panel chip and side menu identify the admin area.
    `OceanBar` shares decorative waves between both bars, with styles in `AdminNav.css`.
    The resident bar uses a sea-green gradient. The Management Panel keeps its ocean blue gradient.
    Resident links and the account button use light text. The active link has a translucent white background.
    Below 1024px, the resident links and account actions move into a labeled mobile menu.
    Decorative inline SVG waves scale across the 56px top row and ignore pointer input.
    The waves remain static and stay outside the accessibility tree. The header keeps notification menus visible.
    On phones, the Admin badge sits below the municipality name. Notifications anchor to the bar to stay inside the screen.
    The links are data in **`nav/navLinks.ts`** (`RESIDENT_LINKS`, `ACCOUNT_LINKS`,
    `ADMIN_GROUPS`, `PLATFORM_GROUP`); add a page's link there, never in a page.
    **The URL decides the context, never who the viewer is.** If you are in the admin area
    you get admin data; if you are in your personal area you get your own data; a click
    never moves you between them by surprise. `navAreaForPath` picks the area from the path
    (`/admin/*` = admin), and the only override is **`useNavArea("none")`** (`Landing`, which
    has its own header; the layout keeps the page at one position in the tree, so hiding the
    bar never remounts it — a test asserts this). A record reachable from both sides has TWO
    URLs: `/permits/:key` + `/invoices/:id` (personal) and **`/admin/permits/:key`** +
    **`/admin/invoices/:id`** (admin; `<PermitRecord mode="admin">` / `<InvoicePage mode="admin">`). Admin
    pages link to admin URLs, personal pages to personal URLs. At a personal URL, an admin who
    is not the holder gets a notice ("This record belongs to …") and an explicit **"Open it in
    the admin view →"** link, never the admin data. The admin invoice view has no payment
    controls; it shows the shared harbormaster actions (`InvoiceAdminActions`). **Mail follows the same rule:**
    a harbormaster's email links to an admin URL (e.g. the failed-bank-payment notice →
    `/admin/invoices/{id}` via `adminInvoiceLink`), the holder's to the personal one. Pages do not render "Back to map" or "Home" links any more;
    `PageShell.backLink` is only for a real parent (a detail page back to its list). The
    map page (`Harbor.tsx`) fills the space under the bar (`absolute inset-0` inside the
    layout's `relative flex-1` content box); its floating panel keeps only the map actions.
    Older sections below that say "the Harbor admin overlay" or "the boater overlay" now
    mean the admin side menu and the resident bar. Test: `nav/AppLayout.test.tsx`.
    Admins select **Arrange menu** in the side menu footer to reorder all visible links across sections.
    `nav/AdminMenu.tsx` supports mouse and touch dragging, arrow keys, Home/End, Cancel, and Restore default.
    Arrange menu and the editing controls share a fixed footer. The links scroll above the footer.
    Save order stores the preference on the current global identity through `PUT /admin/navigation`.
    Helm Station, Manifest, Engine Room and Platform headings remain visible in saved layouts and during arrangement.
    Each heading has a drag handle that moves the entire section. Links can move within or between sections.
    Empty sections remain as drop targets. Arrow keys and Home/End move headings and links.
    `nav/adminMenuLayout.ts` reads and writes the layout. Section markers precede their links.
    `section:work` and `section:setup` keep their stored identities after the heading renames; `section:cargo` remains the stable marker for Manifest (formerly Cargo Hold).
    Migration 0095 raises the preference bound to 4096 entries for dynamic trees and four headings.
    The API accepts four-marker layouts, legacy three-marker layouts and legacy link-only orders.
    Existing customization retains placement; missing sections and destinations receive application defaults.
    Helm Station uses navy briefcase icons; Engine Room uses teal sliders; Manifest uses teal list icons;
    Platform uses purple building icons and a divider. Moved links retain their original section description and icon.
    Saving changes only `identities.admin_navigation_order` for the current identity; it cannot alter application defaults.
    Empty restores defaults. `/auth/me` returns the layout, shared across sign-ins and municipalities.
    Tree entries use `inventory:<municipality slug>:<root UUID>`, preserving placement through tree name and slug edits.
    Only current municipality tree links render. Other municipalities' saved entries stay hidden and retain placement.
    Saving validates current tree roots inside `WithTenantTx`; foreign tree entries may only be retained from this identity's stored order.
    Removed current trees disappear and are pruned on the next layout save. New trees appear in Manifest by default.
    `AdminSidebar` refreshes roots on route changes, window focus and successful inventory mutations through the shared API client.
    Failed root reads retain known links, explain the failure, and disable arrangement until a successful refresh.
    Manage Inventory remains in Engine Room, including when no trees exist. Existing permission filters and notification badges apply.
    Changes write an audit entry and `person.navigation_updated` feed activity in the current municipality.
    Apex changes write the platform audit log. The API requires an admin session and CSRF.
    **One page per kind of record, with a `mode`.** The permit record is ONE page,
    **`web/src/record/PermitRecord.tsx`** (`mode="personal" | "admin"`), not a boater page
    plus an admin page: routes `/permits/:key` (personal), `/admin/permits/:key` and
    `/admin/applications/:id` (admin). It reads `GET /permits/view/{key}` in both modes; the
    admin mode also reads `/admin/applications/{id}`, `/admin/permit-types`,
    `/admin/profile-fields` (and `/map` for a mooring). Shared sections render once
    (`RecordHeader`, `RecordDetails`, `OutstandingRequirements` — editable only for the holder,
    and **`RecordHistory`**); each mode adds its own: personal → `ReviewYourInfo`,
    `LocationMap` (a `HarborMap` thumb), `RenewPanel`, `RecordCost`; admin → `AdminReview` (decision + placement
    map), `RecordPermitPanel` (permit number, revoke/refund, invoices), `ApplicantCard`
    (profile via the shared `people/ProfileForm`), `VesselCard`.
    **`RecordHistory` is ONE section for the correspondence, the activity and the email
    delivery** (they were three: `RecordThread`, `ActivityList`, `EmailActivity`). It renders
    `PermitView.activity` as one conversation, **oldest first**, with the reply box
    (`ThreadComposer`: personal → reply; admin → Send / Request info) at the bottom. A message
    shows in full; status/payment/refund/email entries are one line each. The server composes
    it: `composeActivity` takes the messages too, and **a message and the email that delivered
    it are ONE entry** (`kind=message`, `body`, and — admin only — the email's `EmailRecord` on
    `email`, drawn with `EmailStatusTimeline`); that email is not listed again. An email with
    no message is its own entry (admin: its `email` record + timeline). The admin view adds
    filter chips (All · Messages · Status · Payments · Emails; Emails also shows a message an
    email delivered). The holder reads no delivery records and no filters. `RecordThread` is
    now only the compact thread under an application card on `MyApplications`.
    `AdminApplicationDetail.messages`/`emailActivity` are still served but no page reads them.
    The old `PermitShow`, `ApplicationWorkspace` and `account/ApplicationThread` were deleted;
    older text that names them means the matching mode of `PermitRecord`. Tests:
    `record/PermitRecord.personal.test.tsx`, `record/PermitRecord.admin.test.tsx`.
    **A person follows the same pattern:** ONE page, **`web/src/people/PersonPage.tsx`**
    (`mode="personal" | "admin"`): **`/account`** ("My account", first in the account menu) and
    **`/admin/users/:id`** (it replaced `AdminUserDetail`). Both render a header
    (`PersonHeader`: name, email, and three figures — active permits, in progress, balance due),
    **Permits & applications** (the shared `RecordCard`, type-first), **Invoices**, **Profile**,
    **Vessels**, **Insurance**. Admin adds ONLY admin detail: role / account status /
    verification badges, Deactivate/Reactivate, the profile edited in place (`ProfileForm`
    with `userId`), the invoice rows WITH their actions (`InvoiceRow`), and admin links on
    every card (`buildRecords` → `/admin/permits/…`). Personal links to the person's own pages
    (`/permits/…`, `/invoices/…`, `/account/profile`, `/account/vessels`, `/account/insurance`;
    paying and replying stay on My permits). The admin mode reads ONE customer through optional
    filters: `GET /admin/applications?userId=`, `GET /admin/permits?holderUserId=`,
    `GET /admin/invoices?holderUserId=` (`sqlc.narg`; unset = the whole municipality, so the
    console and the action items are unchanged). The admin `GET /admin/charges` also carries
    `holderUserId`/`holderEmail`/`holderName`, so the Payments tab names (and links) whose
    charge each line is. **Tabs** (the shared `ui/Tabs`, with counts): records → **Pending**
    (an application in progress, or a permit with money owed / no number / a conditional
    profile / a failed payment) · **Active** · **Expired** (expired or revoked permits, rejected
    or withdrawn applications) — a record can be in two (an active permit with money owed is
    Active AND Pending); the page opens on Pending when anything is pending. Invoices → **Due** ·
    **Paid** · **All**, opening on Due when something is due, plus an **issued From / To** date
    filter that narrows every tab. **Year fields** (four digits; shorter keeps everything):
    **Permit year** keeps records whose term touches that year (`recordInYear`: a Sep 2026 –
    Mar 2027 permit is in 2026 AND 2027, no expiry = every year from its start, an application
    with no term uses its reference year; `HMRecord` carries the raw `periodStart`/`periodEnd`
    for it); **Invoice year** is a shortcut that fills the From/To dates with Jan 1 – Dec 31
    (`yearRange`), which stay visible and editable. Tab counts follow the filters. The rules are
    pure in `lib/personFilters.ts` (tested).
    charge each line is. Tests: `people/PersonPage.{admin,personal}.test.tsx`,
    `internal/api/person_filters_e2e_test.go`.
    **The invoice follows the same pattern** in **`web/src/invoice/`**: ONE page,
    `InvoicePage` (`mode="personal" | "admin"`; `/invoices/:id` and `/admin/invoices/:id`) —
    personal pays (card or bank, whole or part), admin shows `InvoiceAdminActions` (record a
    payment, void, resend, refund) and no payment controls. `InvoiceRow` (the Payments tab and
    the permit record's invoices) links to `/admin/invoices/:id` and renders the SAME
    `InvoiceAdminActions`, so an invoice is managed one way everywhere. `InvoiceStatusBadge`
    lives there too. The old `pages/InvoiceShow.tsx` was renamed to `invoice/InvoicePage.tsx`.

21. **Every interaction goes in the live feed.** The harbormaster's Logbook page
    (`/admin/activity`) shows everything that happens in the municipality as it happens. A
    change that adds a NEW kind of interaction (a new action by a resident, a staff member or
    the system: for example, a deputy uploading photos of vessels before a storm) MUST, in the
    same change: add the kind to `feed.Kinds` (`internal/feed/kinds.go`, with its category and
    `major`/`minor` prominence), call `feed.Record(ctx, q, tid, feed.Event{…})` inside the
    action's own tenant transaction (or `feed.Service.RecordNow` ONLY where the action has no
    transaction for the request's municipality, see "Logbook feed"), and cover it in the
    feed e2e tests — the coverage test fails on a kind that no test writes. People acting are
    `major`; system actions, email status and sign-ins are `minor` (muted, still listed). An
    interaction that is not in the feed is unfinished. **The row commits with the action, but
    a feed write NEVER fails the action:** `feed.Record` runs inside a savepoint
    (`feed.Guard`), and a failed row is logged and dropped. Put the reads that only the row
    needs inside `feed.Guard` too. In tests a dropped row fails the test (the hook in
    `internal/testutil`).
22. **The design system follows the UI.** `docs/design-system/` records how Harbor Master
    looks, reads and behaves: `README.md` (the rules), `information-architecture.md` (the nouns, the areas and the
    navigation, proposed vs actual), `tokens.json` (every color, type
    style, spacing step, radius, shadow and size, each with a usage note) and
    `components/<Name>/README.md` (when to use each shared control). Read the README before
    you change UI. The code is the source of truth: the folder copies values from
    `web/src/ui/`, `web/src/nav/`, `web/src/auth/ui.tsx`, `web/src/map/featureStyles.ts` and
    `web/src/pages/Landing.css`. A change to how one of those looks (a color, a size, a new
    shared control, new copy rules) updates the matching token, component README or rule in
    the SAME change. The `components/*/preview.html` files and `components/bundle.*` are
    hand-written copies for the published artifact's live previews
    (https://claude.ai/artifact/HE3JmkK3ETxKqyQEja5N3D); never import them into `web/`.

## Logbook feed (built; migration 0083, `internal/feed`, `web/src/activity/`)

The harbormaster opens one page and sees everything that happens, live: applications,
decisions, messages, payments and refunds, counter sales, vessels (their photos too) and documents, sign-ins,
emails delivered and opened, staff setup changes, and system actions. Spec:
`docs/superpowers/specs/2026-10-09-live-activity-feed-design.md`. Rule: convention #21.

- **`activity_feed`** (tenant-scoped, RLS ENABLE+FORCE): one row per interaction — `id`
  (bigserial: order and the `before` paging cursor), `occurred_at` (shown and filtered),
  `recorded_at` (`clock_timestamp()` at insert: the live window), `kind`, `category`
  (applications, permits, messages, payments, sales, vessels, people, email, setup, system),
  `prominence` (`major|minor`), `actor_kind` (resident|staff|system), actor and subject
  (composite FKs `(tenant_id, …) → users (tenant_id, id) ON DELETE SET NULL (col)`, plus name
  snapshots), vessel id + name, application/permit/invoice ids, `summary` (the sentence,
  saved when it happens), `link` (an ADMIN URL), `detail` jsonb. Kept forever. 0083 grants
  the id sequence to `harbor_app` (0005's default privileges cover tables only) and backfills
  history from application events, messages, payments, partial refunds, sales, broadcasts,
  emails and the admin audit log, each row with `recorded_at = occurred_at` so history is not
  in the live window. A full refund shows once (the payment row), and `sale.record` /
  `sale.bill_accounts` audit rows are not backfilled (the `sales` table covers them).
- **Writing (`internal/feed`).** `feed.Record(ctx, q, tid, Event)` writes in the CALLER's
  tenant transaction, so the row commits with the action. **A feed write never blocks or
  rolls back the action it records:** the insert runs inside a SAVEPOINT (`feed.Guard`; the
  `FeedSavepoint` / `FeedRollbackToSavepoint` / `FeedReleaseSavepoint` queries). Any failure
  — an unknown kind, a bad actor kind, an empty summary, a refused insert — rolls back to the
  savepoint, is logged with `slog.Error` (kind + error) and is dropped; `Record` returns nil.
  The site helpers (`recordAppEvent`, `RecordPermit`, `RecordActing`, `recordPayment`, the
  billing, sales, auth, messaging, inventory and profile helpers) run their reads inside
  `feed.Guard` too. Text goes through `strings.ToValidUTF8` (and NUL bytes are removed)
  before the insert, and every sentence helper changes the first RUNE, never the first
  byte (`capitalize`): cutting a multibyte letter ("Élise") once made Postgres refuse the
  row (SQLSTATE 22021) and rolled back the resident's whole apply. `feed.OnDrop(fn)` is
  told about each dropped row; `internal/testutil` sets it so that a dropped row FAILS every
  test that uses a database (a test that drops a row on purpose swaps the hook for that
  step). `feed.MemberAndName` is `MemberHere` + `Name` in one read. A system.stripe_account
  row is written in ONE place, `finance.persistAccount`, which locks the account row
  (`LockStripeAccount`), compares the stored state before and after the update, and records
  only a change — so the settings page refresh and the v2 webhook never both record, and
  never both miss. `invoice.emailed` (`RecordInvoiceEmailed`) is written after the email was
  sent and only logs a failure (no 500, no stopped batch). Deactivate/reactivate write a
  row only when the status changed (`:execrows`). A `refund.failed` webhook for a payment
  that is still paid writes `refund.failed` once per refund id (`recordRefundFailedOnce`).
  Missing names are filled from the membership (then the identity, then the email); a
  system actor is "System". `feed.Service.RecordNow` opens its own tenant tx and only logs a
  failure; it is for sign-in (`Login` and `/auth/accept`, at a tenant host only;
  `SetPassword` writes `person.claimed` on a first password, and the web's login call after
  it writes the sign-in) and the global vessel, insurance and document writes, which go to
  the REQUEST's tenant (`api/feed_people.go`).
  **The actor comes from the request:** the `feedActor` middleware (`api/feed_actor.go`,
  after `auth.LoadIdentity`) puts the signed-in person in the context (`feed.WithActor`);
  `feed.Acting(ctx, q)` / `feed.RecordActing` read it (checked against this municipality) and
  give the system when there is no request actor (a webhook, a worker). So a service needs
  no actor parameter, and a platform super-admin with no membership shows their real name
  with a null actor id.
  The admin audit helpers map their action through `feed.AuditKind` and record in the same
  tx, so an audited site makes no second call. Helpers in `subjects.go` (`MemberHere` drops
  an id that is not a member here, `Money`, `Excerpt`, `LoadApplication/Permit/Invoice` with
  their admin `Link()`). Application events are written by `applications/feed.go`
  `recordAppEvent`, which writes the event row and its feed row together; invoices by
  `billing/feed.go` from `CreateInvoiceTx` (so every invoice, whatever made it, is in the feed).
- **Reading.** `GET /admin/activity` (`RequireAdmin`; apex 404): `since` + `sinceKey` (the live
  window, ordered by `(recorded_at, id)`, pages of 500, `nextSinceKey` = `"<recorded_at>|<id>"`
  while more rows remain), `before` (paging; with `order=oldest` it continues forward),
  `from`/`to`, `person` (actor OR subject), `vessel`, `categories`, `q` (≤ 100, ILIKE with
  `% _ \` escaped), `minor`, `order`, `limit` (1–200) → `ActivityFeed {items,
  latestRecordedAt, nextBefore?, nextSinceKey?}`. `latestRecordedAt` is the DATABASE clock at
  the read, so the next live window is right even for a filtered or empty page.
  `GET /admin/activity/counts` → `{counts}` for every category (the chips; categories filter
  ignored). Refusals are `ErrorResponse` with `field`.
- **Live polling.** Rows commit out of id order, so the page polls every 5 s with
  `since = latestRecordedAt − 5 minutes`, pages through `nextSinceKey`, and drops ids it has.
  A transaction longer than 5 minutes can be missed live and shows on reload.
- **Web (`/admin/activity`, "Logbook", first in Helm Station).** `activity/feedState.ts`
  (pure, tested: categories, window, URL ↔ filters, ranges, merge, day groups, name linking),
  `ActivityFilters`, `ActivityRow`, `Logbook`, `LogbookPage`. "● Live" while polling; scrolled down →
  new rows wait ("Paused — N new · Show"); a hidden tab stops polling; a past range or oldest
  first is a paused reading view. Range All (default) · Today · Yesterday · Last 7 days ·
  Custom; category chips with counts; person (`CustomerSearch`); vessel (picker + click a
  vessel name in a row); text search; Hide minor; newest/oldest; Load older. All activity rows use the same text size. Minor rows use a slightly lighter text color.
  The main page keeps filters in the URL. `Logbook` is the reusable admin feed.
  Admin vessel and user details embed it with a fixed `vessel` or `person` scope.
  Scope applies to initial reads, counts, polling and paging. The locked picker is hidden.
  Embedded filters stay local and do not change the detail URL or page title.
  Resident pages do not render the admin feed. The existing vessel conversation and timeline remain separate.
- **Tests:** `db/migrate_activity_feed_test.go`, `feed/*_test.go` (a bad row is dropped and the action commits), `api/feed_multibyte_e2e_test.go` ("Élise Dupont" applies),
  `api/activity_feed_read_e2e_test.go` (filters, paging, out-of-order commit, > 500 burst),
  `api/activity_feed_core_e2e_test.go`, `api/activity_feed_e2e_test.go` (the walk-through and
  the coverage test: every kind in `feed.Kinds` must be written by a test or be listed in
  `notCovered` with a reason — today only `system.survey_ingest`, which needs GDAL and a
  GeoTIFF), web `activity/{feedState,LogbookPage}.test.*`, `people/PersonPage.*.test.tsx` and `vessels/VesselPage.*.test.tsx`.

## Error reporting + observability (the foundation — build ON this, don't start fresh)

Three separate blind spots hid a **two-hour production PostGIS outage** on 2026-09-24 (see
Deployment → Database): `/health` asserted `"ok"` without touching anything, the generated
wrapper's error paths wrote plain text and logged nothing, and handler-level refusals left
no trace at all. The symptom the user saw was "Something went wrong. Please try again."
Every layer below exists because one of them was missing. **Extend these; do not invent a
parallel mechanism.**

1. **`ErrorResponse { message, field }`** (OpenAPI) — the refusal envelope. An endpoint that
   validates a body returns it on 400 with a message safe to show a user and, where
   identifiable, the offending input. `internal/api/permit_handlers.go` is the reference
   (`inputError` + `fieldPtr`). **Never return a bare bool from a validator**: 19 distinct
   rejections once collapsed into one useless sentence.
2. **Generated-wrapper error paths** — `router.go` uses `NewStrictHandlerWithOptions` with
   `RequestErrorHandlerFunc` (body won't bind → 400) and `ResponseErrorHandlerFunc` (handler
   error → 500), plus the path/query `ErrorHandlerFunc`. All log and answer with
   `ErrorResponse` via `writeAPIError`. The generated defaults (`NewStrictHandler(s, nil)`)
   write `err.Error()` as plain text and log nothing — never go back to them. Binding
   failures echo the rejected input (it's the caller's own); handler errors log detail but
   return a generic message so internals don't leak.
3. **`logRefusals`** (chi middleware, `router.go`) — logs EVERY non-2xx **mutation** as
   `api: req=<id> METHOD /path -> status`. GETs are skipped (404 probes are noise). This is
   what makes "the save did nothing" distinguishable from "the request never arrived".
4. **Correlation id** — `middleware.RequestID` was already in the chain and discarded; every
   error log now carries `req=<id>` and `logRefusals` echoes **`X-Request-Id`** on every
   response (success included — a report is often "it did the wrong thing", not "it
   errored"). **This is the seam for automatic error reporting**: a client-side reporter, a
   Sentry-style sink, or a support ticket can all quote the same id and join to the server
   log without correlating by timestamp. Build the reporter against this header.
5. **Client** — `web/src/lib/apiCall.ts` prefers the SERVER's message over the generic line,
   via `serverMessage`/`serverField` (which also handle a plain-text body). It passes the
   **error** body to `onError` (openapi-fetch parses a non-2xx body into `error`, not
   `data`). A caller maps `field` to an inline error (see `AdminPermitTypes`).
6. **`GET /api/v1/health`** — checks the dependencies it cannot serve without (a trivial
   query AND `postgis_version()`), returns **503** `{status, database, postgis, detail}` and
   logs. Point uptime monitoring at it. A check that touches nothing verifies nothing.
   The checks are ONE function, **`db.Store.CheckHealth`** (`internal/db/health.go`); the
   handler and the alert monitor (item 8) both call it, so they can never disagree.
7. **Browser error reports** — `web/src/lib/errorReporter.ts`, installed once in
   `main.tsx`, sends every unhandled `error` event and `unhandledrejection` to
   **`POST /api/v1/client-errors`** (`reportClientError`, body `ClientErrorReport {message
   ≤ 500, stack? ≤ 4000, page ≤ 300, requestId? ≤ 100, userAgent? ≤ 300, release? ≤ 64}`).
   The report carries `page` (`location.pathname`), `release` (`VITE_RELEASE`, which the
   Dockerfile sets from Railway's `RAILWAY_GIT_COMMIT_SHA`, else "dev"), and `requestId`: the
   `X-Request-Id` of the last API response that failed (`noteFailedRequestId`, called by the
   shared client's `onResponse` in `auth/csrf.ts`). It sends with `fetch` + `keepalive`. The
   same message goes once in 10 s; at most 10 reports per page load; it never throws and never
   reports its own failure; it is off in tests unless a test passes `{enabled: true}`. The
   root **`ui/ErrorBoundary`** (in `main.tsx`) reports a render error and shows "Something went
   wrong. Reload the page." with a reload button. **The endpoint** (`api/client_errors.go`) is
   public, tenant optional, and exempt from CSRF by its exact path in `auth.CSRF` (an error can
   occur before the CSRF token loads). It is harmless: it stores nothing, caps the body at
   16 KB, allows **30 reports a minute per client address** (`internal/ratelimit`; the address
   is `RemoteAddr` after `middleware.RealIP`, which takes the first `X-Forwarded-For` hop),
   answers 400 `ErrorResponse` with `field` for a field over its limit and 429 over the rate.
   It removes control characters and writes ONE line: `client-error req=<server id>
   host=<host> page=<page> request=<client requestId> release=<release> message=<message>
   stack=<first 3 lines>`. It never logs a cookie or a header.
8. **Alerts** — **`internal/alerts`**. An `Alerter` emails the addresses in **`ALERT_EMAILS`**
   through the normal `Mailer` (Postmark; `EMAIL_ALLOWLIST` still bounds staging), rendered by
   `internal/email`. Subjects are "Harbor Master <environment>: …" (`RAILWAY_ENVIRONMENT_NAME`,
   else `ENVIRONMENT`). **At most one email per alert key per hour** (a repeat inside the hour
   is logged only), and **one recovery email when the condition clears**. `ALERT_EMAILS` empty
   ⇒ every alert is logged only. Sending runs in a goroutine, so a request never waits for
   Postmark. Three sources:
   - **Health monitor** (`alerts.Monitor`, started in `cmd/server/main.go`): runs
     `CheckHealth` every 60 s. After **3 failures in a row** → "health check failing" with the
     detail (database / PostGIS); the first success after that → "health check passing again".
   - **5xx spike**: `logRefusals` is the one place every response passes through, so it counts
     each status ≥ 500 (`Server.recordServerError`; the health check's own 503 is not counted).
     **10 or more in 5 minutes** → an alert with the count and the 5 most recent `req=` ids,
     methods, paths and statuses.
   - **Browser-error spike**: each accepted client-error report counts. **20 or more in 10
     minutes** → an alert with the count and the 5 most recent messages (cut to 200
     characters) and pages.
   A spike's recovery is checked on each monitor tick (`Alerter.Tick`). `Server.SetAlerter`
   wires it (nil = off). The counters are per process: a restart clears them.

**When adding a dependency the app can't serve without, add a probe to `CheckHealth`.** When
adding an endpoint that validates, return `ErrorResponse`, not a bare status.

*(Not yet built: shipping logs to a searchable sink (today the logs live only in Railway's
deploy logs); and an **EXTERNAL uptime monitor**. The in-process monitor cannot report its own
crash, a deploy that never starts, or a Railway edge outage. Set up UptimeRobot or Better Stack
(free tier) on `https://harbormaster.boats/api/v1/health` every 5 minutes, alerting on any
non-200, and the same for `https://staging.harbormaster.boats/api/v1/health`. Third-party
console noise — e.g. Chrome Privacy-Sandbox `Permissions-Policy` warnings from Stripe's
iframes — is NOT ours and needs no action.)*

## Multi-tenancy mechanics (the spine)

- Non-tenant-scoped (non-RLS) tables: `tenants`, `tenant_domains` (read before a tenant exists),
  **`identities`** (the global account), **`auth_handoff_tokens`** + **`identity_auth_tokens`**,
  `platform_audit_log`, and the global identity-owned `documents` + `insurance_extractions`. The non-RLS identity tables are read via `store.Queries()`/`WithTx`; a
  cross-tenant `users` read (the apex chooser) goes through the SECURITY DEFINER
  `identity_memberships()` function (the app role is NOBYPASSRLS). See **Auth (built)**.
- `users` is **tenant-scoped (RLS) AND identity-linked** — a per-municipality membership
  (`identity_id` → `identities`) rather than a standalone account.
- Tenant-scoped tables: `tenant_id uuid NOT NULL REFERENCES tenants(id)`, plus
  `ENABLE` + `FORCE ROW LEVEL SECURITY` and a `tenant_isolation` policy using
  `current_setting('app.current_tenant_id', true)::uuid` (missing → NULL → 0 rows,
  fail-closed).
- Resolution is injectable behind `tenancy.Resolver`. Today: `HostResolver`
  (Host → `tenant_domains`). The apex (`PLATFORM_HOST`) resolves to no tenant
  (platform context). A future native app gets a different resolver, same interface.
- Local multi-tenant testing uses `*.localhost` (e.g. `provincetown.localhost`),
  which browsers auto-resolve to 127.0.0.1. **No dev header override** — that would
  let the client influence tenant selection.

## Local development

**One command for everything** (DB → migrate → seed → API + web):

```bash
harbor start        # Ctrl-C stops API + web; DB stays up. (or: ./harbor start)
```

`harbor` subcommands (self-locating script at repo root; symlink onto PATH for global use):

| Command | Does |
|---------|------|
| `harbor start`  | DB (Docker, :5544) → migrate → seed → API (:8080) + web (:5173) |
| `harbor stop`   | Stop API + web (leaves the DB running) |
| `harbor down`   | Stop API + web **and** the DB container |
| `harbor reset`  | Destroy the DB volume, recreate, then start |
| `harbor logs`   | Tail API + web logs |
| `harbor status` | Show what's running |

Demo tenants: http://provincetown.localhost:5173 (blue) · http://gloucester.localhost:5173 (green).

Manual equivalents (also available as `make` targets):

```bash
make db-up                       # docker compose postgis on localhost:5544
DATABASE_URL=postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable make migrate
DATABASE_URL=... make seed       # two demo tenants

# Backend (connects as the non-superuser app role)
APP_DATABASE_URL=postgres://harbor_app:harbor_app_dev_pw@localhost:5544/harbor?sslmode=disable \
  PLATFORM_HOST=harbor.app ALLOWED_ORIGINS=http://provincetown.localhost:5173 make dev-api

make dev-web                     # Vite proxies /api → :8080, preserving Host
make generate                    # regenerate Go + TS from the OpenAPI spec
```

> **Docker note:** if a local Docker daemon is unavailable, integration tests fall
> back to an external PostgreSQL+PostGIS via `HARBOR_TEST_DATABASE_URL`
> (each test gets a throwaway database). Requires PostGIS available on that server.

## Testing

```bash
cd backend && go test ./... -timeout 1500s     # unit + integration
# Integration tests use internal/testutil: testcontainers by default, or an
# external DB when HARBOR_TEST_DATABASE_URL is set. The api package alone runs
# 10+ minutes of container-backed e2e — don't trim the timeout.
```

## Toolchain versions

- **Go 1.27.** `backend/go.mod` sets `go 1.27.0` and `toolchain go1.27.3`; the go command
  downloads that toolchain when the installed Go is older. The Docker builder is
  `golang:1.27-alpine` (keep it on the go.mod minor version). Go 1.27 runs `encoding/json`
  on the v2 implementation: invalid UTF-8 and duplicate object keys in a request body are
  now refused. After a Go upgrade, run `go fix ./...` twice (the second pass inlines the
  helpers the first pass marked with `//go:fix inline`), then `make generate` to check that
  the generated code did not change.
- **TypeScript 7** (the native compiler) in `web`, `packages/core`, `e2e` and the root: about
  7 times faster (`web` type-checks in 1.5 s; TypeScript 5 took 11 s). TypeScript 7 ships no
  compiler API, so `tools/codegen` alone uses `@typescript/typescript6` under the name
  `typescript` for openapi-typescript. A peer dependency resolves from the package that
  declares it, which is why this is a separate workspace package: pnpm `overrides` and
  `packageExtensions` do not change a declared peer. Remove the package when openapi-typescript
  supports the TypeScript 7.1 API. TypeScript 7 forces `esModuleInterop` and
  `allowSyntheticDefaultImports` on, defaults `types` to `[]` (list global types such as
  `vitest/globals` explicitly), and turns on `noUncheckedSideEffectImports`. Editor: install
  the VS Code extension **"TypeScript 7"** (`TypeScriptTeam.native-preview`).
- **Vite 8 + Vitest 5.** Vite 8 builds with Rolldown and Oxc (the `esbuild` and
  `build.rollupOptions` options are now `oxc` and `build.rolldownOptions`) and targets
  Chrome 111, Firefox 114 and Safari 16.4 or newer. Vitest 5 clears mocks between tests
  (`clearMocks: true`), fails an async assertion that is not awaited, and measures coverage
  with AST-aware v8 remapping: it counts executable statements only, so the web floors in
  `web/vitest.config.ts` were re-based on 2026-10-25 (see the comment there).
- **React 19.** A context renders as `<Ctx value={…}>` (no `.Provider`); `ref` is an
  ordinary prop (no `forwardRef`); the global `JSX` namespace is gone (use `React.JSX`).
  React 19 commits some updates later than React 18, which exposed two real bugs, now
  fixed: the permit-type and vessel-type builders closed a "New" form when the list loaded
  after the click (`lib/useChangeTracker.ts` now limits the close to a change of URL), and
  the admin menu remounted when `/auth/me` arrived after it was drawn, losing an
  arrangement in progress (`AdminSidebar` now draws the menu only once the person is known).
  Tests must wait for content that arrives in a separate request (`findBy…`), not read it
  right after an unrelated element appears.
- **React Router 8** (`react-router`; `react-router-dom` is gone, so import from
  `react-router`). We use declarative mode only (`BrowserRouter`, `Routes`, hooks). It needs
  React 19.2.7+ and Node 22.22+.
- **Tailwind 4**, through the `@tailwindcss/vite` plugin. There is no `tailwind.config.js`
  and no PostCSS (Tailwind 4 adds the browser prefixes itself); the CSS entry is
  `@import 'tailwindcss'` in `web/src/index.css`, which also keeps three Tailwind 3 defaults
  (gray-200 borders, the pointer cursor on buttons, gray-400 placeholders). Tailwind 4
  renamed classes: `rounded` → `rounded-sm`, `shadow-sm` → `shadow-xs`, `shadow` →
  `shadow-sm`, `outline-none` → `outline-hidden`, `ring` → `ring-3`, `break-words` →
  `wrap-break-word`. The values did not change. It targets Safari 16.4, Chrome 111 and
  Firefox 128 or newer.
- **MSW stays on 2.x** (2.15). MSW 3 (interceptors 0.45) passes an idle kept-alive
  connection to the real network, and the next mocked request on it fails at random with
  `SocketError: closed` (open upstream: mswjs/interceptors#881). Try MSW 3 again when that is
  fixed: handlers move to `msw/http` and `onUnhandledRequest` becomes `onUnhandledFrame`.
  No request in a test ever reaches the network: the test server's LAST handler
  (`src/test/server.ts`, a catch-all reading `src/test/testState.ts`) answers every request
  no other handler takes, with a 500 that names the missing handler during a test and a 503
  after it (`src/test/catchAll.test.ts`). In MSW 2 a handler that matches and returns
  nothing sends the request on to the network, where it failed at random, so the catch-all
  never returns nothing. The server is never closed (Vitest gives each file a fresh worker).
  A test must find an element again inside `waitFor` when the page can re-render it
  (`adminMenuLink` in `nav/AppLayout.test.tsx`).
- **Node 26** (`.nvmrc`; `engines` `>=26.0.0` in the root `package.json`), the newest
  release; it becomes the LTS line on 2026-10-28. CI, the smoke tests and the Docker image
  (`node:26-alpine`) run it. Node 22 and 24 are in maintenance. jsdom 30 and undici 8 need
  Node ^22.22.2, ^24.15 or 26+, so an odd-numbered Node (23, 25) cannot run the web tests:
  undici 8 needs zstd, which Node 23.6 lacks, and every test worker fails to start.
- **The runtime image is Debian 13** (`debian:13-slim`) with GDAL 3.10 from Debian. It has no
  PostgreSQL client programs (the PR previews load the demo seed through pgx).
- **Dependabot** opens pull requests into staging; they are exempt from the PR hygiene issue
  and size rules. `.github/dependabot.yml` skips, with the reason beside each: the Stripe
  majors (each one is an API version move, reviewed by hand; endive was done on 2026-10-26), MSW 3 (upstream bug), and `scs/postgresstore` (Dependabot
  misreads it). A failed Dependabot job is a check on the master commit, and a failed check
  makes Railway skip the production deploy, so a Dependabot failure is fixed at its cause.
  **Dependabot reads `.github/dependabot.yml` from the default branch (`master`)**, so a new
  ignore rule works only after it is promoted. Until then a job can still fail on the staging
  head; promote a later commit that has no failed check (found 2026-10-26).
- **Stripe at API `2026-09-30.endive`** (2026-10-26): stripe-go v87, `@stripe/stripe-js` 10,
  `@stripe/react-stripe-js` 7. We never used `payment_method_types` (removed in endive).
  Checkout now narrows with endive's **`allowed_payment_method_types`** (a closed list,
  `allowedMethodsFor`: card → `card`, `link`; bank → `us_bank_account`) instead of the open
  `excluded_payment_method_types` denylist. A live check on staging's connected account
  (2026-10-26) showed Stripe offering exactly those lists with both forms. The new Accounts
  v2 capability state `rejected` is stored as `restricted` (`normalizeCapabilityStatus`): it
  fails closed and the Finances page says to contact Stripe. A checkout attempt that was
  started before this deploy and whose Stripe response was lost cannot be resumed (its
  idempotency key now carries a different request); its session expires within 24 hours,
  and the expiry webhook fails the attempt through `metadata.paymentId`.
- **pnpm 11.5.0**, declared as `packageManager` in the root `package.json` (Dependabot reads
  it; without it Dependabot guessed pnpm 10).

The **cross-tenant isolation test** (`internal/db/isolation_test.go`) is the gate:
unscoped SELECT returns only the current tenant's rows; `WITH CHECK` rejects
cross-tenant writes. Keep it green.

**Backend tests with Colima:** testcontainers looks for `/var/run/docker.sock` and reports
"rootless Docker not found" when Docker runs in Colima. Point it at the active context:
`DOCKER_HOST=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock go test ./...`.

**Web tests under Node 26:** Node 26 defines its own global `localStorage`/`sessionStorage`,
which are undefined unless Node starts with `--localstorage-file`. Vitest does not copy jsdom's
storage over a global that exists, so `src/test/setup.ts` puts jsdom's storage back. Node prints
an `ExperimentalWarning` about it on each worker; the warning is harmless.

## Auth (built — unified cross-municipality identity)

Self-hosted sessions (`alexedwards/scs`, Postgres-backed, opaque host-scoped cookie)
+ argon2id passwords. **One global identity per email across the whole platform** owns
the credential, the super-admin capability, and globally-shared profile values; a person
logs in once and is *visible* to each municipality they belong to.

- **`identities`** (non-RLS, migration 0045): the global account — `email` (lowercased,
  UNIQUE — the one credential key), `password_hash` (nullable ⇒ unclaimed), `email_verified_at`,
  `display_name`, `status`, **`is_platform_admin`** (folds the former super-admin realm), and
  global `profile_values jsonb`.
- **`users` is now a per-municipality MEMBERSHIP** (`identity_id` FK + denormalized `email`,
  migration 0046): roles `admin` and `user`. A person can be a member of many municipalities
  (one `users` row each), all sharing one identity. (The dead credential columns on `users`
  — `password_hash`/`email_verified_at` etc. — are slated for removal once the admin/detail
  reads repoint to `identities`.)
- **Tokens** (non-RLS, migration 0049): `identity_auth_tokens` (identity-wide claim/reset/verify
  — one link covers every municipality, unlike the old tenant-scoped `auth_tokens`) +
  `auth_handoff_tokens` (one-time, tenant-bound, short-TTL cross-host login handoff).
- The legacy `platform_admins` / `platform_auth_tokens` / tenant-scoped `auth_tokens` tables
  were **dropped in migration 0052** (folded into identities + identity_auth_tokens).

Key mechanics (`backend/internal/auth`):
- **One global credential authenticates at ANY host** (`Service.LoginIdentity`). The session
  carries only `identity_id`; on each request `resolvePrincipal` loads the identity **plus the
  membership resolved for the current host** (`Identity{IdentityID, IsPlatformAdmin, + per-host
  TenantID/MembershipID/Role}`). Absent membership ⇒ a role-less but authenticated visitor.
  Cookies stay host-scoped (no `Domain`), so a session minted at one host is never presented at
  another in a browser; cross-host entry uses the handoff token below.
- **Apex municipality chooser + cross-host handoff:** `GET /auth/memberships` (the identity's
  navigable municipalities), `POST /auth/handoff {tenantId}` → a one-time token, hand-mounted
  `GET /auth/accept?token=…` consumes it at the **target tenant host** and mints a fresh
  host-scoped session, `GET /auth/known-municipalities` (public chooser empty-state directory).
  The cross-tenant membership read goes through the **SECURITY DEFINER `identity_memberships()`**
  function (migration 0051) — the NOBYPASSRLS app role can't read `users` cross-tenant otherwise.
- Guards: `RequireAuth`, **`RequireAuthOrPurchaseToken`** (a session, or a guest's `X-Purchase-Token` for ONE invoice — see "Products sold online"), `RequireAdmin` (`IsAdminHere()` = tenant admin here OR super-admin),
  `RequireSuperAdmin` (`IsPlatformAdmin`, any host). Authorization is server-side on every route.
  The web guards (`web/src/auth/guards.tsx`) redirect an unauthenticated visitor to
  **`/login?next=<intended path>`**; `Login` returns them there after sign-in (`safeNext` rejects
  open/protocol-relative redirects) — so an emailed deep link survives the login detour.
- **CSRF:** session-bound token from `GET /auth/csrf`, required in `X-CSRF-Token` on
  unsafe methods. The SPA client (`web/src/auth/csrf.ts`) attaches it automatically.
- **Accounts can be passwordless ("unclaimed").** `Service.GetOrCreateMembership` mints an
  unclaimed global identity + a membership (seamless apply calls it); the person **claims** it
  later by setting a password via an emailed link. The same `set_password` token flow serves both
  claim and forgot-password; tokens are single-use, expiring, **identity-wide** (consumable at any
  host), and never issued for deactivated identities.
- **Email** goes through a `Mailer` interface: `PostmarkMailer` in prod,
  `LogMailer` (logs links) when `POSTMARK_API_TOKEN` is empty. **`AllowlistMailer`
  (`internal/auth/allowlist.go`) wraps whichever one is chosen** and bounds who this
  deployment may email: **`EMAIL_ALLOWLIST`** is a comma-separated list of addresses
  (`dockmaster@town.example.gov`) or domains (`@harbormaster.boats`, or the bare domain).
  A domain entry is an exact-domain suffix match, so it does **NOT** cover subdomains —
  `@harbormaster.boats` permits `arel@harbormaster.boats` but not
  `x@staging.harbormaster.boats`, and the lookalike `x@notharbormaster.boats` is rejected
  too (the leading `@` is what stops it). List a subdomain separately if you need it.
  **Empty ⇒ no restriction and no wrapper**, which is production's setting, so production
  behavior is unchanged. A blocked message is **logged in full and reported as sent**
  (`"", nil`) — every caller treats mail as best-effort, so returning an error would be
  logged as a real failure, and the full log is how a tester reads a claim or reset link
  for an address that is not on the list. **Any public non-production deployment MUST set
  it:** the anonymous apply form emails whatever address a visitor types, so an unguarded
  staging site lets a stranger send mail from our sending domain and spend the reputation
  the municipalities' real mail depends on. All transactional mail is
  rendered by **`internal/email`** (`email.Render(Message)` → branded, inline-styled,
  email-client-safe HTML + a plaintext alternative that keeps link URLs). The package has
  no auth/applications deps (no import cycle). **Branding is per-municipality:** auth mail
  brands by host (`brandForHost` → tenant name/color, else default HarborMaster); application
  mail brands by tenant (`brandForTenant` via `GetTenantByID`). `EMAIL_FROM` must be on the
  Postmark-verified domain (prod: `no-reply@harbormaster.boats`). **`Mailer.Send` returns the
  provider `MessageID`** (the open/click correlation key; `""` for `LogMailer`), and `auth.Email`
  carries a **`Track`** flag enabling provider open + link-click tracking per message — set ONLY for
  applicant-facing application emails (see "Email delivery tracking"), NEVER for single-use-token
  auth mail (claim/reset), because click-tracking rewrites links and inbox security scanners
  pre-click them, which would consume the token.

### Email delivery tracking (open/click audit — migration 0057, `internal/applications` + webhook)

An audit trail the harbormaster uses to **defend decisions** (e.g. reassigning a non-renewed
mooring: "the notices were delivered, opened, and the link clicked, but the holder never acted").
Tenant-scoped + RLS forced (it's evidence). Provider = Postmark; events arrive via a webhook.

- **Tables** (migration 0057, RLS `ENABLE`+`FORCE`, `tenant_isolation`): **`email_messages`** —
  one row per applicant-facing email sent: `provider_message_id` (Postmark MessageID, the webhook
  correlation key, partial-UNIQUE; null for the dev LogMailer), `kind` (`hm_message`/
  `info_requested`/`status_granted`/`status_offered`/`waitlisted`/`application_received`/
  `invoice`/`refund`/…),
  `subject`, `recipient_email`, nullable `recipient_user_id`/`application_id`/`permit_id`/
  **`invoice_id`** (migration 0077 — see "Emailing invoices") /
  **`application_message_id`** (links a thread email to its exact message for inline status;
  `ListEmailMessagesForRecord`, by permit id OR application id, feeds the permit page's
  activity record), plus
  denormalized **rollups** (`delivered_at`, `first/last_opened_at`, `open_count`,
  `first/last_clicked_at`, `click_count`, `bounced_at`). **`email_events`** — one row per raw
  webhook event: `type` (`delivered|opened|clicked|bounced|spam_complaint`), `occurred_at`,
  `clicked_url`, `client_info` jsonb (IP/user-agent/mail-client — the evidence). 0057 also adds a
  **SECURITY DEFINER `email_message_for_provider(text)`** resolver (the webhook arrives with only a
  MessageID and no tenant/host; the NOBYPASSRLS app role can't read `email_messages` cross-tenant —
  mirrors `identity_memberships()`), read via the hand-written `db.Store.EmailMessageTenant`.
- **Recording (`internal/applications/tracking.go`):** the applicant send chokepoint `sendRendered`
  sends with `Track:true`, captures the provider id, and records an `email_messages` row
  (best-effort, own tenant tx) via an `emailMeta{Kind, RecipientUserID, ApplicationID, PermitID,
  ApplicationMessageID}` threaded from every applicant send site (submit/waitlisted/status/offer/
  grant/message/request-info). HM-facing admin notices (`notifyAdmins*`) are untracked.
- **Webhook** `POST /api/v1/webhooks/postmark` (`internal/api/email_webhook_handler.go`,
  hand-mounted at the `/api/v1` top level — resolved by MessageID, NOT tenant host, so it's outside
  the tenant groups AND **exempt from CSRF** by the `/api/v1/webhooks/` prefix in `auth.CSRF`).
  **Secret-guarded:** basic-auth password must equal **`POSTMARK_WEBHOOK_SECRET`** (empty ⇒ the
  endpoint 503s, never accepts unauthenticated writes). Dispatches on Postmark `RecordType`
  (Delivery/Open/Click/Bounce/SpamComplaint) → `applications.Service.RecordProviderEmailEvent`
  (resolve tenant → RLS tx → `InsertEmailEvent` + the matching rollup update). Always 200-acks a
  well-formed authorized request (even an unknown MessageID) so Postmark doesn't retry-storm.
- **HM read/UI:** `AdminApplicationDetail.emailActivity` (`GetDetail` → `loadEmailActivity`, the
  per-application `email_messages` + grouped `email_events`) on `GET /admin/applications/{id}`.
  `record/PermitRecord.tsx` renders each sent email's lifecycle as a **vertical dots-and-line
  timeline** (`EmailStatusTimeline`) — Sent → Delivered → Opened → Clicked (or Sent → Bounced);
  stages that happened are colored + dated, pending stages muted. **Collapsed by default** to a
  one-line summary of the furthest stage reached + an **expand caret** (an `aria-expanded` button);
  expanding shows the full timeline. It sits **beside each thread message** (matched by
  `applicationMessageId`; since the History merge, the server attaches it to the message's
  history entry). Every tracked email of the record (incl. automated notices) is in the admin's
  History, and its **Emails** filter is the old "Email activity" list. HM-view only. Note shown to the HM: open tracking can be
  blocked by some mail apps, so "not opened" isn't proof it wasn't read.
- **Prod setup (DONE):** **ONE Postmark webhook at the apex `https://harbormaster.boats/api/v1/webhooks/postmark`
  covers EVERY tenant subdomain** — the handler resolves events by Postmark MessageID, not by Host, so the
  apex URL is host-agnostic and there's no per-subdomain webhook to maintain. Configured via the Postmark
  **Webhooks API** (one webhook, id 24647455, `MessageStream:"outbound"`, all triggers Open/Click/Delivery/
  Bounce/SpamComplaint, `HttpAuth` basic-auth Username `postmark` / Password = `POSTMARK_WEBHOOK_SECRET`).
  Open + Link tracking are enabled on the server. To rotate the secret: reset `POSTMARK_WEBHOOK_SECRET` on
  the Railway web service AND update the webhook's `HttpAuth.Password` via `PUT /webhooks/24647455`.
  Tracking only produces data in prod (the dev LogMailer returns no MessageID). **Holder renewal/
  expiration NOTICES themselves are a follow-up** (Phase 2) — the engine doesn't yet email the
  current holder before/at expiry; tracking is wired for every email that DOES send today.
- **Tests:** migration 0057 up/down (`migrate_email_tracking_test.go`); the record→webhook-ingest→
  read service loop (`applications/tracking_test.go`); the HTTP webhook e2e (auth 401 + SECURITY
  DEFINER resolve + rollup, `api/email_webhook_e2e_test.go`); `PostmarkMailer` MessageID-parse +
  Track-flag (`auth/postmark_test.go`); and the web `record/PermitRecord.admin.test.tsx` activity/inline UI.

### Bootstrapping the first super-admin (terminal SQL, no CLI)

```sql
-- 1. Insert the super-admin as a global identity (no password yet):
INSERT INTO identities (email, is_platform_admin, status)
VALUES ('you@example.com', true, 'active');
```
2. Visit `https://<apex>/reset`, request a link for that email, and set a password.
   In dev (no Postmark) the link is printed to the server log (`harbor logs`).

Once in, a super-admin creates a municipality's first **admin** (`POST /admin/users`
with `tenantSlug` — this mints/links a global identity and an admin membership); that admin then
manages other admins in their municipality via
the "Manage admins" UI — a list (`/admin/users`) of clickable rows → a per-admin **view**
(`/admin/users/:id`, `people/PersonPage.tsx` in admin mode). Admin-user endpoints (all tenant-admin only —
`RoleAdmin` at the host, RLS-scoped): `GET/POST /admin/users` (list/create),
`GET /admin/users/{id}` (one admin), `POST /admin/users/{id}/{deactivate,reactivate}` (status
toggle — reactivate re-enables a deactivated admin). (Tenant CRUD/branding + richer user admin =
later platform-console deliverable.)

## Geospatial / maps (built)

PostGIS spatial domain + interactive maps.

### One harbor map (built; spec `docs/superpowers/specs/2026-10-23-one-harbor-map-design.md`)

**ONE component, `HarborMap` (`web/src/map/HarborMap.tsx`), draws every map in the app**, so the
same harbor looks and behaves the same on every page: the harbor page, Apply, Issue a permit,
What's available, the inventory page, the record's placement map and its locator, the harbor
editor, the inventory shape editor, the area permit editor and the apex `LocationPicker`. A page
turns features on with props and never adds a source, a layer, a marker or a control itself.

- **Props:** `brand`, `size`, `height`, `layers` (`"none"` = no harbor data, with `start`),
  `data` (from `useMapData()`; the map waits for it), `focus`, `admin`, `places` / `selectedId` /
  `onSelect` (choose an existing place), `onPick` (place something new; crosshair cursor),
  `pin` / `onPinMove`, `onInventoryGroupClick` / `onInventoryUnitClick`, `onViewChange`,
  `onReady`, `children` (overlays), `label`.
- **Sizes:** `full` fills its positioned parent and the layer panel starts open (folded on a
  phone); `panel` is an embedded rounded box (320 px; `height` changes it) and the panel starts
  folded; `thumb` (240 px) cannot be moved or clicked and has no navigation control.
- **The raster rule:** a map that draws the depth or sonar raster also draws its switch (the layer
  panel), the depth legend and the depth readout. `thumb` has no panel, so it draws the vector
  layers only (`renderHarborLayers(…, {rasters: false})`).
- **One click order** (`clickTarget.ts`, pure, tested): an inventory unit dot, then a group marker
  (not while placing), then a place's area, then placing (`onPick`: a mooring, else the point; a
  survey block only shows its card), then the pop-up (a mooring, then a block; none on a drawing
  page), then the depth at that point (the touch way to read depth). A place's dot is a button.
- **Every map shows the attribution** (compact on `panel` and `thumb`); the OpenStreetMap license
  requires it.
- **The pieces** (each reads its callbacks through refs, so the map is never rebuilt):
  **`useBaseMap`** — the ONLY `new maplibregl.Map`; it creates the map once (the first time its
  start view is known), adds the navigation control (interactive maps only), the base map selector
  and the attribution, and removes the map on unmount; only `HarborMap` uses it. `ready` turns
  true on `style.load`, NOT `load`: `load` waits for every first basemap tile, and one stalled
  tile (OpenStreetMap throttling) kept the harbor from ever drawing. It also calls `map.resize()`
  then: MapLibre skips its first resize check, so a container with no size at creation (the
  400×300 fallback) that had its real size by that check never grew (the permit locator drew
  at 400 px in a 672 px box).
  It also calls `setWorkerUrl` once with the worker's built URL
  (`maplibre-gl/dist/maplibre-gl-worker.mjs?url`). MapLibre 6 otherwise loads
  `./maplibre-gl-worker.mjs` next to its own module, which Vite bundles away. The server then
  sent the SPA HTML, and no map drew its layers ("Worker failed to load"). `internal/webui`
  answers a missing `/assets/…` or `/fonts/…` file with 404, never the SPA HTML; the smoke
  test checks that the worker loads as JavaScript.
  **`basemap.ts`** — every map offers Streets (OpenStreetMap), Satellite (Esri), MassGIS 2025,
  MassGIS 2023 and US NAIP. The selector saves the choice in browser storage for the next map.
  MassGIS uses public cached tiles in Web Mercator, at zooms 7–20. NAIP uses the USGS image
  service with each tile's Web Mercator bounding box, capped at zoom 18. Deeper views enlarge existing tiles.
  On a phone (under 768 px) the selector folds into an icon button, like the layer panel, and a
  choice folds it again; the control corner sits at z-index 11, over the side box (z-10).
  OSM stays underneath imagery as the fallback outside coverage. Switching bases only changes visibility;
  harbor overlays, drawing state, pins and the view stay in place. Every provider supplies source attribution.
  **`startView(settings, focus?)`** (pure, tested) — the focus point, else the harbor's center,
  else `DEFAULT_CENTER`; zoom = `defaultZoom`, else `DEFAULT_ZOOM` (13), at least `FOCUS_ZOOM`
  (15) with a focus point. **`harborLayers.ts`** — `renderHarborLayers(map, data, brand,
  {rasters})` and the pop-up HTML helpers. **`useLayerPanel`** — mounts `addLayerToggles` with
  `startOpen`, refreshes it on new data or a new viewer, reports Depth on/off for the legend.
  **`useMapPin`** — the ONE pin (`MapPin {lng, lat, radiusM?, valid?, draggable?}`, source
  `pin-circle`): green / red / brand (`recolorMarker` repaints the marker in place: MapLibre 5
  carries the color on a `<g fill>`, so the old `path[fill]` recolor never changed the pin);
  while dragged the circle redraws every frame and `onPinMove`
  is called throttled (120 ms), then once with the exact position on drop. **`usePlaces`** — the
  place dots, count pills and areas (the `Place` type). **`useDepthProbe`** — reads
  `GET /map/depth-at` itself (throttled, latest wins). **`DepthOverlays.tsx`** — `DepthReadout`,
  `DepthLegend`. **`useMapData()`** — the ONE source of map data: callers mounted at the same
  time share one `GET /map`, `refetch()` / `refetchMapData()` updates every caller, and the data
  is dropped when the last caller unmounts (the admin still gets the admin read: the server
  decides by the session).
- **Drawing:** `useMapEditor` is the ONE drawing controller (see "Reusable map editor" below). A
  drawing page renders `<HarborMap onReady={m.onReady} …/>` with `m = useEditorMap()`
  (`map/useEditorMap.ts`) and passes `m.mapRef` / `m.ready` to `useMapEditor`; `onReady` is the
  ONLY way out to MapLibre. `useMapEditor` has `clear()` and a per-feature `keepOnlyLatest` for
  a draft the page saves with its own form (a finished shape stays and removes every earlier
  shape; each drag of the edited shape reports at once through `onUpdate`) — the area permit
  editor uses it and draws the harbor under the area.
- **Tests:** `map/HarborMap.test.tsx` (sizes, the raster rule, the attribution, the fixed pin,
  the click order), `map/clickTarget.test.ts`, `map/startView.test.ts`, `map/useMapData.test.tsx`,
  `map/useMapPin.test.tsx`, `map/useMapEditor.test.tsx` (a fake Terra Draw).
  `test/maplibreMock.ts` is the ONE fake of maplibre-gl
  (`vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule)`);
  it records each map's options, controls, sources, layers and handlers, the markers and the
  pop-ups. **The guard `map/oneMap.test.ts`** reads every source file and fails on
  `new maplibregl.Map` outside `useBaseMap.ts`, `useBaseMap` used outside `HarborMap.tsx`, a
  runtime maplibre-gl import outside `map/` (`import type` is fine), or a terra-draw import
  outside `useMapEditor.ts`. The test server answers `/map` with 404 by default, so a page test
  that does not look at a map never mounts one. The MapLibre rendering itself stays the jsdom
  carve-out (convention #17).

- **Tables** (tenant-scoped, RLS forced, GiST-indexed, SRID 4326): `harbor_settings`
  (per-tenant: default reserved radius, **`mooring_swing_allowance_m`** [swing-circle allowance,
  default 5 — migration 0034], **`depth_safety_margin_m`** [under-keel margin, default 0.5 —
  migration 0035], `ownership_visibility`, map center/zoom), **depth survey** tables (migration 0035,
  `postgis_raster`): `depth_surveys` (one active per tenant: source_srid, vertical_datum,
  `low_water_offset_m`, depth range, extent), `depth_raster_tiles` (`rast raster`, tiled, native CRS,
  GiST on `ST_ConvexHull(rast)`), and `survey_vector_features` (kind-tagged eelgrass/mooring-block
  display layers, `geom geometry(Geometry,4326)` + `properties jsonb`),
  **`harbors`** (many per tenant: `name` + MultiPolygon — e.g. West Neck, Coecles, Deering;
  migration 0020 replaced the old single `harbor_boundary`), `restricted_areas` (Polygon),
  `moorings` (Point + reserved radius + status + optional `owner_user_id`; `status` is
  `available`/`applied_for`/`assigned`/`inactive` [0014] **plus** `expired_reserved`/`expired`/
  `removed`/`derelict` [migration 0042, the expiration engine — see Applications/lifecycle]),
  `mooring_fields` (Polygon — renamed from `claim_boxes` in migration 0030). Restricted/moorings/fields are
  tenant-wide (not per-harbor). The public `GET /map` hides `expired`/`removed`/`derelict` moorings
  (`ListPublicMoorings`, `expired_reserved` stays visible — a held spot); the admin harbor editor AND
  an **admin's `GET /map`** read all statuses (`ListMoorings`) — see the slice-3b map UI below.
- **Geometry never crosses the sqlc boundary as a Go type** — reads use
  `ST_AsGeoJSON(geom)::text`, writes use `ST_SetSRID(ST_GeomFromGeoJSON(sqlc.arg(...)),4326)`.
  The API exchanges GeoJSON. No sqlc geometry override needed (no query selects a raw
  geometry column).
- **Authoritative validation** (`internal/spatial`, `ValidateMooringPoint`): a point is
  placeable iff inside **any** mooring field, outside every restricted area, and not within
  any existing mooring's reserved radius (meters, via `geography`). **The mooring field is the
  placement gate** — it replaced the harbor boundary (the boundary now only drives the rendered
  approved-waters layer). Reason codes: `outside_mooring_field`, `in_restricted_area`,
  `too_close_to_mooring`. The server also resolves which field contains the point (oldest wins
  on overlap, via the `FieldContainingPoint` query — sqlc mis-infers an inline subquery as
  NOT NULL, so it's a separate `:one` returning `pgx.ErrNoRows` when outside) and stores it on
  the application (`permit_applications.mooring_field_id`) at submit/grant. Server is the source
  of truth; the client only previews (`POST /api/v1/moorings/validate`). **Admin mooring CRUD
  (`spatial.CreateMooring`/`UpdateMooring`, the `/admin/moorings` path) is EXEMPT** — the HM may
  place a mooring anywhere; the field gate governs only the applicant/HM apply→grant flow.
- **Swing-circle placement (Slice 1, built):** a boat on a mooring swings in a circle of
  **radius** `R_m = LOA_m + swing_allowance_m` (`spatial.SwingRadiusM(loaFt, allowanceM)`, the
  pure server source of truth; `LOA_m = length_ft × 0.3048`, `swing_allowance_m` =
  `harbor_settings.mooring_swing_allowance_m`). Placement is **two-sided**: `ValidateMooringPoint`
  takes a `candidate_radius` param and a candidate at point P with radius R_c is placeable iff
  (1) the block P is inside a mooring field (`ST_Covers`, the gate — the circle may graze the
  edge), (2) P isn't in a restricted area **and**, when sized, its circle clears them
  (`ST_Intersects(r.geom,P) OR (R_c>0 AND ST_DWithin(r.geom::geography,P::geography,R_c))`), and
  (3) its circle doesn't overlap any existing mooring's circle
  (`ST_DWithin(m.geom,P, R_c + COALESCE(m.reserved_radius_m, default))`). **`candidate_radius=0`
  is bit-identical to the legacy point-only check** — the restricted term keeps the planar
  `ST_Intersects` gate and only OR-s the geography circle when `R_c>0` (NOT a blanket
  `ST_DWithin(…,0)`); reason codes are unchanged. R_c is resolved server-side: `Submit` reads the
  chosen vessel **holder-scoped** (`GetVesselForUser(id, user_id)` — NOT the unscoped `GetVessel`,
  so one user can't read another's LOA), snapshots its LOA + name onto the application, and stores
  `permit_applications.vessel_id` (nullable FK, ON DELETE SET NULL — the **seam for the Slice-2
  depth/draft check**, which will read the vessel's `draft_ft`). Submit/propose/grant all size R_c
  the same way (nil LOA → R_c 0, not the bare allowance) via the shared `tenantAllowanceM` helper +
  `spatial.DefaultSwingAllowanceM`. **Grant sets the mooring's `reserved_radius_m`** from the
  application's snapshotted LOA (`CreateAssignedMooring`/`AssignExistingMooring`; nil LOA → left
  NULL → renders at the tenant default). Migration 0034 **backfills** existing assigned moorings'
  `reserved_radius_m` from their snapshotted `vessel_loa_ft` at the default-5 allowance (the ALTER
  adds the column at default 5 before the in-migration backfill reads it, so the one-time backfill
  always uses 5; null-LOA moorings stay null). **Depth-aware swing** (`√(rode²−depth²)+LOA`) is the
  Slice-2 extension once a depth data source exists.
- **`POST /api/v1/moorings/validate`** (`ValidateRequest`) now takes an optional nullable
  `vesselId`; when present (and the caller is the authenticated owner) the server resolves the
  holder-scoped LOA → R_c and returns the computed `radiusM` on `ValidationResult` (optional —
  omitted when no vessel) plus the two-sided `valid`/`reasons`. Anonymous/no-vessel validate uses
  R_c=0 (today's point check); the client previews the circle from the typed LOA locally and the
  authoritative two-sided re-check runs at submit/grant once an LOA is in hand.
- **`GET /api/v1/map`** returns the whole harbor (settings + **`harbors`** FeatureCollection
  of named boundaries + approved-waters [`ST_Union(harbors) − ST_Union(restricted)`] +
  restricted + moorings + mooring fields [`mooringFields`] + the survey display layers
  [**`eelgrass`**, **`mooringBlocks`**]) as GeoJSON. The `settings` block
  also carries **`depthSafetyMarginM`** (under-keel margin, default 0.5), **`hasDepthSurvey`**
  (bool), **`hasSonarSurvey`** (bool — drives the display-only sonar imagery toggle; see the
  sonar-imagery section below), **`depthCoverage`** (the active survey's extent GeoJSON, null when
  none), and **`depthRange`** (`{minM,maxM}` MLLW-relative depths for the depth-tile legend, null
  when no survey).
  **Depth tiles (DB geospatial + Go compositing):** public **`GET /map/depth-tiles/{z}/{x}/{y}`**
  (tenant-required, no auth; `.png` suffix on `y` allowed) serves a 256×256 web-mercator
  color-by-depth PNG for a MapLibre raster layer. **The DB does geospatial work ONLY; Go composites
  all styling** (`spatial.RenderDepthTile` + `internal/spatial/depthrender.go`). The raw
  `depthElevationDumpSQL` (inline, not sqlc — `ST_DumpValues` returns a `double precision[][]` sqlc
  can't model, like `sridIsMetric`; run via the new **`store.WithTenantTxRaw`** so RLS still applies)
  clips the tenant's `depth_raster_tiles` to the tile envelope (transformed to the survey's native
  CRS), reprojects to 3857, `ST_Resample`s onto a **buffered 264×264 grid** (the 256 tile + 4 px each
  side, so the Go hillshade kernel has neighbours at tile edges), `ST_MapAlgebra`s onto a
  sentinel-filled reference (extenttype='FIRST'; uncovered cells = the `-1e6` sentinel, NOT nodata, so
  the dump is a clean `[][]float64`), and dumps band-1 NAVD88 elevations. Then **`compositeDepthTile`
  (pure Go)** turns the grid into RGBA: depth = `lowWaterOffset − elev`; a **non-linear color ramp**
  (palette B, 6 warm→cool stops) allocates the spectrum across FIXED physical depths — `≤1 ft` = the
  shallowest red, `1–5 ft` = first 10%, `5–25 ft` = 85% (the mooring band), `>25 ft` = final 5%
  (clamped at the survey max) — multiplied by a **GDAL/Horn hillshade** (azimuth 315°, altitude 45°,
  ×3 vertical exaggeration, 0.5 blend; cell size = the 3857 px size × cos(lat)); **drying cells
  (depth ≤ 0) render an intertidal tan + dark-brown 45°/−45° crosshatch** instead of a ramp color;
  nodata cells are transparent; the 264 grid is cropped to the centre 256×256 and `png.Encode`d.
  Styling params live as Go constants (no tenant config). A tile outside coverage → **204** (the cheap
  `DepthTileHasContent` intersect-EXISTS still guards it); apex/no-survey → 404/204. (Sonar tiles still
  render in PostGIS via `ST_AsPNG`, so **migration 0036**'s GDAL **PNG output driver**
  [`postgis.gdal_enabled_drivers='GTiff PNG'`, GUC-only, EXCLUDED from `sqlc.yaml`] is still required;
  depth tiles no longer use it.) Rendered PNGs are memoized in a shared
  **`tileCache`** keyed `tenantID|layer|z|x|y` (depth + sonar) — a **byte-budgeted LRU** (128 MB,
  evicts least-recently-used, NOT flush-all, so panning a heavy layer keeps the recent neighborhood
  hot instead of cold-re-rendering every tile), **cleared per-tenant on survey ingest/delete**
  (`clearDepthTileCache`/`clearSonarTileCache`). The HTTP response also sets
  `Cache-Control: public, max-age=3600` on **both** the 200 PNG **and** the 204 (off-coverage)
  so the browser doesn't re-fetch tiles — including empties — while panning. The endpoint is
  hand-mounted (binary `image/png`); the generated strict `GetDepthTile` is NOT wired (a stub
  satisfies the interface).
  **Point depth lookup (live hover readout):** public **`GET /map/depth-at?lng=&lat=`**
  (tenant-required, no auth; a NORMAL strict-gen JSON handler — unlike depth-tiles, which is
  hand-mounted only because it's binary PNG) → **`DepthAtResult {depthM}`** — the conservative
  low-water depth (meters, `low_water_offset − ST_Value(elevation)` in the survey's native CRS over
  the covering tile, same safety-critical convention as `ValidateMooringPoint`). `depthM` is
  **null** when there's no survey OR the point is off-coverage/NODATA; apex (no tenant) → 404.
  Backed by `spatial.DepthAtPoint` + the `DepthAtPoint` query (the `sv LEFT JOIN d` shape is
  deliberate — see the SQL comment: a flat `FROM sv, p LEFT JOIN tiles` puts sv/p out of scope in
  the ON clause AND makes sqlc infer the depth non-nullable). Drives the web depth-on-hover readout.
  **Mooring visibility (server-side):** for **assigned** moorings, the vessel
  (name/type/LOA), **permit-holder name, and permit number are public** to everyone
  (Slice 3 — clicking a mooring shows them; this overrides the `ownership_visibility`
  privacy setting for those fields). Admins additionally get owner email/id. The
  `ownership_visibility` policy still governs the legacy owner-account-name exposure.
  Public (tenant-required, no auth) so visitors can explore.
- **Admin editing** (`auth.RequireAdmin`): `PUT /admin/harbor/settings`, **CRUD
  `/admin/harbors`** (list/create/update[name+geom]/delete named harbors), CRUD
  `/admin/{restricted-areas,mooring-fields,moorings}`, `GET /admin/harbor/users` (owner picker).
  `PUT /admin/harbor/settings` now also threads **`depthSafetyMarginM`** (optional): the upsert
  is a full overwrite, so an omitted margin is **read-existing-first** (mirrors
  `platform.SetLocation`) via `spatial.GetDepthSafetyMargin` — a settings save never zeroes a
  tuned margin.
- **Depth surveys (bathymetry; `auth.RequireAdmin`):** `POST /admin/depth-survey` ingests a
  GeoTIFF (multipart `file`+`name`+`lowWaterOffsetM`+`verticalDatum`, ≤256 MB → 413, bad/
  geographic-CRS raster → 400; **hand-mounted plain chi handler** `handleDepthSurveyUpload` — the
  generated strict multipart handler is intentionally NOT mounted), `GET /admin/depth-survey`
  (the `DepthSurvey` summary or 404), `DELETE /admin/depth-survey` (204, cascades raster tiles).
  Backed by `spatial.IngestDepthSurvey`/`GetDepthSurvey`/`DeleteDepthSurvey` (migration 0035,
  `postgis_raster`). **In-DB GDAL ingest:** the distroless server has no GDAL — the handler shuttles
  the GeoTIFF bytes to the DB, which parses them with `ST_FromGDALRaster` (the `postgis/postgis`
  image bundles GDAL; migration 0035 enables the `GTiff` driver via a dynamic
  `ALTER DATABASE … SET postgis.gdal_enabled_drivers` so it works in prod + each throwaway test DB).
  The raster is stored tiled in its **native projected CRS** (`depth_raster_tiles`, `ST_Tile`); the
  query point is transformed to that CRS (no resampling). **One active survey per tenant** (re-upload
  replaces). **Datum (safety-critical):** survey elevations are referenced to a geodetic datum
  (Provincetown is **NAVD88**), NOT a tidal one, so depth-below-MLLW = **`low_water_offset_m −
  elevation`** where `low_water_offset_m` = MLLW's elevation in the survey datum (per-survey, from
  NOAA VDatum; Ptown ≈ −1.45 m NAVD88) — using `−elevation` directly would overestimate low-tide
  depth and could ground a boat. The survey drives the **`too_shallow`** placement reason + `minDepthM`
  on `POST /moorings/validate` (`ValidationResult.minDepthM`): `ValidateMooringPoint` takes a
  `candidate_draft_m` and computes the **shallowest** depth the boat sweeps over its swing circle
  (`min_depth_m = low_water_offset_m − MAX(elevation)` via `ST_SummaryStats(ST_Union(ST_Clip(rast,
  circle))).max`); `too_shallow` iff `draft_m + depth_safety_margin_m > min_depth_m`. **Gated** on
  `candidate_draft_m > 0 AND candidate_radius > 0 AND a survey exists` — so radius=0 / no-draft /
  no-survey is **bit-identical** to the pre-depth behavior (zero raster work, the other three
  placement booleans untouched). **Allow-on-unknown:** no draft / outside coverage ⇒ `too_shallow`
  false (never blocks; the HM still reviews at grant). Draft comes from the vessel's
  `field_values.draft_ft` (`DraftMetersFromFieldValues`, coerces number/string, absent→0); `Submit`
  snapshots it onto `permit_applications.vessel_draft_ft` (FEET, like `vessel_loa_ft`), and
  propose/grant size the check from that frozen value (no live vessel read).
- **Survey display layers (eelgrass + mooring blocks; `auth.RequireAdmin`):** the same survey
  package imports two **display-only** vector layers (NOT placement gates; distinct from the managed
  `moorings`): **eelgrass** beds (LineStrings) + **mooring blocks** (the survey's detected seafloor
  targets — Points carrying dimensions + a classification in `properties`). `survey_vector_features`
  (tenant-scoped, RLS, kind-tagged `eelgrass|mooring_block`, `geom geometry(Geometry,4326)`,
  `properties jsonb` — migration 0035). Endpoints `POST/GET/DELETE /admin/survey-layer/{kind}`
  (`spatial.IngestSurveyLayer`/`GetSurveyLayer`/`DeleteSurveyLayer`; JSON GeoJSON FeatureCollection
  body, replace-per-kind, empty FC clears, bad kind → 400). **CRS-safe ingest:** `ST_GeomFromGeoJSON`
  honors an embedded `crs` member (GIS exports often tag the native UTM), so the write branches on the
  parsed SRID — `0`→label 4326, `4326`→as-is, **else `ST_Transform(…,4326)`** (reproject, never
  relabel; verified a 6348 UTM point lands in-harbor, not at 0,0). `GET /map` exposes them as the
  **`eelgrass`** + **`mooringBlocks`** FeatureCollections; the web renders eelgrass as teal lines and
  blocks as slate markers (click → a dimensions/classification popup; blocks are never apply targets).
  **Upload feedback (`AdminHarbor` Survey data):** each uploader shows an in-flight affordance so
  the long POSTs never look frozen — the bathymetry GeoTIFF button reads "Uploading…" + disables
  (the `uploading` state; the ~90 MB POST), and each GeoJSON `SurveyLayerControl` tracks its own
  `busy` boolean → disables the file input + shows "Importing…" while parsing + POSTing, resetting
  on success/error (the existing flashes stay).
  *(Future: eelgrass as a placement restriction; promoting a surveyed block into a managed mooring.)*
- **Sonar imagery (side-scan backdrop; `auth.RequireAdmin` upload, public read):** a per-tenant
  uploaded **side-scan sonar RGB mosaic** rendered as a **display-only** map backdrop —
  **parallel to the depth survey but NOT a placement input** (no colormap, no datum/offset/depth-range;
  it never feeds `ValidateMooringPoint`). **Migration 0044**: `sonar_surveys` (one active per tenant:
  `name, source_srid, extent`) + `sonar_raster_tiles` (`rast raster`, tiled native-CRS, GiST on
  `ST_ConvexHull`), both tenant-scoped + RLS forced. The GTiff/PNG GDAL drivers are already enabled
  (0035/0036) so 0044 has **no GUC**. Render/read backed by `spatial.GetSonarSurvey`/
  `DeleteSonarSurvey`/`RenderSonarTile` (`internal/spatial/sonar.go`). **Ingest is ASYNC + windowed**
  (see "Async raster ingest" below — migration 0055): the synchronous in-memory `IngestSonarSurvey`
  was replaced, so a multi-hundred-MB mosaic never sits whole in server **or** DB memory. Endpoints:
  `POST /admin/sonar-survey` (hand-mounted multipart `file`+`name`, **512 MB cap** → 413; **streams**
  the upload to durable staging + enqueues a background ingest job, returns **202 + `IngestJob`**),
  `GET /admin/sonar-survey/job` (the latest sonar `IngestJob` for the upload progress poll, or 404),
  `GET /admin/sonar-survey` (the ACTIVE survey summary or 404 — an inactive one is mid-ingest),
  `DELETE /admin/sonar-survey` (204, cascades tiles), and public **`GET /map/sonar-tiles/{z}/{x}/{y}`**
  (tenant-required, no auth; `.png` suffix ok) → a 256×256 web-mercator **RGBA** PNG. **The render
  (`RenderSonarTile`) emits raw RGB + a coverage alpha (no colormap):** the depth clip→reproject→
  resample→FIRST-extent scaffolding, but `ST_MapAlgebra` onto an all-nodata reference uses
  **`nodata1expr='[rast2]'`** so COVERED cells pass through and a binary alpha band (255 covered /
  0 uncovered) makes no-data/black borders transparent; `ST_AsPNG` the RGBA. Outside coverage → 204
  (a `SonarTileHasContent` EXISTS guard); apex/no-survey → 404/204. Tiles are memoized in the shared
  **`tileCache`** (key generalized to **`tenantID|layer|z|x|y`** so depth + sonar coexist), cleared
  per-tenant on sonar ingest/delete. `GET /map` `settings` carries **`hasSonarSurvey`** (bool; drives
  the toggle). **Web:** `addSonarRaster` (`map/harborLayers.ts`) adds a MapLibre raster source `sonar-tiles` + layer
  `sonar-raster` at the **very bottom** (below `depth-raster` + all vectors, `raster-opacity 0.85`);
  a **"Sonar"** layer-toggle group (`layerToggles.ts`, present when `hasSonarSurvey`, persisted
  per-browser like the others, slate `fill` swatch — **off-able**, all-visible by default); the
  `AdminHarbor` "Survey data" panel gains a **Sonar** uploader (file + name) + **Remove sonar** (no
  datum/offset — it's imagery). The uploader is **async**: POST → 202 `IngestJob`, then the panel
  **polls `GET /admin/sonar-survey/job`** (`pollSonarJob`, every 2 s) showing an **"Ingesting… N of M
  windows"** progress bar, flashing success (reloads the now-active survey + map) or the job's error;
  the poll **resumes on mount** if an ingest is mid-flight (without re-announcing a stale finished
  one). Tests: migration 0044 up/down (`migrate_sonar_test.go`), the RGBA-render/delete service test
  (`spatial/sonar_test.go`, PNG-alpha-decoded: covered opaque + uncovered transparent), the
  **async** upload(202)→poll-job→tiles/`hasSonarSurvey`/404/403/delete-cascade e2e
  (`api/sonar_e2e_test.go`, driving a real `ingest.Worker`), the `layerToggles` Sonar-group unit
  test, and the web `AdminHarbor.sonar.test.tsx` (upload → "Ingesting…" → success summary; bad-CRS
  now fails the **job**, not the upload). The MapLibre raster layer itself is the jsdom carve-out.
  *(Future: LF mosaic; per-contact overlays; configurable opacity.)*
- **Async raster ingest (large uploads; migration 0055, `internal/ingest` + `internal/storage` +
  `internal/raster`):** the engine behind sonar's async upload — a generic, **memory-flat** path for
  ingesting a multi-hundred-MB (→ multi-GB) raster without the server or DB ever holding it whole.
  - **`ingest_jobs`** (tenant-scoped, RLS forced — migration 0055): `kind` (`'sonar'`), `status`
    (`pending|running|succeeded|failed`), `staging_key`, `windows_total`/`windows_done` (progress),
    `error_message`, `survey_id`. Migration 0055 also adds **`sonar_surveys.active`** (default true)
    for an **atomic swap-in**: the windowed ingest builds a survey **inactive**, tiles into it over
    minutes, then flips it active (dropping the prior) only on full success — so `GET /map` +
    tiles + `GetSonarSurveyForTenant`/`SonarTileHasContent`/`RenderSonarTile` (all gated on `active`)
    never show a half-rendered backdrop. (Down: drop column + table.)
  - **`storage.Store`** abstracts durable staging: a **filesystem** store (dev/tests/single-instance
    via `INGEST_STAGING_DIR`, default `$TMPDIR/harbor-ingest`) or an **S3-compatible** store
    (`minio-go`, the Railway bucket — used when a bucket is configured). Config reads **either** our
    `S3_*` names **or** Railway's native bucket vars (`BUCKET`/`ENDPOINT`/`ACCESS_KEY_ID`/
    `SECRET_ACCESS_KEY`/`REGION`), so connecting a Railway Storage Bucket needs no renaming;
    `internal/storage/s3.go` parses the full-URL `ENDPOINT` (scheme→`Secure`, host→endpoint) and forces
    **virtual-hosted (`BucketLookupDNS`)** lookup (Railway buckets are virtual-hosted; minio's "auto"
    would wrongly pick path-style), and `region` `auto`/empty → `us-east-1`. `storage.New(cfg)` picks
    one. The upload handler reads the body with **`MultipartReader`** (NOT `ParseMultipartForm`) and
    **streams the file part straight into the Store** (→ S3 streaming multipart), so a
    multi-hundred-MB upload never touches the container's small ephemeral disk OR server memory; the
    web sends the `name` field **before** the file so it's known when the stream starts.
    `ingest.Service.EnqueueSonar` stages + inserts a `pending` job (RLS) and returns the id (202).
  - **`raster`** wraps the **GDAL CLI** (`gdalinfo -json` + `gdal_translate -srcwin … /vsistdout/`):
    `IngestSonarWindowed` (`internal/ingest/sonar.go`) reads the staged GeoTIFF in **2048²-pixel
    windows** (`raster.Window`, streamed — ≈ one window in memory) and tiles each window into
    `sonar_raster_tiles` via the per-window `ST_FromGDALRaster`+`ST_Tile` (in-DB, one tx per window),
    so the DB never `ST_FromGDALRaster`s the whole file either. Metric/projected-CRS gate →
    `ErrBadRaster` (fails the job). **This needs the GDAL CLI on the server image** — see Deployment
    (the runtime is now `debian:13-slim` + `gdal-bin`, NOT distroless).
  - **Overview pyramid (migration 0056) — the render-scaling fix.** A full-res mosaic tiles into
    *tens of thousands* of 128px native tiles, so a single web-mercator tile render `ST_Union`'d
    hundreds-to-thousands of them live → minutes / OOM → **500s at every zoom** (measured: 93 s @ z14,
    1.6 s @ z18, all erroring). So ingest now also builds **downsampled overview levels**: for each
    factor in **{1, 4, 16, 64}** (1 = full res), `raster.Downsample` (`gdal_translate -outsize -r
    average`) writes a reduced copy, which is windowed + tiled into `sonar_raster_tiles` tagged with
    its **`overview`** factor (migration 0056 adds the column + a `(survey_id, overview)` index, and
    `sonar_surveys.base_pixel_size_m` = the full-res source pixel size). Progress (`windows_total`)
    spans all levels. **At render, `spatial.chooseSonarOverview(z, y, basePixel, availableLevels)`
    picks the coarsest available level whose effective resolution (`basePixel × factor`) still matches
    the tile's ground resolution at that zoom+latitude**, and `SonarTileHasContent`/`RenderSonarTile`
    filter `WHERE overview = $chosen` — so a low-zoom render unions a *handful* of coarse tiles, not
    thousands of full-res ones (sub-second at every zoom). Selection clamps to `ListSonarOverviews`
    (the levels actually ingested), so the legacy sync `IngestSonarSurvey` (full-res only, overview 1)
    and pre-0056 surveys still render (just without the speedup until re-ingested). **NB:
    `ST_Union` cannot combine different-resolution levels — only ever union within one `overview`.**
  - **`ingest.Worker`** is the background side: a single in-process goroutine (started in
    `cmd/server/main.go`, like the expiration sweep) that **claims per tenant** (`ClaimNextIngestJob`
    `FOR UPDATE SKIP LOCKED`, enumerate-tenants → `WithTenantTx` — the `SweepAllTenants` pattern),
    runs the windowed ingest updating `windows_done`, and on success calls `OnComplete` →
    `Server.ClearSonarTileCache`. It **resets stuck `running` jobs to failed on boot** (a crash/deploy
    can't resume), drains on startup + a 30 s poll tick + a **notifier** poke (`Service.SetNotifier(
    worker.Notify)` so an enqueue is picked up immediately). Jobs run **serially** (plenty for
    occasional uploads). Tests: migration 0055 up/down (`db/migrate_ingest_jobs_test.go`),
    `raster` (`gdal_test.go`, skips without GDAL), `ingest` (`sonar_test.go` windowed ingest +
    `worker_e2e_test.go` claim→run→succeed lifecycle), and `storage` (`fs_test.go`). *(Future: the
    same path for the depth GeoTIFF + other large rasters; multi-worker fan-out if volume grows.)*
- **Everything is named.** `restricted_areas.name`, `mooring_fields.name`, `moorings.label`
  (all existed since 0013–0015) are now exposed everywhere: create takes a name (the editor
  prefills the next sequential default — "Restricted area N" / "Mooring field N" / "Mooring N" —
  editable), and **assign-created moorings are auto-labeled** server-side (`CountMoorings`
  → "Mooring N") so nothing is ever blank. The **PUT update endpoints are partial**
  (`AreaUpdate`/`MooringUpdate` schemas → `COALESCE(sqlc.narg(x), x)`): omitted fields are
  left unchanged, so a **rename sends only `{name}`/`{label}`** without disturbing
  geometry/status/owner. (Existing pre-feature rows keep blank names until renamed by hand —
  no backfill.)
- **Web:** MapLibre GL JS + OSM raster basemap with a **satellite toggle** on every map
  (`addSatelliteToggle` in `map/basemap.ts` — Esri World Imagery; swap for a keyed provider
  in prod). The **tenant root** is the **full-bleed public map** (`pages/Harbor.tsx`). The
  **admin editor** (`pages/AdminHarbor.tsx`, `/admin/harbor`) manages multiple named harbors
  (add/rename/delete + draw each boundary) and draws restricted/mooring-fields/moorings.
- **Depth raster + survey layer toggles + legend (`map/harborLayers.ts`, `map/HarborMap.tsx`):** when
  `settings.hasDepthSurvey`, `renderHarborLayers` adds a MapLibre raster source `depth-tiles`
  (pointing at `${origin}/api/v1/map/depth-tiles/{z}/{x}/{y}.png`, `tileSize:256`) +
  layer `depth-raster` (`raster-opacity:0.6`) inserted **below** the lowest vector overlay
  via `beforeId` (`addDepthRaster`) so harbor/restricted/mooring markers stay on top;
  guarded so it's added once. A **layer-toggle control** (`map/layerToggles.ts`,
  `addLayerToggles`, mounted top-right like `addSatelliteToggle`) renders a checkbox per
  data-bearing group — **Depth** / **Eelgrass** / **Mooring blocks** (`presentToggleGroups`
  is the pure, unit-tested core: only groups with data render); toggling flips every layer
  in the group via `setLayoutProperty(id,"visibility",…)`, all visible by default. Each
  group's on/off choice is **persisted per-browser** in `localStorage` (`map/layerPrefs.ts` —
  `loadLayerPrefs`/`saveLayerPref`/`layerVisible`, pure + unit-tested; key
  `harbor.mapLayerVisibility`, default-visible when unset, per-origin so each tenant subdomain
  is naturally scoped): the control restores saved visibility at mount (applying it to the
  layers + seeding the depth legend via `onDepthToggle`, so a persisted "depth off" survives a
  refresh) and re-saves on every toggle. `HarborMap` mounts it through `useLayerPanel`. The
  **depth legend** (a `DepthLegend` React element, bottom-right) shows the warm→blue ramp
  (the 6 `DEPTH_RAMP` palette-B stops / `depthRampGradient` in `featureStyles.ts`, matching the Go
  compositor's `depthPalette`) with **band ticks** at the 10% / 95% spectrum boundaries labeled by
  the fixed mooring-band depths (`DEPTH_BAND_M` 1 / 5 / 25, in the municipality's display unit), a "most detail in the 5–25 ft mooring band" caption, a "Deepest surveyed: N" line from
  `depthRange.maxM` (not on the scale, where it overlapped the 25 tick), and an
  **intertidal crosshatch swatch** (`INTERTIDAL_CROSSHATCH`, matching the drying-area fill baked into
  tiles); shown only when a survey exists AND Depth is on — the imperative control bridges
  to React via an `onDepthToggle(visible)` callback. The MapLibre tile/source/layer
  rendering is the jsdom carve-out (the legend + toggle-checkbox rendering + toggle logic
  are RTL/unit-tested; tile loading is manual-smoke).
- **Measurement units (per-municipality):** all depth + spatial distances are stored/computed in
  METERS server-side (survey, too-shallow check, `depthRange`, `depthSafetyMarginM`,
  `mooringSwingAllowanceM`, `reserved_radius_m`); the **display unit is one per-municipality HM
  setting**, **feet by default**, switchable to meters, applied EVERYWHERE depths/distances show.
  `harbor_settings.depth_unit` (migration 0043, NOT NULL DEFAULT `'ft'` CHECK `ft|m`; the column name
  is historical — it's the general measurement unit) rides on `GET /map` as `settings.depthUnit` and is
  set via `PUT /admin/harbor/settings {depthUnit}` (read-existing-first when omitted, like
  `depthSafetyMarginM`; `spatial.GetDepthUnit`/`depthUnitOr`/`DefaultDepthUnit`; `platform.SetLocation`
  preserves it). The web reads it off the map settings (`web/src/lib/depthUnits.ts` — pure
  `depthUnitOf`/`metersToUnit`/`unitToMeters`/`formatDepth`, unit-tested; no per-browser state) and
  renders the **depth legend**, the apply-flow "shallowest in your swing" readout (`ApplyPanel` — via a
  `depthUnit` prop from `Harbor`), and the HM's **Swing allowance**, **Keel clearance**, and per-mooring
  **Reserved radius** inputs (`AdminHarbor`, converted m↔unit on load/save — a `unitRef` mirror feeds the
  Terra Draw save callbacks) in that unit. `AdminHarbor`'s **Measurement units** Feet/Meters selector
  saves it. (Vessel LOA/draft stay in feet — stored that way.) The Harbor admin nav item + page are
  labeled **"Harbor Settings"** (`/admin/harbor`; `webui` routeTable + `usePageTitle` updated).
- **Reusable map editor — one Terra Draw controller for every feature
  (`web/src/map/useMapEditor.ts`).** ALL draw/edit behavior lives in **one** hook so improving
  it improves every feature at once: the Terra Draw instance, the **per-geometry select-mode
  flags** (polygons drag vertices + pull-and-morph midpoints + right-click delete; **points**
  drag whole-feature — `selectModeFlags` in `featureStyles.ts`), the **"select-mode `finish`
  ignored / drawing-mode `finish` auto-saves"** rule, and the **live lat/long mirror**
  (`draw.on("change")` → text; ring for polygons, single `lat, lng` for points). It's
  parameterized per feature by an `EditableFeature` config (`{ kind, geometry: "polygon"|"point",
  onCreate, onUpdate }`) — the page passes closures that carry the feature-specific PUT/POST
  payload; the hook stays geometry-only. Exposed API: `startDraw(kind)`, `startEdit(kind, id,
  geom)`, `exitEdit()`, `clear()`, `saveDragged()`, `applyCoordText()`,
  `coordText`/`setCoordText`, and the current edit `target`; a feature with `keepOnlyLatest`
  is a draft (see "One harbor map"). It is the ONLY Terra Draw in the app (the guard test). **All four features edit through it:** harbors, restricted areas, and
  mooring fields are polygons (the full gesture set + a lat/long textarea Card); **moorings** edit
  as a **draggable point + a sidebar form** (status / reserved-radius / label, saved together in
  one `PUT /admin/moorings/{id}`; the holder is shown read-only — assigning a mooring to someone is
  done with **Issue a permit**, see that section). Admins are **exempt from placement re-validation**
  on a move (the edit PUTs don't re-validate). **Owner-clear is out of scope** — `UpdateMooring`
  COALESCEs `owner_user_id`, so "— none —" on an owned mooring is a no-op (the form says "to
  remove an owner, contact support"; clearing needs a future backend sentinel/explicit-null). The
  create/draw affordances hide while any feature is being edited (so the edit Card/form is the
  only active panel). Each Moorings / Restricted areas / Mooring fields list row keeps its
  **inline-editable name** (blur → name-only PUT) plus an **edit** button (→ `startEdit`).
- **Moorings are color-coded by status** (`map/featureStyles.ts` `MOORING_STATUS_COLORS`, the
  single source — `available` green `#22c55e`, `applied_for` amber `#f59e0b`, `assigned` blue
  `#2563eb`, `inactive` slate `#94a3b8`, **plus the expiration statuses (slice 3b)**:
  `expired_reserved` orange `#f97316` (held in the renewal grace — public), `expired` muted gray
  `#9ca3af`, `removed` darker gray `#6b7280`, `derelict` dark red/brown `#7c2d12`, and `default`
  slate `#64748b` for an absent status, e.g. under the `fully_hidden` ownership policy). `harborLayers`'s
  `moorings-pt` paints `circle-color` via
  a `["match", ["get","status"], …]` over those colors (white stroke; radius 7); the faint
  reserved-radius **swing circles stay brand-colored** (status-independent), but carry the
  mooring's `status` so the show-expired filter (below) hides them too. Each dot also carries
  a **two-line text label** (`moorings-label` symbol layer, `minzoom 13`, collision-managed +
  `text-optional`, white halo): line 1 = the mooring `label` (number/name) + the permit-holder
  name, line 2 = the boat name + length — holder/boat only for `assigned` moorings
  (`mooringMarkerText` in `featureStyles.ts` — pure + unit-tested — precomputes each feature's
  `markerText`). Text labels need font glyphs, **self-hosted** from `web/public/fonts/Noto Sans
  Regular/*.pbf` (OFL — `fonts/ATTRIBUTION.md`; ranges `0-255`/`256-511`/`8192-8447` = Latin +
  punctuation) — `osmStyle` (`map/basemap.ts`) sets `glyphs:"/fonts/{fontstack}/{range}.pbf"`
  (same-origin: Vite serves `public/` in dev, the embedded Go webui handler in prod; no external
  CDN). A missing `/fonts/` range **404s** (guard in `internal/webui/embed.go`, so MapLibre
  degrades gracefully instead of parsing the SPA HTML as a glyph PBF — tested in `webui_test.go`).
  Add ranges to `web/public/fonts/` if non-Latin labels become common.
  The label layer is part of the "Moorings" toggle group. The **click popup**
  (`mooringPopupHTML`, exported + unit-tested) renders for **every** mooring: a colored status
  **pill** (`MOORING_STATUS_LABELS`) + the `label` header, then — for `assigned` — vessel
  (name · type · LOA) · **Owner: {holderName}** · Permit # (+ admin-only `ownerEmail`). The
  **Harbor static legend** (bottom-left) is the matching status key (Available/Applied for/
  Assigned/Inactive + **Expired – reserved** swatches + Restricted area), driven by
  `MOORING_STATUS_COLORS`/`_LABELS`. Backend exposure is unchanged: `spatial.ownerProps` already
  surfaces the raw `status` for all moorings under `occupancy_only` (default) + `owner_names_public`;
  `fully_hidden` exposes none (→ the slate fallback).
- **Expired/derelict map UI (slice 3b — the final expiration slice).** Hidden statuses
  (`expired`/`removed`/`derelict`) are off the public map (`ListPublicMoorings`) and **hidden by
  default even for admins**; an **admin's `GET /map` reads `ListMoorings`** (all statuses) so they're
  available behind a toggle. `spatial.GetMap` branches the mooring read on `asAdmin` via
  `listMooringsForMap` (admin → `ListMoorings`, public → `ListPublicMoorings`; both normalized to a
  shared `mapMooring` shape). No contract change (the FeatureCollection already carries `status`).
  The **"Show expired & derelict"** map toggle (`layerToggles.ts`) is **data-driven** — it renders
  only when `hasHiddenStatusMoorings(data)` (≥1 expired/removed/derelict feature, effectively
  admin-only since the public read excludes them; mirrors `presentToggleGroups`'s pattern). It flips a
  MapLibre **filter** on the mooring layers (`MOORING_FILTER_LAYERS` = `moorings-pt`/`moorings-label`/
  the two `mooring-circles-*` layers) via `mooringStatusFilter(showHidden)` (`null` = show all, else
  `["!",["in",["get","status"],["literal",[expired,removed,derelict]]]]`) — `expired_reserved` is never
  filtered. `hasHiddenStatusMoorings` + `mooringStatusFilter` are pure + unit-tested; the MapLibre
  apply is the jsdom carve-out. The HM marks a mooring **Removed**/**Derelict** or re-lists it
  **Available** via the **harbor editor's status selector** (`AdminHarbor`), now offering the full set
  (`MOORING_STATUS_OPTIONS`) with friendly labels (`MOORING_STATUS_LABELS`) — `UpdateMooring`'s partial
  COALESCE `status` already accepts any valid status, so no backend change. This **completes the
  expiration feature** (slices 2a/2b/3a/3b).
- **Color/border live once** in `web/src/map/featureStyles.ts` (`FEATURE_STYLES` — restricted
  red, mooring-field green dashed, + the select-mode handle styling; `MOORING_STATUS_COLORS` for
  the status-coded mooring dots), shared by `useMapEditor` AND `harborLayers.renderHarborLayers` (the
  per-tenant `brand` for harbor/approved-waters stays a parameter, not in the config). Pure
  geom↔text helpers are `web/src/map/geomText.ts` (`firstRing`/`ringToText`/`parseRingText`/
  `pointToText`/`parsePointText`, **unit-tested**). The MapLibre/Terra Draw orchestration is
  **manually smoke-tested** (jsdom can't render a map — convention #17's documented carve-out).
  All edits go through the existing partial-COALESCE PUTs (`HarborUpdate`/`AreaUpdate`/
  `MooringUpdate`) — no backend change.

## Applications / lifecycle (built)

Boater apply-for-a-mooring + the review lifecycle (`internal/applications`).

- **Tables** (tenant-scoped, RLS forced): `permit_applications` (was `mooring_applications`,
  renamed in migration 0025; kind `point`/`claim_existing` (nullable; migration 0030 collapsed
  the old `claim_box` kind into `point`),
  status, requested_point, mooring_field_id (renamed from `claim_box_id` in 0030), mooring_id, note, **+ intake fields:
  applicant_phone, vessel_name, vessel_type, vessel_loa_ft** — migration 0019) +
  `permit_application_events` (was `mooring_application_events`; status history + audit).
- **Human-readable reference numbers (migration 0039):** every application carries
  `permit_applications.application_number integer NOT NULL` — a **per-tenant monotonic** sequence
  (NOT reset per year), `UNIQUE(tenant_id, application_number)`. Displayed as the `reference`
  string **`{submission_year}-{NNNN}`** (e.g. `2026-0001`, `2026-0002`, … `2027-0003`) via the
  pure `applicationReference(createdAt, n)` helper (`internal/applications`). **Assigned at submit**
  (`Submit` calls the RLS-scoped `NextApplicationNumber` = `MAX(application_number)+1` inside the
  same `WithTenantTx`; the UNIQUE constraint is the backstop against a low-volume submit race — a
  documented accepted limitation, no locking, like the burst-apply race) and **backfilled** for
  existing apps (0039 `ROW_NUMBER() OVER (PARTITION BY tenant_id ORDER BY created_at, id)`). The
  `reference` rides on the **`Application`/`QueueApplication`/`AdminApplicationDetail`** DTOs +
  OpenAPI schemas and is shown on the HM queue (`AdminApplications`), the application detail header
  (`PermitRecord`, "Application 2026-0001"), and the boater "My applications"
  (`MyApplications`). **Display-only — the UUID stays the routing key** (no lookup-by-number).
- **Unification (in progress, migration 0025):** mooring applications are generalizing into
  a generic permit-application system. 0025 renamed the tables, added `permit_type_id`
  (**NOT NULL** — every application references a permit type), `field_values jsonb`, and
  `permit_spot_id`, relaxed `kind` to nullable, and migrated status `assigned → granted`.
  **Moorings are the built-in "Mooring permit type"** (`permit_types.spatial_mode='mooring'`,
  GL code `4000-MOORING`, seasonal): 0025 seeds one per existing tenant + backfills existing
  applications; `permits.Service.SeedMooringType` (idempotent, RLS-scoped via `WithTenantTx`)
  seeds one for every newly-created tenant — `platform.Service.Create` calls it **after** the
  tenant tx commits (separate connection ⇒ FK needs the tenant row visible; a seed failure
  doesn't roll back tenant creation). `applications.Service.Submit` looks up the tenant's
  Mooring type (`GetMooringPermitTypeID`) to populate `permit_type_id`. The dev/prod seeds
  (`backend/seed/*.sql`) also seed the Mooring type for the directly-inserted demo tenants.
- **Granted permit instances (`permits` table, migration 0025 steps 7–8; tenant-scoped, RLS
  forced):** the granted outcome of an application — `id, tenant_id, permit_type_id,
  application_id (nullable, ON DELETE SET NULL), holder_user_id (NOT NULL), permit_number,
  status (active|expired|revoked), period_start/period_end (date, nullable), field_values
  jsonb, mooring_id (nullable), inventory_unit_id (nullable; was `permit_spot_id` until 0079), created_at`. 0025 **backfills one
  active permit per already-granted, owned mooring** (`moorings.status='assigned' AND
  owner_user_id IS NOT NULL`; holder = the owner, mooring_id = the mooring). Queries live in
  `queries/granted_permits.sql` (`CreatePermit`, `ListPermitsByHolder`, `ListPermitsForTenant`
  — both JOIN the type name + the unit's path label; `UnitHasActivePermit` since 0079). **B2 wires the
  write side: granting an application creates one `permits` row** (see "Grant creates a permit
  instance" below); the read side (`/permits/mine`) is B3. Migration backfill is covered by
  `TestMigrationBackfillsGrantedPermits` (`internal/platform/seed_mooring_test.go`).
- **Required intake (Slice 1):** every application requires name, email, phone, vessel
  name, vessel type, and LOA (ft). `Service.Submit` enforces presence (→ 400); phone +
  vessel are per-application snapshots, name/email live on the `users` account. The apply
  form (`ApplyPanel`) collects them; the admin queue (`GET /admin/applications` →
  `AdminApplications`) shows them. *(Roadmap: this is slice 1 of the mooring-application
  expansion — next: HM approval workspace w/ map + permit #, mooring info popups, counter-proposal + notifications.)*
- **State machine** (`statemachine.go`, single source of truth): `submitted →
  under_review → approved → granted`, with `rejected`/`withdrawn` off-ramps; illegal
  transitions are 409. Every transition writes an event. **Single terminal Approve = grant
  (no approve-then-grant two-step, no required Start review).** `submitted → granted`,
  `under_review → granted`, and `approved → granted` are all allowed — the HM grants
  **directly from `submitted`** (the only grant gate is `CanTransition`; nothing in the grant
  path assumes `approved`). The HM's choices on a pending app are **(1) Approve as-is, (2)
  Propose changes (moorings), (3) move the pin then Approve** — all terminal except Propose.
  **Approve** is the one button: a mooring places/assigns the mooring at the current pin
  (requested point, or the HM-dragged "approve with changes" point); a non-mooring issues the
  permit with an optional permit number. The `approve` endpoint + the `approved` status are
  **retained only as the waitlist offer-accept landing state** (a mooring offer-accept routes
  to `approved`, from which the HM Approves→grants); `under_review` still exists (a declined
  proposal returns there) but is no longer a forced step.
### Capacity-driven waitlists

Per-permit-type capacity + waitlist policy on `permit_types` (two independent axes), the
auto-waitlist routing in `Submit`, the FIFO offer cycle, revoke-to-free-a-slot, and the
boater/HM availability reads. Schema landed across migrations 0026/0028; the legacy
`waitlist_open` boolean was **dropped in migration 0029** — `waitlist_mode` is the source of truth.

- **Statuses (migration 0026):** two application statuses beyond the base lifecycle —
  `waitlisted` (queued on a permit type) and `offered` (a spot opened; accept/decline window).
  Transitions: `submitted`/`under_review` → `waitlisted`; `waitlisted` →
  `offered`/`under_review`/`rejected`/`withdrawn`; `offered` → `granted` (non-mooring accept) /
  `approved` (mooring accept) / `waitlisted` (decline-stay) / `withdrawn` (decline-leave). 0026
  also adds `permit_applications.waitlisted_at timestamptz` (FIFO ordering, indexed by
  `(permit_type_id, waitlisted_at)`); `moorings.status='assigned'` is a separate enum, untouched.
- **Per-type policy (migration 0028):** the catalog carries two independent axes plus an
  auto-offer flag and a waitlist fee, all `NOT NULL` with defaults, all threaded through
  `ListPermitTypes`/`CreatePermitType`/`UpdatePermitType` (Create plain values, Update `sqlc.narg`
  COALESCE partials), the `PermitType` DTO + `CreateInput`/`UpdateInput`, and the `PermitType` +
  `PermitTypeInput` OpenAPI schemas (output always-present; input optional with server defaults):
  - **`capacity_mode`** (`unlimited|fixed|inventory`) + **`capacity`** (int ≥ 0): how many can be
    sold. `unlimited` → never full; `fixed` → at most `capacity` active permits; `inventory` →
    one per active unit under the type's linked inventory nodes (requires
    `spatial_mode='inventory'`; see "Inventory"). **"Sold" = active permits only** (matches
    `UnitHasActivePermit`).
  - **`waitlist_mode`** (`none|always|when_full`): the waitlist policy. `none` → no waitlist
    (full ⇒ sold out); `always` → every new application queues; `when_full` → queue only once at
    capacity. (This replaced the old `waitlist_open` boolean: `always` is the old "open"
    behavior.)
  - **`waitlist_auto_offer`** (bool): when a slot/spot frees (e.g. a revoke), automatically offer
    it to the next in line.
  - **`waitlist_fee_cents`** (migration 0027): fee charged when an application auto-joins the
    waitlist (0 = none; see "Configurable waitlist fee").
  - Create/update **validation** (400): `when_full` requires `capacity_mode ∈ {fixed,inventory}`;
    `inventory` requires `spatial_mode='inventory'`; `fixed` requires `capacity ≥ 1`; `waitlistFeeCents ≥ 0`.
- **Auto-waitlist routing (in `Submit`):** `Submit` resolves the type's
  `waitlist_mode`/`capacity_mode`/`capacity` (via `GetActivePermitType` / `GetMooringPermitTypeID`,
  both select the policy columns) and decides whether the NEW application sells or queues. Compute
  `full := permitTypeFull(...)` — `unlimited`→never; `fixed`→ active permits
  (`CountActivePermitsForType`) ≥ `capacity`; `inventory`→ taken units (`CountTakenUnitsForType`) ≥
  active units under the linked nodes (`CountUnitsForType`). Then by `waitlist_mode`: `always` → waitlist; `when_full` →
  waitlist iff `full`; `none` → if `full` return the **`ErrSoldOut`** sentinel (→ **409**, the same
  apply-handler arm as spot/mooring-unavailable), else sell normally. A waitlisted application is
  created at `status='waitlisted'` + `waitlisted_at=now()` with the INITIAL event written directly
  as `NULL → waitlisted` (not a `submitted→waitlisted` hop). Field + spatial validation STILL run
  (a waitlisted mooring app validates its requested point) and a **waitlisted inventory application is
  allowed a nil `inventoryUnitId`** (the type is full — the unit is assigned at grant); but a
  waitlisted `claim_existing` does **NOT** reserve the target mooring (`ClaimMooringIfAvailable` is
  skipped) — multiple boaters may waitlist the same spot; placement/reservation happens when a spot
  is offered. The applicant gets a waitlist-confirmation email (`sendWaitlisted`); admins are NOT
  notified. The HM **Waitlist** action (`OpenWaitlistForApplication`) sets the type's
  `waitlist_mode='always'`. A burst-apply race beyond capacity is an accepted, documented
  limitation (no reservation locking). Covered by `capacity_e2e_test.go` (none/fixed sold-out 409;
  when_full waitlists after grant; always always waitlists; unlimited/none never full; inventory
  units waitlist/sold-out).
- **Offer cycle (`internal/applications/waitlist.go`, `queries/waitlist.sql`):**
  FIFO position + the HM offer → applicant accept/decline → auto-advance loop. All methods run in
  one `WithTenantTx`, each transition writes an event.
  - **Position** is by `waitlisted_at` (status ∈ {waitlisted, offered} = "in line"). `WaitlistPosition`
    returns 1-based `pos` + `sz`; the `Application`/`QueueApplication` DTOs carry
    `waitlistPosition`/`waitlistSize`, populated (via `waitlistInfo`) only for in-line statuses, null
    otherwise (wired into `ListMine`/`Queue`/`Get`).
  - **HM actions** (`auth.RequireAdmin`): `POST /admin/applications/{id}/waitlist` (`Waitlist`:
    submitted|under_review → waitlisted, restamps `waitlisted_at=now()`, sets the type's
    `waitlist_mode='always'`; NO retroactive sweep),
    `POST /admin/applications/{id}/offer` (`Offer`:
    waitlisted → offered, emails the applicant), `POST /admin/permit-types/{id}/offer-next`
    (`OfferNext`: offers the top **waitlisted** app via `NextWaitlisted` …`FOR UPDATE SKIP LOCKED`;
    no-op if empty), `GET /admin/waitlist?permitTypeId=…` (`ListWaitlist` → ordered `WaitlistEntry`s).
  - **Applicant actions** (`RequireTenant`+`RequireAuth`, `requireOwner`→403): `POST
    /applications/{id}/accept-offer` (`AcceptOffer`: mooring type → `approved` so the HM finalizes
    placement+permit in the workspace, else → `granted` which mints the permit) and `POST
    /applications/{id}/decline-offer {stay}` (`DeclineOffer`: `stay:true` → back to `waitlisted` via a
    **status-only** `SetApplicationStatus` that does NOT touch `waitlisted_at`, so FIFO position is
    preserved; `stay:false` → `withdrawn`). These are **distinct** from the counter-proposal
    `/accept`+`/decline` routes.
  - **Auto-advance:** any decline (stay or leave) offers the next-in-line in the SAME tx — selected
    **before** the declining app is flipped (so a decline-to-stay can't re-offer itself), with a
    **system** actor (`actor_user_id` NULL, `actor_kind='system'`; the offer event is written by
    `offerTx`, not the `transition` helper which requires a real admin id).
  - **Mooring-release gating:** `reservedMooring(status, kind)` gates `ReleaseMooring` in
    `Withdraw`/`transition`(reject) — a `claim_existing` leaving from **waitlisted/offered** never
    reserved the target (the waitlist path defers the reservation), so it must NOT release (that
    would free a different app's legit reservation). Only non-waitlist-flow claim_existing apps release.
- **Configurable waitlist fee (`internal/permits`):** the catalog
  carries `waitlistFeeCents` on the `PermitType` DTO + `PermitTypeInput` (threaded through
  `Create`/`Update` exactly like `priceCents` — Create takes an int, Update a `*int` COALESCE
  partial-update; `ListPermitTypes`/`CreatePermitType`/`UpdatePermitType` all carry it). Create/
  update validate `waitlistFeeCents >= 0` (negative → 400). This is the HM-facing way to set
  `permit_types.waitlist_fee_cents` (migration 0027) that the auto-waitlist `waitlist_fee`
  charge reads via `GetPermitTypeWaitlistFee` — the builder field drives the charge. **Web:**
  the permit-type builder (`pages/AdminPermitTypes.tsx`) has a **Waitlist fee (USD)** input
  (dollars↔cents, mirrors Price) that round-trips via create/update.
- **Status emails (Slice 2):** `sendStatus` (`internal/applications/email.go`) emails the applicant
  on `waitlisted` (HM waitlist action) and `offered` (offer/auto-advance) — best-effort, branded
  per-municipality, like the other status arms. *(Forward note: the recurring **waitlist-maintenance
  fee is Slice 3** — still out of scope / future work.)*
- **Counter-proposal (Slice 4a):** the HM can **propose** a different location (→ `proposed`,
  storing `proposed_point` + `proposed_permit_number`, migration 0022); the applicant
  **accepts** (→ `granted` at the proposed point, snapshotting vessel/holder/permit) or
  **declines** (→ back to `under_review`). Endpoints: admin `POST …/propose {point,permitNumber?}`;
  applicant `POST /applications/{id}/{accept|decline}` (own application; `ErrNotOwner`→403).
  Grant's snapshot + permit-creation logic is shared (accept reuses it). Applicant sees the proposal on
  `/applications` (`proposedPoint` on the DTO) with Accept/Decline.
- **Atomic submit:** `Service.Submit` runs resolve/create-applicant + placement
  validation (reusing the `spatial` `ValidateMooringPoint` query) + insert + the
  conditional `available→applied_for` flip — all in ONE `WithTenantTx`, so
  double-claims are guarded (a racing second `claim_existing` → 409). The flip is gated on
  the non-waitlisted path (see "Auto-waitlist routing" above).
- **Generic permit submit (B1):** `Submit` works for ANY permit type, not just moorings.
  The request may carry `permitTypeId` + `fieldValues` (custom-field values keyed by the
  field's UUID) + `inventoryUnitId` (was `permitSpotId` until 0079). **Back-compat:** no `permitTypeId` → the tenant's built-in
  Mooring type (the existing map "Get a mooring" flow is unchanged and sends none). The
  resolved type's `spatial_mode` drives spatial handling: `mooring` → the existing
  point/claim_existing `kind` switch (+ the mooring-only phone/vessel intake
  requirement, gated on this mode); `inventory` → a required `inventoryUnitId` that the type
  must sell (`UnitSoldByType`: an active unit with no retired ancestor, under a linked node;
  else `ErrUnitNotSold`, 400 `field: inventoryUnitId`) and that has no active permit
  (`UnitHasActivePermit`) else `ErrSpotUnavailable` (409 "That spot was just taken. Choose
  another.", `field: inventoryUnitId`);
  `none`/`area` → no spatial selection stored. **Field values** are validated by the pure
  `ValidateFieldValues(defs, values)` (`internal/applications/fields.go`: required present,
  select∈options, numeric/date/boolean typing — invalid → 400) and stored on
  `permit_applications.field_values` (jsonb). Sentinels: `ErrInvalidPermitType` (400),
  `ErrUnitNotSold` (400), `ErrSpotUnavailable` (409). Apply and grant 400s are an
  `ErrorResponse` with the service's detail in words (`badRequestDetail`).
- **Grant creates a permit instance (B2):** granting an application (`POST
  /admin/applications/{id}/grant`, renamed from `…/assign`) inserts one `permits` row inside
  the same grant `WithTenantTx` (atomic with the status flip + side-effects). `transition`
  loads the type's `spatial_mode` + `billing_period` (`GetPermitTypeGrantInfo`) and branches:
  `mooring` → the existing create/assign mooring logic runs unchanged, capturing the new
  mooring id; `inventory` → re-checks `UnitSoldByType` (the unit may be retired or unlinked
  since submit → `ErrUnitNotSold` 400) and the **authoritative double-grant guard**
  `UnitHasActivePermit` *inside the tx* (two pending apps for one unit: first grant wins, second
  → `ErrSpotUnavailable` 409). The partial unique index `permits_active_unit_key` is the
  backstop: `mapCreatePermitErr` maps its violation to `ErrSpotUnavailable` too; `none`/`area` → permit only. `permits.go`'s `grantPermit` then writes the row: holder =
  applicant, `permit_type_id`, `application_id`, snapshotted `field_values`, status `active`,
  `period_start = today`, `period_end = addPeriod(today, billing_period)` (one_time → NULL;
  daily/weekly/monthly +1d/7d/1mo; seasonal +6mo; annual +1yr — pure `time.AddDate`), and the
  `mooring_id` (mooring) or `inventory_unit_id` (inventory) target. Covered by `TestPermitApplyE2E`
  (none-grant creates an active permit; two apps for one unit → first 204, second 409). The handler
  maps `ErrSpotUnavailable` → 409 (same as illegal transition).
- **Granted-permit reads (B3):** boaters list their permits at authed `GET /permits/mine`
  (holder-scoped: RLS to the tenant + `holder_user_id = me`), the HM lists the tenant's
  permits at admin `GET /admin/permits`. Both return `[Permit]` (`permitTypeName`, status,
  `permitNumber`, `periodStart`/`periodEnd` as `YYYY-MM-DD` or null, `fieldValues` object,
  nullable `spotLabel`/`mooringId`) via `ListPermitsByHolder`/`ListPermitsForTenant` (JOIN
  permit_types; `spotLabel` = the unit's path label, "Town Beach › Rack 3 › Slot 7"). Service: `Service.ListMyPermits`/`ListTenantPermits`
  in `applications/permits_read.go`. The **admin** read (`ListPermitsForTenant` only — it
  `LEFT JOIN users`) additionally carries the holder's identity + the source application:
  optional `holderUserId`/`holderEmail`/`holderName` (nullable) + nullable `applicationId` on
  the `Permit` schema (ADDITIVE — `permitToAPI` populates them only when present, so the
  holder-scoped `/permits/mine` path omits them). Covered by `TestPermitApplyE2E` (holder A sees
  both grants active; user B sees none; admin sees the tenant's two **with holder/application
  ids**, `/permits/mine` omits them; non-admin → 403).
- **Boater permit detail read (`GET /permits/{id}`):** holder-scoped single-permit read
  (`RequireTenant`+`RequireAuth`) → a **`PermitDetail`** schema = the `Permit` fields **plus**
  the permit type's `priceCents` + `billingPeriod` and the source application's vessel snapshot
  (`vesselName`/`vesselType`/`vesselLoaFt`, nullable). Backed by `GetPermitForHolder`
  (`queries/granted_permits.sql`, `WHERE pm.id=$1 AND pm.holder_user_id=$2` + `JOIN permit_types`
  + the unit's path label + `LEFT JOIN permit_applications`) → `applications.Service.GetMyPermit`
  (`permits_read.go`, `WithTenantTx`; `pgx.ErrNoRows` → `ErrNotFound` → **404** when the id isn't
  the caller's). Handler `GetMyPermit` (`internal/api/application_handlers.go`, `permitDetailToAPI`).
  Powers the boater permit page. Covered by `TestPermitApplyE2E` (holder gets the detail incl.
  permit #, period, spot, type price/period; another user → 404; unknown id → 404; unauth → 401).
- **Permit show page (`web/src/record/PermitRecord.tsx`, `/permits/:key`, "Permit", `RequireAuth`):**
  the **one canonical, read-only** record page for a permit, reachable from anywhere a permit or
  permit number appears — it **replaced the boater-only `MyPermit.tsx`**. Served by **`GET
  /permits/view/{key}`** (`tenancy.RequireTenant`+`auth.RequireAuth`; handler `GetPermitView` +
  `applications.Service.GetPermitRecord` in `permit_view.go`, mapper `permitRecordToAPI`).
  **`:key` resolves a permit NUMBER first, then a UUID** (a permit id, a granted permit's source
  application id, or — if still ungranted — the in-progress application itself), so **the page
  spans the application→permit lifecycle as ONE record** (`phase` = `application` | `granted`;
  granted = immutable). **Authorization:** a tenant admin (`IsAdminHere`) sees ANY record in the
  tenant; otherwise the viewer must be the holder/applicant — unknown key OR unauthorized → **404
  (no leak)**. The `PermitView` DTO carries `phase`, `permitId`/`applicationId`, `reference`
  (application phase), permit number, status, conditional, period, **`location`** (`{kind:
  mooring|spot|none, label, point}`; a granted spot's `point` is on the unit's own shape, else on
  the nearest group above it with a shape, else ""), vessel snapshot, holder name + **email (holder/admin)**,
  **`approvedByName`** (best-effort — the admin actor on the grant event, `GetGrantApprover`),
  labeled `fieldValues`, the record's **`charges`** + **`balanceCents`** (composed via
  `billing.Service.ListForPermitRecord`, matched by permit id OR application id), and the
  **renewal state** (`renewable`/`renewableNow`/`renewalGraceDays`, granted phase) that drives the
  holder **Renew** button (`POST /permits/{id}/renew`). **Enrichments (built):** the DTO also carries
  **`appliedAt`** (the original application date/time — the 3 `GetPermitViewBy*` queries alias
  `a.created_at`, the application phase uses its own `created_at`), the permit type's
  **`priceCents`/`billingPeriod`** (the expected cost, shown as a permit-fee / estimated-cost line —
  granted JOINs `pt.price_cents`; the application phase loads it via `GetPermitTypeGrantInfo`), the
  **`insurance`** policy linked to the application's vessel (`PermitInsurance` — granted LEFT JOINs
  `vessels`→`insurance_policies`; the application phase loads it via the new `GetVesselInsurance`;
  rendered as an Insurance section with an **Expired** badge), and (application phase only)
  **`outstanding`** — the required-to-approve applicant-profile fields not yet satisfied (e.g. an
  insurance document), computed in `enrichApplicationView` over the profile schema/values. The page
  renders an amber **"Outstanding requirements"** section that the **holder** fixes **inline** (a
  shared `DynamicField` per item → `PUT /me/profile` → refetch); for an admin viewing someone else's
  application it's a **read-only** list (editing would touch the admin's own profile). The page shows
  a **read-only locator map** (`LocationMap`, a `HarborMap` thumb) for a granted permit with a
  location point — a mooring, or an inventory spot with a shape on its path (the jsdom
  carve-out; test `api/permit_spot_point_e2e_test.go`). Before 2026-10-24 a spot sent no point,
  so no inventory permit showed the map. **Apply hand-off:** a logged-in boater placing a mooring on the map (`ApplyPanel`)
  **redirects to `/permits/{applicationId}`** on submit (instead of an inline toast) — so they land on
  this page to verify info, see cost, and finish any `outstanding` requirements; anonymous applicants
  keep the email-confirmation flow (no session yet). The map step stays minimal (spot + vessel +
  only-still-missing required-to-submit profile fields); required-to-approve items (insurance, etc.)
  surface on this page. **Reachability:**
  `MyApplications`' "My permits" rows, the HM `AdminPermits` permit number, and the granted-status
  email CTA (`permitLink` → `/permits/{id}`) all point here; the legacy **`/account/permits/:id`
  redirects to `/permits/:id`** (a `RedirectPermit` route, keeps old email links working). The
  webui `routeTable` carries `/permits/:key` ("Permit"). The holder-scoped `GET /permits/{id}`
  (`PermitDetail`) is retained but unused by the page. The page also renders the **correspondence
  thread** (`RecordThread`) whenever the record has a linked application, so a message/
  request-info email CTA lands somewhere the applicant can read AND reply. The page also
  renders an **Activity** section: `PermitView.activity` is a read-only composition of
  `permit_application_events` (status + audit), `payments` (`succeeded`, `refunded`,
  `processing`, and failed bank payments with `ach_failed_at`), `payment_refunds` and
  `email_messages` **and the messages** (`application_messages`), **oldest first** — one
  conversation, rendered by `RecordHistory` (convention #20) — one plain sentence each
  (`applications.ListPermitActivity` → the pure `composeActivity` in `activity.go`; queries
  `ListPaymentsForPermitRecord`/`ListRefundsForPermitRecord`/`ListEmailMessagesForRecord`,
  matched by permit id OR application id like the charges; a failed bank payment also matches
  through its `checkout_invoice_id`, because a later payment takes its re-owed lines). Nothing
  is written. **"The applicant paid" vs "the harbormaster recorded" is decided by `channel`**
  (`online` vs `offline`), never by `method == "card"` — a bank payment is the applicant's.
  **Bank payments:** processing → "Paid $X by Bank •••• 6789 (clearing)"; cleared → "Paid $X
  by Bank •••• 6789"; returned → TWO lines: the original "Paid …" at its time, and "Bank
  payment of $X failed" (system, at `ach_failed_at`, detail "The fee is due again. The permit
  stays active."). `CardLabel` names `us_bank_account` "Bank" (web `cardLabel` mirrors it). **A card
  refund is recorded twice and must show once:** the payment row's `status='refunded'` is
  the authority, so a `succeeded` `payment_refunds` row on an already-refunded payment is
  skipped; an in-flight row reads "in progress", a succeeded component on a not-yet-refunded
  payment is a partial (timed by `created_at`, because a re-delivered webhook bumps
  `updated_at`), failed/canceled rows are omitted, and several partials that add up to a
  full refund fold into one "Refunded" line. Actors are `applicant | harbormaster | system`
  (the events table says `admin`; a resident reads "harbormaster"). **What only an admin
  sees:** the handler passes `IsAdminHere()` as `forAdmin`. That flag adds email delivery
  telemetry ("Delivered · Opened ×2 · Link clicked"). It also adds the harbormaster's
  free-text notes on status transitions, and a harbormaster name that is only an email
  address. Gate on the ACTION, not the actor. The audit actions (revoke, renew, assign
  number) write their notes in code, and those notes belong to the holder. But a renewal is
  stamped with the applicant actor, and an assigned number with the admin actor. The web
  (`PermitRecord`) renders the sentences as an `<ol aria-labelledby>` list with a dot per kind;
  `actorLabel` says "You" for the holder's own actions, and the page has ONE
  `viewerIsHolder` check (`me.email === view.holderEmail`, which the server sends to every
  viewer it lets in). Test:
  `record/PermitRecord.personal.test.tsx` (MSW + RTL — granted/application phases, owner-email gating, pending
  number, Renew, the correspondence thread + reply box, the activity list, 404).
- **Admin console — one tabbed hub for the permit lifecycle (`web/src/pages/AdminConsole.tsx`,
  `/admin/permits`, "Permits & applications", `RequireAdmin`).** The former separate
  `/admin/applications` (review queue) and `/admin/permits` (registry) pages were **merged into one
  console** with four tabs (URL `?tab=`, default `queue`): **Queue** (applications awaiting a
  decision — the QueueRow list + Approve/Waitlist/Reject) · **Permits** (the registry, see below) ·
  **Waitlists** (per-type offer-to-next) · **Payments** (the charges ledger). Tab badges: Queue =
  apps awaiting review, Permits = permits pending a number (`/admin/permits/pending-count`). The
  **admin side menu has ONE nav entry** "Review Applications" → `/admin/permits?tab=queue`
  (open-count badge) — the old separate "Review applications"/"Payments"/"Permits" links are gone.
  **Legacy `/admin/applications` redirects** to `/admin/permits?tab=queue` (preserves the
  `notifyAdmins` email link + bookmarks; `PermitRecord` back/after-action nav points at the
  console too). The queue tab + the registry/waitlists/payments are the same code as before, just
  composed as tabs (the duplicate "Granted permits" list that used to live on the queue page was
  removed — it's the Permits tab now). **One record, one card, one page.** An application is a permit that is not
  approved yet: the same record changes state, gets a permit number when approved, and carries
  its payments. The console loads `GET /admin/applications` + `GET /admin/permits` once and
  builds one **`HMRecord`** per record (`web/src/lib/records.ts`, `buildRecords`, pure +
  unit-tested; a permit with no source application — a pre-0025 backfill — becomes its own
  record). Both tabs render the shared **`RecordCard`** (`web/src/ui/RecordCard.tsx`): who, type,
  reference, permit number, period, spot, a status badge (the permit's status once granted,
  else the application's), "Pending #", "Conditional", a **payment badge** (`PaymentBadge`: Not
  billed / $X due / Paid / Refunded / Cancelled) and a **"Next:"** line (brand color when the
  harbormaster must act). **The whole card is one link** (a stretched `absolute inset-0`
  `<Link>` whose `aria-label` names the type, number or reference, and person) to the record's
  **admin** URL **`/admin/permits/{permit number, else application id}`** (always the admin record
  page, even for the admin's own permit — see the record page below); `RecordActions` (Approve with an
  inline permit number, Waitlist, Reject, Assign #, Revoke) sit above it (`relative z-10`).
  **The Queue tab is three columns by who acts next** (`web/src/lib/queueLane.ts`, pure +
  unit-tested): **Needs your action** (submitted/under_review/approved → "Decide…", an ACTIVE
  permit whose bank payment failed → "Payment failed: follow up or cancel" [checked FIRST, before
  the number and payment cases], and an ACTIVE permit with no number → "Assign a permit
  number"), **Payment required** (an issued
  permit with money owed → "Payment required: $X due ($Y paid)" — a permit CAN be issued before
  it is paid; it stays valid and sits here), and **Waiting on others** (awaiting_applicant,
  proposed, offered, waitlisted). A finished record leaves the queue. The Queue badge counts
  only the first column. **Each card states the money at a glance** (`FeeLine` in
  `RecordCard`): "Fee $720.00 · $200.00 paid · $520.00 due", or "Estimated fee $720.00" before
  billing. `QueueApplication.feeCents` is the billed fee (owed + paid lines, card fees
  excluded) or, before billing, the estimate from `billing.PermitFeeCents` over the type's
  pricing and the vessel (`feeEstimated`); `paidCents` is what is paid toward it.
  `QueueApplication` carries `permitNumber`/`permitStatus` (null before a grant) plus
  `paymentState` + `balanceCents`, computed by `ListApplicationsForQueue` (LATERAL joins to the
  latest permit and the record's charges, matched by application id OR permit id) through
  `billing.StatusForLines` — the same precedence as the permit page, so a refunded permit is
  never "Paid". **`QueueApplication.paymentFailed`** is true when the record has an OWED line
  whose `payment_id` names a payment with `ach_failed_at` (a returned bank debit keeps that
  link); a later payment overwrites `payment_id`, which clears it. `HMRecord.paymentFailed`
  carries it, and the registry has a **"Payment failed"** facet. Test: `AdminConsole.test.tsx` (queue actions, the card link, the two columns
  with payment badges and the badge count, tab switch to the registry).
- **The Permits tab lists EVERY record, of any status (`RecordsRegistry`, `web/src/pages/AdminPermits.tsx`).**
  Applications in review, waitlisted, rejected and withdrawn ones sit beside active, expired and
  revoked permits, as the same `RecordCard`. Client-side filters keep it readable: a search box
  (permit number, application reference, person, email, type), a **status facet**
  (`RECORD_FILTERS` in `lib/records.ts`: All / In review / Waitlisted / Active / Pending # /
  Balance due / Conditional / Expired / Revoked / Rejected / Withdrawn), **Year** (the permit's
  period, else the reference year) and **Type**. Test: `AdminPermits.test.tsx` (every status,
  the card links, each facet, search, year, revoke, assign #).
- **The harbormaster's record page (`record/PermitRecord.tsx`).** One page for a record at every
  stage, reached at `/admin/applications/:id` AND at **`/admin/permits/:key`**, where
  `PermitRecord` resolves the key (permit number, else a UUID) through the same holder-or-admin
  scoped read (`RequireAdmin`, `<PermitRecord asAdmin />`): it always
  renders `PermitRecord` for the record's application, the admin's own record included.
  `/permits/:key` is the personal URL: the holder's own page (an admin holder included, who also
  gets an "Open the admin view of this record →" link); an admin who is not the holder gets a
  notice with a link to the admin URL, never the admin data (convention #20). The admin console
  links to the admin URL; My permits to the personal one. Anyone else gets 404. The page adds
  **`RecordPermitPanel`** ("Permit & payments"): the permit number (or an inline **Assign #**),
  status, period, **Revoke permit**, the payment badge, and every invoice as the shared
  **`InvoiceRow`** (`invoice/InvoiceRow.tsx`, with `InvoiceAdminActions`: record a payment, void, resend, refund). Before
  approval it says the record is not a permit yet and shows the estimated fee. The old
  History card is now **`RecordHistory`** (`web/src/record/RecordHistory.tsx`, the same section
  the boater reads), which carries the admin-only detail. Approve and Reject stay on the
  record and reload it (they used to jump back to the queue). The record is read with the same
  `GET /permits/view/{key}` the boater's page uses.
- **Revoke + grant auto-assign (`internal/applications/revoke.go`):**
  the HM revokes an active permit to free its slot/spot via admin `POST /admin/permits/{id}/revoke`
  (`auth.RequireAdmin`, **200 + `RevokeResult {refundedCount, refundedCents}`**; unknown → 404,
  non-active → 409 `ErrorResponse`, non-admin → 403). **Revoke with or without refund:** the
  body `{refund: true}` also refunds, in full, every succeeded payment that paid for the permit
  (`ListRefundablePaymentsForPermit`). The handler checks them first
  (`finance.PaymentsForPermitRefund`: a card payment needs a configured provider → 503, a card
  payment with a partial dashboard refund → 409), so a refusal changes nothing. It then revokes,
  THEN refunds each payment. Revoking first keeps the fee refunded, because the ledger re-owes a
  fee only for a permit that is still active. If a refund fails after the revoke, it answers 409
  "The permit is revoked, but N of M refunds failed" and the refund can be retried from the
  invoice. Without `refund` the payments stand. **`POST /admin/permits/{id}/refund
  {cancelPermit}`** is the same sequence from the money's side: it refunds every payment on the
  permit (409 when nothing paid is standing) and, with `cancelPermit`, revokes first. Both
  endpoints run ONE handler helper, `revokeOrRefundPermit`. **The web offers Refund and Revoke
  side by side through ONE control, `PermitActions` (`web/src/ui/PermitActions.tsx`)**, on the
  record card and the record page. Both open the shared **`ActionMenu`**
  (`web/src/ui/ActionMenu.tsx`), which the invoice's per-payment `RefundMenu` also uses, so
  every consequential money-and-permit choice looks and behaves the same. Refund: "Refund only"
  (the permit stays active and goes back to unpaid) / "Refund and cancel the permit". Revoke:
  "Revoke and refund" (only when something paid is standing) / "Revoke without refund". **The
  menu opens IN the page flow** (`basis-full` in the card's wrapping action row) and pushes the
  card taller. It is never a floating popover: the first version was, and a neighboring card's
  `relative z-10` action row drew over it. `Service.RevokePermit`
  runs in one `WithTenantTx`: `GetPermitForRevoke` (404 if absent) → guard `status='active'` (else
  `ErrIllegalTransition`/409) → `RevokePermit` (`status='active'`-guarded flip to `revoked`, freeing
  the slot so `CountActivePermitsForType`/`UnitHasActivePermit` drop) → **void any still-owed
  charges on the permit** (`VoidOwedChargesForPermit` — a revoked permit carries no outstanding
  balance; already-paid charges stand, refunds out of scope) → write an audit
  `permit_revoked` event. If the type's
  `waitlist_auto_offer` is true (`GetPermitTypeWaitlistAutoOffer`), the freed slot is **auto-offered**
  to the top waitlisted applicant in the SAME tx (`NextWaitlisted` + `offerTx`, system actor; no-op on
  an empty waitlist); false → the HM offers manually. **Grant auto-assigns a unit:** a waitlisted
  `spatial_mode='inventory'` application carries no chosen unit (none was free at submit), so granting it
  (the `transition` `inventory` branch) calls `NextAvailableUnit(permitTypeID)` (tree order: the positions of the
  ancestors along the path, root first, then the root name, then `created_at` — so every slot of
  Rack 1 comes before Rack 2; active, not taken, under the linked nodes) — found → that unit is used; none →
  `ErrInvalidPlacement` (422). `grantPermit` takes a `spotID *uuid.UUID` param (defaults to the
  app's own `inventory_unit_id`; the auto-assigned unit overrides it) so the chosen unit reaches
  `CreatePermit`. Apps that picked a unit at submit are unchanged. Covered by
  `TestRevokePermitE2E` (revoke frees a fixed-1 slot; auto_offer true→offered / false→waitlisted;
  grant of a waitlisted inventory app auto-assigns the freed unit; re-revoke 409, unknown 404, non-admin 403;
  revoking a priced permit voids its owed charge).
- **Permit expiration engine (slice 3a, `internal/applications/expiration.go`):** a **daily sweep**
  expires lapsed permits, drives mooring statuses through grace→expired, and hands a freed mooring to
  the next waitlisted applicant. **Migration 0042** widens the moorings `status` CHECK with four new
  statuses — **`expired_reserved`** (permit in its renewal grace window; mooring still reserved),
  **`expired`** (permit fully lapsed, no taker; hidden from the public map), and **`removed`/`derelict`**
  (set by HM buttons in slice 3b, not the sweep) — and adds **`permit_applications.offered_mooring_id`**
  (`uuid REFERENCES moorings(id) ON DELETE SET NULL`): the exact freed mooring handed to a waitlisted
  applicant. (Down: rewrite new-status moorings → `inactive` before narrowing the CHECK, mirroring 0026/0037.)
  - **`ProcessExpirations(ctx, tenantID, today)`** runs in ONE `WithTenantTx` (RLS), **idempotent**, and
    is pure-`today`-driven (injectable for tests). `ListExpiringPermits` = active permits with a non-null
    `period_end` joined to their type's `renewable`/`renewal_grace_days`/`spatial_mode` (+ `mooring_id`/
    `inventory_unit_id`/`permit_type_id`). For each: `graceEnd = period_end + (renewable ? grace_days : 0)`.
    **today ≤ period_end** (still valid / just renewed) → an `expired_reserved` mooring goes back to
    **`assigned`** (`SetMooringStatus`; via `GetMooringStatus` guard, idempotent). **period_end < today ≤
    graceEnd** (in grace) → an `assigned` mooring → **`expired_reserved`**; the permit stays `active`.
    **today > graceEnd** (lapsed) → **`ExpirePermit`** (`status='active'`-guarded flip to `expired`), then
    free the spot: a **mooring** permit → `offerFreedMooring` (offered → mooring `applied_for`; no taker →
    mooring **`expired`**); an **inventory** permit → `offerTopWaitlisted` (the unit auto-assigns at grant); a
    **none/area** permit → `offerTopWaitlisted`. Returns the processed count.
  - **`SweepAllTenants(ctx, today)`** lists tenants via the non-RLS `store.Queries().ListTenants` and runs
    `ProcessExpirations` per tenant (best-effort: log + continue on error). A **daily ticker** in
    `cmd/server/main.go` (a goroutine: run once on startup, then a 24h `time.Ticker`; non-blocking;
    errors logged) drives it. The ticker is untested-by-design (the tested logic lives in the service).
  - **Manual run:** `POST /admin/permits/run-expiration-sweep` (`auth.RequireAdmin`) → `{processed}` runs
    `ProcessExpirations` for the current tenant (`time.Now().UTC()`); non-admin → 403.
  - **Exact-spot hand-off (`offerFreedMooring` in `waitlist.go`):** offers the EXACT freed mooring to the
    next `NextWaitlisted` applicant — stamps `offered_mooring_id` + flips to `offered` (`OfferFreedMooring`),
    sets the mooring `applied_for`, writes a **system** offer event (`actor_kind='system'`), emails the
    applicant; empty waitlist → no-op. **`AcceptOffer`** branches: when the offered app has
    `offered_mooring_id` (an exact-spot offer) it grants **directly at that mooring** (`acceptFreedMooringOffer`):
    `AssignExistingMooring` (→ `assigned`, owner = applicant, **empty `permit_number` ⇒ pending**), mint the
    permit with `mooring_id = offered_mooring_id` + empty number + the conditional-profile gate, point the
    app at the inherited mooring, `ClearOfferedMooring`, status → `granted`, and `notifyAdminsPermitNeedsNumber`
    so the HM assigns the new number. The non-exact-spot mooring accept (→ `approved`) and non-mooring accept
    (→ `granted`) paths are unchanged. **`DeclineOffer`** with an `offered_mooring_id` **re-offers that same
    freed mooring** to the next in line (`offerFreedMooring`); no taker → mooring `expired`; the declining
    app's pointer is cleared (`stay` → waitlisted preserving FIFO, `leave` → withdrawn).
  - **Public-map hiding:** the public `GET /map` mooring read switched from `ListMoorings` to
    **`ListPublicMoorings`** (excludes `expired`/`removed`/`derelict`; keeps
    `available`/`applied_for`/`assigned`/`inactive`/`expired_reserved`). The **admin harbor editor**
    (`/admin/moorings`) still reads ALL via `ListMoorings`. (Slice 3b adds an admin "show expired" toggle +
    the expired/removed/derelict map colors + the remove/derelict buttons — the **map UI is the NEXT slice**.)
  - **Tests:** migration 0042 up/down reversibility (`internal/db/migrate_expiration_test.go`); the sweep
    e2e (`internal/api/expiration_sweep_e2e_test.go`, injected `today`): grace→`expired_reserved`+renew→
    `assigned`; lapsed-no-waitlist→permit `expired`+mooring `expired` (hidden from public `/map`); lapsed+
    waitlist→exact-spot `offered` (mooring `applied_for`)→accept grants at it with a pending number→decline-
    stay re-offers the same mooring to the next; idempotent re-runs; non-mooring lapsed+waitlist→
    `offerTopWaitlisted`; plus the manual endpoint (200 + processed count + actually expires; non-admin 403).
- **Pending the HM's permit number (`internal/applications/assign_number.go`):** the HM assigns a permit
  number at grant, but **boater-driven grants** — a boater accepting a waitlist **offer** (non-mooring →
  granted directly) or a counter-proposal the HM left without a number — happen with the HM absent, so they
  grant with an **empty `permit_number`**. An **empty `permit_number` on an active permit = "pending a
  number"** (DISTINCT from `permits.conditional`, the profile flag — no new column). When `transition`'s
  grant arm resolves `permit == ""` AND `actorKind != "admin"` (the HM-grant requirement stays
  `actorKind=="admin"` only), it flags `needsNumber` and, **post-commit** (best-effort, like the other
  emails), calls `notifyAdminsPermitNeedsNumber(ctx, tenantID, holderName, typeName)`
  (`internal/applications/email.go`, mirrors `notifyAdminsReplied` — emails the municipality's active
  admins, no button). The permit stays `active` and counts toward capacity. The HM finalizes via admin
  `POST /admin/permits/{id}/assign-number {permitNumber}` (`auth.RequireAdmin`, 204; empty → 400; already
  numbered / unknown → 409 — the guarded update fills only an empty number). `Service.AssignPermitNumber`
  (one `WithTenantTx`): `AssignPermitNumber` (`UPDATE permits SET permit_number=$2 WHERE id=$1 AND
  permit_number='' RETURNING mooring_id, application_id`; 0 rows → `ErrIllegalTransition`/409); when the
  permit targets a mooring, **mirrors the number onto the mooring's `permit_number` + map `label`**
  (`SetMooringPermitNumber` — the permit number IS the mooring's name); audits `permit_number_assigned`
  on the source application (convention #11). The **`GET /admin/permits/pending-count`** endpoint
  (`auth.RequireAdmin`, `{count}`, mirrors `open-count`; `CountPendingPermitNumber` =
  `status='active' AND permit_number=''`) feeds the **Permits** nav-link badge. Covered by
  `TestPendingPermitNumberE2E` (boater offer-accept on a none-mode type → numberless active permit;
  pending-count ≥1; assign → 204 + number set + count drops; empty → 400; already-numbered → 409;
  non-admin → 403) + `TestAssignPermitNumberMooringE2E` (numberless mooring grant via a numberless
  proposal → assign also sets the mooring `permit_number`+`label`).
  **Web:** `AdminPermits.tsx` renders a **"Pending #"** amber badge + an inline **Assign #** input/button
  (`POST …/assign-number` → refetch) for a numberless active permit; `Harbor.tsx`'s Permits nav link gets
  a pending-count badge (the `badge` field generalized to `"open" | "pendingPermits"` so both nav badges
  coexist); `MyApplications.tsx`'s granted-permit row shows **"Permit # pending"** (muted) until the HM
  assigns it (auto-appears on refetch). The webui `routeMeta` is unaffected (no new pages).
- **Generalized application DTOs (B3):** `Application` + `QueueApplication` now also carry
  `permitTypeName` + `fieldValues` (the `ListMyApplications`/`ListApplicationsForQueue`/
  `GetApplicationForAdmin` queries JOIN `permit_types` for the name; `field_values` jsonb →
  JSON object), so the unified UI can render any permit type's submitted answers.
- **Submit confirmation goes to every applicant:** anonymous, auto-joined, and a logged-in
  member alike get the "application received" email (asserted in `permit_activity_e2e_test.go`).
- **Seamless apply:** anonymous applicants supply an email → unclaimed account
  (`GetUserByEmail`/`CreateUserAccount`); the confirmation email points them at
  `/reset` to claim. Authenticated tenant users skip the email step.
- **Mooring-status interplay:** BOTH mooring kinds reserve a mooring at submit (non-waitlist
  path) so the pending spot is **visible to everyone on the map** (amber `applied_for` + swing
  circle) and the placement validator blocks conflicting nearby applications (the `too_close`
  term considers ALL moorings regardless of status). `claim_existing` submit flips the target to
  `applied_for`; **`point` submit CREATES a placeholder `applied_for` mooring** at the requested
  point (`CreateAppliedForMooring`, sized from the vessel LOA, auto-labeled), linked via
  `mooring_id`. **grant**: `point` flips that same mooring to `assigned` **in place** (moving its
  geom to the HM's final point — `AssignPointMooring`; no second row) when one was reserved, else
  (a waitlisted point app reserved nothing) creates one (`CreateAssignedMooring`); `claim_existing`
  assigns the target (owner = applicant). **reject/withdraw**: a `point` placeholder is **deleted**
  (`DeleteAppliedForMooring`, guarded `status='applied_for'`) so the spot frees; a `claim_existing`
  target is **released** to `available` (`ReleaseMooring`). Helpers: `reservedMooring` (claim_existing)
  + `pointReserved` (point), both false for waitlisted/offered. **Self-exclusion:** `ValidateMooringPoint`
  takes a nullable `exclude_mooring_id` (the app's own placeholder) so grant/propose re-validation of a
  point doesn't report `too_close` against itself; all other callers pass NULL (no exclusion).
- **Permit number = the mooring's name (built):** the HM **must** assign a `permitNumber` at grant for
  EVERY type incl. moorings — the workspace shows a **required** permit-number input for all types and
  the queue's quick-**Approve** reveals an inline permit-number input → Grant. Server-enforced: the
  grant arm rejects an empty number with **`ErrPermitNumberRequired` → 400**, but ONLY on the HM grant
  (`actorKind=="admin"`) — boater-driven grants (accepting a counter-proposal / waitlist offer) carry
  the number the HM set earlier (`proposed_permit_number`) or none and are NOT blocked. For moorings the
  grant sets the mooring's **`label` = the permit number** (so it's the mooring's name on the map marker
  — `AssignPointMooring`/`AssignExistingMooring` `label = CASE WHEN $3<>'' THEN $3 ELSE label END`;
  `CreateAssignedMooring` uses the permit number as the label, falling back to "Mooring N"). The
  applied-for placeholder keeps its "Mooring N" label until grant. **Permit numbers are unique per
  tenant** — **migration 0058** adds a **partial unique index** `permits_tenant_number_key` on
  `(tenant_id, permit_number) WHERE permit_number <> ''` (pending/blank numbers exempt; the
  migration pre-checks for existing non-blank duplicates), so a permit number addresses exactly one
  permit (the `/permits/{number}` show-page key). A duplicate number at **grant** → **`ErrPermitNumberTaken`
  → 409** (`grantPermit` maps the unique violation via `pgerr.IsUniqueViolation`); at **assign-number**
  a collision updates 0 rows → the existing `ErrIllegalTransition` → 409.
- **Approval workspace (Slice 2):** **grant** accepts an optional moved `point` (the HM's
  final location, re-validated → 422) + a `permitNumber`; the mooring snapshots the
  applicant's vessel (name/type/LOA), holder name, and permit number (moorings columns,
  migration **0021**).
- **Consolidated HM application view (built):** `GET /admin/applications/{id}` returns a rich
  **`AdminApplicationDetail`** (NOT the queue's `QueueApplication`) — assembled by
  `applications.Service.GetDetail` in one `WithTenantTx`: the application + the **applicant
  account** (`userId, displayName, email, phone, accountStatus, emailVerified, createdAt`) + the
  **full linked vessel** (via `permit_applications.vessel_id`, read holder-agnostically by
  `GetVesselForAdmin` — `GetVesselForUser` minus the `user_id` filter; tenant RLS is the boundary)
  **incl. its insurance policy** + the frozen `vesselSnapshot` + the **event/audit history**
  (`ListApplicationEvents`, the `permit_application_events` timeline finally surfaced) + the
  **message thread**. The web **`/admin/applications/:id`** page (`record/PermitRecord.tsx`,
  default export `PermitRecord`) is now **one consolidated page for ALL permit types** (the
  mooring map is a panel shown only for mooring kinds; non-mooring apps grant on this page — the
  queue's inline-grant was removed). Sections: header (type · `StatusBadge` · submitted date),
  status/type-aware action bar, applicant (+ a **View user →** link to `/admin/users/{userId}`),
  full vessel + insurance (Expired badge), application + **labeled** custom answers (resolved via
  the permit-type fields map — never a raw UUID), placement (map), correspondence, history. The
  queue (the console Queue tab, `AdminConsole.tsx`) links every row to the detail page.
- **HM↔applicant message thread + request-info + `awaiting_applicant` status (built):**
  `application_messages` (tenant-scoped, RLS forced — migration **0037**: `author_role ∈
  {hm,applicant,system}`, `body`, FK `ON DELETE CASCADE`). The HM posts a plain message (`POST
  /admin/applications/{id}/messages`, emails the applicant) or **requests info** (`POST
  /admin/applications/{id}/request-info {body}` — one tx: posts the message + transitions to the
  new **`awaiting_applicant`** status + emails the applicant). The message + request-info emails
  **deep-link to the EXACT application** — `applicationLink(host, meta.ApplicationID)` →
  `/permits/{applicationID}` (the permit show page resolves the application UUID), NOT the
  `/applications` list, so the CTA lands on the record's correspondence thread. The applicant
  reads/replies **owner-scoped** (`GET`/`POST /applications/{id}/messages` — `requireOwner` → 403)
  via the shared **`web/src/record/RecordThread.tsx`** (the message thread + reply box,
  extracted from `MyApplications` and reused on the permit show page — convention #15); shown on
  `MyApplications.tsx` (with an amber "the harbormaster requested more information" highlight) **and
  on `PermitRecord`** whenever the record has a linked application; an
  applicant reply on an `awaiting_applicant` app **auto-bounces it to `under_review`** (recorded
  with `actor_kind='system'`, like the waitlist auto-advance). **EVERY applicant message emails the
  active admins** — a reply to a request-for-info uses `notifyAdminsReplied` ("replied … back under
  review"); a PROACTIVE message (any other status, no bounce) uses `notifyAdminsApplicantMessage`
  ("new message") — so the HM is never left unnotified (previously only the request-info reply
  emailed). Both go through the shared `emailActiveAdmins` helper (the de-duplicated
  list-active-admins → render → send path behind every `notifyAdmins*`). `awaiting_applicant`
  was added to the `statemachine.go` `allowed` map (submitted/under_review → awaiting_applicant;
  awaiting_applicant → under_review/approved/rejected/waitlisted/withdrawn) and to the
  `permit_applications_status_check` (0037 up widens it; **the down rewrites orphaned rows to
  under_review before narrowing** — mirrors 0026). It is **not** added to
  `CountOpenApplications` (it reads as "waiting on the boater," not needs-action). All mail is
  best-effort (a failure never rolls back the tx).
- **Email** (Postmark via `Mailer`) on submit/approve/reject/grant/propose; best-effort.
  The **granted** status email carries a **"View your permit" CTA** linking straight to the
  holder's permit page — `transition` captures the minted `grantedPermitID` and threads it +
  the tenant `host` into `sendStatus`, which builds `<origin>/permits/<id>` via the
  `permitLink(host, permitID)` helper (sibling of `resetLink`; the permit show page resolves the
  UUID). `host` is threaded through the
  transition methods (`Approve`/`Reject`/`StartReview`/`Accept`/`Decline`/`Assign`/`AcceptOffer`,
  via `adminAppTransition` passing `hostFrom(ctx)`); non-grant arms pass `host=""`/`uuid.Nil` so
  the button is omitted. Asserted by `transition_test.go` (`capMailer` captures the granted
  email's HTML + text both containing `/account/permits/`).
  Transactional copy **names the permit type** (e.g. "Your Kayak rack application…", "New
  Kayak rack application") rather than hardcoding "mooring" — `Submit` captures the type name
  (from `GetActivePermitType`/`GetMooringPermitTypeID`, both now select `name`) and the
  transition/propose flows read it off the loaded application (`permit_type_name`); empty →
  "permit" (`typeNameOr` in `applications/email.go`).
- **Boater Apply read (B4):** public `GET /apply/permit-types` (`tenancy.RequireTenant`,
  auth optional → 404 at the apex) lists **all active** permit types — including the built-in
  `mooring` type (the web Apply page renders that as "apply via the map") — each with its
  custom `fields` and, for `spatial_mode='inventory'` types, the **`inventory`** tree (the
  linked subtrees, active nodes only, with open/total counts; units carry `status open|taken`,
  traits and geom; never a holder — `inventory.LoadSnapshot` reads ONE `Snapshot` per request and
  `Snapshot.ForType` builds each type's tree from it). Served by `permits.ListApplyPermitTypes`
  (one `WithTenantTx`, per-row via the shared `assembleApplyPermitType` helper). Schema:
  `ApplyPermitType` (reuses `PermitField`; carries `slug` for deep-linking — see the by-slug
  reads in "Permit types"). A single active type is also fetchable at
  `GET /apply/permit-types/by-slug/{slug}`.
- **Availability on the Apply read (B2, capacity-waitlists):** each `ApplyPermitType` also
  carries **live availability** (read-only, computed under the same tenant tx): `waitlistMode`/
  `capacityMode` (passthrough), `available` (remaining count ≥ 0; **null = unlimited/unbounded**),
  `soldOut` (true iff at capacity — sold = active permits only), and `state` (`open | waitlist |
  closed`). `state` maps the waitlist policy to the boater action: `always` → always `waitlist`
  (everyone queues, matching capacity-aware Submit); `when_full` → `waitlist` when full else
  `open`; `none` → `closed` when full else `open` (`soldOut`/`available` are set from the
  capacity snapshot independent of policy). The admin catalog read (`GET /admin/permit-types` →
  `PermitType`) gains the matching HM-facing counts: `sold` (active permits for fixed/unlimited,
  taken units for inventory), `capacityTotal` (the "X of N" denominator — `capacity` for fixed,
  active units under the linked nodes for inventory, **null for unlimited**), and `waitlistCount` (applications in line —
  `waitlisted` or `offered`). Both reads use a shared `computeCapacity`/`availabilityState`
  helper in `internal/permits` (sold = active-permit semantics matching Submit's `permitTypeFull`)
  over `CountActivePermitsForType` + `Count{Units,TakenUnits}ForType` (0079) + a new `CountWaitlistedForType`
  count query (N small counts per type, acceptable for catalog sizes). No behavior change.
- **HM notifications (Slice 4b):** every new submission also emails the municipality's
  active admins (branded, links to the review queue); `GET /admin/applications/open-count`
  returns the count of open applications (submitted/under_review/proposed) for the in-app
  badge on the admin's "Review applications" link (`Harbor.tsx`).
- **Endpoints:** public `POST /applications` (`tenancy.RequireTenant`, auth optional),
  authed `GET /applications/mine` + `GET /permits/mine` + `GET /permits/{id}` (holder-scoped
  `PermitDetail`) + **`GET /permits/view/{key}`** (the read-only permit show record — by number
  or UUID, holder-or-admin scoped; see "Permit show page") + `POST /applications/{id}/withdraw` +
  `POST /applications/{id}/{accept-offer|decline-offer}` (waitlist offer responses, B2) +
  **`GET`/`POST /applications/{id}/messages`** (owner-scoped thread read/reply),
  admin `GET /admin/applications` + `GET /admin/applications/{id}` (the rich `AdminApplicationDetail`) +
  `GET /admin/permits` + `GET /admin/permits/pending-count` (active permits awaiting an HM number) +
  `POST /admin/permits/{id}/revoke` (frees a slot + optional auto-offer) +
  `POST /admin/permits/run-expiration-sweep` (manual expiration sweep → `{processed}`) +
  `POST /admin/permits/{id}/assign-number` (fills a numberless/pending permit + mirrors the mooring label) +
  `GET /admin/waitlist?permitTypeId=…` +
  `POST /admin/applications/{id}/{start-review|approve|reject|grant|waitlist|offer}` +
  **`POST /admin/applications/{id}/messages`** (plain HM message) + **`POST
  /admin/applications/{id}/request-info`** (`{body}` → `awaiting_applicant` + email) +
  `POST /admin/permit-types/{id}/offer-next` (B2) (grant body:
  `{point?, permitNumber?, note?}`; grant also creates the `permits` row — see "Grant creates
  a permit instance").
- **Web:** the map's **"Get a mooring"** activates apply mode — click inside a **green mooring
  field** to place a new mooring at a validated `point`, or click an existing mooring to
  `claim_existing` it (the old `claim_box` kind was collapsed into `point` in migration 0030;
  the contract no longer carries `claimBoxId`). **Swing-circle apply (built):** every harbor map
  renders **every existing mooring's faint swing circle** (a `mooring-circles` Turf-polygon layer
  beneath `moorings-pt`, drawn by `renderHarborLayers`, sized by each mooring's `reservedRadiusM ??
  defaultReservedRadiusM`) so the field looks "full of boats." A new mooring is **the one pin**
  (`HarborMap`'s `pin` + `onPinMove`, `useMapPin`): a draggable marker + live swing circle,
  sized by the server-returned `radiusM` (a local `loaFt×0.3048+5` preview shows before the
  response) and **recolored green/red** from the two-sided `valid`. The HM **`PermitRecord`**
  proposed pin (`AdminReview`) is the same pin, sized from the application's `vessel.loaFt` +
  `settings.mooringSwingAllowanceM`. The admin **harbor-settings** panel (`AdminHarbor`) has a
  **"Swing allowance"** input that round-trips `mooringSwingAllowanceM` through
  `PUT /admin/harbor/settings`. Circle geometry is a pure `web/src/lib/circle.ts`
  `circlePolygon(lng,lat,radiusM)` (`@turf/circle`, unit-tested). **Placing:** with `onPick` set the
  canvas shows a **crosshair cursor**; **dragging is live**: the circle redraws every frame and
  `onPinMove` is called throttled (`web/src/lib/throttle.ts` `trailingThrottle`, 120 ms) so
  validity/radius/depth re-check continuously, then once more with the exact position on drop.
  A **live depth readout** (`DepthReadout`, top-center) shows the surveyed depth under the
  pointer whenever `settings.hasDepthSurvey`: `useDepthProbe` throttles `mousemove` and reads
  `GET /map/depth-at` itself (latest wins; a failure → null), and a tap or a pin drag reads it
  too; "No depth data" off-coverage. (MapLibre cursor/drag/hover wiring is the jsdom carve-out;
  `trailingThrottle` is unit-tested and the `DepthReadout`/`DepthLegend` rendering is
  RTL-tested in `map/HarborMap.test.tsx`.) `/applications`
  (`pages/MyApplications.tsx`, the boater's **single lifecycle view "My permits & applications"** —
  ONE place to follow a permit from apply → review/Q&A → fees → granted → expired/revoked. It fetches
  `GET /applications/mine` + `GET /permits/mine` + `GET /charges/mine` and renders, top to bottom:
  a **balance-due banner** (when `balanceCents > 0`), the conditional-profile prompt, an **"In
  progress"** section (in-flight applications — non-terminal: a granted app is excluded since it has
  become a permit; each card carries the status-specific UI + the message thread + its fees), then
  **permits grouped by status into per-state sections** (`permitGroups` → "Active/Expired/Revoked
  permits", each a whole-row `Link` to `/permits/{number||id}`), then an **"Other charges"**
  catch-all (fees not tied to a shown item, linkified), else a single empty state →
  `/apply`. **Every application and permit is its own `RecordCard`** (the admin console's card,
  `mode="personal"`: the heading is the permit type, not the person; spaced cards, not one
  bordered list), built by `web/src/lib/myRecords.ts` (`myApplicationRecord`/`myPermitRecord`,
  pure + unit-tested) from the record's own charges: one **payment badge** + a **fee line**
  (part-payments summed; the card processing fee and refunded/void lines excluded;
  `paymentStateForCharges` mirrors the server's `billing.StatusForLines`), a **"next" line in the
  holder's words** (brand-colored when they must act), and a **Make payment** button that opens
  the payment panel in the card when something is owed. Offer/proposal Accept/Decline sit in the card's `actions`, the thread in
  its `footer` (both above the whole-card link). The per-line fee list is gone from these cards —
  the record page and the invoice hold the detail; `ChargeLines` now renders only "Other charges"
  (fees not tied to a shown item).
  Each in-progress application card shows its `permitTypeName` (any permit type), status, and the
  counter-proposal accept/decline UI; the whole card links to `/permits/{id}`. **Waitlist UI (Slice 2, C1 — built):**
  a `waitlisted` app shows a violet "Waitlisted — #{waitlistPosition} of {waitlistSize}"
  line; an `offered` app renders a highlighted emerald offer card with three actions —
  **Accept** (`POST /applications/{id}/accept-offer`; message branches on `kind`: mooring →
  "harbormaster will finalize", else "permit has been granted"), **Decline (stay on the list)**
  and **Decline (remove me)** (`POST /applications/{id}/decline-offer {stay}`), all via a
  `respondOffer` helper distinct from the `proposed`-flow `respond`). **The HM review queue (`/admin/applications`,
  the console Queue tab in `pages/AdminConsole.tsx`) is unified across ALL permit types**, not just moorings: each
  row shows `permitTypeName`, applicant + status, and the submitted `fieldValues` rendered with
  human labels (resolved via a flat `Map<fieldId,{label,type}>` built by flattening every
  `GET /admin/permit-types` type's globally-unique `fields`). **Single terminal Approve = grant:
  the queue's per-row Approve action GRANTS directly** (empty-body `POST
  /admin/applications/{id}/grant`, NOT `/approve`) — grants as-is at the requested point for
  moorings / issues the permit for non-mooring types; a **409** (incomplete applicant profile or
  spot race) flashes "Open the application to grant conditionally or complete the applicant's
  profile." and doesn't change status. There is **no Start-review** action and **no separate
  approved→Grant link** (the old "Grant on map →"/"Open to grant →" block was removed). Per-status
  queue actions: `submitted`/`under_review` → **Approve / Waitlist / Reject**, `approved` →
  **Approve / Reject**. The row still links to the detail/workspace for review-then-(approve /
  propose changes / move the pin). **An application is a mooring app iff its `kind` is non-empty** —
  mooring apps keep the map workspace (`/admin/applications/{id}` → `record/PermitRecord.tsx`:
  map + all submitted info + a draggable "proposed" pin with live validity); the workspace action
  bar is the single terminal **Approve** (mooring → "Approve & place mooring" at the current pin;
  non-mooring → "Approve & issue permit" with an inline optional permit-number field), plus
  **Propose changes** (moorings), **Reject**, **Waitlist**, and **Grant conditionally** when the
  profile is incomplete. The queue page also shows a lightweight **"Granted permits"** list from
  `GET /admin/permits` (type name,
  permit #, status badge, period, spot label). **HM waitlist controls (Slice 2, C2 — built):**
  the `submitted`/`under_review` action rows add a **Waitlist** button (`POST
  /admin/applications/{id}/waitlist`); a `waitlisted` row shows "#{waitlistPosition} of
  {waitlistSize}" and an `offered` row shows "awaiting applicant response". Below the queue a
  **"Waitlists"** section lists every permit type whose `waitlistMode !== "none"` (from `GET
  /admin/permit-types`) and, for each, the ordered entries from `GET
  /admin/waitlist?permitTypeId={id}` (position · displayName/email · status badge) with an
  **Offer to next** button (`POST /admin/permit-types/{id}/offer-next`, disabled when empty);
  all waitlist fetches fold into the page's `load()` and every action refreshes. A type's
  waitlist policy is set on the **permit-type builder** (`pages/AdminPermitTypes.tsx`) via its
  **Capacity & Waitlist** form (`waitlistMode` none/always/when_full + `capacityMode`/`capacity`
  + `waitlistAutoOffer`), round-tripped through create/update — there is no separate toggle endpoint.
- **Apply — ONE quick form, shared with "Issue a permit" (`web/src/permitform/`).** The person's
  apply form and the harbormaster's issue form are the same choice UI: **`usePermitChoice`** (the
  state: type, an existing mooring or spot, a NEW mooring placed and checked live via
  `/moorings/validate`, the boat, the answers; `missing()` names the first gap, including a
  required answer; `selection()` sends numbers as numbers and drops empty answers) +
  **`PermitChoice`** (the UI, `mode` admin|personal; `compact` for a side box; `hostMap` when the
  page's own map places the mooring). **`ApplyQuickForm`** wraps it for the person: step 1 What
  and where, step 2 You (email for a visitor + the still-missing required profile fields via
  `ProfileCapture`), the **estimated fee** from public **`GET /apply/permit-types/{id}/quote?loaFt=`**
  (→ `FeeQuote{feeCents}`, `applications.QuoteFee` = `billing.PermitFeeCents`, the grant's own
  rule; unknown/inactive → 404), and "Submit application" / "Join the waitlist" (disabled with
  the gap in words). It posts `ApplyRequest` (`claim_existing`+`mooringId` or `point`; a saved
  boat as `vesselId` only). A signed-in person lands on `/permits/{applicationId}`; a visitor
  sees a confirmation in place. A visitor types a boat only for a mooring; any other boat permit
  asks them to sign in. **Two homes:** `pages/Apply.tsx` (`/apply`, `/apply/:slug` preselects the
  type; an unknown slug says so) and the **harbor map's side box** (`pages/Harbor.tsx`, compact +
  `hostMap`): with a mooring permit chosen, the big map is the picker — click a green mooring to
  claim it (a taken one flashes why), click the water to place a new one (draggable pin + swing
  circle, green/red). The old card-list Apply page, the "Get a mooring" apply mode, `ApplyPanel`
  and the old harbor page's auto-dropped pin are gone. Tests: `pages/Apply.test.tsx`,
  `pages/Harbor.test.tsx`, the public quote in `issue_e2e_test.go`.

## Issue a permit in person (built; `internal/applications/issue.go`, `web/src/issue/`)

The harbormaster signs a walk-in up at the counter — customer, permit, payment — on ONE page
(`/admin/issue`, "Issue a permit") and ONE request. It is a **top-level admin action**: the first
item in the admin menu, a **"+ Issue a permit"** button in the dark admin bar, an **"Issue a
permit"** button on a customer's page (`?customer=` pre-fills them), and a link from a mooring in
the harbor editor (`?mooring=` pre-selects it and the mooring type).

- **It is the ONLY way an admin issues a permit for someone**, and it merges what was scattered:
  it creates the customer (`POST /admin/users` creates *admins* only), charges them (the manual
  invoice form stays, for charges that are not permits), and **replaces the harbor editor's bare
  mooring "Owner" picker**, which set `moorings.owner_user_id` with no permit, invoice or record
  (the editor now shows the holder read-only, with "Assign it with Issue a permit →").
- **`POST /admin/permits/issue`** (`RequireAdmin`; `IssueRequest` → `IssueResult`) →
  `applications.Service.IssueForCustomer`, which reuses the ONE apply + grant path, so an
  in-person permit is the same record as any other (application, events, permit, invoice, emails):
  1. **`Submit` with `IssuedBy`** (the admin): the customer is `customerUserId`, or found/created
     from `email` (+ `name`, `phone` into the global profile) exactly like a seamless applicant;
     the required-profile gate does NOT refuse (the grant is then **conditional** — the customer
     finishes their profile later); the waitlist is skipped but a **full type is still refused**
     (`ErrSoldOut` → 409); a mooring type takes an existing **available** mooring
     (`claim_existing`); the vessel is one of the customer's (`vesselId`) or typed
     (name/type/length); no "application received" / admin-review email; the first event's
     actor is the admin ("Issued in person by the harbormaster").
  2. **`Assign`** with the permit number, the harbormaster-assigned field values and
     `Conditional: true` (ignored when the profile is complete) — the normal grant (fee, invoice,
     "granted" email). **`AssignOpts.SkipInvoiceEmail`** suppresses the "invoice due" email when
     the fee is settled at the counter.
  3. **Settle the fee** (`payment`): `paid` → `billing.RecordInvoicePayment` (cash/check/other +
     reference); `invoice` → left open, emailed, payable online (whole or part); `waive` →
     `billing.VoidInvoice`. A failure here returns **200 with `payment: failed` + `message`**
     (the permit IS issued; settle it from the invoice).
  Refusals are `ErrorResponse` with the `field` (convention #9): permit number used (409),
  missing number / customer / payment method / boat (400), type full, spot or mooring taken (409),
  placement (422).
- **Where it goes — the ONE harbor map, `web/src/map/HarborMap.tsx`** (`size="panel"`, see
  "One harbor map"), drawn over the harbor's own layers, for anything with a specific location:
  `places` + `onSelect` picks an existing one (a mooring, a dock spot, a kayak-rack slot; taken
  ones gray; a place may carry a polygon or a count pill), and `onPick` + `pin` places a NEW one
  (click, drag the pin; with `radiusM` it draws the swing circle colored by `valid`, checked
  while dragged). The issue page uses it for a mooring (**Existing mooring** — list + map, in
  sync — or **New location**, validated live by `POST /moorings/validate`; a click on an
  available mooring while placing chooses that mooring). An inventory type uses the shared
  `InventoryBrowser` (`mode="admin"`, which draws through `HarborMap`) and sends
  `IssueRequest.inventoryUnitId`; a taken unit → 409 `field: inventoryUnitId`.
  `IssueRequest.point` issues a NEW mooring there: `Submit` runs the `point` kind (validated
  like an application: inside a mooring field → else **422** with the reason), and the grant
  creates the mooring, assigned and named by the permit number. Extend `HarborMap` for any
  future location choice; do not write another map.
- **A welcome email, for anyone with no password yet** (new here, or signed up and never
  claimed — `customerUnclaimed`): ONE email instead of the granted and invoice emails, whose
  links would stop at a sign-in page they cannot pass (`AssignOpts.SkipStatusEmail` +
  `SkipInvoiceEmail`). `sendWelcome` says what was done (the permit and number), how the fee
  stands (`welcomeLines`, pure + tested: paid by cash/check, due, or waived; conditional → finish
  the profile), and carries **"Set your password"** (or **"Set your password and pay"**): a link
  from **`auth.Service.ClaimLink`** (injected via `applications.Service.SetClaimLinker`) to
  `/set-password?token=…&email=…&next=/permits/{number}` (the permit page, which also takes the fee). NOT tracked (a single-use
  token; click-tracking would let inbox scanners spend it). **`SetPassword`** signs the person
  in with that email and opens `next` (`safeNext`), so a customer at the counter sets a password
  and lands on their invoice, signed in, on their phone. A plain reset link still goes to sign-in.
- **"Pay online now"** is the payment option that emails the invoice so the customer pays on
  their phone right there. The result panel then **watches the invoice** (`InvoiceWatch`: reads it
  every 3 s for ~10 min) and says "Waiting for payment…", "Bank payment started…", or **"Paid ✓"**;
  an existing customer can be sent the invoice email again from there.
- **`GET /admin/permits/issue/quote?permitTypeId=&loaFt=`** → `{feeCents, suggestedPermitNumber}`:
  the fee from the ONE pricing rule (`billing.PermitFeeCents`, per-foot uses the boat length) and
  the next number after the type's newest (`NextPermitNumber`: trailing digits + 1, width kept —
  "K-009" → "K-010"; only a suggestion, the unique index is the guard).
- **Web (`IssuePermitPage`)**, built for few keystrokes: the customer search is autofocused; Enter
  picks the only match, or starts a new customer from a typed email ("+ New customer: …"); the
  type is one click (a radio row); the fee and the next permit number fill themselves in; a
  customer's saved boat is pre-selected; payment defaults to **Paid now · Cash**, and the button
  says what happens ("Issue permit · collect $40.00"). The result panel links to the permit, the
  customer and the invoice, and offers "Another permit for {them}" or "New customer".
- **Tests:** `internal/api/issue_e2e_test.go` (walk-in paid by check → conditional permit, paid
  invoice, granted email but no invoice email, the HM field on the permit; the next-number
  suggestion; the same customer invoiced; waived → void; refusals; admin only),
  `applications/issue_test.go` (`NextPermitNumber`), web `issue/IssuePermitPage.test.tsx` and the
  nav entry points in `nav/AppLayout.test.tsx`.

## Action items — the notification bells (built; migration 0076, `internal/applications/action_items.go`)

A person must see what needs them, click one item, and act. Each bar has a **bell with a red
count** (`web/src/nav/NotificationBell.tsx`): the resident bar lists the person's OWN items
(`GET /me/action-items`, personal URLs), the admin bar lists the municipality's
(`GET /admin/action-items`, admin URLs) — convention #20, the two never mix. The list is a
drop-down; each item is a link to where the person acts.

- **Derived, not stored.** Every item is computed at read time from the data that records it,
  so it clears on its own when the person acts; there is nothing to dismiss and nothing to go
  stale. Resident (`ActionItemsForHolder`): `info_requested` (application `awaiting_applicant`),
  `message` (an unread harbormaster message; skipped when the record already has an
  info_requested item), `payment_due` (an open invoice with a balance → `/invoices/{id}`),
  `offer` / `proposal` (→ `/applications`, where accept/decline live), `profile` (one item for
  any conditional permit → `/account/profile`), `renewal` (a renewable active permit whose term
  ends within 30 days and whose grace window is open, `ListRenewalsDueForHolder`). Admin
  (`ActionItemsForAdmin`): `review` (submitted / under_review / approved), `payment_failed`
  (checked before the number), `assign_number` (incl. numberless permits with no application,
  `ListNumberlessOrphanPermits`), and `message` (an unread applicant message) — the same rules
  as the console's "Needs your action" lane (`web/src/lib/queueLane.ts`). Newest first, at most
  50 in the list; `count` is the full number.
- **The one stored fact is "read" for a thread:** `application_message_reads` (tenant-scoped,
  RLS forced; PK `(user_id, application_id)`, `read_at`). A message from the OTHER party newer
  than your `read_at` is unread; each admin's reads are their own. The record page marks it read
  when it opens (`POST /applications/{id}/read` — the applicant only, else 404 — or
  `POST /admin/applications/{id}/read`), then dispatches `harbor:action-items-changed` so the
  bell updates at once (`nav/useActionItems.ts`; the bell also re-reads on navigation and on
  window focus; `InvoicePage` dispatches it after a payment). 0076 backfills every existing
  thread as read for its applicant and every admin, so launch day does not open with the whole
  history in the bell. A platform super-admin with no membership has no read record (the admin
  bell skips unread messages for them).
- **The harbormasters' message emails carry a "View and reply" button** to the admin record
  (`adminRecordButton` → `/admin/permits/{applicationId}` on the tenant's primary domain):
  "New message — {type} application" (`notifyAdminsApplicantMessage`) and "Applicant replied —
  …" (`notifyAdminsReplied`).
- **Tests:** `internal/db/migrate_message_reads_test.go` (RLS + round-trip);
  `internal/api/action_items_e2e_test.go` (review → request-info → reply → read → message →
  grant → pay, each bell at each step; another person cannot mark read; the admin bell is
  admin-only; both admin emails link to the admin record); web `nav/NotificationBell.test.tsx`
  and the mark-read cases in the two `record/PermitRecord.*.test.tsx`.

## Platform console (built)

Super-admin (apex) management of municipalities — replaces the SQL bootstrap for tenant
creation (`internal/platform`).

- **Super-admin only.** Endpoints are guarded by `auth.RequireSuperAdmin` (platform realm),
  a stricter group nested inside the `RequireAdmin` admin routes. Tenant admins get 403.
- **Non-tenant tables, no RLS.** `tenants`/`tenant_domains`/`platform_audit_log` are
  platform-level, so the service uses `store.Queries()` / new `store.WithTx` (plain tx) —
  **never** `WithTenantTx`. A municipality's *admins* live in the RLS'd `users` table, so
  the detail view reads them via the auth service (`WithTenantTx`). Cross-tenant counts on
  RLS'd tables would return 0 as `harbor_app`, so the list intentionally avoids them.
- **Endpoints:** `GET/POST /admin/tenants`, `GET/PATCH /admin/tenants/{id}` (slug is
  **immutable**), `POST /admin/tenants/{id}/domains`, `DELETE …/domains/{domainId}`,
  `POST …/domains/{domainId}/primary`, `PUT /admin/tenants/{id}/location` (sets the harbor
  map start view — center+zoom — in that tenant's `harbor_settings` via `WithTenantTx`,
  preserving radius/visibility). First-admin invite **reuses** `POST /admin/users`
  with `tenantSlug`. `GET /admin/tenants/by-slug/{slug}` fetches detail by the (immutable)
  slug so the console can use slug URLs. Server validates slug `^[a-z0-9-]+$` + hostname
  format; duplicate slug/hostname → 409 (unique-violation), unknown id/slug → 404.
- **Audit (convention #11):** every platform mutation writes a `platform_audit_log` row
  (migration 0018; no RLS): actor admin id + email snapshot, action, tenant_id, jsonb
  detail. `harbor_app` is auto-granted via 0005's `ALTER DEFAULT PRIVILEGES`. No audit
  *viewer* UI yet — that belongs to the dedicated audit-log deliverable.
- **Web (apex, `RequireSuperAdmin`):** `pages/Municipalities.tsx` (`/admin/municipalities`,
  list + create + sign-out) and `pages/Municipality.tsx` (`/admin/municipalities/{slug}`,
  branding + **harbor location** + domains + admins; fetched by slug). Both screens use the
  reusable `map/LocationPicker.tsx` (a `HarborMap` with `layers="none"` + a fixed center pin →
  center+zoom). **Apex root
  behavior:** logged-out → the marketing `Landing`; a signed-in super-admin is redirected to
  `/admin/municipalities` (see `Root` in `App.tsx`). Tenant hosts' root is unchanged (map).
- **MapLibre maps are created ONCE** (`map/useBaseMap.ts`, used only by `HarborMap`): the map is
  created the first time its start view is known, never again, and handlers read live values via
  refs — recreating a map on every edit/refetch reset the view to its start position.
- **Reachability is operational:** the console records `tenant_domains`; serving a new host
  still needs DNS + a Railway custom domain (in dev, a `*.localhost` host).

## Permit types — the HM's catalog builder (built)

What a municipality issues/charges for (mooring permit, kayak rack, dock slip, fees). The HM
builds a **permit type** with pricing, a billing frequency, a typed custom-field schema, and
an optional spatial designation. This is the evolution of the old "products" catalog
(migration 0023's `products` table was **renamed** to `permit_types` in 0024). **Boater apply
→ grant is delivered** (migration 0025, Slice 1): moorings are now the built-in **Mooring**
permit type (`spatial_mode='mooring'`) and flow through the same application→grant lifecycle
as every other type — see "Applications / lifecycle". Payments/waitlist are later slices.
Code lives in `internal/permits` (the catalog; future invoicing = a separate billing concern).

- **Tables** (tenant-scoped, RLS forced — migration 0024):
  - `permit_types` (was `products`): `name, description, price_cents int CHECK(>=0),
    gl_code_id` (**an FK into the `gl_codes` registry since migration 0061** — the old
    free-text `gl_code` column is gone; reads JOIN the registry and expose both `glCodeId`
    + the resolved `glCode` text, writes take `glCodeId`; see "Finance — GL registry +
    Stripe Connect"; an ACTIVE type needs an active, non-placeholder GL code, else 400
    field `glCodeId` — the town's rule, see that section),
    active` **plus** `slug text` (migration 0031; `UNIQUE(tenant_id, slug)` — a URL slug for
    deep linking, mirroring the tenant slug; 0031 backfills it from the name — dedup loop on
    collision: `permit`/`permit-2`/… — and the built-in Mooring type → `mooring-permit`),
    `billing_period` (`one_time|daily|weekly|monthly|seasonal|annual`;
    price = "$X per period"), `spatial_mode` (`none|area|inventory|mooring`; `inventory` replaced `spots` in 0079 — see "Inventory"; `mooring` is the
    built-in reserved mode added in 0025 — see Applications/unification — seeded **exactly once
    per tenant**, **never offered when creating a NEW type** in the builder but **visible +
    editable + locked** for the seeded one — see "Built-in mooring type in the builder" below),
    and `area_geom
    geometry(Geometry,4326)` (the single designated place for `area` mode — a point *or* a
    polygon). GL code is still the accounting category, snapshotted onto invoice lines at
    purchase (later).
  - `permit_type_fields`: the typed custom-field schema — `label, field_type
    (text|number|date|select|boolean), required, options jsonb (dropdown choices),
    **hm_assigned** (migration 0040, default false), position`.
- **Vessel requirement + per-foot pricing (migration 0066).** `permit_types` carries
  **`requires_vessel`** (bool), **`pricing_mode`** (`flat|per_foot`) and
  **`minimum_charge_cents`**.
  - **`requires_vessel` is independent of `spatial_mode`.** Vessel intake used to be
    hardcoded to `spatial_mode='mooring'`, which conflated "is about a boat" with "is
    placed on the harbor map". Kayak rack, dry storage, dock space and dinghy dock all
    name a boat without being map features. 0066 **backfills `true` for mooring types**
    (and the Go seeder + both seed SQL files set it, since seeds run after the migration),
    so behavior is unchanged — the rule just moved out of code onto the row.
  - **`pricing_mode` reinterprets `price_cents`:** `flat` → the whole fee (default,
    every existing type); `per_foot` → the rate PER FOOT of the vessel's LOA.
    `minimum_charge_cents` is the municipal floor ("$8/ft, minimum $200"; 0 = none) and
    applies to `per_foot` only — a **flat type ignores it**, because a flat fee IS the
    price and quietly raising it to a "minimum" would misprice every existing type.
  - **`per_foot` requires `requires_vessel`** — rejected at create/update (400), because
    otherwise there is no length and every applicant is silently charged the minimum. A
    `spatial_mode='mooring'` type forces `requires_vessel` true regardless of input.
  - **`billing.PermitFeeCents(mode, priceCents, loaFt, minimumCents)`** (pure,
    `internal/billing/pricing.go`) is the single source of truth, called by BOTH the grant
    (`service.go` grant arm) and renewal (`renewal.go`) paths so a renewal can never price
    differently from its grant. Half-up at the cent. **An unknown/zero LOA yields the
    minimum, not a guess** — better to visibly under-charge and have the HM correct it than
    invent a length and bill a resident for it.
  - **Grant** prices off the LOA snapshotted onto the application at submit
    (`permit_applications.vessel_loa_ft`); **renewal re-reads the CURRENT vessel length**
    (`GetPermitForRenewal` joins application → `vessels.length_ft`, falling back to the
    snapshot via `COALESCE(v.length_ft, a.vessel_loa_ft, 0)` — the trailing `0` matters:
    a backfilled permit has neither, sqlc infers COALESCE as NOT NULL, and scanning NULL
    into `float64` would break renewal outright). So a bigger boat reprices next term.
  - Invoice lines spell the arithmetic out — `Mooring permit (32 ft @ $8.00/ft)` — so a
    holder can check the bill against their own boat.
  - **`UpdatePermitType` MUST thread `requiresVessel`/`pricingMode`/`minimumChargeCents`.**
    It once parsed and validated them and then left them out of `UpdateInput`, so the
    query's `COALESCE(sqlc.narg(...), existing)` kept the old columns and a type stayed
    `flat` however the builder was set. The built-in mooring type is SEEDED and only ever
    edited, never created, so a mooring permit could not be priced per foot at all. Covered
    by `permit_type_pricing_e2e_test.go` (update round-trip + re-read, and the mooring type
    specifically) — the create-only tests could not see it.
  - **Never render `priceCents` as the cost.** On a per-foot type it is the RATE: a 90 ft
    boat on an $8/ft mooring showed "$8.00" for a $720 permit. `PermitView` carries
    **`estimatedFeeCents`**, computed server-side by `setEstimatedFee` (`permit_view.go`)
    via the same pure `billing.PermitFeeCents` the grant bills from, so the applicant can
    never be shown a different number from the one they owe. It runs ONCE on the way out for
    BOTH phases — the granted and application phases load pricing from different queries,
    and computing it in each is how they drift. `PermitRecord` renders it with the rate
    beneath as the explanation; the Apply card says "per foot" (it cannot know the boat yet,
    so it must not present a rate as a price).
  - **A zero balance has FOUR meanings, and the page must not confuse them.** `PermitView`
    carries **`paymentState`** (`unbilled|open|paid|refunded|void`), derived server-side by
    **`billing.StatusForLines`** — the exported `invoiceStatusFor`, so a page that SHOWS a
    set of charges describes them with exactly the precedence the ledger uses. Never infer
    payment state from `balanceCents`: unbilled, refunded and void all leave a zero balance
    and NONE of them is paid. A refunded $720 mooring fee read "Paid up — $0.00" in green
    above a line marked refunded, because the page read the balance. `PermitRecord` maps the
    state through `BALANCE_LABEL`/`BALANCE_VALUE`/`BALANCE_COLOR`.
  - **(superseded, kept for the reasoning) A zero balance has TWO meanings, and the page must not confuse them.** Charges are
    raised at GRANT, so a submitted application has none: zero there means "not billed yet",
    not "settled". `PermitRecord` therefore branches on `charges.length`, not on the balance
    alone — balance > 0 → "Balance due" (amber); zero WITH charges → "Paid up — $0.00"
    (green); zero with NO charges → "Nothing due yet" (slate) plus "The harbormaster raises
    this fee when your application is approved." It previously said "Paid up" in green for an
    application the harbormaster had not even seen.
  - **`CreatePermitType` normalizes an empty `pricing_mode` to `flat`**
    (`COALESCE(NULLIF(...,''),'flat')`): the mooring seeder omits it, and an empty string
    overrides the column default and trips the CHECK, which broke tenant creation entirely.
  - **Web:** the builder has a **Requires a vessel** checkbox (locked on for moorings), a
    **How it's priced** select (disabled until a vessel is required), a **Minimum charge**
    input shown only for per-foot, and the price field re-labels to **"Rate (USD per
    foot)"**. Unchecking the vessel requirement drops pricing back to flat so the form can
    never compose the pairing the server rejects.
  - **Apply collects the vessel (built).** `Submit` gates vessel intake on the TYPE's
    `requires_vessel` (a mooring still always requires it), not on `spatial_mode` — the
    vessel *resolution* already ran for every type, only the requirement check was
    hardcoded. `GetActivePermitType`/`GetMooringPermitTypeID` now select `requires_vessel`.
    **The boater read DERIVES it as `requires_vessel OR spatial_mode='mooring'`** — exactly
    how `Submit` gates it — so the form and the server can never disagree about whether a
    boat is needed. Reading the column alone let a mooring row that predates 0066's
    backfill (or one inserted by direct SQL, e.g. the seed files and the map e2e fixture)
    report false while `Submit` still rejected the application. `ApplyPermitType` must
    carry `requiresVessel`/`pricingMode`/`minimumChargeCents` through the **permits DTO,
    BOTH `assembleApplyPermitType` call sites, AND `applyPermitTypeToAPI`** — adding the
    field to the OpenAPI schema and the admin mapper alone left the boater read returning
    null, which silently disabled the Apply vessel picker.
  - **Web — the shared vessel picker.** `VesselForm` was extracted out of `MyVessels` into
    **`web/src/account/VesselForm.tsx`** (exported, along with the `effVisible`/`effRequired`
    helpers; `onSaved` now hands back the saved vessel) and **`web/src/account/VesselPicker.tsx`**
    wraps it: pick a saved boat OR add one **inline**. A single saved boat is auto-selected
    (no decision to make), no saved boats opens the add form straight away, and a boat added
    inline is selected automatically — the applicant never leaves a half-filled application
    to go create a vessel. `Apply.tsx` renders it for `requiresVessel` types and submits
    **only `vesselId`**; the server re-reads the vessel holder-scoped and snapshots
    name/type/length, so a client can never supply the length that sets its own price.
    **Anonymous applicants** are asked to sign in instead of getting free-text vessel fields
    (a self-reported LOA would set their own bill on a per-foot type, and a saved vessel is
    reusable across municipalities) — the mooring map flow's anonymous free-text path is
    unchanged.
- **HM-assigned fields (migration 0040):** a custom field can be flagged **`hm_assigned`** — the
  applicant does NOT fill it; the **harbormaster fills it when granting** the permit, and the
  applicant sees the value afterward on their granted permit (e.g. a "Sticker color" / "Slip
  letter"). Distinct from the dedicated, universal **permit number**. `hmAssigned` is on
  `PermitField` (used for both `PermitType` reads and `PermitTypeInput` writes — the builder
  round-trips it). It is **excluded from apply** — `Submit`'s `fieldDefs` skips `hm_assigned`
  (a required HM-assigned field never blocks submit, and the stored application `field_values`
  carries only applicant values), and the Apply form renders it as a **read-only note**
  ("{label}: assigned by the harbormaster"), not an input. It is **filled at grant** via
  `AssignRequest.fieldValues` (→ `AssignOpts.FieldValues`): the grant tx validates the supplied
  values against the type's **hm_assigned subset** (`hmAssignedDefs` + `fields.ValidateFieldValues`;
  required missing/invalid → 400) and **merges** them onto the application's stored `field_values`
  (`mergeHMFieldValues`, hm-keys only), so applicant + HM values both land on `permits.field_values`.
  The HM workspace (`PermitRecord`) renders a `DynamicField` input per hm_assigned field
  (keyed by field id) alongside the permit-number input; granted-permit label resolution surfaces
  the values automatically (no extra display work).
  - `permit_type_inventory` (migration 0079): the inventory nodes an `inventory` type sells
    from (it sells every active unit under them). It replaced `permit_spots` (dropped in 0079;
    the spots moved into inventory trees with the same ids).
- **Service** (`internal/permits/service.go`): a `PermitType` **aggregate** (core + fields +
  inventory links + area). `Create`/`Update` write the core row and **replace** the field set
  and the inventory links (`writeInventoryLinks`: an `inventory` type needs ≥1 node →
  `ErrInventoryRequired` 400; an unknown node → `ErrInventoryNodeUnknown` 400; only links
  change, never the nodes; any other mode keeps no links)
  **atomically** in one `WithTenantTx`; core columns use COALESCE (`sqlc.narg`) partial
  update; `area_geom` is kept consistent with the resolved `spatial_mode` (cleared when not
  `area`). Geometry follows the house rule (`ST_AsGeoJSON` read / `ST_GeomFromGeoJSON` write;
  area reads wrap `COALESCE(...,'')` since the column is nullable).
- **Permit-type expiration & renewal policy (slice 2a — config + per-grant expiry; migration
  0041):** `permit_types` carries how its granted permits expire + whether they renew —
  `expiration_mode` (`billing_period`|`none`|`interval`|`calendar_year_end`),
  `expiration_interval_months` (int, for `interval`), `renewable` (bool), `renewal_grace_days`
  (int — days past expiry a holder may still renew; **used by later slices**). All `NOT NULL`
  with defaults (`billing_period`/0/false/0), so existing + newly-seeded types are **UNCHANGED**
  until edited. Threaded through `PermitType`/`CreateInput`/`UpdateInput`, the `PermitType` +
  `PermitTypeInput` OpenAPI schemas (output always-present; input optional w/ defaults), and
  `CreatePermitType`/`UpdatePermitType`/`ListPermitTypes`/`GetPermitTypeBySlug` (Create plain
  values, Update `sqlc.narg` COALESCE partials). **Validation** (400): `interval` requires
  `expirationIntervalMonths >= 1`; `renewalGraceDays >= 0`; `expirationIntervalMonths >= 0`.
  **Expiry computed at grant:** `applications.permitExpiry(today, mode, intervalMonths,
  billingPeriod) (time.Time, bool)` (pure, no `time.Now()` inside — `internal/applications/permits.go`)
  drives the granted permit's `period_end`: `billing_period` → `addPeriod` (legacy behavior);
  `none` → NULL (never expires); `interval` → `today + intervalMonths` (NULL if < 1); `calendar_year_end`
  → Dec 31 of the grant year. `grantPermit` reads the policy from the extended `GetPermitTypeGrantInfo`
  (now also selects `expiration_mode`/`expiration_interval_months`; `billing_period` still drives
  pricing). The HM builder (`AdminPermitTypes`) has an **"Expiration & renewal"** section: an
  **Expires** select (billing-period end / Never / Every N… / End of calendar year), a number +
  **years/months** unit toggle for `interval` (stored as months — years×12), a **Renewable**
  checkbox, and a **Renewal grace period (days)** input.
- **Boater self-renewal (slice 2b — boater renews, HM issues the new number; no migration,
  reuses 0041 + the assign-number flow):** during the renewal window the holder clicks **Renew**;
  the permit's term extends, its **permit number clears (→ pending)**, a renewal `permit_fee`
  charge is raised, and the HM is notified to assign the new number. **Endpoint:** boater
  `POST /permits/{id}/renew` (`RequireTenant`+`RequireAuth`, holder-scoped) → **204**; **404** when
  not the caller's permit; **409** (`ErrNotRenewable`) when the type isn't renewable / the permit
  has no expiry / the window is closed / **the permit is not active** (revoked or expired). The
  service refuses a non-active permit, and the `RenewPermit` query is guarded by
  `status='active'` too (0 rows → `ErrNotRenewable`). Before this guard, renewing a revoked
  permit made it active again; on an inventory unit that was sold again, that broke
  `permits_active_unit_key` (a raw 500). An expired permit is past its grace window (the sweep
  expires only after the grace end), so `active` is the correct rule. `mapRenewPermitErr` maps a
  `permits_active_unit_key` violation to `ErrNotRenewable` as a backstop. The reads
  (`renewableNow` on `PermitDetail`/`PermitView`) also say false for a non-active permit.
  **Pure helpers** (`internal/applications/renewal.go`,
  unit-tested `renewal_test.go`): `renewExpiry(currentEnd, mode, intervalMonths, billingPeriod)
  (time.Time, bool)` — the NEXT term's end **chained off the current `period_end`** (not today):
  `interval` → `currentEnd + N months`; `calendar_year_end` → Dec 31 of `currentEnd.Year()+1`;
  `billing_period` → `addPeriod(currentEnd, …)`; `none` → (zero,false); and
  `renewableNow(renewable, periodEnd*, graceDays, today) bool` — true iff `renewable && periodEnd
  != nil && today <= periodEnd + graceDays` (early renewal allowed; grace end inclusive).
  **Service** `RenewPermit(ctx, tid, holder, permitID)` runs in one `WithTenantTx`: loads the
  permit + its type's expiration/renewal/price policy (`GetPermitForRenewal`, holder-scoped),
  guards `renewableNow(...)` against `time.Now().UTC()` (helpers stay pure; today injected at the
  edge) → else `ErrNotRenewable`; computes the new term (`period_start = old period_end`,
  `period_end = renewExpiry(...)`); the **`RenewPermit` query** sets `status='active'`, the new
  period, and **`permit_number=''`**; raises a renewal `permit_fee` charge (reuses `CreateCharge`,
  type price + GL, `owed`, $0 → none); audits `permit_renewed` on the source application; then
  **best-effort post-commit calls `notifyAdminsPermitNeedsNumber`** (the same admin email + pending
  badge as a boater-driven grant). The HM finalizes via the existing
  `POST /admin/permits/{id}/assign-number` (which still mirrors the number → the mooring's
  `permit_number`/`label` for a mooring permit). **Read additions:** `GetPermitForHolder` /
  `PermitDetail` (the `GET /permits/{id}` response) carry **`renewable`** (the type flag) +
  **`renewableNow`** (computed in `GetMyPermit` via `renewableNow(...)`) + **`renewalGraceDays`**.
  **Web (`MyPermit.tsx`):** an **Expires** card shows `period_end` (or "No expiry") and, when
  `renewable`, a **Renew** button enabled only when `renewableNow` (else muted "Renewal window
  closed"/"Renewal opens near expiry") + a "Renew by {period_end + grace} to keep your spot." hint;
  clicking POSTs `/renew`, flashes "Renewed — your harbormaster will assign your new permit
  number.", refetches (page then shows the new period + "Permit # pending"), and handles 409.
  Gate: `permit_renewal_e2e_test.go` (renew extends the term, clears the number → pending-count ≥1,
  raises a renewal charge, HM assign-number sets it; non-holder → 404; non-renewable → 409) +
  `MyPermit.test.tsx`. **Out of scope (later slice):** the daily expiration sweep + new mooring
  statuses.
- **Endpoints** (`auth.RequireAdmin`): `GET/POST /admin/permit-types`,
  `PUT/DELETE /admin/permit-types/{id}`. POST and **PUT both return 200 + the full
  `PermitType`** (PUT was 204 before 0031). **DELETE is guarded:** `permits.permit_type_id`
  and `permit_applications.permit_type_id` are RESTRICT FKs, so `Service.Delete`
  pre-counts (`CountPermitsForType` + `CountApplicationsForType`) and returns **`ErrTypeInUse`
  → 409** when a type still has any permit/application (rather than a raw FK 500); it **also
  blocks deleting the built-in `spatial_mode='mooring'` type** (loads it via
  `GetPermitTypeGrantInfo` inside the tx → `ErrTypeInUse`/409). The builder
  surfaces a "deactivate (uncheck Active) instead" flash. **Built-in mooring type in the builder:**
  `PermitTypeInput.spatialMode` enum now includes `mooring` (so the seeded type can be **edited** —
  PUT round-trips `spatialMode:"mooring"` unchanged); **`CreatePermitType` rejects a NEW type with
  `spatialMode:"mooring"` → 400** (only the one seeded type exists). `PermitType.spatialMode` (read)
  enum gained `mooring` too. The POST/PUT body is the **whole permit type**
  (`PermitTypeInput`: core + optional `slug` + `fields[]` + `inventoryNodeIds[]` + `areaGeom`; `PermitType` returns `inventoryNodeIds`). Server
  validates (source of truth): name+glCode required, price≥0, enums valid, `select` fields
  need ≥1 option, `area` mode requires `areaGeom`. **Slug** (auto-suggested from the name,
  editable, **stable on rename**): optional on input. A supplied slug is normalized
  (lower/trim) + format-checked against `slugRe` (`^[a-z0-9]+(?:-[a-z0-9]+)*$`, malformed →
  **400** `ErrInvalidSlug`); a per-tenant duplicate → **409** `ErrDuplicateSlug` (the DB
  `UNIQUE(tenant_id, slug)` constraint is the only collision check — a row never conflicts
  with itself, so no exclude-self pre-check is needed). **On create**, an omitted slug is
  derived from the name (`slugify`). **On update**, an omitted slug is left untouched
  (COALESCE) — so renaming a type's name never moves its slug; the slug only changes when the
  HM edits it explicitly. Non-admin → 403 (gates: `permit_types_e2e_test.go`,
  `TestPermitTypeSlugE2E`).
- **By-slug reads (A2; mirror `GET /admin/tenants/by-slug/{slug}`):** admin
  `GET /admin/permit-types/by-slug/{slug}` (`auth.RequireAdmin`) resolves the slug to its id
  (`GetPermitTypeBySlug` query, RLS-scoped via `WithTenantTx`) then **reuses `permitByID`** to
  return the full `PermitType` aggregate (no shape drift); unknown slug → **404**, non-admin →
  403. Public `GET /apply/permit-types/by-slug/{slug}` (`tenancy.RequireTenant`, auth optional)
  returns one **active** type as an `ApplyPermitType` (fields + the `inventory` tree + live
  availability via the shared `assembleApplyPermitType` helper, which `ListApplyPermitTypes`
  now also calls per row); unknown/inactive slug → **404** (`ErrPermitTypeNotFound`), apex/no
  tenant → 404. **`ApplyPermitType` now carries `slug`** so the Apply cards can deep-link to
  `/apply/{slug}`. Gates: `TestPermitTypeBySlugAdminE2E`, `TestApplyPermitTypeBySlugE2E`.
- **Web (tenant admin):** `pages/AdminPermitTypes.tsx` (`/admin/permit-types`, `RequireAdmin`)
  — list + a full builder: identity/price/GL/active, frequency, a **custom-fields editor**
  (add/remove/reorder; label, type, required, dropdown options), and a **spatial-mode**
  selector. The `area` map uses `map/PermitMapEditor.tsx` (one marker or zone over the harbor,
  drawn with the shared `useMapEditor` and `keepOnlyLatest`; it reads the shared
  `useMapData()`; its spots mode is gone). An `inventory` type shows **"Places from inventory"**: the
  **Sells from** checkbox tree (`inventory/InventoryTreePicker.tsx`; a node under a checked node
  shows checked + locked). Unchecking a saved node that holds permits warns that those permits
  stay valid and new sales stop; a saved id whose node no longer exists is listed with
  **Remove**. One atomic Save.
  Linked as **"Permit types"** from the harbor map admin overlay (`Harbor.tsx`). The builder
  has a **Link / slug** field (auto-fills from the name for a NEW untouched draft via
  `lib/slugify`; an existing type's slug stays put once loaded). **Deep linking (B1):** the
  builder is routed at `/admin/permit-types/:slug` — opening a type reflects its slug in the
  URL (`navigate`), and a direct/stale link resolves via `GET /admin/permit-types/by-slug/{slug}`;
  the bare `/admin/permit-types` keeps the builder closed until "New"/edit. **Built-in mooring
  type:** the seeded `spatialMode:"mooring"` type shows a **"Built-in · placed on the harbor map"**
  badge + **no delete button** in the list, and in the builder its **spatial section is locked**
  (no none/area/inventory radios / no `PermitMapEditor` — just an explanatory note that moorings are
  placed via Manage harbor → moorings); everything else (name/price/GL/billing/fields/waitlist/
  capacity/Active) stays editable and Save round-trips `spatialMode:"mooring"` unchanged. NEW
  types still only offer none/area/inventory.
- **Boater apply deep link (B1):** `pages/Apply.tsx` is routed at both `/apply` (the card list)
  and `/apply/:slug`. A `/apply/:slug` fetches just that type (`GET /apply/permit-types/by-slug/{slug}`)
  and opens its form directly (mooring type → hands off to the map apply flow, `navigate("/",
  {state:{apply:true}})`); an unknown/inactive slug shows a not-found state with a link back to
  the full list. Each Apply card deep-links to `/apply/{slug}` via the `ApplyPermitType.slug`.

## Inventory (built; migration 0079, `internal/inventory`, `web/src/inventory/`)

**Manifest record indexes (issue #133).** `/admin/inventory-records/:rootId` lists every unit in the selected tree,
including nested and retired items, with its group path, availability and current holder/permit. Search matches paths,
codes, names and holders. The page uses the existing admin tree endpoint, which enforces host tenancy and RLS.
Each index highlights only its own menu entry. Management links open the existing tree editor, creation and import area.

The places a permit can sell: a kayak-rack slot, a dock space, a parking spot. Spec:
`docs/superpowers/specs/2026-10-01-inventory-design.md` (slice 1 of 4). Moorings are NOT
inventory; they keep their own model (see "Geospatial / maps").

- **A tree of any depth** (Town Beach → Rack 3 → Bottom row → Slot 7). A node is a **group**
  or a **unit**; only a unit holds a permit, a unit has no children, a root is always a group.
  A permit type links to nodes (`permit_type_inventory`) and **sells every active unit under
  them**. Two types may share units (resident and non-resident parking). **A unit holds at most
  one active permit, whichever type sold it** — the partial unique index
  `permits_active_unit_key ON permits(inventory_unit_id) WHERE status='active'` is the backstop.
- **Migration 0079** (tenant-scoped, RLS `ENABLE`+`FORCE`, `tenant_isolation` on all three):
  `inventory_nodes` (`parent_id` RESTRICT FK, `root_id`, **`path uuid[]`** = ancestors from the
  root then itself, GIN index; `kind`, `name`, `position`, `active`, `geom geometry(Geometry,4326)`
  GiST, `traits jsonb`), `inventory_trait_defs` (`root_id`, `key`, `label`,
  `field_type text|number|select|boolean`, `options`, `position`, `UNIQUE(root_id,key)`), and
  `permit_type_inventory` (PK `(permit_type_id, node_id)`, node RESTRICT). It renames
  `permits`/`permit_applications.permit_spot_id` → **`inventory_unit_id`** (FK →
  `inventory_nodes ON DELETE SET NULL`), replaces `spatial_mode='spots'` with **`'inventory'`**
  (`capacity_mode='inventory'` = one per active unit under the linked nodes), and **moves every
  `permit_spots` row into a tree with the same id** (one root per spots type, named after it;
  blank label → "Spot N"), so each existing permit keeps its spot; then drops `permit_spots`. It
  refuses to run when two active permits share a spot. **Down** rebuilds `permit_spots` from the
  linked trees (refuses when a unit sits under two linked types), and nulls — with a warning —
  any `inventory_unit_id` whose unit is not under a linked tree. Known limit: it cannot restore
  the spots of an unlinked (orphan) root. `PermitLocation.kind` keeps `spot` (its `point` comes
  from the unit's shape, else the nearest group's — `unit_point_json` in the three
  `GetPermitViewBy*` queries); `spotLabel` keeps its name but reads the unit's path ("Town
  Beach › Rack 3 › Slot 7").
  **Deploy caveat:** Railway runs `/migrate` (pre-deploy) BEFORE the new server starts. For the
  seconds of the deploy, the OLD server still runs against the new schema and errors on permit
  reads (it asks for `permit_spot_id` and `permit_spots`). This is expected and ends when the new
  server is live. **To roll back the app, run `0079 down` first**, because the old server cannot
  read the 0079 schema.
- **Server.** `tree.go` is pure (`RollUp` open/total counts, `Prune`; unit-tested). `service.go` reads (`ListRoots`, `Tree(forAdmin)`,
  `Available`); **`LoadSnapshot` reads the inventory ONCE per request** and `Snapshot.ForType`
  serves the permits apply read from it. `mutate.go`: `CreateRoot`,
  `CreateNode`, `BulkCreateUnits` (prefix + start + count, **≤ 500**), `Duplicate` (copies the
  subtree with new ids, no permits), `UpdateNode` (name, position, geom, traits, active, move),
  `DeleteNode`, `SaveTraitDefs`. Rules:
  - **Locks.** Every structural mutation takes a per-root `FOR UPDATE` lock
    (`LockInventoryRoot`); root-level ordering takes a tenant advisory lock
    (`LockInventoryRootOrder`). **Delete locks the subtree rows** (`LockInventorySubtree`) before
    its in-use check, because the SET NULL FK would otherwise drop the unit of a racing grant.
  - **Retire vs delete.** Retire (`active=false`) flips ONLY that node; every sell query checks
    **all ancestors** with an inline `NOT EXISTS` over `path`, and the roll-up does the same in Go,
    so retiring a group retires its subtree. (`InventoryHasRetiredAncestor` is only the restore
    check.) Retire is allowed with an active permit — the permit stays valid. Restore under a
    retired parent → 400 "Restore its parent first." **Delete** only when no unit in the subtree
    is on any permit or application (any status) and no type links into it; else **409** "…
    Retire it instead."
  - **Move** (`parentId`): the new parent must be a group, not the node or a descendant; a root
    cannot move. `path`/`root_id` are rewritten in one statement (`MoveInventorySubtree`). A move
    to another root re-validates the traits against that root's schema (400 on failure).
  - **Traits** are validated with `internal/fields` (no trait is required; unknown key → 400).
    Removing a trait key that a unit still uses → **409** naming the trait (`ErrTraitInUse`).
  - **Geometry is checked in the DB** inside a savepoint (`CheckGeoJSON`): valid, non-empty,
    Point/Polygon/MultiPolygon, inside lng/lat bounds; other SRIDs are reprojected, an unknown
    `crs` is refused, CRS84 is accepted. **Length limits:** name 200, prefix 100, text trait 200.
  - **Unlink** (a permit-type save drops a node) is allowed with permits under it: they stand and
    stop counting toward that type's capacity.
  - Admin mutations write `admin_audit_log` (`inventory.root.create`, `inventory.node.create|
    bulk|duplicate|update|delete`, `inventory.traits.save`). Refusals are `ErrorResponse` with
    `field` (`inventory.FieldError`).
- **Selling** (see "Applications / lifecycle"): `UnitSoldByType` (active, no retired ancestor,
  under a linked node; else `ErrUnitNotSold` 400 `field: inventoryUnitId`) and
  `UnitHasActivePermit` run at submit AND grant; a taken unit → **409 "That spot was just
  taken. Choose another."** `field: inventoryUnitId` on apply, grant, issue, accept-offer and
  accept-proposal (the unique-index violation maps through `mapCreatePermitErr`). A waitlisted
  application gets a unit at grant (`NextAvailableUnit`). Capacity counts with
  `CountUnitsForType`/`CountTakenUnitsForType`.
- **API.** Admin (`RequireAdmin`; apex → 404 on every route): `GET/POST /admin/inventory`
  (`InventoryRoot`: id, name, slug, openCount, totalCount), `GET /admin/inventory/{rootId}`
  (`InventoryTree`: root, traitDefs, flat `nodes[]` with `parentId`, counts, unit `status`, the
  admin-only `holder`, `linkedTypes`), `PUT /admin/inventory/{rootId}/traits`,
  `POST /admin/inventory/nodes`, `POST …/nodes/bulk`, `POST …/nodes/{id}/duplicate`,
  `PATCH …/nodes/{id}` (`clearGeom: true` clears the shape, since the generator cannot tell an
  explicit null from a missing field), `DELETE …/nodes/{id}`. Public (`RequireTenant`, auth
  optional): **`GET /inventory/available?permitTypeId=`** → `[AvailableInventory]` per active
  inventory type (traitDefs per root, active nodes with counts, unit `status open|taken`,
  traits, geom, `markerPoint` = where a map draws the node). **The public read never carries a
  holder.** Also `ApplyPermitType.inventory`, `PermitType.inventoryNodeIds`,
  `ApplyRequest`/`IssueRequest.inventoryUnitId`.
- **Unit codes (migration 0080, `inventory/codes.go`).** `inventory_nodes.code text NOT NULL
  DEFAULT ''` is the town's own identity for a unit (the sticker number, "097"). The partial
  unique index **`inventory_nodes_tenant_code_key ON (tenant_id, code) WHERE code <> ''`** keeps a
  non-empty code unique in a municipality; empty codes repeat. A code is trimmed, at most 50
  characters, and on units only (a group code → 400 `field: code`). Create, bulk and PATCH accept
  `code` (PATCH `""` removes it); `InventoryNode.code` is always sent and REQUIRED in the contract (admin and public reads). A
  used code → **409** `field: code` "Code 097 is already used by Ryder St. › 097." (a pre-check
  `FirstInventoryCodeTaken` names the holder through `InventoryNodeLabels`; a race maps the
  unique violation by the index name). Duplicate gives the copies EMPTY codes. **The permit
  `spotLabel` uses a unit's code for the unit segment** ("Town Beach › Rack 2 › 097") in every
  `granted_permits.sql` label; `name` is unchanged. **The label is live, not a snapshot:** it is
  read from the unit at each request, so changing a unit's code (PATCH) renames it on existing
  permits too. The change is audited (`inventory.node.update` carries `code`). The self check
  in `FirstInventoryCodeTaken` excludes the node itself in SQL (`id <> self`).
- **Multi-row bulk.** `POST …/nodes/bulk` takes `rows: [{prefix, start, count, codeStart?,
  traits?}]` (the old single-row body, plus an optional `codeStart`, still works). All rows run in
  one tx, **≤ 500 units in total**, positions continue across rows. `codeStart` is digits only
  (else 400 `field: codeStart`) and keeps its width: "0097" → "0098", "240" → "241", "99" →
  "100" (`codeSequence`, pure, `math/big`). A code given twice in the request, or already used,
  → 409 `field: code`; nothing is written. With several rows a 400 message starts "Row N: ".
  `rows` present but empty → 400 `field: rows` "Add at least one row.".
  **A row may omit `prefix` (and `start`) when it has a `codeStart`: each unit's name is then its
  code.** A row with neither → 400 `field: prefix` "Give a code start or a name." (in a
  `rows` row only `count` is required in the contract).
  **Web (the builder says "places", never "units"; code and API keep `unit`).** A group row in
  `InventoryTreeList` has a visible **"+ Add places"** button (the root row: **"+ Add
  location"**, which adds a group); an empty group shows "No places yet · + Add places". The
  outlined **"⋯"** ("More actions for X") keeps the rarer actions: Add group (Add places on the
  root), Duplicate, Move to…, Retire/Restore, Delete. `InventoryNodeActions` takes
  `initialStep` so a row button opens its form at once. The **Add places** form is ONE grid with
  a label row (labels never wrap): How many · Codes from · [Name prefix · Start] · each select
  trait ("(optional)") · a preview ("→ 241 · 242 · 243", or "241 … 250" over 4,
  `codePreview`) · ✕. Nothing is cut: the preview sits in the row only with names closed and
  at most one select trait; otherwise it is a line under the row ("Makes 241 · 242 · 243 —
  named Slot 1 to Slot 3"). With names open and two or more select traits, the selects also
  go on a line under the fields ("Level (optional)"). "Codes from" starts at the next free code (`nextCode`); a row the admin
  did not type continues from the row above (`chainCodes`, pure, tested), also after a count
  change or a removed row. **"Give them names too (optional)"** is folded when the tree has a
  numeric code: then no prefix is sent and each place is named by its code. The button says
  "Add N places". The tree and detail panels are half and half (`md:grid-cols` 1fr/1fr) so
  the form fits on one line.
- **Tree slugs (migration 0081, `inventory/slugs.go`).** Every tree (a root) has a URL slug,
  like a permit type: "Kayak racks" → `kayak-racks`. `inventory_nodes.slug text NOT NULL
  DEFAULT ''`; roots only (a group or a unit keeps ''). The partial unique index
  **`inventory_nodes_tenant_slug_key ON (tenant_id, slug) WHERE slug <> ''`** is the backstop.
  0081 backfills every root from its name with 0031's dedupe loop (`-2`, `-3`, …; a name with
  no letter or digit gives `inventory`). Format: the shared `internal/slug.Valid`, at most 80
  characters. **Create** (`POST /admin/inventory {name, slug?}`), **Duplicate of a root**
  (`{name, slug?}`) and the **import's new root** (`rootSlug`, with `rootName` only) derive an
  omitted slug from the name (`slug.Slugify`, then `-2`, `-3`, … under the root-order lock,
  cut to 80 characters with the suffix). A supplied slug is trimmed and lowercased; malformed
  → 400 `field: slug` (`rootSlug` on the import); taken → **409** "kayak-racks is already used
  by Kayak racks." (a pre-check `InventorySlugTaken` names the holder; a race maps the unique
  violation by the index name, `mapSlugViolation`). `PATCH …/nodes/{id} {slug}` changes a
  root's slug (a non-root → 400; `""` → 400). **Renaming a root never changes its slug.** A
  copy of a group gets no slug. Audit: the slug rides on `inventory.root.create`,
  `inventory.node.duplicate`, `inventory.node.update` and `inventory.import` (`rootSlug`).
  `InventoryRoot.slug` and `InventoryNode.slug` are REQUIRED in the contract ('' on
  non-roots). Reads: admin **`GET /admin/inventory/by-slug/{slug}`** → `InventoryTree` (404
  unknown; a retired root still reads); public **`GET /inventory/by-slug/{slug}`** (tenant
  required, auth optional, apex 404) → **`PublicInventory {root: {id, name, slug}, traitDefs,
  nodes, permitTypes: [{id, name, slug, nodeIds}]}`** (`Service.PublicBySlug` →
  `Snapshot.forRoot`): the union of the active types' links into the tree, active nodes only,
  counts over those units, never a holder; each type lists its linked node ids in the tree (only
  active ones), so the web knows which types sell a unit. Unknown slug, a retired root, or no
  active type selling an active node of the tree → 404. Tests:
  `db/migrate_inventory_slugs_test.go`, `inventory/slugs_test.go`,
  `api/inventory_slugs_e2e_test.go`. A taken-slug message drops one trailing "." from the
  holder's name, so "Ryder St." does not end in "..".
  **Web.** The builder is at **`/admin/inventory/:slug`**: `AdminInventoryTree` reads by slug;
  a UUID in the path (old links) reads by id and `navigate(replace)`s to the slug URL (query
  kept). A reload of the same tree reads by id, so a slug change keeps working and moves the
  page to the new URL. Every in-app link to a tree uses the slug (list rows, New inventory, the
  import result, which reads the list back because the server may add `-2`). The root's panel
  (`InventoryNodePanel`) has a **Link** field saved with the same `SaveButton` (400/409
  inline) and "Public page: /inventory/{slug}" with a **Copy** button. New inventory and the
  import wizard's new root fill the slug from the name (`lib/slugify`) until the admin edits
  it (`slug` / `rootSlug`). The public page **`/inventory/:slug`** (`pages/InventoryPage.tsx`,
  title = the root name, "Places" while loading and in the webui `routeTable`) shows the
  `InventoryBrowser` (public mode, harbor map) and, on an open unit, one link per permit type
  that sells it (`typesForUnit` in `inventory/tree.ts`: the type links the unit or a group
  above it): "Apply for this" for one type, "Apply · {type}" for several → `/apply/{typeSlug}?unit={id}`.
  404 → "We could not find these places" with a link to `/available`. `/available` links each
  tree of the chosen type to its page ("Each place has its own page"). Tests:
  `pages/AdminInventory.test.tsx` (slug + UUID redirect, link save + 409, New inventory slug),
  `pages/InventoryPage.test.tsx`, `pages/Available.test.tsx`, `pages/AdminInventoryImport.test.tsx`,
  `internal/webui/embed_test.go`.
- **Spreadsheet import (`inventory/import.go`).** **`POST /admin/inventory/import`** (admin)
  takes `InventoryImportRequest {rootId | rootName (exactly one), traitDefs, units: [{code,
  group?, traits?, point?: [lng, lat]}]}` (≤ **5000** units; the web parses the CSV and sends
  only these place columns). ONE `WithTenantTx`: a new root under `LockInventoryRootOrder`, an
  existing one under its root lock. Trait defs MERGE into the root's schema (`mergeTraitDefs`: a
  new key is added, an existing key keeps its label and type — a different type → 400 `field:
  traitDefs` — and new select choices are appended; choices are trimmed, empty and repeated
  ones dropped, and a NEW select key with no choice left is refused). Each group is found by its trimmed name
  among the root's direct child groups (an active one first), else created last. **A retired
  group takes no new unit and no moved unit** → row error `field: group` "Ryder St. is
  retired. Restore it or use another group name." (its own units still update). Each unit is found by `code` in the
  municipality (`ListInventoryNodesByCodes`): new → created last in its group (or straight under
  the root when no group), `name = code`; under THIS root → traits merged (the file's non-empty
  values win), point set when given, moved when a different group is named (no group named = it
  stays); under ANOTHER root → a row error. Rows are written in two set statements
  (`InsertInventoryUnits` / `UpdateInventoryUnits`, parallel arrays over `generate_series` —
  sqlc does not take a multi-argument `unnest`); 2000 units take well under a second. A point is
  checked in Go (`pointGeoJSON`: finite, inside lng ±180 / lat ±90), which is the same check
  `CheckGeoJSON` makes for a Point, without a round trip per unit. **All or nothing:** any row
  problem (no code, a code twice in the request, a code of another inventory, a bad group name,
  a bad point, a trait value that does not fit the merged schema) → **400 `InventoryImportError`
  = `{message, field?, rowErrors: [{index, code, field, message}]}`** (at most 100 rows listed,
  the message counts them all), nothing written. The cheap row problems (code, duplicate,
  group name, point) are returned BEFORE the transaction: no lock, no root, no trait defs. Request-level refusals (`rootId`/`rootName`,
  `units`, `traitDefs`) use the same body with `field`. Success → `{rootId, created, updated,
  groupsCreated}` and one `admin_audit_log` row `inventory.import` with the counts, the root's real name and
  `newRoot`.
  `cleanTraitDefs`/`writeTraitDefs` (in `mutate.go`) are shared with `SaveTraitDefs`.
- **Import wizard (web, `/admin/inventory/import`, "Import places",
  `pages/AdminInventoryImport.tsx`; an "Import places" link on `/admin/inventory`).** One page,
  four numbered sections that appear once a file is loaded: **Upload** (CSV) → **Rows** (header
  row, auto-found under title rows; an optional "column = value" filter with the distinct values)
  → **Columns** (an existing inventory or a new name, the code column + "take the code before
  ' - '", the group: none / a column / the code without its number, the GPS column, and trait
  rows: name, type, and "the whole cell" or "find one of these choices" — the admin types the
  choices, nothing is preset) → **Preview** (unit and group counts, the first units, and the
  problems: duplicate codes and two traits with the same key BLOCK the Import button; "Check the
  group name: X (N places)" for a small group (`smallGroups`: under half the median group size,
  or 1), rows left out, no trait found, GPS not read — each list capped at 50 lines + "and N
  more"; with an existing inventory, how many codes it will update). A mapped column whose header
  looks like a person field (`looksPersonal`: owner, name, email, phone, address, balance,
  occupant) gets a warning, not a block. **Lines are the SPREADSHEET's line numbers:** `parseCsv`
  keeps blank rows (`skipEmptyLines: false`; only trailing blank rows go), and only
  `detectHeaderRow`/`buildImport` skip them. A 400 with `rowErrors` lists each with its line
  (`ImportPreview.unitRows` maps a unit index back to its data row); any change to the request
  clears old row errors; success shows the counts and a link to the tree. The first guesses come
  from `guessMapping` (columns named Type, Location and GPS) and `guessCode` (the first column
  whose cells mostly look like "001 - …"); **`guessCode` runs again on the FILTERED rows when the
  filter changes**, because a sheet mixes places with different codes (docks and moorings have no
  " - "). Choice regexes are built once per mapping (`choiceMatcher`). `buildImport` drops a trait
  that has no value in any row (the server refuses a select trait with no choices). The preview
  shows each trait's values with counts (`traitValueCounts`). "Find one of these choices" is
  offered only for a Choice or Text trait. The request
  type is the generated `InventoryImportRequest` (the 400 body is `InventoryImportError`). No `<form>` on the page.
- **Add units (web) is rows.** `InventoryNodeActions` → "Add units" shows one fieldset per row
  (Name prefix · First number · How many · First code · one select per SELECT trait of the
  tree) and "+ Add another row"; it always sends `rows`. The first code is pre-filled with the
  code after the highest digits-only code in the tree (`nextCode` in `inventory/admin.ts`, width
  kept); a new row starts after the last row's codes (`codeAfter`). Rows whose code ranges
  overlap are refused before sending (`overlappingRows`). A server message "Row N: …" shows under
  that row's field (`code` → the First code field); a code clash with no row number goes to the
  row whose range holds the named code (`rowForCode`). **Codes in the builder:** the tree
  list, `BrowserList` (so `/available` and Apply), the panel heading and breadcrumb, and
  `pathLabel` (so Apply's "Chosen" line) name a unit by `unitTitle` (the code, else the name).
  The node panel has a **Code** input for units, saved with the same `SaveButton` (`""` removes
  it); a 409 shows under the field.
- **Web.** `inventory/tree.ts` (pure: build tree, counts under a trait filter, path) +
  **`InventoryBrowser`** (`BrowserList` drill-down with breadcrumb + per-level open counts, a
  trait filter row, and a `HarborMap` panel; `mode public|apply|admin`) — the ONE browser, used by
  `/available`, Apply and Issue a permit. **`/available`** (`pages/Available.tsx`, "What's
  available", resident bar) — permit-type chips + the browser; "Apply for this" →
  `/apply/{slug}?unit={id}`. **Apply** (`PermitChoice`) preselects `?unit=` and says so when the
  linked unit is gone; a 409 reloads the types so the taken unit shows as taken. **Harbor map:**
  the inventory layers (`inventory/mapLayer.ts`) are added when
  `/inventory/available` answers (the map does not wait for it). They have one count marker
  ("Washington Ave · 11 open"; green with something open, **red `#dc2626` with nothing open**) per group that has its own place (`groupMarkerAt`): a group with its
  own Point → that point; with its own Polygon/MultiPolygon → its `markerPoint`; with no own geom
  but a DIRECT unit child that has its own point → its `markerPoint`. Any other group, a root with
  no own geom included, has no marker, so each location in a tree shows on its own. (It once made
  ONE marker per tree at the root's centroid, so a placed location never showed.) **The layer
  panel has ONE ROW PER TREE**, labeled with the root's name ("Kayak racks", green dot swatch;
  `inventoryTrees` → `MapData.inventoryTrees` → `inventoryTreeRows`), added late via
  `addLayerToggles().refresh`, right after Moorings. There is no single "Available" row. Every
  group and unit feature carries its tree's `rootId`; because all trees share the four
  `inventory-*` layers, a row hides its tree with a MapLibre **filter**, not layout visibility
  (`inventoryLayerFilters`: `["!", ["in", ["get","rootId"], ["literal", hidden]]]`, combined with
  `"all"` with the group layers' zoom rule `INVENTORY_GROUP_ZOOM_FILTER`). Every tree is on by
  default for everyone, admins included; each choice is saved per browser as `inventory:<rootId>`
  in `layerPrefs` (a saved choice wins). `renderHarborLayers` re-applies the filters from the saved choices on
  every data change (`hiddenInventoryRoots`), and the panel re-applies its own on `refresh`. **Picking on the
  map:** units with their own point (`geom` a Point) draw as dots (`inventoryUnitFeatures`; layer
  `inventory-units-pt`, green open / red taken, from zoom 16; the code label from zoom 17;
  `unitTitle` in `tree.ts` = the code, else the name). A group whose units ALL have points hides
  its marker from zoom 16 (`pointed`, from `pointedNodes`: one pass over the units with a parent
  index, linear in the units — the public map must not freeze on a 5000-unit tree; + a zoom filter); any other group keeps it. Each feature
  carries `typeIds` (comma-joined; MapLibre returns arrays as text — `parseTypeIds`). `HarborMap`
  calls `onInventoryGroupClick(nodeId, typeIds)` / `onInventoryUnitClick(unitId, typeIds,
  status)`. `Harbor` opens the side box's form through `usePermitChoice.choose(typeId,
  {levelId|unitId})` (the browser remounts on `focus.seq` and opens at `initialLevelId`); two
  selling types → "Which permit?" chips first; a taken dot flashes "097 · Taken"; an unknown
  type (types not loaded) flashes "Loading permits…". A click with no unit clears the chosen
  unit; `focus.seq` grows only when the type, level or unit changes (a repeat click keeps the
  filter). **While a mooring is being placed, the inventory layers do not answer** (no click,
  no pointer cursor), and `choose` to another type clears the mooring state. Test:
  `pages/Harbor.inventory.test.tsx` (HarborMap stubbed). **Admin:**
  `/admin/inventory` (`AdminInventory.tsx`, page title "Inventory", Manage Inventory in Engine Room) lists the trees;
  `/admin/inventory/:slug` (`AdminInventoryTree.tsx`, tabs **Places · Traits**, `?node=` opens
  a node) has the tree (`InventoryTreeList`, `InventoryNodeActions`: Add group, Add units,
  Duplicate, Move to…, Retire/Restore, Delete), the detail panel (`InventoryNodePanel`: name,
  traits via `DynamicField`, `InventoryShapeEditor` via `useMapEditor`, `SaveButton`, a holder
  link for a taken unit; retiring a held unit warns first) and `InventoryTraitsEditor`; API
  helpers in `inventory/admin.ts`. The permit-type builder's **Sells from** tree is
  `InventoryTreePicker` (see "Permit types").
- **Shared GPS + the missing-GPS flag (migration 0089, `shares_location`).** A node's
  **effective GPS** is its own point, else the point of the nearest ancestor group whose
  `inventory_nodes.shares_location` flag is on and that has its own point. The flag is a flag,
  never a copy: the places beneath keep no point of their own, so moving the group's point moves
  them with it, and a place with its own point overrides. A kayak rack (a group) places one
  point and shares it with its spots; a floating dock leaves sharing off and each slip keeps its
  own point. `UpdateInventoryNode` COALESCE-sets `shares_location`; `UpdateNode` allows turning
  it **on** only for a **group that has its own geom** (else 400, field `sharesLocation`); it
  rides the existing `inventory.node.update` audit (no new feed kind). `ListInventoryNodes`
  selects it; the `Node`/`InventoryNode` contract carries `sharesLocation`. **Web:** the pure
  `effectiveGps`/`gpsMissing`/`canShareLocation`/`gpsText` helpers (`inventory/tree.ts`); a small
  amber **"GPS missing"** button on a tree row with no effective GPS (a **unit** nags when it has
  no effective point; a **group** nags only when it has no own point, inherits none, **and** no
  place beneath it is placed — so a dock whose slips are all placed never nags); the kebab
  **"Spots inherit this location's GPS"** / **"Stop sharing GPS"** on a group that has its own
  point (`InventoryNodeActions`); and the effective coordinates near the map in the detail pane
  (`InventoryNodePanel` → `GpsLine`, e.g. `42.0506, -70.1831 (inherited from Washington Ave)`).
  Spec: `docs/superpowers/specs/2026-10-23-inventory-gps-inheritance-design.md`. Tests:
  `db/migrate_inventory_shares_location_test.go`, the share rule in `inventory/*_test.go`, web
  `inventory/tree.test.ts` + the badge/toggle cases in `pages/AdminInventory.test.tsx`.
- **Known limits:** the builder's Move is same-tree only (the API allows a move to another
  root); the builder map draws only the shape being edited, not the other nodes' shapes; the web
  suite under heavy parallel load runs 10–25× slower than alone (convention #17's wait budget
  covers it).
- **Tests:** `db/migrate_inventory_test.go` (up/down, spot ids and permit links survive, RLS, the
  pre-check, the down warning), `db/migrate_inventory_codes_test.go` (0080 index, empty codes
  repeat, down), `inventory/{tree,service,service_rules,codes,codes_service}_test.go`,
  `api/inventory_import_e2e_test.go` (import a made-up sheet, re-import updates + moves without
  duplicates, other-root code / duplicate code / bad choice / type clash / > 5000 refusals with
  nothing written, 2000 units, resident 403, audit), `inventory/import_test.go`,
  `api/inventory_e2e_test.go` (build, bulk, duplicate, traits, move, codes + the code in
  `spotLabel`, multi-row bulk with codes, code 409, retire/delete rules, no
  holder on the public read, 403/apex 404) + `inventory_sell_e2e_test.go` (two types on
  overlapping nodes, exact-unit apply + grant, cross-type double sale → 409, the waitlisted auto-assign in tree order), `permit_renewal_e2e_test.go`
  (a revoked permit does not renew: 409, stays revoked), the moved
  capacity/apply/revoke/issue e2e tests, `applications/create_permit_err_test.go`; web
  `inventory/{tree,mapLayer,admin}.test.ts`, `pages/{Available,AdminInventory,AdminInventoryImport,Apply,AdminPermitTypes,Harbor.inventory}.test.tsx`, `inventory/importParse.test.ts`,
  `issue/IssuePermitPage.test.tsx`.

## Vessels (built — Phase 1a + 1b + 2)

First-class **vessels** owned by global identities (an admin can own vessels the same way),
or recorded by staff with an unknown owner. A user owns many; each has a **type** (kayak, powerboat, …) that drives an
**intelligent expanding form** — pick the type + flip a per-vessel **`commercial`** flag and
the right fields show/become-required. Code lives in `internal/vessels` (the catalog/CRUD +
the Phase 1b HM reads; the Phase 2 configurator).

> **GLOBAL (identity-owned) since migration 0053 (unified identity, Phase C):** `vessels` and
> `insurance_policies` are **NOT tenant-scoped** — no `tenant_id`, no `user_id`, no RLS. They are
> owned by the global **`identity_id`** and shared across every municipality the person uses.
> Since migration **0093**, a discovered vessel can have a null owner identity; insurance stays identity-owned. An HM
> sees them ONLY through a **usage link** — a vessel/policy referenced by an application/permit or an explicit vessel registration at
> the HM's tenant (`ListVesselsUsedAtTenant` / `…ForIdentity` + the insurance variant, rooted in the
> RLS-scoped `permit_applications`/`permits`). There is NO `tenant_id` backstop: every HM read MUST
> go through the usage join. `vessel_types`/`vessel_type_fields` STAY tenant-scoped (RLS) — the
> per-municipality catalog. Self-service is keyed by identity; vessel reads use the **denormalized
> `vessel_type_name`/`vessel_type_slug`** (no RLS join), and the vessel keeps **`origin_tenant_id`**
> (the catalog whose schema validates an owner edit — NOT an isolation column).
> **`documents` (migration 0059) follows the SAME global identity-owned pattern** — non-RLS,
> `identity_id`-owned, HM-visible only via the usage-link (`DocumentReferencedInTenant`). See
> "Document requirements (built)".

- **Tables:**
  - `vessel_types` / `vessel_type_fields` — the per-municipality catalog (tenant-scoped, RLS
    `ENABLE`+`FORCE`, `tenant_isolation` policy — migration **0032**). `vessel_types`: `name,
    slug UNIQUE(tenant_id,slug), position, built_in, active, insurance_show
    (never|always|commercial), insurance_required (optional|required|required_if_commercial)` (the
    `insurance_*` columns are the **type-level** insurance-picker policy, not a schema field).
    `vessel_type_fields`: `vessel_type_id, field_key, label, field_type
    (text|number|date|select|boolean), show (always|commercial), requirement
    (optional|required|required_if_commercial), options jsonb, position, built_in`,
    `UNIQUE(tenant_id, vessel_type_id, field_key)` — the `show`/`requirement` knobs drive the
    "intelligent expand" (effective-visible/required are pure functions of `(field, commercial)`).
  - `insurance_policies` — **GLOBAL, reusable**, identity-scoped (a fleet's business policy entered
    once, linked by many vessels): `identity_id, insured_name, provider, policy_number,
    effective_date, expiry_date` (migration 0053 dropped `tenant_id`/`user_id`/RLS) + the 0087 certificate and coverage columns (see "Insurance certificate reading").
  - `vessels` — **GLOBAL**, identity-owned: `identity_id, origin_tenant_id, vessel_type_id,
    vessel_type_name, vessel_type_slug, name, length_ft (CHECK > 0), commercial,
    insurance_policy_id (FK, ON DELETE SET NULL), field_values jsonb` (migration 0053 dropped
    `tenant_id`/`user_id`/RLS; `tenant_id`→`origin_tenant_id`; 0047 added the denorm type +
    `identity_id`). Core columns = name/length/commercial/insurance + the type FK; **everything else
    lives in `field_values` keyed by `field_key`** (NOT a row UUID — unlike applications, which key
    by the field UUID), driven by the type's schema.
- **Seeded smart defaults:** `vessels.SeedDefaults` (`seed.go`, idempotent per-tenant — no-op
  if any vessel type exists, RLS-scoped via `WithTenantTx`) inserts **7 built-in types**
  (Kayak/Canoe/Paddleboard, Dinghy/Tender, Powerboat, Sailboat, Personal watercraft,
  Commercial/working vessel, Other) + their default field schemas from the built-in field
  catalog (`catalog.go`). Wired into **`platform.Service.Create`** (post-commit, exactly like
  `permits.SeedMooringType` — separate connection needs the tenant row visible) so every
  super-admin-created municipality gets them automatically; the dev/prod seed SQL
  (`backend/seed/*.sql`) seeds the demo tenants the same way. Municipality-scoped (RLS) — one
  HM's types never touch another's.
- **`internal/fields`** — the neutral pure field-validation package (`FieldDef`,
  `ValidateFieldValues`, `DecodeOptions`, `MarshalFieldValues`) **extracted from
  `internal/applications`** so `vessels` reuses the typing/required rules without
  cross-importing the domain package (layering / cycle risk). Both `applications` and `vessels`
  import it (convention #15).
- **Validation** (`validate.go`, pure `ValidateVessel` — server is the source of truth):
  `length_ft > 0`; builds the **effective** `[]fields.FieldDef` from only the visible fields
  (`show=always` or `commercial`+checked), marks effective-required
  (`requirement=required`, or `required_if_commercial`+`commercial`), reuses
  `fields.ValidateFieldValues`; **rejects unknown `field_values` keys** (→ 400); enforces the
  **type-level insurance** rule (effectively-visible + required ⇒ a policy must be linked →
  `ErrInsuranceRequired`). Sentinels: `ErrBadRequest`/`ErrInsuranceRequired`/`ErrInvalidInsurance`
  → 400, `ErrVesselTypeUnknown` → 404, `ErrNotOwner` → 403. The service additionally verifies a
  linked policy **belongs to the acting user** (RLS-scoped). All `Service` methods
  (`ListTypes`, `ListMine`/`Get`/`Create`/`Update`/`Delete`, insurance CRUD) run in
  `WithTenantTx`, holder-scoped.
- **OpenAPI/endpoints:** the old application-intake `Vessel` schema (`{name,type,loaFt}`) was
  renamed `VesselIntake`, freeing `Vessel` for the first-class entity (new
  `Vessel`/`VesselType`/`VesselTypeField`/`VesselInput`/`InsurancePolicy`/`InsurancePolicyInput`).
  Schema-read (tenant required, auth-optional → 404 at the apex): `GET /vessel-types` (active
  types + schema + `insurance_*` settings). Self-service (`RequireTenant`+`RequireAuth`,
  holder-scoped to `user_id = me`): `GET /vessels/mine`, `POST /vessels`,
  `GET/PUT/DELETE /vessels/{id}` (DELETE is a SOFT remove since 0084 — see "Vessel photos, the
  vessel page, and vessel removal"), `GET /insurance-policies/mine`, `POST /insurance-policies`,
  `PUT/DELETE /insurance-policies/{id}`. Handlers in `internal/api/vessel_handlers.go`.
- **Web:** the shared **`web/src/ui/DynamicField.tsx`** (the per-field text/number/date/
  select/boolean render switch, **extracted from `Apply.tsx`** and parameterized on the
  value-map key — Apply keys by field UUID, the vessel form by `field_key`; consumed by both,
  convention #15). **`web/src/pages/MyVessels.tsx`** (`/account/vessels`, `RequireAuth`) — a
  list + a smart **`VesselForm`** where the chosen type + the `commercial` checkbox drive which
  fields render/are-required (re-evaluated live), always-present name/length, and a reusable
  **insurance-policy picker** (select existing or add inline) gated by the type's `insurance_*`
  settings. Linked from the boater overlay on `Harbor.tsx`. The **policy sub-form** is the
  shared **`web/src/account/PolicyForm.tsx`** (convention #15) — insured name (required) +
  provider + policy number + effective/expiry dates, handling BOTH create (POST) and edit
  (PUT) via an optional `editing` prop + `onSaved(policy)` callback; it validates insured-name
  presence and (when both dates are set) effective ≤ expiry. **`web/src/pages/MyInsurance.tsx`**
  (`/account/insurance`, `RequireAuth`) is the boater's reusable-policies CRUD page (list ↔
  form master-detail mirroring `MyVessels`): list with an **"Expired"** badge when
  `expiryDate` is past, add/edit via `PolicyForm`, per-row delete (`window.confirm` →
  `DELETE /insurance-policies/{id}`). Both `MyVessels` (inline "Add a policy") and
  `MyInsurance` consume `PolicyForm`. Linked from the boater overlay on `Harbor.tsx`
  ("My insurance") and from the vessel form's picker ("Manage policies").
- **HM read surfaces (usage-link scoped over the GLOBAL vessels — migration 0053):** the
  harbormaster sees a person's global vessels/insurance ONLY where they are USED at the HM's tenant.
  - **`GET /admin/vessels`** (`vessels.Service.ListForTenant` → **`ListVesselsUsedAtTenant`**) —
    vessels referenced by an application/permit at this tenant, with the owner (email/name from
    `identities`) as `AdminVessel` rows (`userId` = the owner identity); tenant-admin only. A vessel
    with no usage link here is invisible. Migration 0092 also admits vessels explicitly registered here by staff.
  - **Broadened `GET /admin/users`** — a new **`ListTenantUsers`** query
    (`backend/queries/auth.sql`: role filter via `sqlc.arg(role)` ∈ {all,admin,user} + a
    `LEFT JOIN` vessel count **by identity_id**, a global count) → `auth.Service.ListTenantUsers` →
    the rewired `ListAdmins` handler (keeps `operationId: listAdmins`; additive **`?role`** param
    [default `all`] + maps **`vesselCount`** onto `AdminUser`). **`ListTenantAdmins`/`auth.ListAdmins`
    is UNTOUCHED** — the platform console (`platform_handlers.go` municipality detail) still uses the
    admins-only read.
  - **`GET /admin/users/{id}/vessels`** (`vessels.Service.ListForUser` → **`ListVesselsUsedAtTenantForIdentity`**)
    — the member's vessels USED at this tenant. The handler resolves the membership id → its
    `identity_id` first (`resolveMemberIdentity`).
  - **`GET /admin/users/{id}/insurance`** (`vessels.Service.ListPoliciesForUser` →
    **`ListInsuranceUsedAtTenantForIdentity`**) — the member's policies linked to a vessel used at
    this tenant, read-only.
  - **`GET /admin/users/{id}/profile`** (operationId `getAdminUserProfile`, handler
    `GetAdminUserProfile` in `profile_handlers.go`) — any tenant user's applicant profile
    (schema + values) as `MyProfile` (`{fields, values}`), read-only. Backed by
    `profile.Service.GetProfileForUser(tid, userID)` (combines `ListProfileFields` +
    `GetUserProfileValues` in one `WithTenantTx`; RLS scopes to the tenant — mirrors
    `vessels.ListPoliciesForUser`). Gate: extends `profile_e2e_test.go` (admin 200 with the
    fields + the user's values incl. the address; non-admin → 403).
  - All five are realm-restricted (tenant admin only — `RoleAdmin` at the host, else 403; vessels/insurance reads are usage-link-scoped, profile is RLS-scoped).
    Handlers in `internal/api/{admin_handlers,vessel_handlers,profile_handlers}.go`; routes wired
    under the `RequireAdmin` group (`router.go`). Gate: `admin_vessels_e2e_test.go` (directory +
    counts + all-vessels + role filter + per-user insurance + 403/401).
  - **Web:** `pages/AdminVessels.tsx` (`/admin/vessels`) — a flat all-vessels table (owner ·
    type · name · LOA · commercial badge · registration/town-permit). `AdminUsers.tsx`
    broadened from "Manage admins" to a **users directory** (heading/title "Users";
    All/Admins/Boaters filter via `?role` + per-row vessel counts; re-pointed to the generated
    `AdminUser` type). The user page (now `people/PersonPage.tsx`, admin mode; convention #20) shows the account header (**Email ·
    Role · Display name · Status · Email verified · Vessels** count), a read-only **"Profile"**
    section via `GET /admin/users/{id}/profile` (each schema field's label → value, addresses
    comma-joined, empties as "—", "No profile information." when the schema is empty), and the
    user's vessels + insurance as **click-to-expand cards** (each card is an `aria-expanded`
    toggle button): a vessel expands to its full details (type/length/commercial + every
    `fieldValues` entry with a humanized title-cased key + the linked insurance policy inline)
    via `GET /admin/users/{id}/vessels`; an insurance policy expands to all fields (insured
    name/provider/policy #/effective/expiry/status) via `GET /admin/users/{id}/insurance`. Both
    keep the collapsed summary (vessel cross-references its linked policy → "Insurance:
    {insuredName}" / "No insurance"; policy shows a red "Expired" pill when past expiry). The
    Harbor admin overlay gains an **"All vessels"** link and renames "Manage admins" → **"Users"**.
- **Vessel-type configurator (Phase 2 — no migration; reads/writes Phase-1a's tables):** the HM
  edits the per-municipality catalog (the per-type field schema + custom fields/types + the
  insurance policy + per-field Show/Required knobs). Code: `internal/vessels/types_admin.go`
  (`ListAllTypes`/`GetTypeBySlug`/`BuiltInFields`/`CreateType`/`UpdateType`/`DeleteType`) +
  `internal/api/vessel_type_handlers.go` + `router.go`. **Endpoints** (`auth.RequireAdmin`,
  `RoleAdmin` at the host, RLS-scoped): `GET /admin/vessel-types` → an `AdminVesselTypeCatalog`
  (`{types, builtInFields}` — ALL types incl. inactive as `AdminVesselType` rows [each with its
  full field schema + `vesselCount`], plus the built-in field menu `builtInFields` as
  `BuiltInVesselField`s); `GET /admin/vessel-types/by-slug/{slug}` (→ one `AdminVesselType`,
  unknown → 404); `POST /admin/vessel-types`; `PUT /admin/vessel-types/{id}`;
  `DELETE /admin/vessel-types/{id}`.
  - **Atomic field-set replace** mirrors the permit-type builder: `UpdateType` runs
    `DeleteVesselTypeFields` + `writeTypeFields` in ONE `WithTenantTx` (`Fields != nil` ⇒
    replace), core columns COALESCE-partial (`sqlc.narg`).
  - **Server-enforced built-in integrity** (server is the source of truth): `prepareFields`
    **derives** a built-in field's label/type/options from the catalog (`catalogLookup`),
    overriding client input; a built-in **type's slug is immutable** (a slug change is silently
    dropped, not an error) and it **cannot be deleted** (`ErrBuiltInType` → 409); a custom type
    **in use** by a vessel can't be deleted (`CountVesselsForType > 0` → `ErrTypeInUse` → 409). The
    per-field Show (`always`/`commercial`) + Required (`optional`/`required`/
    `required_if_commercial`) knobs and the type-level `insurance_show`/`insurance_required` are all
    editable. Slug: malformed → `ErrInvalidSlug` (400), per-tenant duplicate → `ErrDuplicateSlug`
    (409); unknown id/slug → `ErrTypeNotFound` (404). **`builtIn` is additive-optional on the
    `VesselTypeField` OpenAPI schema** — the boater `GET /vessel-types` read ignores it.
  - **Web:** `web/src/pages/AdminVesselTypes.tsx` (`/admin/vessel-types` + `/:slug`) — the builder
    mirroring `AdminPermitTypes`: per-field Show/Required selectors, the type-level insurance
    settings, "add built-in field" (from the catalog menu) + "add custom field", built-in guards
    (slug read-only, no delete, built-in field label/type read-only), one atomic Save. The Harbor
    admin overlay (`Harbor.tsx`) gains a **"Vessel types"** link. **Phase 1a's boater form picks up
    schema edits automatically** (it renders from `GET /vessel-types`).
- **Mooring-application integration (built):** the apply flow + `/moorings/validate` resolve the
  chosen vessel **by the acting global identity** (`AuthedIdentityID` / `GetVesselForIdentity`) to
  size the reserved radius from `length_ft` and snapshot the vessel onto the application — see the
  swing-circle section. Vessels being global means a boater's vessel is reusable across every
  municipality they apply at.

### Add a vessel for a customer or unknown owner (issue #14; migrations 0092–0093)

- **Web:** `/admin/vessels` has **Add vessel** → `/admin/vessels/new` (`vessels/AdminVesselCreate`).
  Choose an active existing customer using `people/CustomerPicker`, or select **Owner unknown**, then reuse `account/VesselForm`.
  Save returns to the list, where the vessel links to its existing admin detail page.
  Changing customers clears the vessel form and insurance selection. Creating customers is outside this flow.
- **API:** `POST /admin/vessels` takes `AdminVesselInput` (`VesselInput` plus either `customerUserId`, the membership HERE, or explicit `ownerUnknown: true`).
  Requires a tenant admin and CSRF. `vessels.CreateForAdmin` resolves the active membership with RLS,
  validates the current town's active type, and uses the same `createTx`/`validateWrite` as personal creation.
  The customer owns the global vessel. No application, permit, charge, invoice or welcome email is created.
  Invalid fields return `ErrorResponse {message, field}`. Document references must belong to the owner on personal writes too.
- **Unknown owners (0093):** `vessels.identity_id` is nullable; no identity or placeholder person is created.
  `AdminVessel.userId` is null; owner email is empty and owner membership/name are null. Lists and detail use LEFT JOIN identities.
  The town registration remains mandatory for staff visibility. Personal account reads/writes reject the null owner.
  Discovery skips owner-document and insurance requirements, and rejects supplied references. Other vessel requirements still apply.
  Staff can add private photos; single/batch uploads and share edits refuse owner sharing on the server.
  The timeline remains readable; the composer and photo-share toggles are hidden. No owner email or thread is created.
  Owner assignment after discovery is not part of this change. Rollback 0093 refuses while null owners exist; never fabricate owners or delete records to roll back.
- **Visibility:** `tenant_vessel_registrations` has `(tenant_id, vessel_id)` as its primary key and forced RLS.
  The `tenant_vessel_usage` view combines application references and explicit registrations with
  **`security_invoker=true`**. Every underlying read applies the caller's RLS, including when the view owner is a superuser.
  Admin vessel lists, customer vessels, detail/photos/conversations, insurance and certificate authorization use this root.
  It does not expose the customer's other vessels or policies. Merely having an origin tenant or membership grants no visibility.
  Existing permit references still work without any backfill. A removed vessel stays visible to its town as before.
- **Insurance:** the admin form only offers the customer's policies already visible through this town's usage root.
  The service enforces both visibility and ownership. It cannot create a new policy or reach staff's personal insurance.
  If a type requires a policy and none is available, the customer must first share the required policy through the existing flow.
- **Documents:** `POST /admin/users/{id}/documents` uploads for an active customer HERE, with the existing size/type checks.
  It is documented in OpenAPI but hand-mounted for multipart streaming (excluded from Go strict-handler generation).
  `DocumentField` takes the selected membership in admin mode; uploaded documents belong to that customer's identity.
  Admin vessel creation accepts only that customer's uploads from this municipality.
  Unlinking or cancelling leaves the uploaded file in the customer's account. Owner deletion is unchanged.
  Staff download access begins once the document is referenced by a visible vessel; the query also checks document ownership.
- **Audit:** creation, town registration, `vessel.create` admin audit and the existing `vessel.added` feed event commit together.
  Customer uploads write `document.upload` audit and `document.uploaded` activity; an audit failure compensates the upload.
- **Verification:** `AdminVesselCreate.test.tsx` covers creation, validation, server errors, customer changes, cancel,
  document references, upload-in-progress protection and load retry. `TestAdminVesselCreateE2E` covers ownership, no permit/fee side effects,
  auth/CSRF, inactive/foreign customers and types, private insurance, documents, audit/feed, and cross-town detail access.
  `TestTenantVesselRegistrationsMigration` checks RLS on the table and security-invoker view, plus down/up.
  The main CI workflow (`ci.yml`) runs these with the complete backend suite on PostGIS (`vessel-registration.yml` was merged into it in b870bc6).
  No local app or database is needed. Migration down preserves vessels but drops the explicit town links;
  export registrations before a rollback if those links must be restored later.

### Vessel photos, the vessel page, and vessel removal (built; migration 0084, `internal/vessels/photos.go`, `web/src/vessels/`)

**Vessel details redesign (#134).** The decisions and acceptance details live in
`docs/designs/vessel-details/README.md`. Work on `vessel-details`, with `staging` as the PR base.
The shared owner/admin page uses facts left and history right on desktop; facts come first on phones.
`VesselHeader` supplies the photo, identifiers, owner contacts, policy/permit summaries and a single distinct permitted location.
`VesselFacts` uses configured field labels. Owners open `VesselForm` with Edit vessel details; Save and Cancel return to facts.
Staff have no new global vessel or policy write. Removed vessels show a dated banner and a message refusal.
`VesselPeople` reads only the accessible owner's municipal profile and the linked policy's agent.
`GET /[admin/]vessels/{id}/records` validates vessel access, then uses tenant-scoped record keys and existing permit/billing reads.
It returns each granted permit or ungranted application, including historical applications, with the ledger's payment state.
Several active permits and locations have explicit count summaries; the map never becomes a vessel Location field.
Issue a permit presets the authorized customer and vessel. Invalid presets never silently choose another vessel.
The issue endpoint retains its ownership validation. A validated return link opens the vessel after cancellation or issuance.
One `VesselHistory` combines conversation entries, authorized photos and the scoped admin Logbook's activity rows.
It uses source identities, newest-first local-day groups and All/Photos/Messages filters with distinct photo counts.
The activity component retains paging, polling and pause behavior. Vessel history keeps date/search/minor/order controls and its own three facets.
Main and person Logbooks retain their activity categories and person selection. Owners never mount that admin component.
`VesselPhotos` manages uploads and photo actions without a separate gallery. Header and history thumbnails open `VesselPhotoViewer`.
Header Add photos and the owner's `VesselHeaderPhoto` camera open one upload modal, without inserting a panel above the Logbook.
The camera preselects the profile-photo option. File selection does not upload until Add photos is confirmed.
Cancel resets the draft; a refusal retains captions and unsaved files. Partial-upload retries skip saved photos.
Uploads and the viewer share `ui/Dialog` for focus containment, an inert background, scroll lock and focus return.
Closing is disabled while uploads run. Message-composer attachments remain separate and retain their existing visibility rules.
`ui/PhotoDropzone` supplies visible Drop photos here targets in the upload modal and a compact composer variant.
It validates JPEG/PNG/WebP and the 20 MiB file limit for both picker and drops, tracks nested drag entry/leave,
blocks file navigation while mounted, and ignores disabled/busy drops. Invalid selections preserve the prior files and caption.
The viewer retains caption/share/profile/delete permissions, contains keyboard focus, closes with Escape and restores focus.
`MessageComposer` supplies shared UI to vessel, permit and general-message adapters without nested forms.
Permit Ask for a reply retains request-info transitions. General messages retain audience preview and confirmation.
Migration 0096 adds nullable `vessel_messages.email_requested/email_status`; historical messages acquire no inferred delivery evidence.
Staff vessel messages accept optional `notifyEmail`. Omission preserves notification behavior; false saves in app without an owner email.
`VesselThread.emailAvailable` supplies capability. Explicit email requests fail when unavailable. SMS remains outside this conversation API.
Email status records pending, provider acceptance, failure or unavailable confirmation. A sent badge does not claim delivery.
The migration down refuses recorded choices. API, SQL and generated clients change together.

Spec: `docs/superpowers/specs/2026-10-16-vessel-photos-design.md`. A person uploads photos of
their vessel and picks a **profile photo** that shows beside the vessel everywhere it is listed.
The harbormaster adds photos too (damage, tackle, the state before a storm), **shared with the
owner or not**. A person **removes** a vessel from their account; the harbormaster still sees it.

- **Tables (0084).** `vessel_photos` is GLOBAL (no tenant key, no RLS — like `vessels` and
  `documents`): `vessel_id` (CASCADE), `source` (`owner|harbormaster`), `tenant_id` (the
  municipality of a harbormaster photo; NULL for an owner photo), `uploader_identity_id` /
  `uploader_user_id`, `shared_with_owner`, `storage_key` + `thumb_storage_key` (in
  `storage.Store`, `vessel-photos/<vesselId>/<photoId>[.thumb.jpg]`), `content_type`,
  `size_bytes`, `width`/`height` (oriented), `caption` (≤ 300), `created_at`; a CHECK ties the
  source to the tenant and the sharing (an owner photo is always shared). `vessels` gains
  **`removed_at`** (set by the owner's remove, never cleared) and **`hero_photo_id`** (FK →
  `vessel_photos ON DELETE SET NULL`: deleting the profile photo clears it). The down refuses
  while a photo exists or a vessel is removed.
- **ONE visibility rule**, in SQL (`ListVesselPhotosForOwner` / `ListVesselPhotosForTenant`)
  and in Go (`photoVisibleTo`, pure): the **owner** sees owner photos and SHARED harbormaster
  photos; **a harbormaster at municipality T** sees owner photos and T's own photos — never
  another municipality's, shared or not. The owner may caption/delete only their own photos;
  a harbormaster only the municipality's (else 403 `ErrPhotoNotYours`). **The profile photo is
  the owner's choice** (`PUT /vessels/{id}/hero {photoId|null}`; a photo the owner cannot see →
  400 `field: photoId`); a harbormaster has no hero route. The feed's hero kind is `vessel.hero_set`.
- **Who reaches a vessel.** The owner: `vessels.Service.Get` reads the UNSCOPED `GetVessel`
  (as `Update` does): a different owner → `ErrNotOwner` (403, the same as an unknown id, so
  ids never leak); `removed_at` set → **`ErrRemoved` → 404** on every owner route. The
  owner-scoped `GetVesselForIdentity` gains `removed_at IS NULL`, so apply, issue and
  `/moorings/validate` refuse a removed `vesselId` with no code change; `ListVesselsByIdentity`
  excludes removed vessels. The harbormaster: the usage-link — `VesselUsedAtTenant(id)` (an
  application or a permit here, removed or not) then `GetVesselForTenant` (inside
  `WithTenantTx`; `owner_member_id` = the owner's membership HERE via a LEFT JOIN on `users`,
  which RLS narrows to this municipality, null for a non-member). Not used here → 404, never 403.
- **Upload (`image.go`, pure + tested).** JPEG, PNG, WebP only (HEIC → 415 "Use a JPEG or
  PNG photo."; Safari on an iPhone converts HEIC to JPEG when the input accepts
  `image/jpeg,image/png,image/webp`), ≤ **20 MB**, ≤ **50 photos per vessel per source** (the
  owner; each municipality), > **40 megapixels** → 400 (`image.DecodeConfig` before any decode).
  `Thumbnail` applies a JPEG's EXIF orientation (`exifOrientation`, a small APP1/IFD0 parser —
  no dependency) and scales the longest side to **480 px** (`golang.org/x/image/draw`,
  JPEG q85). **The original is stored as uploaded** (a damage photo is evidence). Order: the
  original, the thumbnail, the row; a failed insert deletes both objects; a delete removes the
  row first, then the objects (best-effort). `vessels.Service.SetBlob(store)` gives the
  service the object store (`main.go` and `map_e2e_test.go`); without it the photo routes 503.
- **Routes.** Owner (`RequireAuth`): `GET /vessels/{id}/photos`, `PATCH … /{photoId}
  {caption}`, `DELETE … /{photoId}`, `PUT /vessels/{id}/hero`; harbormaster (`RequireAdmin`):
  `GET /admin/vessels/{id}` (`AdminVessel` + `insurance`, + `ownerMemberId`), `GET … /photos`,
  `PATCH … /{photoId} {caption?, sharedWithOwner?}`, `DELETE … /{photoId}`. `GET /admin/vessels`
  lists removed vessels too (`removedAt`). The multipart **`POST …/photos`** (`file`,
  `caption`, admin `shared`) and the binary **`GET …/photos/{photoId}/image?size=thumb|full`**
  are **hand-mounted and NOT in the OpenAPI spec**, like `/documents`
  (`vessel_photo_handlers.go`; `readPhotoUpload`, `streamPhoto`). The image routes send
  `ETag "<photoId>-<size>"` + `Cache-Control: private, no-cache` and answer **304** to a
  matching `If-None-Match` AFTER the visibility check, so an unshared photo stops showing for
  the owner at once. Refusals are `ErrorResponse` with `field` (`photoRefusal`;
  `writeAPIErrorField`/`writeJSON` in `router.go`). `Vessel`, `AdminVessel` and `VesselDetail`
  carry `heroPhotoId` + `removedAt` (null on an owner read; a null is omitted from the JSON).
- **Audit + feed.** A harbormaster photo mutation runs in ONE `WithTenantTx`: the usage-link
  check, the photo row (global, written in the tenant tx), the `admin_audit_log` row
  (`vessel.photo.add|update|delete`; `target_user_id` = the owner's membership here;
  `detail` = `{vesselId, vesselName, photoId, shared?, caption?}`) and the feed row through
  `feed.RecordActing` (`auditPhoto`; `feed.AuditKind` returns false for `vessel.photo.*`,
  because one audit action maps to two kinds). Owner photo writes are global (`store.Queries()`)
  and record through `recordPersonal` after the write. Kinds (convention #21, `CategoryVessels`):
  `vessel.photo_added` (major), `vessel.photo_removed`, `vessel.photo_updated` (a caption),
  `vessel.photo_shared` (shares or unshares; the sentence says which), `vessel.hero_set` (all
  minor); `vessel.removed` is unchanged. The admin rows link to `/admin/vessels/{id}`.
- **The person's profile photo (migration 0085, `internal/people`, `internal/images`).** One
  picture per PERSON (the identity is global, so the photo is): `identities.photo_key`,
  `photo_thumb_key`, `photo_content_type`, `photo_updated_at` (the down refuses while a photo
  is set). **`internal/images`** is the shared thumbnail code (`Thumbnail`, EXIF orientation,
  `ErrTooManyPixels`; moved out of `vessels`): both photo kinds use it. `people.PhotoService`
  (`Set` writes the new objects, then the keys, then deletes the old objects; `Clear`; `Open`;
  `Stamp`/`ETag`) is given to the server with `SetPeoplePhotos` (`main.go`, `map_e2e_test.go`).
  Routes, hand-mounted (multipart + binary, not in the spec): `POST /me/photo` (`file`) → 200
  `{photoUpdatedAt}`, `DELETE /me/photo` (404 when none), `GET /me/photo/image?size=`, and
  `GET /admin/users/{id}/photo/image` (the member's, through `resolveMemberIdentity`; a
  non-member → 404). The ETag is the identity + `photo_updated_at` + size, so a replaced photo
  is never served from the old cache; **`Me.photoUpdatedAt`** and **`AdminUser.photoUpdatedAt`**
  (null = none) tell the web whether to draw a photo and bust its URL (`?v=`). Feed:
  `person.photo_updated` (minor; set, replaced or removed). Web: **`ui/PhotoPicker`** is the
  generic overlay button (a picture + the camera button + the hidden file input; the vessel
  `ProfilePhotoPicker` and `people/PersonPhotoPicker` wrap it); **`people/PersonAvatar`** is THE
  picture of a person (the photo, else initials on the brand color; `personPhotoUrl(mode,
  memberId, photoUpdatedAt)`), used by `PersonHeader` (an `avatar` slot), the account menu
  trigger (`ResidentBar`), the admin person page and the users list (`AdminUsers`: the name
  leads, the email is the quieter second line, since admins look people up by name); **`PersonPhotoPicker`** (+
  `RemovePersonPhotoButton`) uploads and then `refresh()`es the signed-in state so every
  avatar follows: on My profile (a "Profile photo" card) and in the My account header. The
  harbormaster never sets another person's photo. Tests: `db/migrate_identity_photo_test.go`,
  `images/image_test.go`, `api/person_photo_e2e_test.go`, the feed step, web
  `pages/MyProfile.test.tsx`, `people/PersonPage.admin.test.tsx`.
- **The owner is told through the vessel conversation** (it replaced the one-way
  `OwnerNotice` → `NotifyMember` announcement; see "Vessel conversations, the inbox and the
  vessel timeline"). A harbormaster photo that becomes visible to the owner (added shared, or
  shared later) writes ONE system entry in the vessel thread per request ("The harbormaster
  shared 2 photos."), unread for the owner, a bell item, and an email with the photos inline.
  A caption change, an unshare or a delete tells the owner nothing. Skipped for a non-member
  owner or a removed vessel. `messaging.NotifyMember` still exists but photos do not use it.
- **Web (`web/src/vessels/`).** `photoUrl.ts` (pure: `vesselPhotoUrl(mode, …)`,
  `vesselPagePath(mode, id)` — the viewer's OWN area, convention #20). **`VesselAvatar` is
  THE vessel picture** (the profile thumbnail, or a boat placeholder with `role="img"`
  "No photo of {name}"; `sm`/`md`/`lg`); nothing else renders a vessel image. **`ProfilePhotoPicker`** is the owner's avatar with an overlay button ("Add a profile
  photo" / "Change profile photo"): one click opens the file picker, the file is uploaded as a
  photo and made the profile photo in one go (`uploadVesselPhoto` + `PUT /vessels/{id}/hero`),
  then `onChanged(heroPhotoId)` tells the parent. Personal area only (the harbormaster cannot
  set the profile photo): `VesselCard` (My account passes
  `onHeroChanged`) use it; the admin area draws the plain `VesselAvatar`. The avatar sits
  BESIDE the card's expand button, never inside it (a button in a button is invalid HTML).
  **`uploadPhoto.ts`** (`uploadVesselPhoto(mode, vesselId, file, {caption, shared})`) is the
  ONE multipart upload call; it returns the server's message on a refusal. `VesselPhotos` is
  the photo manager in both modes (upload with a caption and, admin, "Share these with the owner";
  the source line: "Added by the {municipality} harbormaster" for the owner, "Shared with the
  owner" / "Not shared with the owner · {name}" for the admin; a dialog with the full image,
  caption `SaveButton`, **Make profile photo** (personal only), the share checkbox (admin, own
  photos), Delete (click twice); a 4xx shows the server's message in a `role="alert"`).
  **`VesselPage`** (`mode`): `/account/vessels/:id` (`RequireAuth`: the header with the `lg`
  avatar, facts with an in-place `VesselForm` editor, the combined Logbook,
  and **Remove this vessel** in two clicks) and `/admin/vessels/:id` (`RequireAdmin`:
  the owner as a link to `/admin/users/{ownerMemberId}` when set, "Removed by the owner on
  {date}", read-only facts, contacts, permits, insurance and the combined Logbook). `MyVessels` rows are `RowLink`s with the
  `sm` avatar (Edit/Delete moved to the page); "Add a vessel" opens the new vessel's page on
  save. `AdminVessels` has a search box (`filterVessels`, pure: boat, type, owner, email,
  registration / town permit) and a **Removed** badge. `VesselCard` takes `mode`, shows the
  avatar, an **Open →** link and the Removed badge (`VesselLike` gains `id`, `heroPhotoId?`,
  `removedAt?`); `PersonPage` and `PermitRecord` pass their mode. `VesselForm` now passes each
  field's `config` to `DynamicField` (a document-type vessel field's accepted types and
  instructions were ignored before). The webui `routeTable` has both `/…/vessels/:id` rows.
- **Tests:** `db/migrate_vessel_photos_test.go` (0084 up, the CHECKs, the hero FK, down and
  its refusals), `vessels/image_test.go` (the eight orientations, thumbnail sizes, the
  megapixel guard), `vessels/photos_test.go` (the visibility rule, the sentences, the upload
  checks), `api/vessel_photos_e2e_test.go` (the whole walk-through: limits, thumbnail,
  ETag/304, hero, the usage-link, private vs shared, a second municipality, the 50 limit, the
  removed vessel on every route and on apply), the five kinds in `activity_feed_e2e_test.go`,
  `api/vessels_e2e_test.go` (the removed contract); web `vessels/{photoUrl,filterVessels}.test.ts`,
  `vessels/VesselPage.{personal,admin}.test.tsx`, `pages/{MyVessels,AdminVessels}.test.tsx`.

## Applicant profile (built — `internal/profile` + `internal/applications` + web)

A per-tenant HM-configurable **applicant profile-field schema** (mirrors the vessel-type field
schema), **GLOBAL identity-owned profile values**, the completeness helper, **progressive capture
at apply**, and **conditional grant**. Phase 1 is the schema + seed + reads + `ProfileComplete`;
**Phase 2 (built)** wires apply-time enforcement + conditional grant + auto-clear (see "Phase 2"
below). Web (Phases 3/4) built.

> **Profile VALUES are GLOBAL (identity-owned) since the unified-identity work (migrations 0045 +
> 0054).** A person fills their profile ONCE; it lives on `identities.profile_values` (keyed by
> `field_key`) and follows them to every municipality. The profile-field SCHEMA stays per-tenant
> (`profile_fields`, RLS) — each municipality renders ITS schema against the person's global
> answers, so a new municipality asks only for any field IT requires that isn't already filled. The
> `profile.Service` (GetProfile/SaveProfile/GetProfileForUser) + `applications.Submit` + the
> conditional-grant/waitlist/detail reads all key by **identity**; admin paths resolve
> membership→identity (`resolveMemberIdentity`). full_name syncs to `identities.display_name`. The
> conditional-permit clear stays **tenant-scoped** (per-tenant schema), evaluated against the
> current tenant's membership. (Migration 0054 dropped the old `users.profile_values`/`display_name`.)
> **Apply auto-joins:** a logged-in identity applying at a municipality where it has no membership
> yet is auto-joined (a `users` membership is created, role `user`) and reuses its global identity
> (vessel + profile) — never a duplicate account, never re-entering data. Proven by
> `internal/api/cross_municipality_apply_e2e_test.go`.

- **New `address` field type** (`internal/fields`): `ValidateFieldValues` gained a
  `case "address"` — the value must be a JSON object; a **required** address requires non-empty
  `street`/`city`/`state`/`zip` (`street2` optional); an optional address may be absent/empty but
  a present value must be a well-formed object. It does its OWN required check (the generic
  `isEmpty` returns false for `{}`, so it would wrongly pass). `fields.AddressComplete(v)` is the
  exported pure helper (reused by `ProfileComplete`).
- **Tables** (migration **0038**): `profile_fields` (tenant-scoped, RLS `ENABLE`+`FORCE`,
  `tenant_isolation` policy, `UNIQUE(tenant_id,field_key)`): `field_key, label, field_type
  (text|number|date|select|boolean|**address**), requirement (optional|required), options jsonb,
  position, built_in`. Plus `users.profile_values jsonb` (0038; **moved to `identities.profile_values`
  and dropped from `users` in migration 0054 — profile is global now**) and
  `permits.conditional boolean NOT NULL DEFAULT false`. 0038 **backfills the 4 default built-in
  profile fields** for every existing tenant (idempotent per-tenant `DO` block, mirrors 0033):
  `full_name` (text, required), `mailing_address` (address, required), `phone` (text, optional),
  `seasonal_address` (address, optional). Added to `sqlc.yaml`'s schema list. Down:
  `DELETE FROM profile_fields` + drop the two columns + drop the table.
- **Service** (`internal/profile`): `Service{store}` + `NewService(store)`; a `ProfileField` DTO
  + the built-in catalog (`catalog.go`). All methods in `WithTenantTx` (RLS):
  - `GetSchema(ctx,tid) (fields, builtIns, err)`.
  - `SaveSchema(ctx,tid,[]ProfileField) ([]ProfileField,error)` — atomic replace (delete all +
    re-insert positioned). **Built-in integrity** (server is the source of truth): a field whose
    key is in the catalog derives its label/type from the catalog (client override dropped) +
    forced `built_in=true`; every catalog built-in is guaranteed present (re-added if the client
    dropped it, preserving a client-supplied requirement else the default) — built-ins can't be
    deleted but their **requirement is editable**; custom fields are editable; `select` needs ≥1
    option; duplicate key / bad enum → `ErrBadRequest` (400).
  - `SeedDefaults(ctx,tid)` — idempotent (no-op if any `profile_fields` exist); for NEW tenants
    (the migration backfill covers existing ones). Mirrors `vessels.SeedDefaults`.
  - `GetProfile(ctx,tid,userID) map[string]any` / `SaveProfile(ctx,tid,userID,values)` — Save
    validates against the schema (`fields.ValidateFieldValues`, required enforced → `ErrBadRequest`),
    **merge-not-blanks** the incoming values into the stored `profile_values` (a key is only
    overwritten when the incoming value is non-empty), **syncs `full_name` → `users.display_name`**,
    and — once `ProfileComplete` — runs `ClearConditionalForHolder` (`UPDATE permits SET
    conditional=false WHERE holder_user_id=$1 AND conditional`). All in one tx.
  - **`ProfileComplete(schema,values) bool`** — EXPORTED pure helper (all `required` fields
    present+non-empty; addresses via `fields.AddressComplete`). Used by Phase 2.
  - Queries `queries/profile.sql`: `ListProfileFields`, `InsertProfileField`, `DeleteProfileFields`,
    `CountProfileFields`, `GetUserProfileValues`, `UpdateUserProfile` (profile_values + display_name),
    `ClearConditionalForHolder`.
- **Endpoints** (handlers `internal/api/profile_handlers.go`): admin (`RoleAdmin` at the host,
  else 403) `GET/PUT /admin/profile-fields` (→ `ProfileSchema {fields, builtInFields}`); **public**
  `GET /profile-fields` (`tenancy.RequireTenant`, auth optional → 404 at apex; the apply form
  renders required fields); self-service (`RequireAuth`) `GET/PUT /me/profile` (→ `MyProfile
  {fields, values}`); admin `PUT /admin/users/{id}/profile` (writes a user's profile, RLS-scoped,
  204). OpenAPI schemas: `ProfileField`/`ProfileFieldInput`/`ProfileSchema`/`MyProfile`/`Address`
  (documentary).
- **Wiring:** `profile.Service` added to the API `Server` (`NewServer` last arg) and to
  `platform.NewService`; `platform.Service.Create` calls `profile.SeedDefaults` **post-commit**
  (after the mooring + vessel seeds, same separate-connection rationale). The dev/prod seed SQL
  (`backend/seed/{seed,prod_ptown}.sql`) seed the 4 built-ins for the directly-inserted demo tenants.
- **Tests:** the `address` field-type unit tests (`fields_test.go`), migration 0038 (table+RLS,
  columns+defaults, backfill, down-reversibility — `internal/db/migrate_profile_test.go`),
  `ProfileComplete` + `prepareFields` built-in-integrity unit tests, a DB-backed
  seed/schema/SaveProfile test (`internal/profile`), and the endpoint e2e
  (`internal/api/profile_e2e_test.go`: admin save w/ editable built-in requirement + dup-key 400 +
  non-admin 403; public read 200/apex 404; `/me/profile` required-validation 400 + display_name
  sync + merge-not-blank; admin profile write 403/204).
- **Phase 2 (built — `internal/applications`):** progressive-capture apply enforcement, conditional
  grant, and auto-clear. **No new migration** (reuses 0038); reads/writes inside the existing
  application/grant `WithTenantTx` use the shared tx-scoped gen queries (`ListProfileFields`,
  `GetUserProfileValues`, `UpdateUserProfile`) + the pure `profile.ProfileComplete` — **never** a
  nested `profile.Service` tx. Helpers live in `internal/applications/profile.go` (`loadProfileSchema`/
  `loadProfileValues`/`mergeProfileNotBlank`/`missingRequiredProfile`/`profileNameValue`).
  - **Apply (`Submit`, Task 2.1):** `SubmitInput.Profile map[string]any` (← `ApplyRequest.profile`).
    Inside the tx, after resolving the applicant: merge the incoming profile onto the user's stored
    `profile_values` (**merge-not-blank** — never blanks a present value), persist it, sync
    `full_name → display_name`, then enforce the tenant's **REQUIRED** profile fields **tenant-wide
    (for EVERY permit type)** via `ProfileComplete` over the required subset — incomplete →
    `ErrBadRequest` (400, listing the missing labels). This **subsumes** the old anonymous-name gate
    (full_name is required by default) and the hardcoded mooring **phone** gate (phone is now a
    profile field, not an apply gate — the mooring intake block still requires **vessel** name/type/LOA).
    A **seamless anonymous account's `display_name` is sourced from the merged profile's `full_name`**
    (falling back to the legacy `applicant.displayName`). The profile write + enforcement precede the
    capacity/spatial checks, so any later failure (422/409) rolls the whole tx back atomically.
  - **Grant (`transition` grant arm, Task 2.2):** `AssignOpts.Conditional` (← `AssignRequest.conditional`).
    Before minting the permit, load the holder's profile_values + schema → `ProfileComplete`. If
    **incomplete AND !conditional → `ErrProfileIncomplete`** (handler → **409**, same arm as illegal
    transition / spot-unavailable); incomplete AND conditional → `grantPermit(..., conditional=true)`;
    **complete → conditional=false** (a stray `conditional:true` is ignored). A conditional permit is
    still `status='active'`, so it **counts toward capacity** (`CountActivePermitsForType`) and the
    **`permit_fee` charge is still raised**. `grantPermit`/`CreatePermit` gained a `conditional bool`
    param; `permits` reads (`ListPermitsByHolder`/`ListPermitsForTenant`), the `Permit` DTO, and the
    `Permit` OpenAPI schema all surface `conditional`.
  - **Auto-clear (Phase-1 `SaveProfile`, verified e2e):** the holder completing their required profile
    via `PUT /me/profile` flips their conditional permits to `conditional=false` (`ClearConditionalForHolder`).
  - **HM detail:** `AdminApplicationDetail.ApplicantSummary` gains `profileValues` (object) +
    `profileComplete` (bool), computed in `GetDetail`; OpenAPI `ApplicantSummary` carries both.
  - **Tests (e2e):** `internal/api/applicant_profile_phase2_e2e_test.go` — apply enforcement
    (required missing → 400; complete → stored; anonymous display_name from full_name; mooring vessel
    still required, phone NOT) + conditional grant (incomplete+no-conditional → 409; conditional permit
    counts for a fixed-1 capacity; complete → false; charge raised; auto-clear flips it; detail surfaces
    profileValues/profileComplete). Existing apply e2e tests now attach a complete profile (anonymous:
    `reqProfile()`; logged-in: `completeProfile()` helper) to clear the new tenant-wide gate.
- **Web (Phase 3+4, built):** the shared **`DynamicField`** gained an **`address`** case (a street /
  street2 / city / state / ZIP sub-form; value = the nested object; each sub-input carries
  **section-scoped `autoComplete`** tokens — `section-{idPrefix} address-line1/address-line2/
  address-level2/address-level1/postal-code` + a matching `name` — so browsers offer native
  address autofill and two addresses on one form [mailing vs seasonal] never cross-fill) +
  `web/src/lib/profile.ts` (the address-aware `missingRequired`/`coerceProfileValues` helpers,
  reused everywhere — convention #15).
  - **HM configurator** `pages/AdminProfileFields.tsx` (`/admin/profile-fields`, "Applicant info" —
    linked from the Harbor admin overlay) — the single tenant-wide schema (no list→detail): add built-in
    (catalog menu) / add custom, per-field **Required** selector (editable for all incl. built-in),
    reorder, one atomic Save (`PUT /admin/profile-fields`); built-in guards (key/label/type read-only, no
    delete).
  - **Boater profile** `pages/MyProfile.tsx` (`/account/profile`, "My profile" — Harbor boater overlay)
    — renders the schema via `DynamicField` (incl. address), required validation, `GET/PUT /me/profile`.
  - **Apply capture** — a shared `ProfileCapture` (`pages/ProfileCapture.tsx`) used by `Apply.tsx` +
    `ApplyPanel.tsx`: anonymous fetches the public `GET /profile-fields`, logged-in fetches `GET
    /me/profile` and asks **only the still-missing required fields** ("Using your saved profile" when
    complete); submit includes `ApplyRequest.profile`. ApplyPanel's hardcoded phone input was removed
    (phone is a profile field now). A "finish your profile later" pointer to `/account/profile`.
  - **Review page** (`record/PermitRecord.tsx`): the Applicant section shows a **completeness indicator**
    (from `applicant.profileComplete`, cross-referencing the schema) + an **Edit** form that PUTs
    `/admin/users/{id}/profile` (the HM fills it in); the grant action offers **"Grant conditionally"**
    when incomplete and handles the **409** (`ErrProfileIncomplete`) by prompting the conditional choice
    or the edit. `MyApplications.tsx` shows a **"Complete your profile to finalize your permit"** prompt +
    a **"Conditional"** badge for a held conditional permit (auto-clears on profile completion).
  - The webui `routeTable` gains `/admin/profile-fields` ("Applicant info") + `/account/profile`
    ("My profile") for link previews.

## Document requirements (built — `internal/documents` + the unified field-requirement model)

The HM can require **file uploads** (driver's license, insurance, boat photo, …) on any custom-field
form — permit-type, vessel-type, or applicant-profile — and decide per field whether each upload is
optional, required before the form can be **submitted**, or required before the permit can be
**approved**. Verification is **presence-is-enough** (no accept/reject). Uploads are **owner-owned**
and reusable; the owner can delete one until it becomes part of an **approved** (granted) record,
then it's **finalized** (locked).

- **Unified requirement model (migration 0060).** The three field tables
  (`permit_type_fields`/`vessel_type_fields`/`profile_fields`) share ONE `requirement` enum —
  **`optional` | `required_to_submit` | `required_to_approve`** — plus a per-field **`config jsonb`**
  (document options) and, on `vessel_type_fields` only, **`required_commercial_only`** (the migrated
  `required_if_commercial` modifier). All three `field_type` CHECKs gained **`document`**. 0060
  backfills `required`→`required_to_submit` and `required_if_commercial`→`required_to_submit` +
  `required_commercial_only=true`. The pure helpers live in **`internal/fields/requirement.go`**
  (`RequiredAtSubmit`/`RequiredAtApprove`/`IsRequired`/`DocumentIDs`); `fields.ValidateFieldValues`
  gained a `document` case (a required document field needs ≥1 doc-id). The web mirror is
  **`web/src/lib/fieldRequirement.ts`** (`requiredAtSubmit`/`requiredAtApprove`/`isRequired`); the
  three HM builders render a 3-level requirement `<select>`; the **insurance** policy requirement on
  vessel types stays a SEPARATE enum (`optional|required|required_if_commercial`).
- **`documents` table (migration 0059, NON-RLS, identity-owned)** — like vessels/insurance (0053):
  `id, identity_id NOT NULL → identities, tenant_id (nullable), storage_key, original_filename,
  content_type, size_bytes, expiry_date, finalized_at, created_at`. A document is **global** (a
  person uploads once, reuses across municipalities); an HM sees it only via a **usage-link**.
  Stored bytes live in **`storage.Store`** (S3 in prod / filesystem in dev — the same Store as the
  raster-ingest staging). Queries (`queries/documents.sql`): `InsertDocument`, `GetDocument`,
  `DeleteDocumentOwned` (owner-scoped + `finalized_at IS NULL` guard, `:execrows`),
  `FinalizeDocuments` (lock by id-array), `ListDocumentsByOwner`, and **`DocumentReferencedInTenant`**
  (the HM usage-link: true iff the doc-id is a value — single or in a multi-file array — in any of
  the tenant's `permit_applications`/`permits` `field_values`, OR is the certificate of a policy linked to a vessel used at the tenant [0087, see "Insurance certificate reading"]; RLS-scoped, no cross-tenant leak).
- **Service (`internal/documents/service.go`):** `Upload` (25 MB cap → `ErrTooLarge`/413; content-type
  allowlist pdf/jpeg/png/heic/webp → `ErrUnsupported`/415; stages into the Store + inserts the row),
  `Open`/`Meta` (read), `Delete` (owner + not-finalized → `ErrFinalized`/409), `Finalize`,
  `ReferencedInTenant` (RLS usage-link). Non-RLS reads via `store.Queries()`/`WithTx`; the usage-link
  via `WithTenantTx`.
- **Endpoints (hand-mounted — multipart/binary, not strict-gen):** boater (`RequireAuth`)
  `POST /documents` (multipart `file` + optional `expiryDate` → `Document` JSON; streamed via
  `MultipartReader`+`MaxBytesReader`), `GET /documents/{id}` (owner-only stream, 403 stranger / 401
  anon), `DELETE /documents/{id}` (owner until finalized → 204/403/409). HM (`RequireAdmin`)
  **`GET /admin/documents/{id}`** — streams a document the HM may review **via the usage-link**
  (404, not 403, when unknown OR not referenced at their tenant — never leaks another municipality's
  files). The `Document` OpenAPI schema is documentary; the field value stored in `field_values` is a
  **doc-id reference** (a single id, or an array when the field allows multiple).
- **Grant gate + finalize (`internal/applications`, Slice 2 — `grant_documents.go`).** The grant tx
  now refuses unless the holder's submit-required profile is complete AND every **required_to_approve**
  field (permit-type applicant fields + profile, documents included) is satisfied
  (`approveRequirementsMet`) — overridable via **conditional grant** (the existing `AssignRequest.
  conditional` → a conditional permit that auto-clears). On grant, every document the application
  relied on (its permit-type document fields + the holder's profile document fields,
  `collectGrantDocumentIDs`) is **finalized** (`q.FinalizeDocuments`) — locked from owner deletion as
  part of the approved record. (Vessel-document finalize/usage-link is a follow-up — the vessel row
  isn't loaded in the grant tx.) Pure helpers unit-tested; the HM-review endpoint + the gate/finalize
  are e2e-covered (`documents_e2e_test.go`, `grant_documents_test.go`).
- **Web.** The shared **`DocumentField`** (`web/src/ui/DocumentField.tsx`, wired into `DynamicField`'s
  `document` case) is the upload control: a file picker (accept narrowed by the HM's accepted types) +
  optional expiry input, uploaded files shown as download links with a remove ✕ (disabled/explained
  once finalized → 409). The HM builders render the shared **`DocumentConfigEditor`** (accepted types
  · expiry · multiple · instructions → the field's `config`) when a field's type is `document`. The
  apply/profile/vessel forms upload through `DocumentField`; the submit gate skips the string-presence
  check for documents (the server validates). The HM **`PermitRecord`** renders an applicant's
  document field values as **`DocumentLinks`** (downloads via `/api/v1/admin/documents/{id}`). Web
  fixtures + builders migrated to the 3-level requirement; full web suite + build green.
- **Seed.** `backend/seed/{seed,prod_ptown}.sql` map the seeded vessel/profile field requirements to
  the unified model (`required`→`required_to_submit`; `required_if_commercial`→`required_to_submit` +
  `required_commercial_only`). *(Future: a metadata-only document endpoint so pre-existing ids show
  their filename on reload; vessel-document usage-links for the HM; per-file expiry on multi-file
  fields; expiry-driven "document expired" badges.)*

## Finance — GL registry + Stripe Connect (finance module, slices 1–3a built; `internal/finance`)

The Stripe billing module (spec:
`docs/superpowers/specs/2026-09-17-finance-stripe-design.md`) now includes the strict GL-code
registry, per-tenant convenience-fee settings, Stripe Connect Accounts v2 onboarding,
invoices/offline settlement, embedded online invoice payment, and whole-payment refunds.
Cart/instant purchase and reports remain future work.

- **`gl_codes` registry (migration 0061; tenant-scoped, RLS forced):** `code, description,
  active`, `UNIQUE(tenant_id, code)` — the strict list every accounting code comes from.
  0061 seeded it from all distinct free-text codes (permit types AND charge-only snapshots),
  swapped `permit_types.gl_code` (text) → **`gl_code_id` FK NOT NULL**, and dropped the text
  column. **The snapshot rule is unchanged:** charges still carry `gl_code` TEXT copied at
  raise time (stable history) — every raise-time read (`GetPermitTypeGrantInfo`,
  `GetPermitTypeWaitlistFee`, `GetPermitForRenewal`) JOINs `gl_codes` and aliases
  `g.code AS gl_code`, so the generated row field names (and all consumers) stayed put.
  Renaming a registry code propagates to the permit types referencing it; past charges keep
  their snapshotted text. Endpoints (`auth.RequireAdmin`): `GET/POST /admin/gl-codes`
  (POST is a **find-or-create upsert** — an existing code returns the existing row,
  reactivated, description updated only when non-empty; empty → 400) and
  `PUT /admin/gl-codes/{id}` (partial: code/description/active; rename collision → 409,
  unknown → 404) and **`DELETE /admin/gl-codes/{id}`** (204). **Delete only works for a code
  that nothing uses**: no permit type (`gl_code_id`), no product (`products.gl_code_id`,
  active or not), not the fee setting
  (`convenience_fee_gl_code_id`), and no charge (charges keep the code TEXT, so they match by
  code — a code with billing history stays, so the accounting reports keep a registry entry).
  A code in use → **409** `ErrorResponse` that says what uses it ("It is in use by 2 permit
  types and 1 charge. Deactivate it instead."; `finance.GLCodeInUseMessage`, pure + tested);
  unknown → 404. The row is locked (`GetGLCodeForDelete … FOR UPDATE`) and the FKs are the
  backstop for a race. Each deletion writes `admin_audit_log` (`action='gl_code.delete'`).
  Every `GLCode` read carries its usage (`permitTypeCount`, `usedByFee`, `chargeCount`,
  `productCount`, the `GLCodeUsage` query), so `AdminFinances` shows "Used by …" on a code in use and a
  **Delete** (click twice) on one that is not. Test: `api/gl_code_delete_e2e_test.go`. A permit-type
  create/update with an unknown/cross-tenant `glCodeId` → 400 (`ErrGLCodeUnknown`;
  RLS-scoped `GetGLCode` pre-check in the same tx).
- **The town's rule: every active product or service has a real GL code. GL codes are
  internal, and residents never see them.** One pure test decides "real":
  **`billing.GLCodeUsable(code, active)`** — the registry entry is active AND its code is
  not the 0061 placeholder `UNASSIGNED` (any case). The web mirror is `lib/glCode.ts`
  (`glCodeUsable`). The rule applies in five places:
  - **Permit types.** A create or update that leaves a type `active=true` with an unusable
    GL code → **400** `ErrorResponse` field `glCodeId`, "Choose a GL code before making this
    permit type active." (`permits.ErrGLCodeNotUsable`). When the type was ALREADY active
    before the save, the message is "This active permit type needs a real GL code. Choose
    one, or turn Active off." (`permits.ErrActiveTypeNeedsGLCode`; `Update` reads the prior
    state first). The HTTP PUT leaves the stored `active` unchanged when the body omits it
    (create still defaults it to `true`); the builder always sends it. The service checks the RESULTING
    row after the write, in the same tx (`requireUsableGLCode` → `GetPermitTypeGLState`,
    which reads the GL code `FOR SHARE`), so a refusal rolls the write back. An inactive
    type may keep any existing GL code; deactivating is always allowed. The built-in mooring
    type follows the same rule.
  - **Deactivating a GL code.** `PUT /admin/gl-codes/{id} {active:false}` → **409**
    `ErrorResponse` field `active` when a permit type that uses it is active, OR has an
    active permit (a renewal charges the code, even on an inactive type) OR an open
    application (`submitted`, `under_review`, `awaiting_applicant`, `approved`, `proposed`,
    `waitlisted`, `offered` — a grant charges it): "Used by Kayak Rack (12 active permits,
    3 open applications). Give it another GL code first." (`PermitTypeUsesOfGLCode`;
    `GLCodeTypeUse`). Or when an ACTIVE product books to it (a counter sale charges it;
    `ActiveProductsUsingGLCode`; an inactive product does not hold the code). The message
    labels each user with its kind: "Used by Ice (product) and Kayak Rack (permit type, 12
    active permits). Give it another GL code first." (`GLCodeTypeUse.Kind`). Or when the fee setting uses it while a payer may pay a
    fee (pass_through, or absorb with a cap — `payerMayPayFee`, the rule that makes the fee
    GL code required): "Used as the processing-fee GL code. Choose another fee GL code
    first." (`finance.GLCodeNeededError` / `GLCodeNeededMessage`, pure + tested). A code used
    only by inactive types with nothing open may go. A rename collision is also a 409, with
    a message (field `code`). `UNASSIGNED` is fully reserved: renaming a code to it, or
    creating it with the find-or-create POST (any case) → 400 field `code`, "UNASSIGNED is
    reserved." (`finance.GLCodeInputError`). Only migration 0061 made such entries. Delete keeps its stricter
    rule (nothing may use the code).
  - **Locking contract.** A deactivation locks the entry `FOR UPDATE` before its checks.
    Every write that points at or charges an entry reads it `FOR SHARE`: the permit-type
    write (`GetPermitTypeGLState`), the finance-settings save and each manual invoice line
    (`GetGLCodeForShare`). So no such write slips in between the check and the update.
  - **Finance settings.** A required fee GL code that is not usable → 400
    (`SettingsError`, field `convenienceFeeGlCodeId`).
  - **Manual invoice lines.** A line with an unusable GL code → 400 `ErrorResponse`, field
    `lines[<0-based index>].glCodeId`, "Line 2: 9500-OFF is not an active GL code. Choose
    another one." (`billing.ManualLineError`; nothing is written).
  - **Resident reads omit `glCode`.** `Charge.glCode` is optional in the contract.
    `chargeToAPI(c, withGLCode)` and `invoiceToAPI(…, forAdmin)` leave the field OUT (not
    `""`) for `GET /charges/mine`, `GET /invoices/mine`, `GET /invoices/{id}` and the charges
    on `GET /permits/view/{key}` when the viewer is not an admin (`IsAdminHere()`). Admin
    reads keep it. Existing permit types that were active on `UNASSIGNED` or on an inactive
    code stay active, but the next save refuses until the admin picks a real code.
  - **Web.** The permit-type builder disables **Active** with the hint "Choose a GL code
    first." until a usable code is chosen (Active can always be turned off). A NEW type turns
    Active on by itself when a usable code is chosen, until the admin sets it by hand (it
    reads the code the find-or-create returned, not the stale list entry). A new type saved
    inactive flashes "Saved as inactive: choose a GL code to put it on sale." (or "Saved as
    inactive." when its code is usable). The list shows a **"Needs a GL code"** badge on an
    active type whose code is unusable. `docs/prod-launch-checklist.md` (section B) has the
    SQL to find such types before a production push. A 400
    on `glCodeId` shows under the GL code input. `AdminFinances` and `AdminInvoices` show the
    server's 409/400 message. Tests: `api/gl_code_active_rule_e2e_test.go`,
    `billing/glcode_test.go`, `finance/gl_code_usage_test.go`, web `AdminPermitTypes`,
    `AdminFinances`, `AdminInvoices`, `lib/glCode.test.ts`.
- **`finance_settings` (migration 0062; tenant-scoped, RLS forced, one row per tenant):**
  `convenience_fee_mode` (`absorb`|`pass_through`), `convenience_fee_percent_bp` (default
  290 = 2.9%), `convenience_fee_fixed_cents` (default 30), `convenience_fee_gl_code_id`
  (nullable FK). `GET/PUT /admin/finance-settings` (admin): GET returns the defaults when no
  row exists; PUT validates (bad enum / negatives / **`percentBp >= 10000`** → 400;
  **`pass_through` requires an existing registry `glCodeId`** → 400) and upserts, echoing
  the resolved fee GL text. The fee itself is charged at online checkout — slice 3.
  **Per-method fees + the contribution cap (migration 0073).** `finance_settings` also
  carries the bank (ACH) fee — `ach_fee_percent_bp` (default 80 = 0.8%),
  `ach_fee_fixed_cents` (0), `ach_fee_cap_cents` (500 = Stripe's $5.00 cap; 0 = no cap) —
  and **`contribution_cap_cents`**, the most the municipality covers per payment in
  `absorb` mode. **NULL = it covers the whole fee (the old absorb); 0 = it covers
  nothing. Never collapse them** (the web sends a blank input as null, "0" as 0).
  ONE rule serves both modes and both methods: pure **`finance.PayerFeeCents(method,
  subtotal, FeePolicy)`** (`fee.go`; `FinanceSettings.Policy()` builds the policy). The
  municipality contributes C (pass_through → 0; absorb with a cap → the cap; absorb with
  no cap → the payer pays 0), and the payer pays `T − S` for the smallest total T that
  nets the town at least `S − C` after Stripe's fee on T (card `ceil(T·r)+fixed`; bank
  the same, capped). A capped bank fee is flat and is NOT grossed up (a $5,000 ACH payment
  in pass-through carries exactly $5.00). `ConvenienceFeeCents` is the card, C = 0 case
  (a test pins them equal). The PUT is a full overwrite (absent `contributionCapCents` =
  null); validation returns `ErrorResponse` with the `field` (`SettingsError`), and a
  **fee GL code is required whenever the payer may pay a fee** — pass_through, or absorb
  with a cap. **Checkout prices every fee with this rule** (see "The payer chooses card or bank").
  On the $720.00 example (card 2.9% + $0.30, bank 0.8% capped $5.00, cap $10.00) the payer
  pays $0.00 for bank and **$11.52** for card — not the spec table's $11.82, which
  subtracts $10 from the fee on a larger total and overcharges by $0.30.
- **`tenant_stripe_accounts` (migration 0062 + Accounts v2 migration 0065; NON-RLS
  platform table, mirrors `tenant_domains`):** `tenant_id PK, stripe_account_id UNIQUE,
  card_payments_status, payouts_status, requirements_due, future_requirements_due,
  closed`. Capability states are `unknown|active|pending|restricted|unsupported`; `unknown`
  is the fail-closed local state for a missing include-dependent Stripe field. Requirement
  counts include only municipality-action items that can restrict the merchant's card or
  payout capability. The table is non-RLS because webhooks resolve connected account →
  tenant before tenant context exists. Only ever read via `store.Queries()`. Migration 0065
  is intentionally **greenfield-only** and refuses to run if an account mapping already
  exists: a v1 Express account's immutable dashboard/liability choices cannot be silently
  converted to this full-Dashboard v2 model. The companion tenant-scoped, RLS-forced
  `tenant_stripe_account_creation_intents` table freezes the municipality name and contact
  email before the external create call and is deleted once the account mapping commits.
  Intent reads/writes use short `WithTenantTx` transactions; the Stripe call never occurs
  inside a database transaction. An unresolved intent at least 30 days old fails closed for
  operator reconciliation because its API v2 idempotency key is no longer safe to reuse.
- **Bank (ACH) payments on the connected account (migration 0074, ACH plan Task 3).**
  The Accounts v2 merchant capability is **`ach_debit_payments`** (v1 name
  `us_bank_account_ach_payments`). `CreateAccount` requests it beside `card_payments`; an
  account made earlier gets it through **`POST /admin/finance/bank-payments`** (tenant
  admin): `PaymentProvider.RequestBankPayments` sends one Accounts v2 update that asks
  for the capability, then the endpoint refreshes and returns the `FinanceStatus`. Stripe
  treats a repeat request as a no-op, so the button is safe to press again. No
  connected account → **409** (`ErrNotConnected`); no Stripe keys → **503**. The action
  is logged (convention #11). `GetAccount` parses the capability with the same
  `normalizeCapabilityStatus` as cards into **`tenant_stripe_accounts.bank_payments_status`**
  (same vocabulary; default and missing field = `unknown`, fail closed; a closed account
  stores `restricted`). Every writer of the card status writes it too: the status
  refresh, the v2 webhook refresh (`UpdateStripeAccountStatus`) and `CloseStripeAccount`.
  **The capability is not enough (migration 0075, found on staging 2026-09-30).** A
  full-Dashboard account OWNS its payment method settings; the platform's "payment methods
  for connected accounts" setting does not reach it. An account had `ach_debit_payments`
  active while its own default Payment Method Configuration (`is_default`, listed with
  `Stripe-Account`) had `us_bank_account` display value `off`. A bank session excludes
  every other method, so Stripe refused every bank Checkout with 400 "No valid payment
  method types". So **Enable bank payments ALSO switches the method on**:
  `StripeProvider.RequestBankPayments` requests the capability, then lists the account's
  configurations, picks the default one, and — only if the value is not `on` — updates it
  with `us_bank_account[display_preference][preference]=on` (both calls carry
  `Stripe-Account`; the platform key may do this). A failed update is returned to the
  admin (after the capability request). `GetAccount` reads the same setting on every
  status refresh and v2 webhook refresh into
  **`tenant_stripe_accounts.bank_method_enabled`** (bool, default false). A failed read is
  `false` (fail closed) and does NOT fail the refresh; a closed account stores false.
  Stripe sends no v2 event when a town changes this in its own Dashboard, so the change
  shows after the next status refresh (loading `/admin/finances`).
  **ONE rule, `CanAcceptBankPaymentsWith(bankStatus, methodEnabled, closed)`** = capability
  active AND method on AND not closed (payouts not required, as for cards). The checkout
  gate and payment-options both use it through `methodAvailable`. `FinanceStatus` carries
  `bankPaymentsStatus` + `bankMethodEnabled` + `canAcceptBankPayments`. **Bank status never
  changes `readiness`**: "ready" still means cards, and bank is an extra. The Finances page
  shows a "Bank payments (ACH)" line (active + method on → "Boaters can pay by bank";
  active + method off → "approved, but turned off in the municipality's Stripe settings"
  with the **Enable bank payments** button; pending → "Stripe is reviewing"; restricted →
  "Stripe needs more information"; unknown → the **Enable bank payments** button).
  **A definitive Stripe refusal at checkout start is a 409, not a bare 500:**
  `StartInvoiceCheckout` fails the attempt, voids its fee, and returns
  `ErrCheckoutRejected` (wrapping Stripe's error); the handler logs `req=<id>` + Stripe's
  reason and answers "The harbor's Stripe account cannot take this payment method yet.
  Choose another method or contact the harbor office." **Operator
  step (not code):** the PLATFORM account must have "US bank account" turned on in its
  Stripe Dashboard (Settings → Payment methods), in each environment, or Stripe never
  activates the capability.
- **`internal/finance`:** `Service{store, provider}` + the **`PaymentProvider`** interface
  (`CreateAccount`/`RequestBankPayments`/`CreateAccountSession`/`GetAccount`/`CreateCheckoutSession`/
  `RetrieveCheckoutSession`/
  `ExpireCheckoutSession`/`CreateRefund`). Implementations: `StripeProvider`
  (stripe-go v87.0.0 through `stripe.NewClient`; API `2026-09-30.endive` since 2026-10-26; Accounts v2 plus Account Sessions/Checkout/
  Refunds v1) and **`FakeProvider`** — automated flows use the fake; provider contract
  tests target an in-process HTTP server, never Stripe.
- **Connect onboarding (the passthrough money flow — decision: direct charges, municipality
  = merchant of record):** admin `POST /admin/finance/connect` creates one **Accounts v2
  merchant** (`dashboard=full`, card payments requested, Stripe collects fees/losses,
  country US, municipality name + the **administrator-entered municipal contact email** +
  tenant metadata) and returns an embedded Account Session client secret plus the platform
  publishable key. **The contact email is supplied in the request body
  (`ConnectRequest.contactEmail`), never inferred from the signed-in admin** — it becomes the
  town's Stripe **sign-in identity**, is frozen onto the creation intent, and Harbor Master
  offers no way to change it afterward (Stripe also locks the field once it resolves to an
  existing Stripe user). Inferring it silently tied a town's payment account to whichever
  admin happened to click first. It is required **only while creating the account** (missing/
  malformed → **400**, `ErrContactEmailRequired`; validated by `validContactEmail` — one plain
  address, dotted domain, no display-name or multi-address form); once the account exists the
  body is ignored, so the embedded component's session-refresh POSTs an empty body.
  **NB the generated `openapi_types.Email` unmarshals via `mail.ParseAddress` and stores
  `m.Address`**, so an unparseable value 400s in the framework before the handler, and a
  display-name form (`Town <finance@town.gov>`) arrives already normalized to the bare
  address — the service's own display-name rejection only guards direct (non-HTTP) callers.
  The dotted-domain rule is the one that does real work over HTTP: `a@b` parses fine and
  would otherwise become a town's permanent sign-in identity. The web
  form (`ConnectForm` in `AdminFinances`) starts **empty by design** and tells the admin to use
  a shared municipal address rather than a personal one. Creation uses **`hm-connect-account:<attempt UUID>`** idempotency (migration 0067) plus the
  durable frozen creation intent, closing the provider-create/local-insert lost-response gap
  even if the municipality name or retrying admin changes. **The key identifies the ATTEMPT,
  not the municipality.** A retry reads the same intent row and sends the same key, so Stripe
  replays the first account instead of creating a second one; a NEW attempt (the intent is
  deleted on success and on disconnect) gets a new key, so Stripe creates a new account. A
  key fixed per municipality could not do both — after a disconnect, the same key carried a
  different email and Stripe answered `idempotency_error` ("Idempotency keys can only be
  reused with the same parameters they were first used with"), so the municipality could
  never connect again. Embedded onboarding collects eventually-due
  and future requirements, and the Account Session also enables the
  **`notification_banner`** component (features left at their defaults — these are
  full-Dashboard accounts where Stripe collects requirements, so Stripe user
  authentication stays enabled). `BankOnboarding` mounts the banner above
  `ConnectAccountOnboarding` on the SAME Connect instance, so Stripe's own
  "action required" prompts cost no extra Account Session — but **only when
  `showNotifications` is set** (the account is already connected). Stripe renders the
  banner ONLY for an account that has finished onboarding; during first-time setup it
  renders nothing and logs "The account has not been onboarded yet" on every query, so
  mounting it there is dead UI plus console noise. Connect.js refreshes expired Account Sessions via the authenticated
  endpoint; closing the component refreshes readiness and preserves Stripe authentication.
  AuthProvider retains Connect instances and logs them out on Harbor Master sign-out or
  an identity change detected by auth refresh, including already-closed components.
  Stripe-required authentication remains enabled and may open a popup.
  **`POST /admin/finance/disconnect`** removes the link between the municipality and its
  Stripe account, so an administrator who connected with the wrong contact email can start
  again. Without it the only repair is a manual change to the database, because the email
  is the Stripe sign-in identity, Stripe locks the field, and the account is created once.
  The Stripe account is NOT deleted; it stays at Stripe and a new connect creates a new
  account. Two guards return **409** (`ErrAccountInUse`): the account is live (card
  payments AND payouts are both `active`, and it is not closed), or the municipality has
  taken any payment (`CountPaymentsForTenant`, RLS-scoped). The action also deletes any
  creation intent, and it is logged (convention #11). Reconnecting works at any time,
  because each attempt carries its own idempotency key (see above). The web offers the action in every
  connected state — a municipality that cannot finish onboarding is the one that needs it. No recipient/
  transfers configuration is requested because payments are direct charges. `GET
  /admin/finance/status` refreshes an include-complete v2 account snapshot best-effort and
  returns `{configured, connected, readiness, canAcceptPayments, cardPaymentsStatus,
  payoutsStatus, requirementsDue, futureRequirementsDue, closed}`. `readiness` drives admin
  action; **`canAcceptPayments` requires card payments active + not closed, NOT payouts.**
  Stripe enables the two capabilities independently and a newly verified account commonly
  sits at card `active` / payouts `restricted`; these are direct charges, so the money
  lands in the municipality's OWN Stripe balance and payouts only decide when Stripe
  sweeps it to the bank. Requiring both held a town up in a state Stripe considers normal.
  The Finances page warns whenever `canAcceptPayments && payoutsStatus !== "active"`, so
  nobody believes the takings are reaching the bank. A grace-period requirement can still
  ask for action without stopping checkout. **Order matters in `connectStatus`: `pending` is tested BEFORE `restricted`.**
  Stripe restricts a capability *while it works*, so a freshly onboarded account sits at
  card `restricted` + payouts `pending` + **0 requirements** — reporting that as
  `restricted` told the administrator to "review the Stripe setup for next steps" when
  there were none, and sent them looking for a form that did not exist. A due requirement
  still outranks both. `canAcceptPayments` is unaffected, so the reorder never lets a town
  take money early; it only changes what we ask of them. A genuine `restricted` with
  `requirementsDue === 0` offers no form either — it says to contact Stripe. The status also carries **`requirements`** — WHAT Stripe still needs, taken from
  each `V2CoreAccountRequirementsEntry`'s `description` plus its `errors[].description`
  (Stripe's own human-readable reason). The Finances page shows them under "Stripe still
  needs N things from the municipality", translated into plain words by
  **`web/src/lib/stripeRequirements.ts`** (`friendlyRequirements`, pure + unit-tested).
  **Accounts v2 codes do NOT match Accounts v1 names** — v2 sends
  `person.date_of_birth.day` where v1 sent `individual.dob.day` — so the table was built
  from a real municipality account, not from memory. It also **collapses codes into human
  tasks**: a birth date arrives as three codes (day, month, year) and a terms acceptance as
  two (date, ip), but a person does one thing each. An unknown code still renders as a
  sentence, never a dotted path. The reader is a treasurer, not an engineer. Counting the entries and discarding the text left an administrator whose
  embedded onboarding stalls with a number and a Continue button that does nothing, and
  **we cannot read the validation error inside Stripe's iframe** — the account-level
  requirement is the same information from the other side. Present only after a live
  refresh; the stored snapshot keeps counts, not text.
- **Two Stripe event destinations, two signing secrets:** `POST /api/v1/webhooks/stripe`
  verifies `STRIPE_WEBHOOK_SECRET` and receives v1 Checkout/refund snapshots scoped to
  **Connected accounts**. `POST /api/v1/webhooks/stripe-v2` verifies
  `STRIPE_V2_WEBHOOK_SECRET`, parses Accounts v2 thin notifications with
  `Client.ParseEventNotification`, and is scoped to **Your account**. Subscribe the v2
  destination to merchant capability/configuration, requirements/future-requirements,
  account-updated, and account-closed events. Recognized changes retrieve one authoritative
  include-complete Account while preserving the notification's Stripe context; closure is
  terminal and recorded directly. Unknown signed events/accounts are
  200-acked; storage/provider failures return 500 for retry. Never feed a thin notification
  to the v1 snapshot parser.
- **Config:** `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and
  `STRIPE_V2_WEBHOOK_SECRET` are environment-specific. Either API key empty ⇒ payment features
  report not configured and offline flows still work. Empty signing secret makes only its
  webhook return 503; bad signatures return 401. Never share test/live keys or destination
  secrets between staging and production.
- **Rotating the Stripe secrets (runbook).** All four are read **at boot**
  (`cmd/server/main.go` builds the provider from config), so a Railway variable change needs a
  redeploy — setting the variable triggers one. Do these one at a time and verify between.
  **Every step is per-environment: production and staging have their own values, and a
  rotation in one must never touch the other.**
  - **`STRIPE_SECRET_KEY`** (a restricted key in BOTH environments since 2026-10-25). The
    permissions are exactly what the server calls: Permissions column — **Accounts** (v2)
    Write, **Account Sessions** Write; Connect permissions column — **Checkout Sessions**
    Write, **Charges and Refunds** Write, **PaymentIntents** Read, **Payment Method
    Configurations** Write; everything else None. Prefer **Roll key** on the existing key
    (it keeps the permissions; set the old key to expire in 1 hour) → set the variable →
    wait for the deploy → check `/admin/finances` still reports the account's status. If
    you create a new key instead, revoke the old one only after the deploy. Revoking first breaks Connect status, checkout and
    refunds until the deploy lands. A wrong or empty key degrades rather than breaks: payment
    features report not configured and offline settlement still works.
  - **`STRIPE_PUBLISHABLE_KEY`** is not secret; it only ever changes to stay MATCHED to the
    secret key's account and mode. A mismatch fails in the browser, not the server, so it
    shows up as Stripe.js refusing to mount rather than as a server error.
  - **`STRIPE_WEBHOOK_SECRET` (v1, Connected accounts).** Stripe supports a zero-downtime
    roll and we can use it: Workbench → Webhooks → the endpoint → ⋯ → **Roll secret**, and
    choose to **delay the old secret's expiry by up to 24 hours**. During the overlap Stripe
    signs each delivery with BOTH secrets, one `v1=` signature per secret in the same
    `Stripe-Signature` header, and `webhook.ConstructEventWithOptions` checks EVERY `v1`
    signature against our single secret — so old and new both verify while we switch.
    **Order: roll with a delay FIRST, then set the variable, then let the old expire.**
    Setting the variable first means every event 401s until the roll, and Stripe retries
    into a wall.
  - **`STRIPE_V2_WEBHOOK_SECRET` (v2, thin, Your account).** If the destination offers a
    secret roll, use it exactly as above. If it does not, create a SECOND destination on the
    same URL with the same events, set the variable, deploy, verify, then delete the old one.
    No event is lost, because the new destination delivers everything the old one does; the
    old one's deliveries simply 401 until it is removed. Duplicates are safe — ingestion is
    idempotent by design (see the settlement re-delivery and refund-lifecycle tests).
  - **Verify a rotation before walking away.** Send a correctly signed probe and expect
    **200**, and an unsigned one and expect **401** (a 503 means the variable is empty):
    build `t=<unix>.<raw body>`, HMAC-SHA256 it with the secret, and POST with
    `Stripe-Signature: t=<unix>,v1=<hex>`. An unknown account or id is fine — the handler
    200-acks it deliberately so Stripe does not retry-storm. Failures are visible as
    `api: req=… POST /api/v1/webhooks/stripe -> 401` in the deploy logs (`logRefusals`).
- **Web — the Online payments card (`AdminFinances`, `statusLine`):** a **status pill** (Ready /
  Action needed / Checking / Payouts on hold / Stopped / Closed) + one summary sentence, then a
  **"Payment setup" checklist** (Card payments · Bank payments (ACH) · Payouts to the
  municipality's bank, each with its state; "Enable bank payments" is a small inline button on
  its row), then — ONLY while Stripe needs something (`action_required`, or `restricted` with
  requirements due) — **one task box with the page's one main button inside it, named after the
  task**: "Answer Stripe's question" when every item is a Stripe support inquiry
  (`inquiry.…` → "Answer a question from Stripe" in `stripeRequirements.ts`), else "Give Stripe
  the missing details". No main button in any other state (future requirements get a secondary
  "Review future Stripe requirements"). The "US bank account in the platform's Stripe Dashboard"
  note is an operator's concern and shows to a platform admin only.
- **Web:** **`/admin/finances`** ("Finances", Engine Room nav group) — Stripe connection status/CTA
  (Connect → embedded `BankOnboarding`; action-required/review/restricted/closed states; "Ready to
  accept payments"), the GL registry
  (inline add row, blur-to-save description, Active toggle), and the convenience-fee form
  (absorb vs pass-through; %/$ inputs stored as bp/cents; fee GL via the combobox). The
  shared **`GLCodeSelect`** (`web/src/ui/GLCodeSelect.tsx`) is the **find-or-create
  combobox** over the registry (type-to-filter; no exact active match → a `Create "X"` row
  that POSTs and selects; typing an inactive code exactly offers Create, and the upsert
  reactivates it). The **permit-type builder** uses it in place of the old free-text GL
  input (drafts carry `glCodeId`).
- **Tests:** migrations 0061/0062/0065 up/down (`migrate_gl_codes_test.go`,
  `migrate_finance_test.go`); the registry/settings/connect e2e (`finance_e2e_test.go`:
  find-or-create identity, rename propagation onto permit types, 409/404/400/403, settings
  defaults + validation + round-trip, connect-once + status refresh via the fake); the
  signed-payload webhook e2e (`stripe_webhook_e2e_test.go`: separate v1/v2 503/401/200,
  account refresh/closure/retry + payment ingest) and provider contract tests
  (`stripe_v2_test.go`: create/Account Session payload, idempotency, includes, capability/requirement
  parsing; `stripe_v1_contract_test.go`: connected-account Checkout/expire/refund wire
  contracts); `finance/connect_test.go` (nil provider, readiness table, lost account-create
  response); web `AdminFinances.test.tsx` + the updated `AdminPermitTypes.test.tsx`.

## Online invoice payment (finance slice 3a, built; `internal/finance`)

A boater pays an outstanding invoice by card through **Stripe Payment Element inside the invoice page**, with Checkout Sessions
on the municipality's own connected account (a *direct charge*: the town is merchant of record,
its balance pays the Stripe fee, funds settle to its bank — the platform never touches the
money). Migration 0063 shipped invoices/payments; **0064 hardens Checkout integrity** with
`payments.checkout_invoice_id`, the frozen provider request (the old nullable URL column is unused),
one-pending-session/unique-intent indexes, tenant/holder/invoice composite FKs, and the
pending-Checkout charge-mutation guard. It refuses to migrate when one holder has multiple
ambiguous legacy pending sessions; reconcile/expire those at Stripe first.
Slice 3b (cart, instant-purchase types,
`pending_payment` applications, auto-grant) is a separate plan.

- **`PaymentProvider` grew three methods** — `CreateCheckoutSession`,
  `ExpireCheckoutSession`, `CreateRefund` — implemented by `StripeProvider` (stripe-go
  v87 `V1CheckoutSessions.Create/Expire` and `V1Refunds.Create`; every call carries ctx,
  sets `params.SetStripeAccount(acct)`, and Session creation sets a durable local-attempt
  idempotency key) and by
  `FakeProvider`, which records sessions/refunds so **every automated test drives the full
  money loop without Stripe**.
- **Who can pay:** the invoice's **holder only** (an HM records offline payments instead).
  Unknown invoice or not yours → **404**, the no-leak rule. Payable iff `status='open'`,
  `balanceCents > 0`, and the municipality can accept cards — surfaced as
  **`Invoice.payable`** so the web shows the button without a second round-trip.
  **"Can accept cards" is ONE rule, stated once, in `finance.CanAcceptPaymentsWith(
  cardPaymentsStatus, closed)`:** card payments active AND the account not closed.
  **Payouts are NOT required** (see the Connect section). `Account.CanAcceptPayments()`
  delegates to it, the status read uses that, and the Checkout gate calls the predicate
  directly on its database row. They were once two hand-written copies and they drifted —
  the status read dropped the payouts requirement while the Checkout gate kept it, so a
  municipality with card payments active and payouts restricted (the normal state for a
  freshly verified account) saw a Pay-online button that answered **409** on every click.
  `FakeProvider.SetFlags` sets both capabilities together, which is why no test caught it;
  `checkout_e2e_test.go` now drives a session with payouts explicitly `restricted`. **`Invoice.payments[]`** carries
  payment-scoped refund summaries (actual amount/method/status plus every covered invoice
  line); `Charge.paymentId` remains the line-level allocation source.
- **Convenience fee is a real invoice line.** In `pass_through` mode session creation raises
  ONE `convenience_fee` charge on the invoice (GL = the configured fee code, description
  "Card processing fee", **`payment_id` = that session's payment**) so the invoice always
  states what's being charged. Math is the pure `ConvenienceFeeCents`, and the fee is
  **GROSSED UP, not added**: Stripe charges its percentage on the total the payer pays, and
  that total includes the fee line, so `percent × subtotal` leaves the municipality short by
  a percentage of the fee itself ($0.15 on a $170 invoice at 2.9% + $0.30, and it grows with
  the amount). It solves `T = (subtotal + fixed) ÷ (1 − percent)` and returns `T − subtotal`,
  **rounding UP at the cent** so a rounding difference never leaves the municipality short
  (at worst the payer pays one cent more than Stripe charges). `fee_test.go` asserts the
  invariant directly — across a range of rates and amounts, the municipality nets at least
  the subtotal after Stripe's cut, and never more than a cent over. A rate of **100% or more
  cannot be recovered at all** (every cent added is taken again, so no finite total nets the
  subtotal): `SaveSettings` rejects `percentBp >= 10000` with 400, and the pure function
  falls back to the additive fee rather than divide by zero.
  **Restart safety:** invoice + owed lines are locked while pricing; the payment attempt,
  fee, original URLs/email/account, and UUID idempotency key commit before the Stripe call.
  A lost Stripe response or failed session-attachment commit is resumed with that same key,
  while an attached pending attempt retrieves its client secret from Stripe, so only one externally chargeable Session
  exists. Creation clears any terminal stale fee before pricing. Abandonment voids only the fee
  **belonging to that payment**.
  (This diverges from the spec's "fee raised at success time" — deliberately, so the
  invoice never lies about the amount.)
- **The payer chooses card or bank, and sees each fee first (ACH plan Task 4).**
  **`GET /invoices/{id}/payment-options?amountCents=`** (holder only; not yours → 404) returns
  one `PaymentOption` per method, card first: `{method: card|us_bank_account, available,
  unavailableReason?, feeCents, totalCents, settles: "immediately"|"in up to 4 business days"}`.
  It is read-only: it creates no attempt, no fee line, makes no Stripe call, and takes no
  row locks (`GetInvoiceForPaymentOptions`, `ListOwedLinesForAllocationRead`). A method
  whose fee is above zero but has no existing fee GL row is unavailable, the same rule as
  the checkout's `ErrFeeNotBookable`. `available`
  comes from the stored account row through the ONE rule per method
  (`CanAcceptPaymentsWith` / `CanAcceptBankPaymentsWith`; for bank that includes
  `bank_method_enabled`, the method being ON in the town's own Stripe settings — see the
  Connect "Bank (ACH) payments" bullet). `amountCents` omitted = the whole
  balance; a part amount is checked by the same `billing.PlanAllocation` rules and 400
  messages as the checkout (`paymentAmountError`). **`POST /invoices/{id}/checkout {method?,
  amountCents?}`** — `method` defaults to `card`, so every older caller keeps working. A bank
  choice when the account cannot take bank payments → **409** "This harbor cannot take bank
  payments yet." Every checkout 409 now carries an `ErrorResponse` message (`checkoutRefusal`).
  A definitive Stripe refusal to open the session (`ErrCheckoutRejected`) is a 409 too, with
  "The harbor's Stripe account cannot take this payment method yet…", never a bare 500.
  **Every fee is priced by `finance.PayerFeeCents(method, subtotal, settings.Policy())`**, in
  the options AND the checkout, so the page never states a fee the checkout would not charge.
  This changed ONE existing behaviour on purpose: absorb with a contribution cap now charges
  the payer the fee above the cap (absorb with no cap still charges nothing). A fee > 0 with
  no fee GL code is refused (**409**, `ErrFeeNotBookable`), never booked nowhere. The fee line
  reads "Card processing fee" or "Bank processing fee" (`feeDescription(method)`), and the
  attempt stores the method in `payments.method` (`card`/`us_bank_account`;
  `finance.MethodBank` is the Stripe name `us_bank_account`). **The session offers the chosen
  method only** — `allowedMethodsFor(method)` → `allowed_payment_method_types` (API
  2026-09-30.endive): card → `card`, `link`; bank → `us_bank_account`. Settlement still
  records what actually paid. **A different METHOD than the open attempt is a change, like a different amount:**
  the new request is checked first (availability, amount, fee GL), then the old session is
  expired and failed (its fee voided) and a new one opens. **Resume rebuilds the identical
  request** for both methods and both whole and part amounts: the part-payment fee line uses
  the STORED attempt's method, and the whole-balance rebuild reads the stored fee charge. The
  payment UUID is the Stripe idempotency key, so a different request under it would be
  refused; `FakeProvider` now refuses a reused key with different parameters too, so a test
  catches a drifting rebuild. Bank settlement is the next bullet. Tests:
  `checkout_e2e_test.go` section 15, `finance/exclusions_test.go`.
- **The bank (ACH) lifecycle (ACH plan Task 5).** The harbormaster's rules: a bank payment
  counts as PAID when the debit is authorized; if the bank later returns it, the permit stays
  issued, the fee is owed again on the same invoice, the holder and the harbormasters are
  emailed, and NOTHING is charged again automatically. Payment statuses:
  `pending → processing → succeeded`, or `processing → failed` (with `ach_failed_at`).
  - **Authorized:** a bank attempt (`method='us_bank_account'`) completes Checkout with
    `payment_status=unpaid`. `SettleCheckout(…, paymentStatus)` settles the LEDGER exactly as a
    paid session does (same amount/currency/owed-total checks, part-payments through
    `settlePartialTx`, fee line paid, lines carry method `us_bank_account`), but the gate is
    **`MarkPaymentProcessing`** (guarded `status='pending'`) instead of `MarkPaymentSucceeded`
    (`markSettledTx` picks one). A CARD attempt that completes unpaid still stays pending. The
    invoice reads paid, so no second payment can start while the debit clears.
    **Only an instantly verified account counts as paid:** a bank session sends
    `payment_method_options.us_bank_account.verification_method=instant`
    (`CheckoutRequest.BankVerificationMethod`, set by the pure `bankVerificationFor(method)`
    from the STORED method, so a resume rebuilds the identical request). Stripe's default
    falls back to microdeposits; that payer completes Checkout `unpaid` with the intent in
    `requires_action` and nothing authorized, which settlement would count as paid. When a
    bank attempt settles with a non-bank method (no longer possible with the allowlist, but
    kept as a guard), the server logs one line (`a bank attempt was paid by "link"`).
  - **Cleared:** a `paid` event (`async_payment_succeeded`) on a processing payment →
    **`MarkPaymentCleared`** (guarded `status='processing'`, sets `succeeded_at`); the ledger
    does not change (`clearBankPaymentTx` still checks the intent + amount). If the success
    arrives while the attempt is still `pending` (the completion was lost or comes later),
    it settles straight to succeeded by the normal paid path. **Clearing reconciles
    refunds:** a refund Stripe recorded while the debit was processing is stored but cannot
    apply (only a succeeded payment is refunded), so after `MarkPaymentCleared` changes the
    row, `SettleCheckout` runs `reconcileRefundCoverageTx` and, when it flips the payment to
    refunded, sends the refund email.
  - **Returned:** `async_payment_failed` → **`FailAsyncPayment`**, in TWO steps so the
    failure can never be lost. **Step 1 (durable, cannot be blocked):** its own tenant tx,
    **`MarkBankPaymentFailed`** (guarded `status='processing'`, sets `ach_failed_at`); the
    webhook then acks 200 for good. **Step 2, the reversal (`reverseBankFailure` in
    `finance/bank_failure.go`), its own tx, idempotent:** `LockBankFailureForReversal` locks
    the failed payment; **`ReowePaymentCharges`**
    puts every paid non-fee line of that payment back to `owed` (clears method/reference/
    paid_at, **keeps `payment_id`** — the link from the owed line to the failed payment that
    the queue flag reads; a later payment overwrites it). A line of a permit the harbormaster
    REVOKED meanwhile becomes `void` instead, because revoking clears what a permit owes;
    **`VoidPaidFeeChargeForPayment`** voids its processing fee; every invoice is re-derived.
    **A blocked reversal completes later, never lost.** If another online payment is pending
    on the invoice (`PaymentHasPendingCheckout`, or the `charges_no_active_checkout` trigger
    for a legacy attempt), its amount is fixed and the lines cannot change.
    `completeBankReversal` then expires each blocking attempt that HAS a session id at
    Stripe and fails it locally (`expireBlockingCheckouts` → `FailCheckout`, as the
    cancel-return does), and tries once more. An attempt with NO session id is never failed
    locally (Stripe may hold a session we do not know, and failing it could lose a real
    payment); it is left to finish. Still blocked → it logs and returns; the webhook still
    acks. **`SweepBankFailures`** (every 10 minutes in `cmd/server/main.go`, per tenant)
    lists `ListUnreversedBankFailures` (`status='failed' AND ach_failed_at IS NOT NULL` with
    a still-`paid` line) and runs `completeBankReversal` on each. A re-delivered failure
    event runs it too. On a still-`pending` attempt it does what it always did (fail + void
    the fee; nothing was paid).
    `checkout.session.expired` still calls `FailCheckout` (pending only).
  - **Emails, after the commit, once:** `finance.Service.SetBankFailureNotifier` (wired in
    `main.go` and `setupMapAPI` to `applications.Service.SendBankPaymentFailedEmails`) fires
    only when THIS reversal re-owed lines (`ReowePaymentCharges` rows > 0), never on the
    status flip, so the webhook, its re-deliveries and the sweep email once between them. The holder gets a tracked email (kind
    `payment_failed`, "Your bank payment did not go through — <town>", "View invoice"
    button via `tenantHost`); the active harbormasters get an untracked notice ("A bank
    payment failed"). Copy is pure in `bank_failure_email.go` (`bankFailedHolderBody`,
    `bankFailedAdminLine`); when nothing is owed again (the permit was revoked) the copy
    says so instead of "your permit stays active", and an invoice with no permit line (a
    manual or waitlist invoice) names no permit at all. **The permit is never revoked by any of this.**
  - **Refunds wait:** a `processing` payment cannot be refunded (Stripe cannot refund an
    uncleared debit). `RefundPayment`, `PermitsForRefund` and `PaymentsForPermitRefund` return
    **`ErrPaymentClearing`** → 409 "Wait until the bank payment clears before refunding it."
    on both `/admin/payments/{id}/refund` (whose 409 now carries an `ErrorResponse` message
    for every refusal) and the permit refund/revoke-and-refund endpoints.
    `ListRefundablePaymentsForPermit` lists processing payments too, so the permit refund
    refuses them instead of skipping them.
  - **What paid:** `StripeProvider.PaymentCard` reads `payment_method_details.us_bank_account`
    (brand `us_bank_account`, the account's last four); `FakeProvider.SetBankPayment` fakes it.
    The details are recorded after the processing settlement too, and the startup fill is
    `ListOnlinePaymentsMissingDetails` (processing, succeeded or refunded online payments).
  - `CheckoutStatus.status` gained `processing`; the payment result then says "Bank payment
    received. $X." + "It clears in up to 4 business days." and polling stops. **Never write
    "You do not need to pay again."**: after a part-payment, money is still due.
  - **Shown honestly everywhere (Task 6):** an owed line whose `payment_id` names a payment
    with `ach_failed_at` is the queue's "Payment failed: follow up or cancel" signal (see the
    console). `Invoice.payments[]` (`ListPaymentCoverage`) lists `processing` and failed bank
    payments too, with `createdAt` + `achFailedAt` (`InvoicePayment.status` enum gained
    `processing`/`failed`; a failed one's `charges` are the lines still linked to it, or none
    once a later payment took them). `InvoicePage` shows "Bank payment clearing — started
    <date>. Usually up to 4 business days."; the HM payments
    list (`InvoiceRow`, `paymentStateSuffix`) reads "$X by Bank •••• 6789 · clearing" /
    "· failed <date>". The refund action is offered only on `succeeded` payments, and the
    refund 409 shows the server's message. The charge lists read the paying card/bank only
    for a `paid`/`refunded` line (the JOIN condition), so a re-owed line never names the
    failed account.
    Tests: `checkout_e2e_test.go` section 16 (whole balance, re-deliveries, refund refusal,
    clearing, the failure after appearing paid, pay-again, part-payment failure, failure
    before completion, 16e a failure blocked by a checkout for the rest that the sweep
    completes, 16f a blocking session expired at once, 16g a refund recorded while clearing),
    `bank_failure_email_test.go`, the bank case of `TestStripePaymentCardContract`, the
    bank-session verification in `TestStripeV1CheckoutAndRefundContracts` and
    `TestCheckoutRequestBankVerification`.
- **The channel says HOW a payment arrived; the method says only the instrument.**
  `payments.channel` (`online|offline`, migration 0071) says HOW a payment arrived; `method`
  says only the instrument (`card|us_bank_account|cash|check|other`). Every query and guard
  that means "the online Stripe attempt" (the one-pending-attempt index, the pending-checkout
  charge guard, the pending lookups, the refund routing) tests `channel='online'`, never
  `method='card'`. `method='card'` once meant both, and a bank debit is an online attempt
  that is not a card. The online attempt is created by `CreatePendingOnlinePayment`, which
  takes the method; settlement writes the payment's own method onto the lines it pays
  (`MarkPaymentChargesPaid`, `MarkPaymentFeePaid`, `AllocatePaymentTx`). Display code
  (`activity.go`, `refund_email.go`) still tests `method == "card"`, because there it means
  the instrument. 0071 also adds the `processing` status and `ach_failed_at` for the
  upcoming bank settlement (plan `docs/superpowers/plans/2026-09-29-ach-payments.md`). Its
  down migration refuses while a `us_bank_account` or `processing` row exists.
  **Migration 0072 adds a `BEFORE INSERT OR UPDATE OF method, channel` trigger
  (`payments_channel_from_method()`) that sets the channel from the method** (`card` or
  `us_bank_account` → online, otherwise offline). During a deploy the old server still
  inserts card attempts with no channel; the default would make them offline, so the
  guards would not see them and a refund would never reach Stripe. 0072 also corrects the
  rows written that way before it ran.
- **Settled allocation remains charge-based** (`charges.payment_id`), so a future cart payment
  can still span invoices. `payments.checkout_invoice_id` is deliberately narrower: it links
  the current single-invoice payment attempt while pending. Session metadata remains a
  pre-0064 compatibility check; cancellation resolves the exact `(invoice, holder)` attempt,
  never the holder's newest payment.
- **Idempotency + frozen pricing:** session id, pending invoice, and payment intent have DB
  uniqueness backstops. Provider creation is two-phase: a durable attempt commits first,
  Stripe is called outside the DB transaction with `hm-checkout-session:<payment UUID>`, and
  a second short transaction attaches the returned Session. Definitive provider rejection
  fails the attempt + voids its fee immediately; an ambiguous transport/5xx result remains
  resumable, and signed `metadata.paymentId` lets a terminal webhook bind the Session even
  if the browser never retries. Settlement verifies
  `payment_status=paid` (or `unpaid` on a bank attempt, which settles as processing), USD, Stripe total = stored amount = the current locked owed-line
  total, and the affected row count before commit. While pending, offline payment, void,
  withdrawal/rejection cleanup, and permit revocation roll back with 409; the guard also
  freezes a legacy pending holder's lines until reconciliation. Cancellation records failure
  only after Stripe confirms expiration.
- **Webhook** (`/api/v1/webhooks/stripe`) handles —
  `checkout.session.completed`/`async_payment_succeeded` → `SettleCheckout` with the session's
  `payment_status` (paid → settle; a bank attempt completing unpaid → processing; a paid
  event on a processing payment → cleared), `async_payment_failed` → `FailAsyncPayment`
  (pending → fail + fee void; processing → the bank reversal above),
  `checkout.session.expired` → fail + fee void,
  and `refund.created`/`refund.updated`/`refund.failed` → persist the authoritative refund
  lifecycle. `charge.refunded` remains a compatibility snapshot and only forwards embedded
  identified refund objects; it never invents successful coverage. Each
  resolves the tenant from `event.Account` via the non-RLS `GetTenantForStripeAccount`
  (its first consumer); unknown account/session → 200 ack, account-lookup or persistence
  failure → 500 so Stripe retries. Checkout never sends `payment_method_types`
  (removed in API 2026-09-30.endive: a 400). It names the methods a session may offer with
  endive's **`allowed_payment_method_types`** — `allowedMethodsFor(method)` in
  `internal/finance/checkout.go`: a card session allows `card` and `link` (Link pays with a
  saved card and settles like one), a bank session allows `us_bank_account` only. Every other
  method stays out because of (1) **settlement** (the ledger knows card and bank only; another
  delayed method would leave it wrong) and (2) **cost** (the fee line is priced for the chosen
  method before the session opens). The list is CLOSED: a method a municipality turns on in
  its own Stripe Dashboard never appears in our sessions. (Before endive this was an open
  `excluded_payment_method_types` denylist, which a new Dashboard method slipped past.)
  A card attempt's unpaid completion remains pending. Every Session carries a stable
  **`integration_identifier`** (`harbor-invoice-…`, required on API 2026-03-25.dahlia+)
  so the Stripe Dashboard can group this integration's sessions; the 8-letter suffix is
  a one-time tag, never regenerated. Stripe does not guarantee event order, so processing is keyed
  by immutable refund id and recomputes cumulative successful coverage on every transition.
- **The admin refund action is whole-payment, full-amount.** Card refunds first commit an
  RLS-scoped `payment_refunds` attempt, then call Stripe outside the DB transaction with the
  attempt UUID as a stable v1 idempotency key. Definitive rejection releases the attempt;
  ambiguous transport/5xx results remain resumable with the same key and fail closed after
  24 hours. The paid ledger flips only after authoritative successful coverage equals the
  payment amount. Dashboard partial components are persisted and surfaced as partial but do
  not alter the paid ledger until cumulatively full; a later failed/canceled component
  recomputes coverage so a stale failure cannot undo a different successful full refund.
  Offline (cash/check/other) refunds remain record-keeping only. Every affected invoice is
  re-derived from its lines. **A refund NEVER revokes a permit** — that stays an explicit HM
  action.
- **A full refund emails the holder, once.** `finance.Service` reports the guarded
  `succeeded → refunded` flip (`applyRefundTx` returns whether THIS call made it) to an
  injected notifier (`SetRefundNotifier`, wired in `main.go` and in the e2e environment to
  `applications.Service.SendRefundEmail`) AFTER the transaction commits. The flip is the only
  trigger. A pending, `requires_action`, failed, canceled or partial refund sends nothing. A
  re-delivered webhook updates 0 rows and sends nothing. A ledger that was restored after a
  failed refund and then refunded again sends again, which is correct. Offline refunds email
  too. If the notifier fails, nothing re-sends it: the ledger is the record. The email reads
  the payment with `GetPaymentForRefundEmail`, which requires `status='refunded'`, so a
  refund-failed webhook that restores the ledger between the commit and the read makes the
  sender say nothing. The link host is the tenant's primary domain (`tenantHost` →
  `GetTenantPrimaryHost`), not the request: a dashboard refund arrives through the webhook
  with no tenant host. No domain ⇒ no button. Kind `refund`, tracked. Copy lives in
  `refund_email.go` (`refundEmailLines`, pure); the e2e counts `email_messages` rows through
  the whole card lifecycle and the offline path (`checkout_e2e_test.go`,
  `permit_activity_e2e_test.go`). **The refund is a drop-down menu, not a confirm dialog** (`RefundMenu` in
  `invoice/InvoiceAdminActions.tsx`, wording in the pure `refundMenuText`). It states the amount, every line
  the payment covered, and what happens to the money for THAT method (card → "Stripe returns
  $X to the card that paid"; offline → "This records the refund only. No money moves by
  itself: the office must return $X"), then asks whether the permit continues:
  - **Refund and cancel the permit** → `POST /admin/payments/{id}/refund {cancelPermit: true}`.
    The handler first checks the payment can be refunded (`finance.PermitsForRefund`: 404/409/
    503 BEFORE anything changes), revokes every permit the payment paid for, THEN refunds. The
    fee lines stay refunded and nothing is owed.
  - **Refund only** → `{cancelPermit: false}` (also the default with no body). The permit stays
    active and, once the refund is complete, **its fee goes back on the same invoice as owed**,
    so the holder or the harbormaster can pay it again by any method.
  **The re-owe rule lives where the ledger flips** (`applyRefundTx` →
  `ReraiseRefundedPermitFees`): every refunded permit-fee line of a still-ACTIVE permit gets a
  new owed copy on the same invoice, linked by **`charges.reraised_from`** (migration 0068). The
  card processing fee is never re-raised (a new payment prices its own), and a line with no
  permit (a manual invoice) stays refunded. Because the rule is at the flip, a refund issued
  from the Stripe dashboard follows it too. "Refund and cancel" works by revoking first. If
  Stripe later moves the refund to failed, `restoreRefundTx` voids the re-raised owed lines
  (`VoidReraisedChargesForPayment`) so the fee is not owed twice; a re-raised line already paid
  again stays paid. The refund email adds "Your permit stays active, so its fee of $X is due
  again." when it re-owed something (`SumReraisedOwedForPayment`). Tests: `checkout_e2e_test.go`
  (refund-only reopens the invoice, a failed refund voids the re-owed line, refund-and-cancel
  revokes and leaves nothing owed, a refused refund-and-cancel revokes nothing),
  `permit_activity_e2e_test.go` (the due-again email line), `AdminInvoices.test.tsx`.
- **Endpoints:** boater `GET /invoices/{id}/payment-options?amountCents=` (card + bank, each
  with its fee), `POST /invoices/{id}/checkout {method?, amountCents?}` (→ `{clientSecret, publishableKey, accountId, sessionId}`; 409 with a message when
  nothing owed / the town can't take the chosen method / no fee GL code), `GET /checkout/status?session=` (holder-scoped
  poll, no PII), `POST /checkout/cancel {invoiceId}`; admin `POST /admin/payments/{id}/refund`
  (404 unknown / 409 not refundable / 503 unconfigured). Note `ErrNotConfigured` maps to
  **409** on the per-invoice action but **503** on `ConnectFinance` — both intentional.
- **Web — ONE payment panel, paid in place:** the whole pay flow below lives in
  **`web/src/invoice/InvoicePayPanel.tsx`** (`invoiceId`, optional `invoice`, `returnTo`,
  `onChanged`), used by the invoice page, a permit's card on **My permits** (the card's **Make payment**
  button opens it inside the card; the amount due is on the card's badge; "Close payment" folds it; "Open the full invoice" links out),
  and the permit page's **Cost** section (one panel per invoice with money owed, under the
  charges). Paying part is not hidden behind a link: the panel shows **"Pay it all"** and **"Or
  pay part of it"** side by side. The panel stays open after a payment settles so the result
  stays on screen; it reads the invoice again and calls `onChanged` (the caller reloads) and
  `actionItemsChanged()` (the bell). Never write a second payment flow.
- **Web:** **Pay online** (or "Pay this amount online" for a part amount) first opens
  **`PaymentMethodChooser`** (`web/src/ui/PaymentMethodChooser.tsx`). It fetches
  `GET /invoices/{id}/payment-options` for the amount being paid (the whole balance, or the
  part amount with `amountCents`, fetched again when the payer changes it) and lists card and
  bank, each with the SERVER's fee, timing and total ("Pay by bank — $0.00 fee · clears in up
  to 4 business days", "Total $400.00"). The page never calculates a fee. An unavailable method
  is a disabled radio with its `unavailableReason`; when only one is available it is
  pre-selected, but the payer still sees its fee before paying. "Continue to payment" POSTs
  checkout with `{method, amountCents?}` and then `InvoicePage` opens **`InvoicePayment`**.
  **Change payment method** closes the form and reopens the chooser; a new choice POSTs again
  and the server restarts the attempt. Test: `invoice/InvoicePage.test.tsx`.
  `CheckoutElementsProvider` initializes Stripe.js on the connected account with `ui_mode=elements`;
  the form displays authoritative line items and the fee-inclusive total and calls
  `checkout.confirm({redirect: "if_required"})`. **A payment that finishes in the page stays
  on the invoice:** `InvoicePayment` calls `onDone(sessionId)` (and `onCancel`, which posts
  `POST /checkout/cancel` from the invoice and closes the form; a failure flashes the server
  message). `InvoicePage` then shows a persistent, dismissible `role="status"` result notice
  (× Dismiss; convention #14) and quietly reloads the invoice, so the payment and the
  remaining balance show at once. The result comes from the shared
  **`web/src/lib/useCheckoutStatus.ts`** (polls `GET /checkout/status`, 1.5 s, up to 20 times)
  and the shared words from **`web/src/ui/CheckoutResult.tsx`**: "Bank payment received. $X."
  + "It clears in up to 4 business days." / "Payment received. $X." / "Payment submitted.
  Your invoice updates when it clears." (poll window ran out) / "That payment didn't
  complete. Nothing was charged." $X is `amountCents` (what was charged, fee included).
  **Where the payer came from:** links into `/invoices/:id` from the permit page (an owed
  fee's "Open the invoice to pay online") and My permits (`ChargeLines`, the balance banner)
  pass `state={{ from }}`; `InvoicePage` turns it into the back link ("Back to your permit").
  Before `confirm` (Stripe may leave the page for bank sign-in or 3D Secure), `InvoicePayment`
  saves `from` (else the invoice path) in `sessionStorage` `harbor.checkoutReturnTo`
  (`web/src/lib/checkoutReturn.ts`, try/catch, `safeNext`-checked), and clears it when the
  payment finishes in the page.
  Client secrets stay in React memory, never URLs, logs, browser storage, or the database.
  Authenticated credential responses use `Cache-Control: no-store`. The pay-by-mail copy
  stays visible; **`/checkout/return`** (`CheckoutReturn.tsx`, "Payment",
  `RequireAuth`) is the landing only for a payment that LEFT the app — it shows the same
  `CheckoutResult` words and a **Done** button that goes to the saved return path (else the
  invoice, else `/applications`) and clears it; it polls status every 1.5s up to ~30s, and on
  `?cancel=1&invoice=` posts the teardown and only claims cancellation after a successful
  response; the console Payments tab renders one **Refund** action per succeeded payment,
  with the true payment amount and every covered line in the confirmation.
  `Register` now honors `?next=` via the shared `web/src/auth/safeNext.ts` (extracted from
  `Login`), so a guard-driven detour survives the "create account" door.
- **Tests:** `finance/fee_test.go` (pure math); `api/checkout_e2e_test.go` — the full loop
  against the fake: connected-account session creation, absorb vs pass-through lines, the
  idempotent restart + lost-provider-response/browser-no-retry recovery, definitive provider
  rejection cleanup, locked-ledger/amount/payment-status guards, exact cancellation +
  provider-failure race, settlement re-delivery, concurrent offline-settlement rollback,
  card/partial/offline/multi-payment refunds,
  real admin-list refund summaries, and 404/403 scoping; web `CheckoutReturn.test.tsx`,
  `InvoicePage` pay-online cases, `AdminInvoices` refund case.

## Invoices (finance slice 2, built; `internal/billing` + `internal/applications`)

Invoices are the presentment layer over the charges ledger: **charges stay the atomic
money rows; an invoice's line items ARE its charges** (`charges.invoice_id`); the new
**`payments`** table records settlement events (slice 2 = offline cash/check/other,
status `succeeded`; card via Stripe Checkout is slice 3). Layering: **`billing` owns the
invoice/payment domain** (imports only db/gen — `CreateInvoiceTx` + `SyncInvoiceStatusTx`
are tx-scoped package funcs callers run inside their own `WithTenantTx`); **`applications`
owns the invoice EMAIL** (`SendInvoiceEmail` — it has the tracked-mail chokepoint) and now
takes a `*billing.Service` in `NewService`.

- **Migration 0063:** `invoices` (tenant-scoped RLS; `invoice_number` per-tenant monotonic
  MAX+1 with `UNIQUE(tenant_id, invoice_number)` backstop — the `application_number`
  pattern; status `open|paid|void|refunded`; `created_by_user_id` NULL = system) +
  `payments` (RLS; method `card|cash|check|other`, status `pending|succeeded|failed|
  refunded`, partial-unique `stripe_checkout_session_id`, `recorded_by`/`refunded_by`) +
  charges evolution (`invoice_id`, `payment_id`, `refunded_at`; kind CHECK += `manual`,
  `convenience_fee`; status CHECK += `refunded` — slice 3 writes those last two) + a
  **backfill** wrapping every pre-existing OWED un-invoiced charge into one open invoice
  per (tenant, holder). **Migration 0064** adds Checkout/invoice integrity, composite
  tenant+holder FKs (FK checks bypass RLS), and the RLS-forced `payment_refunds` lifecycle
  table with unique provider ids and one-live-admin-attempt enforcement. Slice 3b still needs
  its own migration for
  `permit_applications.status += pending_payment`.
- **Locked semantics:** reference = `"{issued_year}-{NNNN}"` (`billing.InvoiceReference`;
  display-only, UUID routes). Stored status derives from lines via the pure
  `invoiceStatusFor` (all-void → void; any owed → open; otherwise any paid → paid;
  otherwise refunded → refunded) applied by
  `SyncInvoiceStatusTx` after every line mutation — including the four VOID paths
  (revoke `VoidOwedChargesForPermit` + the waitlist-fee voids on withdraw/reject/
  decline-offer-leave; those queries are now `:many RETURNING invoice_id`).
  **A grant with a fee due sends ONE email, not two** (`sendGrantEmails` in
  `applications/grant_email.go`, used by the grant arm of `transition` and the freed-mooring
  accept): "Your {type} permit is granted — $X due", the invoice lines, the total due, how to pay,
  and ONE button, **"View your permit and pay"** → `/permits/{id}` (the permit page's Cost section
  takes the payment). Kind `status_granted`, recorded with the permit AND the invoice id. A holder
  with no password gets "Set your password and pay" (claim link, untracked). Nothing due → the
  plain granted email; a skipped part (`SkipStatusEmail`/`SkipInvoiceEmail`) is not merged in.
  The copy is the pure `grantedWithFeeBody`. **No email or page says "they'll mark it paid"**:
  paying at the office is stated plainly ("You can also pay by check or cash at the
  harbormaster's office.").
  **One lifecycle event → one invoice → one email:** grant (`transition`), renewal
  (`RenewPermit`, which gained a `host` param), waitlist join (`raiseWaitlistFee`, now
  returning the invoice id to both callers), and the freed-mooring accept each wrap their
  single charge via `invoiceForCharge` (`applications/invoices.go`) in-tx and post-commit
  send the invoice email (best-effort). $0 event → no charge → no invoice → no email.
- **Email:** kind `invoice`, `Track:true` (billing evidence in the email-activity audit),
  body = line paragraphs + "Total due" + pay-by-mail sentence, CTA **"View invoice"** →
  `/invoices/{id}`. `email_messages` has NO invoice FK — the audit row links via the first
  line's application/permit id (documented limitation).
- **Part-payments (migration 0069).** A payment can pay PART of an invoice — the typical case
  is a fisherman who gets the permit in January and pays through the season. The harbormaster
  records one with `record-payment {amountCents}`; a boater pays one online with
  `POST /invoices/{id}/checkout {amountCents}` (one "Part payment toward your balance" line
  plus the card fee priced on the part). Minimum $1.00; above the balance → 400 with a reason.
  **Every line stays wholly paid or wholly owed:** `billing.PlanAllocation` (pure) spreads the
  amount over the owed non-fee lines oldest first, and `AllocatePaymentTx` SPLITS the line it
  only partly covers — `InsertPaidPortion` adds the paid part as its own line on the payment,
  `ShrinkOwedCharge` leaves the rest owed. Refund, re-owe and restore therefore work unchanged
  on a part-payment. The payment records `applied_cents` (NULL = the whole balance, every older
  payment); **card settlement reads it and never infers a part-payment from a mismatch**
  (`settlePartialTx`: verify Stripe total = applied + fee and owed ≥ applied, mark the payment
  succeeded FIRST so the pending-checkout guard allows the split, allocate, mark the fee paid).
  Splits happen only at settlement, so an abandoned part-payment session changes no line. A
  session already open for the invoice is resumed as it is, whatever amount is asked for.
  **Guards (from a money-path review):** every payment path locks the INVOICE first, then its
  lines (`RecordInvoicePayment` takes `GetInvoiceForCheckout`; the per-charge paths call
  `lockChargeInvoice` before `GetChargeForPayment`, which is also `FOR UPDATE`). A part-payment
  changes a line's AMOUNT without changing the number of owed lines, so an unlocked read let a
  full payment record more money than it settled. A refund is refused (409) BEFORE Stripe is
  called when a card checkout is open on the invoice (`PaymentHasPendingCheckout`): the guard
  would otherwise refuse the ledger change after the money had gone back. A permit-level
  refund is refused when a payment also paid another permit (`PaymentCoversOtherPermit`) —
  refund that from the invoice. A part-payment may not leave less than $1.00 owed
  (`ErrRemainderTooSmall`), since no card can be charged a few cents. Asking checkout for a
  different amount than the open session expires that session and starts the new amount, but
  only after the new amount is checked. Known limits: a part-paid invoice cannot be voided
  whole (void its owed line instead); a new amount while an attempt is still UNATTACHED (an
  ambiguous Stripe error) waits for that attempt to resolve.
  **Nothing ever charges a boater without their action** (applying, paying, renewing, or a
  future card-on-file the harbormaster uses deliberately). A refund-only or a failed ACH payment
  puts the fee back as a balance owed — a bill, never a debit.
- **The card that paid (migration 0070).** `payments.card_brand` + `card_last4`. Stripe returns
  them only when asked, so after a checkout settles, `finance.recordPaymentCard` reads the payment
  intent's `latest_charge.payment_method_details` (`PaymentProvider.PaymentCard`, expand
  `latest_charge`, on the connected account) and stores them — AFTER the commit and best-effort:
  the payment is already correct, and a failed read is filled by `BackfillPaymentCards`, which
  `main.go` runs once at start (it also covers payments taken before 0070). A Link payment stores
  brand `link` and no digits. Charges (every charge list joins its payment) and invoice payments
  return `cardBrand`/`cardLast4`; the activity reads "Paid $50.00 by Visa •••• 4242" and "Returned
  to Visa •••• 4242". Web: `cardLabel`/`paymentMethodLabel` in `lib/format.ts` (mirrors Go
  `CardLabel`), used on the invoice lines, the permit page, My permits, the console's charges and
  invoice payments, and the refund menu ("Refund the $51.81 Visa •••• 4242 payment?").
- **Rules:** VOID requires zero paid lines (`ErrInvoiceHasPayments` → 409) and voids the
  owed lines; **invoice-level record-payment** (method cash/check/other) requires ≥1 owed
  line (`ErrNoOwedLines` → 409), mints ONE `payments` row (amount = owed total,
  `succeeded`), stamps every owed line paid (+`payment_id`) → invoice `paid` (+`paid_at`).
  The **per-charge** record-payment/void (existing endpoints) now also mint a
  single-charge payments row / sync the charge's invoice — unknown/settled charges stay
  the historical silent-204 no-op. Both offline settlement paths verify the guarded charge
  update count so a concurrent losing request rolls its new payment row back. Every competing
  mutation returns 409 while the invoice has a pending Checkout. Manual invoices
  (`kind='manual'` lines) first verify the
  holder through tenant-scoped RLS, then validate each
  line (description, amount > 0, registry `glCodeId` resolved under RLS → 400; an inactive
  or placeholder GL code → 400 field `lines[i].glCodeId`) and snapshot the GL code text.
  The holder's invoice and charge reads omit `glCode` (internal); admin reads keep it.
- **Endpoints:** boater `GET /invoices/mine` + `GET /invoices/{id}` (**holder-or-admin;
  anything else 404 — the permit-show no-leak rule**); admin `GET /admin/invoices`
  (`?status=`), `POST /admin/invoices` (manual, creates + emails),
  `POST /admin/invoices/{id}/{resend,void,record-payment}`. `Charge` DTO/schema gained
  nullable `invoiceId`.
- **Emailing invoices (migration 0077).** `email_messages.invoice_id` links each email to the
  invoice it delivered (0077 backfills older invoice emails by their "Invoice {ref} — " subject).
  ONE sender, **`applications.Service.SendInvoice(tid, invoiceID, host, note)`**
  (`SendInvoiceEmail` = no note, used by every lifecycle flow). The copy is the pure
  `invoiceEmailBody` (the harbormaster's note first, then the lines, the total due and how to
  pay). **The button opens the PERMIT page when the invoice is for a permit** (`invoicePayPath`:
  the first line's permit, else its application, which `/permits/{id}` also resolves) — "View your
  permit and pay", because the permit page shows the permit and takes its fee in its Cost section.
  Only a manual invoice with no permit opens `/invoices/{id}` ("View invoice"). A void invoice is
  refused (`ErrInvoiceVoid` → 409). **A holder with no password**
  (`memberUnclaimed`) gets "Set your password and pay" — a claim link that signs them in and
  opens the invoice — and that email is NOT tracked (single-use token), but it is recorded.
  The in-person welcome email is recorded too (kind `welcome`, with the permit and the
  invoice). Endpoints (admin): `POST /admin/invoices/{id}/resend {note?}` (204; note ≤ 2000 →
  else 400), **`POST /admin/invoices/send-open {note?, skipSentWithinDays=7}`** →
  `{sent, skipped}` (every open invoice with money due; one emailed inside the window is
  skipped so a second press does not email a person twice; 0 = send all), and
  `POST /admin/invoices {…, sendEmail=true, note?}` (false = create it, send it later). Reads:
  the admin `Invoice` carries **`lastEmailedAt`** (list + detail) and, on the detail read only,
  **`emails[]`** (`InvoiceEmail`: to, sent, tracked, delivered/opened/clicked/bounced). The
  holder's read carries neither. **Web:** `invoice/SendInvoice.tsx` — `SendInvoicePanel`
  ("Email invoice" in `InvoiceAdminActions`, so everywhere an invoice is managed: who it goes
  to, an optional note, Send, and "Sent before" with each email's state in words, `emailState`)
  + "Emailed {date}" / "Not emailed yet" beside it; `SendOpenInvoicesPanel` ("Email open
  invoices" on the Payments tab); the New invoice form has "Email it to them now" (default on)
  + a note. Tests: `invoice_send_e2e_test.go`, `migrate_email_invoice_test.go`,
  `TestInvoiceEmailBody`, `AdminInvoices.test.tsx`, `invoice/InvoicePage.test.tsx`.
- **Web:** **`/invoices/:id`** (`invoice/InvoicePage.tsx`, "Invoice", `RequireAuth`; webui
  routeTable entry) — the branded invoice document (lines + `ChargeStatusBadge`, total,
  amber balance-due + pay-by-mail card, green settled, void note; exported
  `InvoiceStatusBadge`). `MyApplications`'s `ChargeLines` links a charge to its invoice
  first (`invoiceId` → `/invoices/{id}`). The console **Payments tab** renders
  **`InvoicesView`** (`pages/AdminInvoices.tsx`) above the charges: list + status filter,
  per-open-invoice Record payment (method+reference)/Void (confirm)/Resend, and the "New
  invoice" form (boater picker from `/admin/harbor/users`, memo, dynamic GL-coded lines
  via `GLCodeSelect`).
- **Tests:** migration 0063 up/down + backfill (`migrate_invoices_test.go`); pure
  reference/status unit tests (`billing/invoices_test.go`); the full lifecycle e2e
  (`invoices_e2e_test.go`: grant/renewal/waitlist auto-invoice + tracked email +
  `email_messages` row, 404 scoping, manual + validation, invoice payment → payments row →
  409 re-pay, void rules, resend, per-charge upgrade settling its invoice, decline-offer
  teardown); web `invoice/InvoicePage.test.tsx` + `AdminInvoices.test.tsx` + the MyApplications
  invoice-link case.

## Permissions (built; migration 0078, `internal/auth/permissions.go`)

The role says a person works for the municipality (`admin`); a **permission** says which
sensitive things that admin may do. `users.permissions text[]` holds them on the admin
membership. The catalog is code (`auth.Permissions`); today it has TWO entries,
**`messages.send`** ("Send messages to customers") and **`sales.record`** ("Record counter
sales", see "Products and counter sales"). Add a new one there and gate its routes
with **`auth.RequirePermission(key)`** (401 anonymous, 403 otherwise).

- **`Identity.Can(perm)`**: a platform super-admin holds every permission; otherwise only an
  admin membership that was granted it. `resolveIdentity` loads `permissions` with the
  membership (`GetMembership`). **`/auth/me` returns `permissions`** (the effective list);
  the web reads it through `can(me, perm)` (`web/src/auth/permissions.ts`), hides a
  `NavItem` with a `permission` it lacks, and guards pages with `<RequirePermission>`.
- **A permission spreads only from a holder.** `PUT /admin/users/{id}/permissions
  {permissions}` (admin) replaces an admin member's set; the actor may add or remove only a
  permission they hold (else **403** `ErrorResponse`), the target must be an admin (a
  resident → 400), an unknown key → 400. `GET` returns the catalog with `granted` and
  `canChange` per entry. Every change writes **`admin_audit_log`** (migration 0078; the
  tenant's own audit log, RLS forced; `action='member.permissions'`, added/removed in
  `detail`) — convention #11. Use this table for any new tenant admin audit.
- **Who holds it:** 0078 granted `messages.send` to every admin that existed, and 0082
  granted `sales.record` the same way. An admin a
  **super-admin** creates (`POST /admin/users`, usually a municipality's first) gets every
  permission (`GrantAllPermissions`); an admin a tenant admin creates gets none until a
  holder grants it.
- **Roles are a catalog too** (`internal/auth/roles.go`, `auth.Roles`): `user` (shown as
  **Member**) and `admin` (**Admin**). The stored key never changes; the label is what people
  read. To add a role: add it to `auth.Roles` AND widen `users_role_check` in a migration.
  `GET /admin/roles` returns the catalog; **`PUT /admin/users/{id}/role {role}`** (admin) →
  `{id, role}` changes a member's role. Refusals are `ErrorResponse` with `field: role`: an
  unknown role → 400; **your own role → 409** (you could lock yourself out); **the last active
  admin → 409** (the other active admins are locked `FOR UPDATE`, so two demotions cannot race
  past it); unknown member → 404. A member who stops being an admin **loses their
  permissions** (`SetMemberRole` clears them), so they do not come back with a later
  promotion. Every change writes `admin_audit_log` (`action='member.role'`, `{from, to}`).
  The role is read on every request, so it applies on the member's next request. **Web:**
  each row of `/admin/users` has a **role dropdown** (disabled on your own row), and the
  filter reads All / Admins / **Members**. Test: `api/member_role_e2e_test.go`.
- **Web:** the admin person page (`PersonPage`, admin mode) shows a **Permissions** section
  for an admin member (`people/MemberPermissions.tsx`): one checkbox per permission, saved
  on change, read-only with a reason when the viewer lacks it.

## Messages to customers (built; migration 0078, `internal/messaging`, `web/src/messages/`)

The harbormaster sends ONE message to a group of customers — a storm warning to every boat
owner, a reminder to everyone who owes money, a note to one person — by **email**, **in the
app**, and (later) **text**. Gated by the `messages.send` permission (above).

- **Audience** (`messaging.Audience`, OpenAPI `Audience`): `everyone`, OR filters where
  **every filter that is set must match**: `permitTypeIds` (none = any type), `holderStatuses`
  (holds a permit: active/expired/revoked), `applicantStatuses` (has an application in a
  status; with holderStatuses, either matches), `owesMoney` (an `owed` charge), `hasVessel`
  (a boat on an application, or a mooring permit), `roles`. **`userIds` are always added**
  (people picked by hand). A permit type with no status means holders of an ACTIVE permit;
  an audience with nothing chosen is refused (400, `field: audience`). One SQL query
  resolves it (`ResolveAudience`, active members of active identities only).
  `Audience.Summary` says it in words ("Holders of an active Mooring permit · who owe
  money · plus 2 people picked by hand"), stored on the message.
- **Endpoints** (all `RequirePermission(messages.send)`): `GET /admin/messages/channels`
  (each channel + `available`), `POST /admin/messages/preview {audience}` → count, how many
  have a phone, the first 25 people, the summary; `POST /admin/messages {subject, body,
  channels, audience}` → **202** + the queued `Broadcast`; `GET /admin/messages` (newest
  first, with delivery counts); `GET /admin/messages/{id}` (each recipient's delivery per
  channel, with the email's delivered/opened/bounced from the tracking tables). Refusals are
  `ErrorResponse` with `field` (subject/body/channels/audience). Limits: subject 200, body
  10,000, a text 640 (subject + body).
- **Tables (0078, RLS forced):** `broadcasts` (sender, subject, body, channels, the
  audience JSON + summary, count) · `broadcast_recipients` (who, with email/name/phone as
  sent, and `read_at` for in-app) · `broadcast_deliveries` (one per recipient per channel:
  `pending → sending → sent | failed`, or `skipped` with the reason — no phone, no email;
  `email_message_id` links the tracked email).
- **Sending is in the background.** `Send` writes everything in one tenant tx (in-app is
  `sent` at once — recording it IS the delivery) and pokes the worker. **`messaging.Worker`**
  (started in `cmd/server/main.go`) claims pending deliveries in batches with `FOR UPDATE
  SKIP LOCKED` (`ClaimPendingDeliveries`) and sends them one at a time; at start it resets
  `sending` rows to `pending` (a stopped server can resend one message — a duplicate storm
  warning beats a missing one), then drains on a poke or a 30 s tick. Email goes through the
  normal `Mailer` (so `EMAIL_ALLOWLIST` bounds staging), tracked, recorded in
  `email_messages` as kind `broadcast`; the body is plain text split on blank lines
  (`messaging.Paragraphs`), with a "Read it in your account" button when it was also sent in
  the app. Tests do not run the worker: they call `DeliverPending`.
- **Adding texting:** implement `messaging.SMSSender` (`Send(ctx, to, body)`) for a
  provider and call `SetSMSSender` in `main.go`. The channel then reports `available`, the
  composer enables it, recipients with no profile `phone` are `skipped`, and the 640-
  character limit applies. Nothing else changes. Note: bulk email may need a Postmark
  broadcast stream and an unsubscribe line if it is used for non-urgent news.
- **Resident side:** an unread in-app message is an **`announcement`** bell item
  (`ActionItemsForHolder`, → `/account/messages/{id}`). `GET /me/messages` (their in-app
  messages, newest first) and `POST /me/messages/{id}/read` (only a message sent to them,
  else 404). Pages: **`/account/messages`** ("Messages", in the account menu) and
  **`/account/messages/:id`**, which marks it read and updates the bell.
- **Web (admin):** `/admin/messages` (list), **`/admin/messages/new`** (compose: 1 Who —
  `AudienceBuilder`, with a live count from the preview; 2 How — channels, text shown as "Not
  set up yet"; 3 What — subject + message; then "Send to N people" asks once more in words,
  because a message cannot be taken back), `/admin/messages/:id` (the record; it reads again
  every 3 s while deliveries are pending). The admin person page has **Send a message**
  (`/admin/messages/new?to={id}`).
- **Tests:** `api/messaging_e2e_test.go` (gating + grant rules + audit, every filter, AND
  combination, by hand, sms refused, send → deliver → tracked email, the bell, read, 404 for
  another person), `messaging/audience_test.go`, `db/migrate_broadcasts_test.go`, web
  `messages/Messages.test.tsx` + `messageText.test.ts`.

## Vessel conversations, the inbox and the vessel timeline (built; migration 0086, `internal/vessels/{chat,timeline}.go`, `internal/inbox`)

The harbormaster photographs a boat, writes a note or a question, and sends it to the owner.
The owner gets it by email with the photos inline, under the bell and in ONE inbox, and
replies with text and photos. Each vessel has ONE timeline that both sides see. Spec:
`docs/superpowers/specs/2026-10-19-vessel-conversations-inbox-design.md` (its "Review
decisions" override the text above them).

- **Tables (0086, tenant-scoped, RLS forced, uuid ids):** `vessel_threads` (one per vessel per
  municipality, `UNIQUE (tenant_id, vessel_id)`; the owner's membership; `awaiting_owner`,
  `last_message_at`), `vessel_messages` (`author_role` staff|owner|system, author + name
  snapshot, `body` ≤ 5000, `asks_reply`), `vessel_message_photos` (→ the GLOBAL
  `vessel_photos` ON DELETE CASCADE: a deleted photo leaves the message) and
  `vessel_message_reads` (per person, like `application_message_reads`). Children use
  composite FKs on `(tenant_id, …)`; `ON DELETE SET NULL (author_user_id)` names its column.
- **Sending (`vessels.Service`).** `SendFromStaff` (one tenant tx): the usage-link, the
  removed vessel (409 "The owner removed this vessel."), the owner's membership here (409
  "The owner of this vessel has no account here."), each photo must be this municipality's
  harbormaster photo of THIS vessel (400 `field: photoIds`; ≤ 10) and becomes shared, the
  message + links, `awaiting_owner = asksReply`, read for a sender with a membership, audit
  `vessel.message.send` `{vesselId, vesselName, photoIds, asksReply}`, feed
  `vessel.message_from_staff`. Empty body and no photos → 400 `field: body`.
  `ReplyFromOwner`: the owner (`Get`: 403 / removed 404), the usage-link (404), the membership
  (409); the owner's own photos only; clears `awaiting_owner`; feed
  `vessel.message_from_owner`. The web uploads the photos FIRST through the existing
  multipart routes (the admin composer sends `shared=false` explicitly) and then sends the ids.
- **Emails, after the commit, OFF the request (best-effort, logged).** `goChat` runs them in a
  goroutine with `context.WithoutCancel(ctx)`; at most 2 image resizes run at once
  (`emailResizeSem`); tests wait with `vessels.Service.WaitChatEmails()` (the e2e capture
  mailer calls it before reading mail). Each upload also stores a 1200 px email rendition
  (`vessel-photos/<vesselId>/<photoId>.email.jpg`, best-effort; deleted with the photo); an
  older photo without one is resized from the original under the semaphore. The email reads
  each photo again at send time (`GetVesselPhotoForEmail`: owner or still shared), so a photo
  unshared in between is not sent. `vessels.ChatNotifier` is set with
  `SetChatNotifier(applications.Service)` in `main.go` and the e2e env.
  `applications.SendVesselMessageEmail` (kind `vessel_message`, tracked, recorded with the
  owner): "{Town} harbormaster: a message about {Vessel}" / "… asked about {Vessel}" / "…
  shared photos of {Vessel}"; up to 5 photos INLINE (the email renditions, CID `p1…p5`), "There are N more photos on your vessel page.";
  button "View and reply" → `/account/vessels/{id}` (an owner with no password gets "Set your
  password and reply", a claim link, untracked but recorded). `NotifyAdminsVesselReply`:
  "{Owner} replied about {Vessel}" → `/admin/vessels/{id}` through `emailActiveAdmins`.
  **Inline images are general:** `auth.Email.Inline []InlineImage{ContentID, Name,
  ContentType, Data}` (Postmark `Attachments` with `ContentID: "cid:<id>"`, ≤ 10 MB in total;
  LogMailer logs them; AllowlistMailer keeps them), `email.Message.Images []email.Image`
  rendered as `src="cid:{{.ContentID}}"` (the `cid:` is literal in the template, or
  html/template would replace the URL), and `applications.sendMessageInline`.
- **Bells.** Resident `vessel_message`: an unread staff/system message, or an
  `awaiting_owner` thread (it stays after it is read, until the owner replies): "The
  harbormaster asked about Sea Breeze (1 photo)" / "New message about Sea Breeze" →
  `/account/vessels/{id}`. Admin `vessel_message`: an unread owner message → `/admin/vessels/{id}`.
- **Routes.** Owner: `GET/POST /vessels/{id}/messages`, `POST /vessels/{id}/messages/read`,
  `GET /vessels/{id}/timeline`. Admin: the same under `/admin/vessels/{id}` (`asksReply` on the
  POST). `VesselThread` carries `canSend` + `cannotSendReason`. Message photos are only the
  ones the viewer may see; the web builds their URLs with `photoUrl.ts`.
- **The timeline** (`Timeline`, pure `timelineVisibleTo`): messages with their photos, photos
  added outside a message (admin: private ones too, `sharedWithOwner: false`), and the
  vessel's applications and permits here (applied, granted, renewed, revoked and later application states, including withdrawal;
  expired from `permits.status`, dated at `period_end`; a permit reaches a vessel only through
  its application), each linked to the VIEWER's own record URL.
- **The inbox (`internal/inbox`, a read model, no table).** `GET /me/inbox` (the member's
  application threads, vessel threads and in-app announcements at this municipality; a
  removed vessel's thread is left out) and `GET /admin/inbox` (every application and vessel
  thread; announcements stay under Sent to groups), filters `kind`, `vessel`, `application` /
  `person`, `unread`, `q`, paging `before` (an opaque cursor); sorted unread first, then the
  newest. `Conversation {kind, id, title, lastAt, lastSnippet, lastFromRole, lastFromName,
  unread, needsReply, link, vesselId?, …, counterpart…}`; `needsReply` = `awaiting_applicant` /
  `awaiting_owner` for the resident, an unread resident message for the admin. Unread is per
  person; a platform super-admin with no membership has none. `GET /me/inbox/count` and
  `GET /admin/inbox/count` → `{unread, capped}` for the menu badges (dedicated count queries,
  capped at 1000: `capped` true → the badge shows "999+", `CountBadge`). The `before` cursor
  can repeat or skip a conversation that changes between pages; reading again from the first
  page fixes it.
- **The owner never sees a staff email address:** `feed.PublicStaffName` shows "The
  harbormaster" for an empty name or one with "@" in the owner's thread, inbox and emails, and
  owner reads omit `authorUserId` on staff and system messages. A message with no body and no
  photo the viewer may see is hidden. The owner's timeline shows only this municipality's
  harbormaster photos (and the owner's own).
- **Sharing several photos at once:** `POST /admin/vessels/{id}/photos/batch` (hand-mounted
  multipart, NOT in the spec: repeated `file` parts, 1–10; one `caption`; `shared`, default
  true) → 201 `{photos}`; ONE tenant tx (`AddPhotosForTenant`), one audit row, one feed row,
  and when shared ONE system entry ("The harbormaster shared N photos.") and ONE owner email.
  Refusals `field: file` (none, > 10, too large 413, type 415, over 50 photos). The admin
  photo uploader sends a multi-file selection through it (`uploadAdminVesselPhotos`, in batches of
  `BATCH_MAX` = 10); a single file still uses the single route.
- **Web.** The vessel page has one **Logbook**, with the shared composer above its history.
  `VesselTimelineEntry` supplies message/photo/lifecycle rows; `VesselHistory` combines them with authorized activity.
  Photo thumbnails open the shared viewer. System entries stay muted; links use the viewer's own area.
  The composer adapter (`VesselComposer.tsx`, a plain block, not a `<form>`): admin — text, "Add
  photos to the message" (drop or choose; files stay local until Send). Send first uploads with `shared=false`,
  then posts the message. Remove discards a queued file, or removes an uploaded attachment while leaving it private.
  Failed upload/send attempts retain text, selections and saved photo IDs; retries skip saved files.
  "Ask the owner to reply", "Send to {owner}", replaced with
  `cannotSendReason`; personal — text, photos, "Send reply". Opening the page marks the thread
  read and sends `actionItemsChanged()`. **Resident inbox** `/account/messages`
  (`messages/Inbox.tsx`, `useConversations`, `ConversationRow`/`ConversationList`): chips All ·
  Permits · Vessels · Announcements, search, Unread only, vessel and permit selects, rows with
  the unread dot, who wrote last, the snippet and "Needs your reply", Load more; an
  announcement still opens `/account/messages/:id`. **Admin** `/admin/messages`
  (`AdminMessages.tsx`) has tabs **Conversations** and **Sent to groups** (`?tab=groups`, only
  with `messages.send`); the route is `RequireAdmin`, `/new` and `/:id` keep the permission.
  Both "Messages" menu items show the unread count (`nav/useInboxCount.ts`). Tests:
  `vessels/VesselConversation.test.tsx`, `messages/{Inbox,Messages}.test.tsx`,
  `vessels/VesselPage.admin.test.tsx` (the batch upload), `nav/AppLayout.test.tsx` (badges,
  999+).
- **Tests:** `db/migrate_vessel_conversations_test.go`, `vessels/{chat,timeline}_test.go`,
  `inbox/inbox_test.go`, `applications/vessel_email_test.go`,
  `api/vessel_conversations_e2e_test.go` (the whole walk-through incl. the inline CID email,
  privacy on both sides, a second municipality), `api/inbox_e2e_test.go`,
  `api/vessel_photos_e2e_test.go` (the system entry + its email, no announcement).

## Insurance certificate reading (built; migration 0087, `internal/insurance`, `web/src/account/`)

A boater uploads their certificate of insurance (a PDF, or a photo of the card) and the
server reads the policy details with Claude into the policy form. The boater checks the
values and saves. The certificate stays linked to the policy. Spec:
`docs/superpowers/specs/2026-10-22-insurance-certificate-extraction-design.md`.

- **Credentials: workload identity federation, with the server as its own OIDC issuer —
  no API key, and nothing that expires** (see "Claude workload identity federation" below).
  With the four federation IDs set, `main.go` uses `insurance.NewFederatedClaudeReader`; the
  SDK exchanges the server's own identity token for a 1-hour access token and renews it.
  Fallback only: with no federation IDs, `insurance.NewClaudeReader` lets the SDK read
  `ANTHROPIC_API_KEY` (a service account key, which expires and must be renewed by hand).
  Careful: the Go SDK adds `ANTHROPIC_API_KEY` from the environment as a header, and its
  federation middleware does nothing when a request already has one, so a leftover key
  would silently replace federation. The federated reader removes both key headers
  (`insurance/setup_test.go` checks the headers sent). The choice lives in
  `insurance.ChooseReader` (federation, else the key, else off) and `insurance.WarmAfter`;
  `main.go` only calls them. Delete the key once federation works. `config.ClaudeConfigured()`
  only checks that a variable is set; it never reads a value. No credential ⇒ `main.go` does not build the service, the
  route answers **503** and `Me.features.insuranceExtraction` is false, so the web hides the
  picker. `ANTHROPIC_MODEL` (default `claude-opus-5-5`) is the model: effort `low`,
  `max_tokens` 4096, structured outputs (a strict JSON schema, every field nullable, the
  `required` list sorted so the request is byte-stable), no beta header, no citations
  (incompatible with the schema). The system prompt is frozen (no dates or ids) and tells the
  model the document is data, which liability figure to copy (the P&I each-occurrence limit,
  never hull value, medical, towing, spill or pollution liability), and to add warnings.
- **Cost and limits.** At most the first **4 pages** go to the model (`pdfcpu`, stateless configuration, counts and
  trims under a cooperative 10 s timeout — pdfcpu checks the context only on reads, so a hostile PDF can run longer; a panic inside it is recovered and the row finished as `failed`; the stored file is whole). One read is a few thousand input
  tokens per page and a few hundred output tokens — a few cents (the live fixture test prints
  the exact counts). **`insurance_extractions`** (global, identity-owned, non-RLS like
  `documents`) holds one row per reading: `pending` → `ok` | `failed`, the model, tokens,
  duration and a cut error text (never the answer). **The slot is reserved before the model
  call:** `Service.reserve` runs one tx with `pg_advisory_xact_lock(hashtext(identity))`,
  counts this person's rows in 24 h and 30 days and everyone's in 24 h, refuses with a
  `*LimitError` (→ **429** `ErrorResponse`, field `file`, the sentence from `LimitMessage`),
  else inserts the `pending` row; `finish` updates it afterwards under
  `context.WithoutCancel` + 5 s, so a client that disconnects mid-call still pays its slot. A
  crashed server can leave a `pending` row, which counts for 24 h (accepted). Limits: **5 per
  person per day, 15 per 30 days, 200 per deployment per day** (`INSURANCE_EXTRACTION_DAILY_CAP`,
  0 or less = none) — the deployment cap is the spending ceiling (a global advisory lock after the person lock makes it exact). A request refused before
  the call (type, size, a limit) writes no row and stores no file.
- **The route** `POST /insurance-policies/extract` is IN the OpenAPI spec (`extractInsurance`)
  but **hand-mounted** (multipart) like `/admin/depth-survey`; a stub `ExtractInsurance`
  satisfies the strict interface. `RequireTenant` + `RequireAuth`; the session is checked
  before the 503. The handler buffers the `file` part (≤ 10 MB, `insurance.MaxUploadBytes`)
  and passes only the bytes: **the service detects the type from the bytes**
  (`http.DetectContentType`, plus `%PDF-` anywhere in the first 1 KB) — PDF, JPEG, PNG, WebP
  — and ignores the browser's header; anything else → **415** "Use a PDF, JPEG or PNG."
  (HEIC on purpose: the web's `accept` list makes an iPhone send JPEG). The file is stored
  through `documents.Service.Upload` as the boater's document (deletable until finalized; an
  abandoned or failed read leaves it, the owner's delete is the only cleanup). The answer is
  **200 `InsuranceExtraction {documentId, readable, fields, notes}`**; a field that was not
  found is OMITTED from the JSON (treat absent and null alike). A failed read (a PDF pdfcpu
  cannot open, a timeout, an API error, a refusal, an answer cut at `max_tokens`, bad JSON,
  "not a certificate") is `readable: false` with one note and the document kept — never a
  500. `Normalize` (pure) trims, bounds to 200 runes, parses seven date prints to
  `YYYY-MM-DD`, converts dollars to cents (≤ 1e12, else dropped with a note), adds the
  reversed-dates and expired notes, and keeps at most 5 of the model's warnings. **Nothing is
  saved by the read**: the boater's Save goes through the normal policy routes.
- **Schema (0087).** `insurance_policies` gains `document_id` (→ `documents`, SET NULL),
  `liability_limit_cents`, `vessel_name`, `hull_id`, `agent_name`, `agent_phone`,
  `agent_email`; `InsurancePolicy`/`InsurancePolicyInput` and `PermitInsurance` carry them
  (strings ≤ 200 characters, counted in runes, `policyFieldRefusal`). `documentId` must be a
  document the caller owns (`policyInputRefusal` → 400 `field: documentId`; a DB error there
  is a logged 500, never a user error); absent or null = no certificate. The harbormaster
  opens a certificate through the document usage-link, which gained the branch "the
  certificate of a policy linked to a vessel used at this municipality"
  (`DocumentReferencedInTenant`); another municipality gets 404. The 0087 down refuses while
  any extraction row exists.
- **Web.** `PolicyForm` shows **"Fill from your insurance certificate"** (`CertificatePicker`)
  only when `me.features.insuranceExtraction`; the file input is visually hidden with the
  label "Choose your insurance certificate"; `readCertificate` (`account/certificate.ts`)
  posts through the shared **`lib/postForm.ts`** (moved out of `vessels/uploadPhoto.ts`; a
  network or JSON failure is `{ok:false, message}`, never a throw). The draft fills every
  found input and tags it "From your certificate" until the person edits it; the notes are a
  persistent list; the certificate shows as "Certificate: {file} · ✕" (✕ detaches without
  deleting the upload); an existing policy's certificate is a "View certificate" link and the
  button reads "Replace certificate". New inputs: liability limit (dollars, `step 0.01`),
  vessel name, hull ID, agent name/phone/email. `InsuranceSummary`/`InsuranceCard` take a
  REQUIRED `mode` and build the certificate link for the viewer's area
  (`certificateUrl`: personal → `/api/v1/documents/{id}`, admin → `/api/v1/admin/documents/{id}`).
- **Feed:** `insurance.certificate_read` (minor, `CategoryVessels`, `recordPersonal`, detail
  `{documentId, readable}`); `insurance.added`/`updated` detail carries `documentId`.
- **Tests:** `db/migrate_insurance_certificates_test.go`; `insurance/*_test.go` (normalizer,
  the trim proving pages 1–4 are kept, limits, the Claude request against a fake HTTP server,
  the service incl. 10 parallel calls → exactly 5 rows and a canceled request that still
  finishes its row); `api/insurance_extract_e2e_test.go` (the fake reader: refusals, the
  draft, a failed read, saving with the certificate, foreign/unknown `documentId` on POST and
  PUT, the owner/admin/second-municipality document access, the limits, 401/403, the off
  state); `api/policy_input_test.go`; web `account/PolicyForm.test.tsx`, the PersonPage
  cases. **`insurance/live_test.go` runs only with `HARBOR_CLAUDE_LIVE_TEST=1`** and a
  credential, reads the fixtures in `docs/superpowers/specs/fixtures/coi/` (real personal
  data, in `.gitignore`: **never commit them**), and prints the token counts.

## Claude workload identity federation (built; migration 0094, `internal/workloadid`)

The server calls the Claude API with short-lived tokens and holds no API key. Railway issues
no workload identity token to a running service, so **the server is its own OIDC issuer**:

- **The signing key lives only in memory.** At start each server makes an ECDSA P-256 key
  (`workloadid.Issuer.Rotate`); the private half is never written to the environment, the
  database or a file. Only the PUBLIC key goes into **`oidc_signing_keys`** (migration 0094;
  a platform table, no RLS: `kid`, `public_jwk`, `expires_at`). A leaked Railway variable or
  a copy of the database therefore gives no way to call Claude.
- **The issuer URL is `https://<PLATFORM_HOST>/oidc`** (production
  `https://harbormaster.boats/oidc`, staging `https://staging.harbormaster.boats/oidc`). The
  router serves `GET /oidc/.well-known/openid-configuration` and `GET /oidc/jwks.json` (every
  live public key, from all running servers) at the top level, before the SPA
  (`api/oidc_handlers.go`). The issuer always runs (so the Console can read it before the IDs are set); only a failed start leaves both routes at 404.
- **Tokens:** `Issuer.IdentityToken` signs a 5-minute ES256 JWT: `iss` = the issuer URL,
  `sub` = **`harbor-master-web`**, `aud` = **`https://api.anthropic.com`**, `iat`/`nbf`/`exp`,
  and a fresh `jti` (Anthropic refuses a replayed one). The SDK calls it on each exchange
  (`option.WithFederationTokenProvider`) and caches the 1-hour access token.
- **Rotation:** a new key every 12 hours (`RotateEvery`); a public key stays in the JWKS for
  48 hours (`KeyLifetime`). A new key signs only after it has been published for 75 s
  (`Warmup`; Anthropic caches the JWKS up to a minute); until then the previous key signs.
  **Anthropic downloads the key list only when a token names a key id it does not know,
  and it refuses that first exchange** (`jwks_unavailable` in the Console's Authentication
  events; its fetch of the JWKS arrives about 3 s later). Found on staging on 2026-10-26:
  the 75 s warm-up alone did not help, because Anthropic fetches nothing until a token
  arrives. So `insurance.WarmAfter` makes one cheap call (`Warm`: list one model) 80 s after
  start and **tries again** after a failure (4 tries, 20 s apart). After each scheduled
  rotation the issuer calls its hook (`Issuer.SetOnRotate`), and
  `insurance.RewarmOnNewKey` warms a FRESH reader (the old one holds a cached access token
  and would not exchange), so Anthropic learns the new key before a certificate read needs
  it. The log says "insurance: the Claude credential works credential=federation attempt=N",
  or names the error.
- **Configuration** (non-secret IDs from the Claude Console): `ANTHROPIC_FEDERATION_RULE_ID`,
  `ANTHROPIC_ORGANIZATION_ID`, `ANTHROPIC_SERVICE_ACCOUNT_ID`, optional
  `ANTHROPIC_WORKSPACE_ID` (`config.ClaudeFederation`). All set ⇒ federation; else the
  `ANTHROPIC_API_KEY` fallback.
- **One-time Console setup, per environment** (Settings → Workload identity federation):
  1. An **issuer** with the issuer URL above and JWKS mode **discovery**.
  2. A **rule** on that issuer: match `subject_prefix` exactly `harbor-master-web` and
     `audience` `https://api.anthropic.com`; target the environment's service account and
     workspace; scope **`workspace:developer`** (the Console offers only this and `org:admin`; never choose `org:admin`); token lifetime 3600 s.
  3. Set the four IDs on the `web` service in that environment, then delete
     `ANTHROPIC_API_KEY` there and revoke the key in the Console.
- **Review environments** inherit staging's IDs and `PLATFORM_HOST`, but their keys are in
  their own database copy, not in staging's JWKS, so their exchanges fail and certificate
  reading is off there. That is intended: a preview never holds a usable Claude credential.
- **Tests:** `workloadid/issuer_test.go` (signature against the published JWK, claims, unique
  `jti`, warm-up, rotation, expiry), `db/migrate_oidc_signing_keys_test.go` (0094 up/down, the
  key store, the app role's rights), `api/oidc_federation_test.go` (end to end: a fake
  Anthropic reads the discovery document and JWKS over HTTP, verifies the token, mints an
  access token, and the SDK calls the API with it, once).

## Products and counter sales (built; migration 0082, `internal/sales`)

A town sells more than permits: ice, bait, a pump-out, shower tokens, a day-dock fee. Staff
record each sale at a counter. The customer pays now, or the sale goes on the customer's
account and the town bills the account later. Spec:
`docs/superpowers/specs/2026-10-08-products-counter-sales-design.md`. There is no card
reader, no stock count and no sales tax.

- **A sold line is an ordinary charge** (`charges.kind='product'`). So invoices, payments,
  part-payments, refunds, the accounting reports and the resident's charge reads work on it
  with no change. The line keeps `product_id`, `quantity`, `unit_price_cents`, `sale_id`,
  `on_account` and `sold_by_user_id`. `amount_cents = quantity × unit_price_cents`. The
  description is a snapshot, "Ice × 2 (bag @ $5.00)" (`sales.LineDescription`), and
  `gl_code` is the product's code text at the time of the sale (the snapshot rule).
- **Migration 0082** (tenant-scoped, RLS ENABLE+FORCE, `tenant_isolation`): `products`
  (`name` ≤ 100, unique per municipality in any case — `products_tenant_name_key ON
  (tenant_id, lower(name))`; `unit` ≤ 30, default "each"; `price_cents ≥ 0`; `gl_code_id`
  NOT NULL; `active`; `position`) and `sales` (one row per counter sale: customer, seller,
  `settlement` account|paid|pay_on_phone, `method` cash|check, `reference`, `invoice_id`,
  `total_cents`). `charges` gains the columns above, the kind `product`, a CHECK that a
  product line carries its product, quantity and unit price, and the partial index
  `idx_charges_unbilled_account` (owed, on account, no invoice). `users` (the membership)
  gains `account_allowed` (default false) and `account_limit_cents` (NULL = no limit). It
  grants `sales.record` to every existing admin. **Down** refuses while a product charge
  exists; otherwise it drops every (unsold) product, the sales rows and the account settings. Test: `db/migrate_products_sales_test.go`.
- **Products** (admin): `GET/POST /admin/products`, `PUT /admin/products/{id}` (partial;
  omitted fields are kept), `DELETE /admin/products/{id}`. Reads return `Product {id, name,
  unit, priceCents, glCodeId, glCode, glCodeUsable, active, position, saleCount}`. Rules:
  - **An active product needs a usable GL code** (`billing.GLCodeUsable`, the same rule as
    permit types) → 400 field `glCodeId` "Choose a GL code before making this product
    active." The service checks the RESULT of the write in the same tx
    (`GetProductGLState`, which reads the code `FOR SHARE` — the locking contract), so a
    refusal writes nothing. An inactive product may keep any GL code.
  - A name that is used (any case) → 409 field `name`. A negative price → 400 field
    `priceCents`. An unknown or cross-tenant GL code → 400 field `glCodeId`.
  - **Delete only a product that was never sold** (`saleCount` 0); a sold product → 409 "Ice
    has been sold, so it cannot be deleted. Make it inactive instead." The charges' RESTRICT
    FK is the backstop.
  - Audit `product.create`, `product.update` (from/to), `product.delete`.
  - The GL registry counts products (`GLCode.productCount`), and deactivating a code that an
    ACTIVE product uses → 409 "Used by Ice. Give it another GL code first." (see "Finance").
- **Record a sale** — **`POST /admin/sales`** (`auth.RequirePermission(sales.record)`):
  `SaleRequest {customerUserId, lines: [{productId, quantity}] (1–50 lines, quantity 1–999),
  settlement: account|paid|pay_on_phone, method?: cash|check, reference?, note?}` →
  `SaleResult {saleId, totalCents, settlement, method?, invoiceId?, payment?: recorded,
  message?, customerUserId, customerName, accountUnpaidCents? (account only), lines:
  [{chargeId, productId, description, quantity, amountCents}]}`. ONE `WithTenantTx`
  (`sales.Service.RecordSale`):
  1. Lock the customer's membership `FOR UPDATE` (`LockMemberAccount`), so two sales on
     account for one customer cannot both pass the limit. An unknown customer → 400 field
     `customerUserId`; a deactivated one → 400.
  2. Read every product `FOR SHARE` with its GL code. Unknown, inactive, or a GL code that is
     not usable → 400 field `lines[i].productId` ("Line 1: Bait is not on sale."). A $0.00
     sale → 400 field `lines`.
  3. **account:** the customer must have `account_allowed` → else 409 field `settlement`
     "Jane Doe cannot buy on account. Ask an admin to allow it, or take payment now." With a
     limit, the unpaid account total + this sale must not exceed it → else 409 "Jane Doe's
     account is at $280.00 of $300.00. This sale would make it $310.00." **The unpaid total
     counts every owed `on_account` product line, billed or not** (`AccountTotals`). The
     lines are written owed, `on_account`, with no invoice.
  4. **paid:** one invoice (`billing.CreateInvoiceTx`, memo "Counter sale"), then
     **`billing.RecordInvoicePaymentTx`** (cash|check + reference) in the SAME tx — the tx
     form of `RecordInvoicePayment`, so the sale and its payment are written together or not
     at all. `method` is required (400 field `method`). `payment` is `recorded`.
  5. **pay_on_phone:** the invoice stays open. AFTER the commit the handler emails it
     (`applications.Service.SendInvoice` with the note — `sales` does not import
     `applications`). A failed email still answers 200, with `message`.
  6. Write the `sales` row and `admin_audit_log` `sale.record` (target = the customer).
  A pending online checkout of the customer (the `charges_no_active_checkout` trigger) → 409.
- **Void an account line:** the existing `POST /admin/charges/{id}/void`. For a product
  line the handler calls `sales.Service.VoidLine` first, which voids it with
  **`billing.VoidChargeTx`** (the tx form of `billing.Void`) and audits `sale.void_line` from
  the LOCKED row's values. An unbilled line has no invoice to sync; a billed line follows the
  invoice rules. Any other kind of charge is voided as before.
- **Lock order: invoice, then line.** `VoidChargeTx` and the per-charge `RecordPayment` read
  the line's invoice without a lock, lock that invoice, then lock the line. If a billing run
  put the line on an invoice in between, they return **`billing.ErrLockOrderChanged`** and
  the caller runs the whole tx again (**`billing.RetryOnLockOrder`**, up to 3 runs), so the
  new invoice is locked first.
- **A split product line stays a whole product line.** A part-payment splits an owed line
  (`InsertPaidPortion` + `ShrinkOwedCharge`). The paid portion copies `product_id`,
  `quantity`, `unit_price_cents`, `sale_id`, `on_account` and `sold_by_user_id`, so
  `charges_product_line_check` holds (`ReraiseRefundedPermitFees` copies them too). On a
  split line, `quantity` and `unit_price_cents` describe the ORIGINAL sale line and
  `amount_cents` is that portion only; the CHECK does not tie the amount to quantity × unit
  price. Before this, every part-payment of an invoice with a product line failed (a 500
  offline; on the card path, after Stripe had taken the money).
- **Customer accounts** (admin): `GET /admin/users/{id}/account` and `PUT
  /admin/users/{id}/account {allowed, limitCents?}` → `CustomerAccount {allowed,
  limitCents, unbilledCents, unbilledCount, unpaidCents, lines: [AccountLine {id (the charge
  id), description, amountCents, quantity, unitPriceCents, productId, createdAt}]}` (lines =
  the unbilled purchases, oldest first). An absent or null `limitCents` = no limit; a
  negative one → 400 field `limitCents`; unknown member → 404. A lower limit changes no
  purchase already made. Audit `member.account` (from/to).
- **Bill the accounts** (admin) — **`POST /admin/sales/bill-accounts?dryRun=`
  `{throughDate?, note?}`** → `BillAccountsResult {invoices, customers, totalCents,
  invoiceIds, dryRun}`. ONE tx: every unbilled owed `on_account` product line with
  `created_at <` the start of the next day, locked `FOR UPDATE` (a second run at the same
  time waits, then finds the lines on an invoice), grouped by customer → ONE invoice per
  customer (`CreateInvoiceTx`, memo "Account purchases through Oct 8, 2026").
  **`throughDate` is a calendar day in the `tz` query time zone** (IANA, default UTC, like
  `GET /admin/accounting/earned`; unknown → 400 field `tz`); default day = today in that
  zone. The result echoes `throughDate` and `timeZone`. After the commit the handler emails
  each invoice with the note **in a goroutine** (`context.WithoutCancel`; best-effort,
  failures logged), so the request returns at once. Audit `sale.bill_accounts`. A run that
  finds nothing returns zeros and writes nothing (no audit row). `dryRun=true` counts with a
  read that takes NO lock (`ListUnbilledAccountLinesThroughForRead`), writes nothing and
  sends nothing.
- **Resident read** — **`GET /me/account`** → `MyAccount {unbilledCents, unbilledCount,
  lines: [{description, amountCents, createdAt}]}` (no GL code). Billed purchases are on the
  person's invoices, as any other invoice. **`GET /charges/mine`'s `balanceCents` leaves out
  UNBILLED account lines** (`on_account` and no invoice): they are not due until billed.
  Each such line carries `Charge.onAccount: true` (set only on that read).
- **GL codes stay out of resident reads:** a product line goes through `chargeToAPI`, which
  omits `glCode` for a resident (see "Finance").
- **Errors:** `sales.Error {Status, Field, Message}`; the handlers turn it into
  `ErrorResponse`. Pure helpers (`Money`, `LineDescription`, `LimitMessage`,
  `NotAllowedMessage`, the request checks) are unit-tested in `sales/sales_test.go`.
- **Tests:** `api/sales_e2e_test.go` (products + GL rule + unique name + delete-in-use, GL
  deactivation refused by an active product + `productCount`, the permission gate, on
  account refused / allowed / over the limit / the limit counting billed lines, paid by
  check → paid invoice, pay on the phone → open invoice + email with the note, an inactive
  product refused, `/me/account` and the resident reads without GL codes, void an unbilled
  line + audit, bill accounts dry run / cut-off / one invoice per customer / emails / second
  run zero, audit rows), `db/migrate_products_sales_test.go`, `sales/sales_test.go`,
  `finance/gl_code_usage_test.go`.
- **Web (`web/src/sales/`).**
  - **Setup → Products** (`/admin/products`, "Products", `AdminProducts.tsx`): the list
    (price per unit, GL code, "sold N times", Inactive / "Needs a GL code" badges) and one
    `ProductForm` for create and edit. Create collapses into the list; edit stays open with
    `SaveButton` (convention #18). **Active** is disabled with "Choose a GL code first."
    until a usable code is chosen (`glCodeUsable`); a new product turns Active on by itself
    when one is chosen. A field error shows under its input; a 409 with no field is a flash
    and an inline alert. Delete shows only on an unsold product.
  - **Work → Sell** (`/admin/sell`, "Sell", `SellPage.tsx`): behind
    `RequirePermission(sales.record)`; the nav item carries `permission: "sales.record"`
    and sits right after Issue a permit; the dark admin bar shows **"+ Sell"** beside
    "+ Issue a permit" only with the permission (`can(me, PERMISSION_RECORD_SALES)`).
    `?customer=` pre-fills the customer. Steps: Customer (the shared
    **`people/CustomerPicker.tsx`** — `CustomerSearch` + `ChosenCustomer`, extracted from
    Issue a permit, which uses it too; Sell passes no `onNew`, because a sale needs an
    existing member), the account line from `GET /admin/users/{id}/account`
    (`accountLine`: "On account: $42.00 of $300.00" / "(no limit)" / "Cannot buy on
    account"); Products (active, GL-usable products as buttons with − / + and a quantity box staff can also type into — digits only, empty = 0, at most 999 — and a live total);
    Payment (radio: **Put on account** — disabled with "Jane Doe cannot buy on account." when
    not allowed, and the default when allowed; **Paid now** · Cash/Check + reference; **Pay
    on your phone** + an optional note). The button says what happens ("Put $10.00 on
    account", "Record sale · collect $10.00 check", "Email the invoice · $10.00"). The
    result panel states the outcome and the lines, watches a pay-on-phone invoice with the
    shared **`invoice/InvoiceWatch.tsx`** (moved out of Issue a permit), and offers "Another
    sale for Jane" / "New customer" / the customer / the invoice.
  - **Admin person page:** `CustomerAccountSection` (`AccountSections.tsx`): "May buy on
    account", the limit in dollars (empty = no limit), `SaveButton`, the unpaid and the
    unbilled totals, and the unbilled lines each with **Void** (`POST
    /admin/charges/{id}/void`). A **Sell** button (`/admin/sell?customer=`) shows with the
    permission.
  - **Payments tab:** "Bill account purchases" opens `BillAccountsPanel` (through date, note).
    "Check what will be billed" posts `?dryRun=true` → "This creates 4 invoices for 4
    customers, $182.50 total." → "Create and email 4 invoices". Both calls send
    `tz=Intl.DateTimeFormat().resolvedOptions().timeZone`.
  - **Resident:** My account shows `MyAccountSection` ("On account: $42.00 · 3 purchases" +
    the lines) when something is unbilled; it is NOT in "Balance due". My permits leaves an
    unbilled `onAccount` charge out of "Other charges".
  - Tests: `sales/{AdminProducts,SellPage,AccountSections,BillAccountsPanel}.test.tsx`, the
    Sell nav cases in `nav/AppLayout.test.tsx`, the on-account case in
    `pages/MyApplications.test.tsx`; `internal/webui` routeTable has `/admin/sell` +
    `/admin/products`.

## Products sold online (built; migration 0088, `internal/sales/shop.go`, `web/src/permitform/`)

A product the harbormaster marks **Sell online** shows under "What and where" beside the permits,
on the harbor map's side box and on `/apply` (the shared `ApplyQuickForm`). A member pays now or
puts it on their account; a guest pays now with only an email. Spec:
`docs/superpowers/specs/2026-10-23-online-products-design.md`.

- **The setting:** `products.online_sale` = `off` (default) | `members` (a signed-in member) |
  `anyone` (anyone with an email). A product shows online only when it is ALSO active with a
  usable GL code (the counter rule). `Product`/`ProductInput`/`ProductUpdate.onlineSale`; the
  product form has a **Sell online** select and the list an **Online** badge.
- **The shop read:** public **`GET /shop/products`** (tenant host, sign-in optional, apex 404) →
  `[ShopProduct {id, name, unit, priceCents, buyers}]`. Never a GL code.
- **The purchase is recorded first, then paid.** **`POST /shop/purchases {lines, settlement:
  pay_now|account, email?}`** → 201 `PurchaseResult`. `sales.Service.RecordOnlinePurchase` runs
  the counter sale's transaction core (`recordSaleTx`, shared with `RecordSale`; the feed write
  stays with each caller): a `sales` row with settlement **`online`** (no seller) and an open
  invoice (memo "Online purchase"), or `account` lines under the counter rules (allowed, within
  the limit, the same 409 texts). A guest must give an email (400 `field: email`), may only pay
  now (400 `field: settlement`), and may buy only `anyone` products (400 `lines[i].productId`,
  "sign in to buy X" for a `members` one). The handler runs the cheap checks first, THEN mints
  the guest's unclaimed membership (`auth.GetOrCreateMembershipCreated`; its `person.account_created`
  row is written in its own tx by `RecordGuestAccount`, so a purchase refused later keeps it).
  A signed-in identity with no membership here is auto-joined. Feed `sale.purchased_online`
  (major, the resident as an explicit actor: `RecordActing` would name the system for a guest).
- **A guest pays through a purchase token.** `purchase_tokens` (tenant-scoped, RLS; invoice,
  holder, `token_hash`, `expires_at` = +2 h; the raw token lives only in the response and the
  browser). The five holder payment routes — `GET /invoices/{id}`, `/payment-options`,
  `POST /invoices/{id}/checkout`, `GET /checkout/status`, `POST /checkout/cancel` — sit in a
  group under **`auth.RequireAuthOrPurchaseToken(store)`**: a session as before, else a live
  **`X-Purchase-Token`** header puts a `PurchaseGrant {InvoiceID, HolderID, Email}` in the
  context (401 `ErrorResponse` "This purchase expired. Start again." otherwise). The handlers
  resolve the holder through ONE helper, `invoiceHolder(ctx, invoiceID)`: a grant acts for its
  ONE invoice and answers **404** for any other; status and cancel check the grant's invoice
  against the session's / the body's. Nothing else accepts the header. **A guest never learns
  who owns an email:** a guest's email may find an existing member, so the token's invoice read
  carries no holder fields (`invoiceToAPI(…, includeHolder=false)`), and a deactivated member's
  email gets a general 400 `field: email` that does not name them. The web keeps the token
  in `sessionStorage` (`auth/purchaseToken.ts`), sends it on those five routes from the api
  client, and does not treat their 401 as a lost session.
- **Abandoned purchases:** `SweepAbandonedPurchases` (every 10 min per tenant from `main.go`;
  `ListAbandonedOnlinePurchases` + `InvoiceHasPendingCheckout`) voids an online purchase still
  open after 2 hours that **no payment ever touched** and that has no checkout pending, deletes
  its tokens, feed `sale.purchase_abandoned` (minor, system). An account purchase is never swept.
  "Touched" (`InvoiceTouchedByPayment`, checked again under the invoice lock) = a non-fee line
  that is paid or refunded or carries a `payment_id`, or an online payment on the invoice that
  succeeded, is processing, was refunded or has `ach_failed_at`. So an offline part-payment
  and a returned bank payment (its lines are owed again but keep `payment_id`) stay owed: the
  sweep once voided them, and forgave the debt the holder was just asked to pay.
- **The receipt:** ONE email kind `purchase` (`applications/purchase_email.go`, pure
  `purchaseEmailLines`): the lines, the total, "Paid by Visa •••• 4242" / the bank-clearing
  line / "This is on your account…", **"Show this email to the harbormaster's staff to collect
  your purchase."** and the invoice reference. An account purchase is emailed at once; a pay-now
  purchase when its invoice becomes PAID (`finance.SetPurchaseNotifier` →
  `SendPurchaseEmailForPayment`, called after the settlement commit and the card read, once per
  flip; `GetOnlineSaleForPayment` answers only for a paid online purchase, so a permit fee or a
  part-payment sends nothing). A holder with no password gets a claim link, untracked.
- **Web:** `useShop` (the basket; pure `shopLines`/`shopTotal`/`purchaseBody`/`shopGap`),
  `ShopSection` (`ProductsRow` under the permit chips via `PermitChoice.afterTypes` + `heading`
  "Permits", `Basket` over the shared `sales/ProductQuantityList`, `PurchaseDone`). Picking a
  product clears the permit and opens the basket; picking a permit clears the basket. Step 2
  asks a guest for an email only. A member who may buy on account gets **Pay now · Put it on my
  account** radios with their account line (`GET /me/account` now carries `accountAllowed` +
  `limitCents`); the button says "Pay $10.00" or "Put $10.00 on my account". Pay opens the
  `InvoicePayPanel` in place (`purchase` prop → the result adds "Show this to the harbormaster's
  staff." + the reference and clears the token on dismiss). `/checkout/return` admits a guest
  holding a token (`RequireAuth allowPurchaseToken`) and sends them home.
- **Tests:** `db/migrate_online_products_test.go`, `sales/shop_test.go`,
  `auth/purchase_token_test.go`, `applications/purchase_email_test.go`,
  `api/shop_e2e_test.go` (the whole walk-through), the two kinds in `activity_feed_e2e_test.go`;
  web `permitform/{Shop.test.tsx,useShop.test.ts}`, `auth/purchaseToken.test.ts`,
  `sales/AdminProducts.test.tsx`, `pages/Harbor.test.tsx`.

## Payments page — one view of everything a person owes (built; `web/src/payments/`)

A resident sees what they owe here in ONE place, whatever it is for: permit fees, counter
sales (ice, bait), waitlist fees, manual invoices. Every one of them is an invoice, so the
page is built on invoices; nothing new is stored.

- **`GET /me/account`** (`MyAccount`) also returns **`dueCents`** and **`openInvoiceCount`**:
  every owed line except an unbilled account purchase (`HolderDueTotals` in
  `queries/sales.sql`), the same rule as `GET /charges/mine` `balanceCents`. Unbilled account
  purchases stay apart (`unbilledCents`): they are not due until the harbormaster bills them.
- **The balance button** in the resident bar (`ResidentBar`, every width, beside the bell):
  "$42.00 due" (amber) when money is due, else "$10.00 on account" (slate) when only unbilled
  purchases exist, else no button (`balanceButton` in `payments/balanceText.ts`, pure +
  tested). It links to `/account/payments`. `nav/useMyBalance.ts` reads `/me/account` and
  reads again on navigation, on window focus and on `ACTION_ITEMS_CHANGED` (a payment sends
  it), like the bell.
- **`/account/payments`** ("Payments", `payments/MyPayments.tsx`, `RequireAuth`; in the
  account menu and the webui `routeTable`): the balance due and how many invoices carry it;
  **Due now** — each open invoice with a balance, oldest first, as a card with its owed lines
  (from `GET /charges/mine`, grouped by `invoiceId`), what is paid so far, a **"Pay $X"**
  button that opens the shared `InvoicePayPanel` in the card (card or bank, whole or part),
  and "View invoice". A card whose panel is open stays on the page after it is paid ("Paid ✓",
  "Done"), so the result stays in view. Then **On account** (the shared `MyAccountSection`,
  which now takes the page's `account`), then **Paid** (paid and refunded invoices, newest
  first, linked to `/invoices/:id`). The My permits balance banner links here ("See
  everything you owe →").
- Tests: the `/me/account` totals in `api/sales_e2e_test.go`, `payments/MyPayments.test.tsx`,
  `payments/balanceText.test.ts`, the balance button cases in `nav/AppLayout.test.tsx`.

## Accounting reports (built; `internal/billing/accounting.go`, `pages/AdminAccounting.tsx`)

The admin **Accounting** page (`/admin/accounting`, "Accounting", Work group) has two tabs
(`?tab=earned|owed`): **Money earned** and **Money owed**. Both read the charges ledger LINE
by line, because the GL code is snapshotted on the line. Nothing is stored.

- **Money earned** — `GET /admin/accounting/earned?from=&to=&tz=` (admin; `from`/`to` are
  inclusive calendar days; `tz` is the IANA zone that sets the day boundaries, default UTC;
  reversed range or unknown zone → 400 `ErrorResponse`). A line counts as **collected on the
  day it was paid** (`status IN (paid, refunded)` by `paid_at`) and as **refunded on the day it
  was refunded** (`status='refunded'` by `refunded_at`). So a report for a closed month never
  changes when a later refund happens. Returns totals (collected, refunded, net, and
  `clearingCents` — bank payments still `processing`), `byGlCode`, `byMethod`, and every line.
  The web sends the viewer's time zone and offers This month / Last month / This year / Last
  year plus From/To inputs. `time/tzdata` is embedded, because the runtime image may lack
  zoneinfo.
- **Money owed** — `GET /admin/accounting/owed` (admin): every `owed` line, aged from its
  invoice's `issued_at` (else the line's `created_at`): total, aging buckets (0–30, 31–60,
  61–90, over 90 days), `byGlCode`, `byHolder` (largest first; links to `/admin/users/{id}`),
  and every line (links to `/admin/invoices/{id}`).
- **CSV export** — "Download CSV" on each tab, built in the browser by the pure
  `lib/accounting.ts` (`earnedCsv`: payments positive, refunds negative; `owedCsv`). `csvCell`
  quotes and puts a `'` before a value that starts with `= + - @`, so a name a resident typed
  cannot run as a spreadsheet formula.
- **Known limit:** a PARTIAL dashboard refund does not flip a line (the ledger flips only on a
  full refund), so it is not in "Refunded" until the payment is refunded in full.
- Grouping is pure (`SummarizeEarned`, `SummarizeOwed`, `ReportRange`, unit-tested in
  `billing/accounting_test.go`). Queries: `queries/accounting.sql`. Tests:
  `api/accounting_e2e_test.go`, web `pages/AdminAccounting.test.tsx`, `lib/accounting.test.ts`.

## Billing — charges ledger / offline payments (Slice 3, built; `internal/billing`)

The money ledger: a per-tenant list of what each boater **owes/paid**. Offline-only (no
Stripe yet) — the HM lists charges and records a cash/check/other payment or voids a charge;
the boater sees their charges + outstanding balance.

- **Table** (tenant-scoped, RLS forced — migration 0027): `charges` (`id, tenant_id,
  holder_user_id, kind` [`permit_fee`/`waitlist_fee`], `permit_id?, application_id?,
  description, amount_cents int, gl_code, status` [`owed`/`paid`/`void`], `method, reference,
  paid_at?, recorded_by?, created_at`). Money is integer cents end-to-end. The same migration
  added `permit_types.waitlist_fee_cents`.
- **Lifecycle raising (B1, `internal/applications`):** granting a **priced** permit type
  raises one `owed` `permit_fee` (snapshotting the type's price + GL code; $0 type → none);
  auto-joining a waitlist with a `waitlist_fee_cents` raises one `owed` `waitlist_fee`; an
  application leaving the waitlist (withdraw/reject) **voids** its owed waitlist fee. All in
  the same `WithTenantTx` as the transition.
- **Service (B2, `internal/billing/service.go`):** `Service{store}` + `NewService(store)`; a
  `Charge` DTO. All methods run inside `store.WithTenantTx` (RLS): `List(tid, status*)`
  (`ListChargesForTenant`, nullable status filter), `ListMine(tid, holder)`
  (`ListChargesByHolder`), `RecordPayment(tid, id, method, reference, adminID)` — validates
  `method ∈ {cash,check,other}` (else `ErrInvalidMethod`→400), `RecordChargePayment` is guarded
  to `status='owed'` (re-recording a paid/void charge is a safe no-op) and stamps `recorded_by`;
  `Void(tid, id)` (`VoidCharge`, also `owed`-guarded).
- **Endpoints (B2):** admin (`auth.RequireAdmin`): `GET /admin/charges?status=…`,
  `POST /admin/charges/{id}/record-payment {method, reference?}` (204/400),
  `POST /admin/charges/{id}/void` (204). Boater (`RequireTenant`+`RequireAuth`):
  `GET /charges/mine` → `{ charges: [Charge], balanceCents }` (balance = Σ amountCents over
  `owed`), holder-scoped to the current user. Non-admin → 403 (gate: `charges_e2e_test.go`).
- **Web (C1 — built):** the boater's **balance + charges** section lives on
  `pages/MyApplications.tsx` (`GET /charges/mine`, fetched in parallel with permits/apps).
  A **Balance** card shows **Balance due: $X.XX** (amber when >0, else "You're all paid up —
  $0.00") over a list of charges — each row: `description` · `$amount` · a `ChargeStatusBadge`
  (owed=amber, paid=green, void=slate/strikethrough). `owed` rows show "Pay your harbormaster
  directly (check or cash)." (no online pay button — online is a future
  slice); `paid` rows show method/date; empty → "No charges." Cents→dollars via local `money()`.
- **Web (C2 — built):** a **Payments** section on the console Payments tab (`pages/AdminConsole.tsx`,
  `ChargesView`/`ChargeRow`) consumes the admin endpoints: a status filter (All/Owed/Paid/Void →
  `?status=`), each row showing `description` · `$amount` · `ChargeStatusBadge` (reused from
  `MyApplications`) · kind; `paid` rows show method/reference/date. Each **owed** charge has an
  inline **Record payment** control (method select cash/check/other + optional reference →
  `record-payment`) and a **Void** button, both refreshing on 204; empty → "No charges." Reachable
  from the harbor admin overlay (`Harbor.tsx`) via a **Payments** link (`/admin/applications#payments`).
  Also adds the **Waitlist fee** field to the permit-type builder (see "Configurable waitlist fee" above).

## Deployment (Railway)

**One service serves the SPA + API** on the same origin (so Host-based tenancy works
for both). Project **Harbor Master** = service `web` + a `harbor-db` PostGIS service,
in TWO environments: **production** (deploys the `master` branch) and **staging**
(deploys the `staging` branch — see "Staging environment" below).

### Rotating every secret in Railway (runbook; first used 2026-10-22)

On 2026-10-21 Railway reported that a third party may have read customer environment
variables. Every value in a Railway variable is then compromised and must be reissued. This
is the order that keeps the site up. Do it per environment; production and staging share
nothing.

1. **Inventory.** `railway variable list --environment <env> --service web --json` and the same
   for `harbor-db`. The secrets are: `DATABASE_URL` (the Postgres superuser), `APP_DATABASE_URL`
   + `HARBOR_APP_DB_PASSWORD` (the `harbor_app` role), the bucket keys (`ACCESS_KEY_ID` /
   `SECRET_ACCESS_KEY` on `web`, `WAL_ARCHIVE_KEY` / `WAL_ARCHIVE_SECRET` on the production
   `harbor-db`), `POSTMARK_API_TOKEN`, `POSTMARK_WEBHOOK_SECRET`, `ANTHROPIC_API_KEY`, `STRIPE_SECRET_KEY`,
   `STRIPE_WEBHOOK_SECRET` and `STRIPE_V2_WEBHOOK_SECRET`. `STRIPE_PUBLISHABLE_KEY` is not secret.
2. **Audit before you rotate** (read-only): the deployment list (who triggered each), the
   `web` deploy logs (`logRefusals` lines), the database (`pg_roles`, `identities WHERE
   is_platform_admin`, new identities, `tenant_domains`, `platform_audit_log`,
   `admin_audit_log`, `pg_stat_activity`, `pg_extension`, SECURITY DEFINER functions). The
   databases have NO public port (staging's proxy was removed on 2026-10-25); read them with
   `railway ssh --service harbor-db --environment <env> -- psql -h /var/run/postgresql -U
   postgres -d harbor`.
3. **Bucket keys**: `railway bucket credentials` / the `reset-bucket-credentials` MCP tool.
   The bucket variables on `web` and `harbor-db` are Railway-managed references, so they
   carry the new key at once; the RUNNING container keeps the old key until a redeploy.
4. **Database passwords.** Generate two values (letters and digits only, so the URL needs no
   escaping). Set, with `--skip-deploys`: on `web` `DATABASE_URL` (new superuser password),
   `APP_DATABASE_URL` + `HARBOR_APP_DB_PASSWORD` (new app password); on `harbor-db`
   `POSTGRES_PASSWORD` (and in production `PGPASSWORD` + its `DATABASE_URL`). Then run
   `ALTER USER postgres PASSWORD '<new>'` in the database over `railway ssh` (both
   environments). **Test it over the network, not localhost:** the image's `pg_hba.conf`
   trusts every connection from 127.0.0.1, so any password "works" there. Connect to
   `harbor-db.railway.internal` with the new, the old and a wrong password, and expect
   accepted / refused / refused. The running server is unaffected: it uses
   `harbor_app`, whose password changes only when `/migrate` runs at the next deploy
   (`rotated harbor_app password from HARBOR_APP_DB_PASSWORD` in the deploy log). The
   `harbor-db` service needs no restart: `POSTGRES_PASSWORD` is read only at `initdb`.
   **A restart does NOT read new variables** (`restart-service` reuses the deployment's
   variable snapshot; only a deploy reads them), and the deploy that first used this
   runbook found it the hard way: with the `harbor_app` password already changed in the
   database, a restart brought staging up on the OLD password and `/health` went
   `degraded` until a deploy landed. Change `harbor_app` only through `/migrate`, and never
   restart to "pick up" a secret.
5. **Postmark.** The server token is rotated in the Postmark UI (Servers → API Tokens), not
   through the API. Set a new `POSTMARK_WEBHOOK_SECRET`, redeploy, THEN update the webhook's
   `HttpAuth.Password` (`PUT /webhooks/{id}`, production 24647455, staging 25900945):
   Postmark verifies the endpoint live and refuses the change (422, error 1364) while the
   server still holds the old secret.
6. **Stripe.** See "Rotating the Stripe secrets (runbook)" under Finance. Nothing here can be
   done from the CLI; it is the Dashboard.
   **Claude:** with workload identity federation there is no key to rotate: the signing key
   lives only in the server's memory, and the federation IDs are not secrets. Only on the
   API-key fallback: create a new service account key, set `ANTHROPIC_API_KEY`, redeploy,
   then delete the old key.
7. **One redeploy per environment** (`railway redeploy` or the MCP `redeploy`; it reuses the
   build). On 2026-10-22, while Railway was recovering from its incident, every redeploy of
   an OLDER build FAILED at `BUILD_IMAGE` with no log at all. What worked was a FRESH build:
   a push to the branch, or `railway up --detach --environment <env> --service web` from a
   clean checkout of that environment's branch (for production, a detached worktree of
   `origin/master`, never the staging tree); when that fresh build pushed its image and then
   failed with no deploy log, a `redeploy` of THAT deployment's build succeeded. Verify: `/api/v1/health` is 200 on the custom domain, the deploy log shows the
   rotation line, the old superuser password is refused, and a Postmark webhook update now
   verifies.
8. **Railway itself.** Railway invalidated every API token in the incident. Sign in again
   (`railway login`), and remove any account or project token that other tooling held.

### Staging environment (Railway env `staging`, since 2026-09-18)

A full duplicate of production (its own `web`, its own empty `harbor-db` + volume, its
own bucket with its own credentials) used to validate committed work and share it with
non-technical reviewers before production approval. **Normal work lands on `staging`
first; promotion flow: push `staging` → validate + approve there → promote to `master`
→ production.**
The per-slice validation items live in **`docs/prod-launch-checklist.md`** — every finance
slice adds its checklist entries there in the same change (convention #12 applies).

- **No production data, ever.** The staging DB was migrated from scratch and seeded only
  with `backend/seed/prod_ptown.sql` (ptown demo tenant) + a staging-only admin
  identity. Prod identities/credentials don't exist there, so no real user can log into
  staging with their production password (fresh accounts only).
- **Hosts (restructured 2026-09-28 to MIRROR production exactly):** apex/`PLATFORM_HOST` =
  **`staging.harbormaster.boats`**; tenants are its first-level subdomains, e.g.
  **`provincetown.staging.harbormaster.boats`**. Both are custom domains on the staging
  service (`staging.harbormaster.boats` + the wildcard `*.staging.harbormaster.boats`),
  the same shape as production's `harbormaster.boats` + `*.harbormaster.boats`.
  **Keep the municipality label identical to production and change only the parent**, so
  every per-environment difference is one substitution (`harbormaster.boats` ↔
  `staging.harbormaster.boats`) and the two configurations can be compared by eye. The
  wildcard means **adding a municipality to staging needs no DNS work** — insert a
  `tenant_domains` row and it serves, exactly as in production.
  **Why this replaced `provincetown-staging.harbormaster.boats`:** that host is a
  first-level subdomain of `harbormaster.boats`, so it sits INSIDE production's
  `*.harbormaster.boats` wildcard and reaches staging only because an exact-match custom
  domain beats a wildcard — delete the custom domain and the host silently resolves to
  PRODUCTION. Under the new scheme every tenant host is two levels deep, where production's
  wildcard can never match it. (`staging.harbormaster.boats` itself still relies on
  exact-match winning; only a separate registrable domain would remove that, which is not
  worth another domain, certificate and email sender domain.) The old tenant host + the
  Railway-generated domain still resolve during the transition; the old host's
  `tenant_domains` row is retained but **not primary**.
  **There is NO staging-specific code, and none is needed** — the only environment branch
  in the whole codebase is `Config.IsProduction()`, which picks the URL scheme and the
  session-cookie `Secure` flag. Tenancy resolves a host by looking it up in
  `tenant_domains`, so hostnames are DATA. Keep it that way: when something must differ per
  deployment, make it a config VALUE (`EMAIL_ALLOWLIST` is the model — a general capability
  that is simply empty in production), never a branch on the environment's name.
- **Stripe = TEST MODE:** `STRIPE_SECRET_KEY` is a sandbox restricted key `rk_test_…` with
  the same permissions as production's (see the Stripe rotation runbook; the standard
  `sk_test_…` was rolled on 2026-10-25 and nothing uses it). The v1 payments destination
  is pinned to API version `2026-08-26.dahlia` in both environments (an endpoint's version
  cannot change, so staging's was recreated), and both environments' destinations listen
  to the same events. The code calls the API at `2026-09-30.endive` (stripe-go v87, Stripe.js
  10) since 2026-10-26, and the destinations stay at dahlia on purpose: the v1 handler
  verifies with `IgnoreAPIVersionMismatch` and reads only fields that are the same in both
  versions (session id, payment status, amount, currency, metadata, refund objects), so no
  Dashboard change was needed. To move a destination later, create a second one at the new
  version on the same URL, switch `STRIPE_WEBHOOK_SECRET`, then delete the old one (the
  rotation runbook; duplicates are safe);
  `STRIPE_PUBLISHABLE_KEY` is the matching platform sandbox `pk_test_…`;
  `STRIPE_WEBHOOK_SECRET` is from the dedicated v1 Connected-accounts destination pointed
  at `https://staging.harbormaster.boats/api/v1/webhooks/stripe`, while
  `STRIPE_V2_WEBHOOK_SECRET` is from a separate Accounts v2 **Your account / thin payload**
  destination pointed at `/api/v1/webhooks/stripe-v2`. Connect onboarding creates TEST
  Accounts v2 merchants with full Stripe Dashboard access (fake bank/identity data per
  Stripe test docs). Every key and signing secret is staging-only.
- **Email ON, but bounded by the allowlist (since 2026-09-28).** Staging sends through its
  **own Postmark server** ("HBDB Staging", id 21043734) with its own `POSTMARK_API_TOKEN`,
  its **own webhook** (id **25900945** → `https://staging.harbormaster.boats/api/v1/webhooks/postmark`, `MessageStream:"outbound"`, all five triggers, basic auth `postmark` /
  `POSTMARK_WEBHOOK_SECRET`; open + link tracking enabled on the server), and the sender
  **`no-reply@staging.harbormaster.boats`** in `EMAIL_FROM` — never production's server,
  token or sender, because sender signatures are per Postmark ACCOUNT, so a staging bounce
  would otherwise land on the reputation production's municipal mail depends on.
  **Order matters when setting this up:** the webhook endpoint answers **503 while
  `POSTMARK_WEBHOOK_SECRET` is empty**, so set the secret and let staging redeploy BEFORE
  creating the webhook, or Postmark cannot verify the endpoint.
  **`EMAIL_ALLOWLIST` must stay set on staging** (see the allowlist under Auth → Email):
  staging is reachable by anyone and its anonymous apply form emails whatever address a
  visitor types. Anything off the list is logged in full instead of sent, so claim/reset
  links for other addresses still appear in the staging deploy logs (`railway logs` /
  dashboard, environment staging) exactly as they did under LogMailer. Leaving
  `POSTMARK_API_TOKEN` empty still falls back to LogMailer and remains a safe state.
- **DB access:** no public port in either environment. The staging TCP proxy
  (`altaria.proxy.rlwy.net:32689`) was removed on 2026-10-25, because it made the
  superuser password usable from the internet. Use
  `railway ssh --environment <env> --service harbor-db -- psql -h /var/run/postgresql -U postgres -d harbor`
  (the socket path matters: inside the container, `PGHOST`/`PGPASSWORD` are the values
  from the container's last start, which go stale after a password rotation). The
  passwords were rotated on 2026-10-22 (staging) and 2026-10-25 (production) after the
  Railway breach; current values live only in each environment's variables.
- **Caveat:** connecting a branch via the API can fan a deploy out to BOTH
  environments' services; after any source/branch change, check `railway deployment
  list` in each environment and cancel strays (this bit us on setup day — an
  accidental prod build of the staging branch was canceled before it went live).

- **Build:** `backend/Dockerfile` is multi-stage — `node` builds the SPA
  (`pnpm --filter web build`); the `golang` stage copies `web/dist` into
  `internal/webui/public/`, `go:embed`s it (`internal/webui/embed.go`), and builds
  `cmd/server` + `cmd/migrate`. The final runtime stage is **`debian:13-slim` + `gdal-bin` +
  `ca-certificates`** (NOT distroless-static): the async raster-ingest worker shells out to the
  **GDAL CLI** (`gdalinfo`/`gdal_translate`) to window the large sonar mosaic, so the runtime needs
  those binaries on PATH; `ca-certificates` replaces the CA bundle distroless provided (Postmark/S3
  HTTPS). The builder image is **`golang:1.27-alpine`**; `backend/go.mod` sets `go 1.27.0` and `toolchain go1.27.3` (pdfcpu needs at least Go 1.26). Keep the image on the go.mod minor version. The Go binaries are static (`CGO_ENABLED=0`). Deploy config is
  **Infrastructure as Code: `.railway/railway.ts`** (migrated from the deprecated
  `railway.json` on 2026-09-18; the `railway` npm package is a root devDep so
  `railway config plan` can evaluate it): a `partial = "web"` managing ONLY the `web`
  service — builder DOCKERFILE + `dockerfilePath backend/Dockerfile`,
  `watchPatterns ["**", "!docs/**", "!**/*.md", "!.github/**"]` (Railway's monorepo auto-detect once stored `/web/**`, silently
  skipping backend-only pushes), `preDeploy /migrate`, `start /server`, the **branch per
  environment** (`staging` env → `staging` branch, else `master`), and every env var as
  `preserve()` (values live only in Railway — NEVER let a plan delete them: an IaC service
  that omits `env`/`source` CLAIMS them, and the first migration dry-run planned "16 to
  destroy"; always `railway config plan` and read the destroy count before `apply`).
  Config changes: edit the file → `railway config plan` (per environment via
  `railway link --environment …`) → `railway config apply` for BOTH `production` and
  `staging`.
- **Database:** the `postgis/postgis` image as a Railway service (managed Postgres lacks
  PostGIS). **The image MUST stay a PostGIS one — `postgis/postgis:16-3.4` matches the
  registered extension 3.4.3.** On 2026-09-24 opting into Railway's **point-in-time
  recovery** silently switched `harbor-db` to `ghcr.io/railwayapp-templates/postgres-ssl:16`
  (PITR requires Railway's own image), which has **no PostGIS**: the volume kept the
  extension's catalog rows but the `postgis-3` library was gone, so every spatial query
  failed with `could not access file "$libdir/postgis-3"` (SQLSTATE 58P01) in BOTH
  environments — a silent production outage, because `/health` didn't touch the DB.
  **PITR and PostGIS are mutually exclusive on the stock images**; daily volume backups are
  independent and unaffected. The PITR attempt left behind an archive setting
  (`conf.d/pgbackrest.conf`: `archive_mode=on`, a `pgbackrest` archive command the PostGIS
  image does not have) and six `WAL_ARCHIVE_*` variables. Every archive attempt then failed,
  so Postgres kept every WAL file: 5.6 GB by 2026-10-25. That day the file was rewritten to
  `archive_mode = off` / `archive_command = '/bin/true'` (the old one is kept as
  `pgbackrest.conf.bak-2026-10-25`), the variables and the `Postgres-PITR` bucket were
  deleted, and the database was restarted. **Backups are Railway's volume backups only**
  (daily 6 days, weekly 27 days, monthly 89 days). If WAL grows again, check
  `pg_stat_archiver` and `pg_ls_waldir()` first. Restoring the image fixes it without touching the volume
  (data survives). Two aftereffects to watch: the round-trip leaves a **collation version
  mismatch** (catalog glibc 2.41 vs library 2.31 — remediate with `REINDEX DATABASE harbor;`
  then `ALTER DATABASE harbor REFRESH COLLATION VERSION;`, and note unique text indexes such
  as `identities.email` are in scope), and `postgis/postgis:16-3.4` is Postgres **16.4**
  while postgres-ssl was 16.15 (`16-3.5` is current but would need `ALTER EXTENSION postgis
  UPDATE`). **`PGDATA=/var/lib/postgresql/data/pgdata`** — a subdir of the mounted
  volume, because Postgres refuses to `initdb` into a non-empty volume root
  (`lost+found`). Reached privately at `harbor-db.railway.internal:5432`.
- **Migrate on release:** `preDeployCommand=/migrate` runs with the superuser
  `DATABASE_URL`; it applies migrations (postgis + schema + the `harbor_app` role) and
  **rotates `harbor_app`'s password from `HARBOR_APP_DB_PASSWORD`** so migration 0005's
  dev literal never ships. Note: this needs the DB reachable — if the DB service is
  still booting, the deploy fails the pre-deploy step; just redeploy once it's up.
- **RLS invariant:** the server connects as **`harbor_app`** via `APP_DATABASE_URL`
  (non-superuser) — never the DB superuser, or RLS is bypassed.
- **Env (web service):** `ENVIRONMENT=production`, `DATABASE_URL` (superuser),
  `APP_DATABASE_URL` (harbor_app), `HARBOR_APP_DB_PASSWORD`, `PLATFORM_HOST`,
  `ALLOWED_ORIGINS`, `EMAIL_FROM` (+ `POSTMARK_API_TOKEN` for real email; unset → dev
  LogMailer), `POSTMARK_WEBHOOK_SECRET` (basic-auth password for the open/click webhook; unset →
  the webhook 503s / tracking ingest disabled — see "Email delivery tracking"),
  **`EMAIL_ALLOWLIST`** (bounds who this deployment may email; EMPTY in production, REQUIRED
  on any public non-production deployment — see the allowlist under Auth → Email),
  **`ANTHROPIC_FEDERATION_RULE_ID`**, **`ANTHROPIC_ORGANIZATION_ID`**,
  **`ANTHROPIC_SERVICE_ACCOUNT_ID`**, `ANTHROPIC_WORKSPACE_ID` (Claude workload identity
  federation; non-secret IDs; all empty ⇒ the `ANTHROPIC_API_KEY` fallback, else certificate
  reading is off), `ANTHROPIC_MODEL`,
  `INSURANCE_EXTRACTION_DAILY_CAP` (see "Insurance certificate reading"),
  **`ENVIRONMENT_BANNER`** (names this deployment in a red bar on every page; EMPTY in
  production. The server injects it as the first element in `<body>` (`webui.injectBanner`), a
  normal block that pushes the app down, and sets `--env-banner-h`, which `AppLayout` subtracts
  from the screen height), **`CANONICAL_HOST_ALIASES`** (hosts redirected to `PLATFORM_HOST`; empty ⇒
  none), **`ALERT_EMAILS`** (comma-separated addresses that get the production alerts, see
  "Error reporting + observability"; empty ⇒ the alerts are logged only, never emailed. On
  staging the `EMAIL_ALLOWLIST` still bounds it, so list only allowed addresses there). The
  alert subject names the deployment from `RAILWAY_ENVIRONMENT_NAME` (Railway sets it), else
  `ENVIRONMENT`. `PORT` is
  Railway-injected. Secrets live only in Railway vars, never git.
  **Async-ingest staging (sonar):** with a **Railway Storage Bucket** connected to the `web`
  service (its native `BUCKET`/`ENDPOINT`/`ACCESS_KEY_ID`/`SECRET_ACCESS_KEY`/`REGION` vars — the
  app reads them directly, no renaming, or our own `S3_*` aliases), the upload **streams to the
  bucket** — required in prod since the large mosaic would otherwise exhaust the container's
  ephemeral disk. With **no** bucket configured it falls back to the local filesystem store under
  `INGEST_STAGING_DIR` (default `$TMPDIR/harbor-ingest`), fine for dev/small files on the single
  `web` instance. A staged upload only needs to outlive the seconds-to-minutes between the HTTP
  upload and the worker draining it. See "Async raster ingest" under Geospatial. (Verified against
  the live bucket via a Put/Get/Delete round-trip with `railway run`.)
- **Tenancy on the Railway domain:** tenancy is resolved purely by `Host`, so one domain
  is either the apex or one tenant — not both. **`PLATFORM_HOST` is the apex
  `harbormaster.boats`** (super-admin console / marketing) — the BARE domain, because
  tenants are its subdomains (`provincetown.harbormaster.boats`), and because the Postmark
  webhook and `EMAIL_FROM` both use it. Production ran with `www.harbormaster.boats` here
  until 2026-09-28; it was corrected rather than documented, since `www` as the apex makes
  it a sibling of the municipalities rather than their parent.
  **`PLATFORM_HOST` is used in exactly ONE place** — `tenancy.NewHostResolver` — where the
  matching host short-circuits to platform context WITHOUT a database lookup. It generates
  no links and appears in no email, so changing it is contained. A host that is neither
  `PLATFORM_HOST` nor a `tenant_domains` row falls through to the lookup, finds nothing, and
  also resolves to no tenant — the same outcome, one wasted query.
  **`CANONICAL_HOST_ALIASES`** (comma-separated, empty ⇒ nothing redirects) names hosts
  redirected to `PLATFORM_HOST` — **301 for GET/HEAD, 308 for anything else** — via
  `redirectToCanonicalHost` mounted FIRST in the chain, ahead of CORS and tenancy, so an
  alias never gets far enough to mint a session the canonical host cannot see. Production
  sets `www.harbormaster.boats`. Two hosts serving one apex means two cookie jars — session
  cookies are host-scoped, so signing in on one signs you out on the other. The split status
  code is deliberate: 301 is the cacheable canonical signal browsers and search engines want,
  but it permits a client to rewrite a POST as a GET and drop the body, so anything that is
  not GET/HEAD gets a method-preserving 308. Nothing should POST to an alias (the Postmark
  and Stripe webhooks are configured on the canonical host), but a redirect that can silently
  discard a webhook body is not worth the risk. An alias equal to the canonical host is
  dropped rather than looping. (The unrouted `web-production-*.up.railway.app` entry was
  dropped from `ALLOWED_ORIGINS` at the same time — it returns the edge 404 on every path.) A municipality's map needs its *own*
  hostname — host-based tenancy needs ≥2 hostnames — so each tenant is a custom subdomain
  (DNS → Railway + a `tenant_domains` row): e.g. `provincetown.harbormaster.boats`. Gloucester
  (`gloucester.harbormaster.boats`) is reserved but **not yet set up** in prod.
- **Verifying a deploy (live URLs):** check the **custom domains**, never the Railway-generated
  host. The Railway-generated `web-production-*.up.railway.app` name is **not routed** and returns
  the edge JSON `{"code":404,"message":"Application not found"}` on every path — that is NOT a
  failed deploy. Use: `curl https://harbormaster.boats/api/v1/health` → 200; tenant-scoped
  endpoints (e.g. `apply/permit-types/by-slug/…`) return 200/401 on a **tenant** host
  (`provincetown.harbormaster.boats`) and 404 on the apex (no tenant). Pushing `master` deploys
  cleanly with no manual step. The **`use-railway`** agent skill (installed) can query real
  deploy status/logs/domains directly (needs `railway login`).
- **First super-admin + first municipality are created via SQL** (no tenant-CRUD console
  yet): `INSERT INTO identities (email,is_platform_admin,status) VALUES (...,true,'active')`, then
  `INSERT INTO tenants(...)` + a `tenant_domains` row for the tenant's host; the super-admin
  sets a password via `<apex>/reset` (link logged to Railway logs when Postmark is unset).
- **Single service:** only `web` + `harbor-db` exist. Railway's monorepo auto-detection
  also spawned a `@harbor/core` Railpack service (always failed); it was deleted — `web`
  (Dockerfile) is the only app service.
- **Deploy trigger:** pushing `master` (GitHub-connected) builds + deploys; `railway up`
  uploads + deploys the working tree directly (an *ephemeral* override — it does not persist
  builder/watch to the service, so prefer pushing `master`).

### PR review environments (`internal/previewdb`)

Railway makes a temporary environment for each pull request (Project Settings →
Environments → PR Environments; base environment `staging`; bot PRs such as Dependabot are
OFF, so they do not each create a database). The PR environment gets its own `web` service
and its own `harbor-db` service with a NEW EMPTY volume, and it inherits the variables of
staging. Staging's `DATABASE_URL` uses the private host `harbor-db.railway.internal`; inside
the PR environment that name is the PR's own database.

- **A preview gets demo data, never another environment's data.** `/migrate` runs the
  migrations of the PR branch, rotates the `harbor_app` password, then calls
  `previewdb.Seed`. On a database with no municipality, Seed loads the demo seed
  (`backend/seed/seed.sql`, embedded as `seed.DemoSQL`; the same file `make seed` and
  `harbor start` use) in ONE transaction: the Provincetown (`ptown`) and Gloucester demo
  municipalities with their mooring permit type, vessel types, profile fields and harbor
  geometry. A failed seed commits nothing and stops the deploy; the next deploy tries again.
  A database that already has a municipality is not seeded again, so a reviewer's changes
  stay. It replaced a design that copied staging's database through its public TCP proxy;
  that proxy was removed on 2026-10-25, and a preview cannot reach staging over the private
  network. **Keep `seed.sql` working against the latest migrations:** every preview
  depends on it.
- **The guards.** Seed does nothing (it logs one line) when `RAILWAY_ENVIRONMENT_NAME` is
  not a PR name (`previewdb.IsPreview`: the name contains `-pr-` or starts with `pr-`;
  `staging` and `production` never are). It refuses a target (`DATABASE_URL`) that is not
  `*.railway.internal`, `localhost` or `127.0.0.1`.
- **The preview host.** On every deploy Seed makes `RAILWAY_PUBLIC_DOMAIN` (the generated
  host of the PR `web` service) the PRIMARY host of the tenant with slug
  `PREVIEW_TENANT_SLUG` (default `ptown`), so the preview serves it and the email links point
  at the preview. Gloucester has no host in a preview.
- **Reviewers.** `PREVIEW_ADMIN_EMAILS` (comma-separated, set on staging, which ignores it)
  gives each address a platform admin identity with no password, on every deploy. The
  reviewer sets a password at `/reset`. The email reaches them only when the inherited
  `EMAIL_ALLOWLIST` allows the address; otherwise the link is in the deploy log. An existing
  identity keeps its password.
- **What differs from the inherited staging variables.** The server names the preview in
  the banner ("Preview · harbor-master-pr-12", `previewdb.Banner`) instead of staging's
  `ENVIRONMENT_BANNER`. `cmd/server` turns `STORAGE_DELETE_DISABLED` on, because a preview
  reads and writes staging's bucket with staging's keys (`storage.NoDelete`; writes still go
  through with random, unique keys). The rest is inherited as it is: email is bounded by
  staging's `EMAIL_ALLOWLIST`; Stripe uses staging's TEST keys, but the Stripe and Postmark
  webhooks still call staging, so a card payment that settles by webhook does not settle in
  a preview and email open/click events do not reach it; Claude certificate reading is off
  (the preview's signing keys are not in staging's key list, which is intended);
  `PLATFORM_HOST`/`ALLOWED_ORIGINS` name staging, which does not matter because the preview
  is reached on its own host, same origin.
- **Tests:** `previewdb/previewdb_test.go` (the guards, the banner, the admin list),
  `previewdb/seed_integration_test.go` (the demo data, the primary preview host, the
  reviewer, RLS for `harbor_app`, a second Seed is a no-op, a failed seed leaves no
  municipality).

## Roadmap (each its own spec → plan → build)

- ~~Auth + roles (self-hosted sessions).~~ **Done** — see "Auth (built)" above.
- Tenant theming end-to-end (ownership-visibility policy is **done** — see Geospatial).
- ~~Geospatial domain (PostGIS): harbor boundary, restricted areas, moorings, approved
  waters, authoritative validation.~~ **Done** — see "Geospatial / maps" above.
- ~~Moorings UX (map view, ownership display, admin editor, apply flow).~~ **Done** —
  see "Applications / lifecycle". A person applies from the map's side box or from
  `/apply` (point / claim-existing; the old claim-box kind was collapsed into point
  in migration 0030). The old "Get a mooring" apply mode is gone.
- ~~Application lifecycle state machine + review queue.~~ **Done** — see above.
- ~~**Permit-type builder** — the HM defines permit types (price, frequency, typed custom
  fields, spatial mode: none/area/spots — now none/area/inventory) by extending the catalog.~~ **Done** — see "Permit
  types (built)" above. Boater apply→grant, HM issue→permit instance, and folding moorings
  into permit types are all delivered (see "Applications / lifecycle"); each type now also
  carries a per-municipality URL **slug** with admin + boater **deep links**
  (`/admin/permit-types/:slug`, `/apply/:slug`). (Next: online payment/purchase.)
- **Inventory** (spec `docs/superpowers/specs/2026-10-01-inventory-design.md`):
  - ~~Slice 1 — inventory trees + browse (`/available`, the map layer, apply/issue by unit,
    the admin builder; spots folded into the tree).~~ **Done** — see "Inventory (built)".
  - Slice 2 — ranked choices (an exact unit, or a node plus trait filters), holds at submit for
    review types, first-come-first-served waitlist matching, upgrade requests.
  - Slice 3 — instant purchase per permit type ("Sell instantly" vs "Harbormaster reviews
    first"; pay and own at once, number pending; 30-minute checkout hold; folds in the
    instant-purchase part of finance slice 3b).
  - Slice 4 — ranked choices for moorings (an exact mooring, a mooring field, or any open one).
- **Vessels** — first-class vessels, **GLOBAL (identity-owned) since the unified-identity work
  (migration 0053)**: a person's vessels + reusable `insurance_policies` are shared across every
  municipality they use, visible to an HM only via usage-links. Municipality-scoped seeded **vessel
  types** (each a `show`/`requirement` field schema) drive a `commercial`-flag smart form. **Fully
  delivered** (Phase 1a + 1b + 2 + global): data model + seed + self-service `/account/vessels` +
  the shared `internal/fields` validator + `DynamicField`; HM usage-link read surfaces
  (`/admin/vessels`, broadened `/admin/users` directory with `?role` + vessel counts, per-user
  vessels/insurance); the Phase 2 vessel-type configurator (`/admin/vessel-types`); and the
  mooring-application vessel-picker (apply sizes the swing radius from the chosen global vessel's
  LOA) — see "Vessels (built …)" above.
- Billing (Stripe Connect, decomposed into slices):
  - ~~Tenant-configured **product/service catalog** (e.g. mooring permit, kayak rack),
    each carries a price and a **GL code**.~~ **Done**, now superseded by the permit-type
    builder above (`products` → `permit_types`).
  - ~~**Stripe Connect onboarding** — per-municipality Accounts v2 merchants (full Dashboard) so
    funds settle directly to the municipality.~~ **Done** (finance slice 1) — see
    "Finance — GL registry + Stripe Connect" above. Zero application fee (software is
    billed separately; the platform is a pure passthrough). **Invoices/offline payments
    (slice 2) and online invoice Checkout + whole-payment refunds (slice 3a) are also done.**
    Remaining per `docs/superpowers/specs/2026-09-17-finance-stripe-design.md`: cart +
    instant purchase/auto-grant (slice 3b), and fuller reports (slice 4; the first two — money earned and money owed — are built, see "Accounting reports"). **Plus a per-method
    payment slice** (not yet specced): before bank payments, every Checkout Session excluded ACH/BNPL/
    wallets because the ledger settles only on
    `payment_status=paid` and the pass-through fee is frozen at the card rate before the
    payer chooses. Accepting them needs (a) a **settlement channel discriminator** — **done**
    (migration 0071, `payments.channel`; see "Online invoice payment"); (b) **per-method fee configuration**
    on `finance_settings` (ACH is a different rate and is usually capped); (c) a payer-facing
    **method chooser in our invoice UI** (Stripe had no allowlist on Checkout Sessions until
    API endive added `allowed_payment_method_types`, and has no hook to reprice a fee line
    after the payer picks); and (d) **delayed-settlement handling**
    (`checkout.session.async_payment_succeeded`, a "processing" invoice state). Stripe's own
    `automatic_surcharge` is a private preview needing a third-party provider app, so it is
    not a shortcut here. The spec for that work is
    `docs/superpowers/specs/2026-09-28-payment-methods-and-activity-design.md`; its slice 4
    (the refund email + the permit activity record) is **built** — see "Online invoice
    payment" and "Permit show page". Slices 1–2 (the `channel` column; per-method fees with a municipal contribution cap;
    bank (ACH) payments, plan `docs/superpowers/plans/2026-09-29-ach-payments.md`) are
    **built**. Slice 3 (pay at apply via SetupIntent) is next.
    (A gap found on the way is fixed: `Submit` now emails "application received" to a
    logged-in applicant who is already a member too. Arm (a) of the applicant switch once
    left `toEmail` empty, so only anonymous and auto-joined applicants got it.)
  - ~~**Invoices + line items + payment status** behind a `PaymentProvider` interface;
    the product's GL code + name + price are **snapshotted onto each invoice line item**
    at purchase (stable history). GL code = accounting category (single account), not a
    routing key.~~ **Done** (charges remain the atomic lines; invoices present them;
    payments represent settlement/refund events).
  - ~~**Offline charges ledger** (Slice 3): grant/waitlist raise `owed` charges; HM records
    cash/check/other payments or voids; boater sees charges + balance.~~ **Done** — see
    "Billing — charges ledger / offline payments" above. (Web pages C1/C2 built.)
  - **Lifecycle integration** — assigning a mooring raises the permit invoice.
- Admin console: municipality CRUD + branding + domains + first-admin invite is
  **done** (see "Platform console (built)"). Remaining: a full audit-log *viewer* (rows
  are already recorded), municipality soft-disable/delete, richer user management.
- ~~Marketing page (logged-out apex).~~ **Done** — `pages/Landing.tsx` is a full SaaS
  marketing page with scoped `Landing.css` styles. It includes an interactive product
  screenshot gallery with map, application, and payment views. Screenshots show actual app
  pages with fictional API data; the map example is Gloucester's inner harbor. `scripts/capture-product.cjs` captures them from a local
  Vite server using Playwright. Images live in `web/public/product/`. Staff and resident sections, setup steps, and expandable FAQs explain the product.
  Demo links use email; sign-in links open `/login`. Tenant apex / hosts
  render the full-bleed harbor map.
