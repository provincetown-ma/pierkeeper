# AGENTS.md — PierKeeper

This is the single instructions file for every agent and person working in this repository.
`CLAUDE.md` is only a one-line import of this file (`@AGENTS.md`), so Claude Code reads the
same text. Edit this file, never `CLAUDE.md`.

Multi-tenant SaaS platform for municipal harbor management. The first module is
**moorings**; tenancy, users, billing, and admin are reusable platform
infrastructure. All municipalities share one host, `pierkeeper.com`. Each tenant is a
municipality served under a path of that host, such as `pierkeeper.com/provincetown`.
The root of the host is the platform: sign-in, the municipality chooser and the console.

The name of the product is **PierKeeper** (since December 1, 2026). Menantic Aviation LLC
owns the software. "The harbormaster" is the staff role, and that word stays. The old host
`harbormaster.boats` redirects to `pierkeeper.com`, and the webhooks and the OIDC issuer stay
on it (`docs/architecture/deployment.md`, "The move to pierkeeper.com"). The identifiers in
the code keep the old name: the repository, the Go module, `@harbor/core`, `harbor_app`, the
Railway project "Harbor Master".

This file holds the rules for every change. The detail is in `docs/`: "Where everything
else is", at the end of this file, lists each file. Keep this file short: some tools read
only the first 32 KiB of it by default. Write a new rule here in one or two lines. Put its
detail and its reasons in the matching file under `docs/`.

> **Keep these files up to date as the app evolves** — they are the contract for how we
> build. Treat updating them as part of every change, not an afterthought (see
> convention #12).


## Start each chat

1. Work from this repository root.
2. Check `git status --short --branch` and the current diff. Preserve existing work.
3. **Pull the latest from the remote before you change anything** (a hard rule, below):
   `git fetch origin` then `git pull --ff-only origin staging`. Work on top of it.
4. Read `dev.local/HANDOFF.md` when present. Verify its state against the checkout.
5. Read `dev.local/README.md` when using this Mac's local development setup.
6. Find the files for your task in "Where everything else is" at the end of this file.
   Read them before you change that area.
7. When the prompt names a column of the board, follow "Work a column" below.

Read "Git and release workflow", "How work moves" and the non-negotiable conventions
before code changes.
Specs and plans live under `docs/superpowers/`.
Read `docs/design-system/README.md` before you change UI. Update it in the same change when the look changes.
Read `docs/design-system/brief.md` before you start a new design. It sets the direction (Tideline).

## Main code paths (the full tree is in `docs/architecture/overview.md`)

- `web/src/`: React pages and features.
- `web/src/nav/`: shared navigation, including the admin bar.
- `web/src/ui/` and `web/src/lib/`: shared controls and helpers.
- `packages/core/`: generated API types and the shared client.
- `openapi/openapi.yaml`: API contract.
- `backend/internal/`: Go services and handlers.
- `backend/queries/` and `backend/migrations/`: SQL queries and schema changes.

Keep API contracts synchronized with generated Go and TypeScript code. Use sqlc for database queries.
Resolve municipalities from the first path segment. Keep tenant queries inside `WithTenantTx` and preserve row-level security.
Use shared controls and helpers. The server controls authorization, spatial validation, and money.
No web-specific UI goes in `packages/core`.
Write short, direct sentences, as specified in "How to write" below.

## Working environment

Use the internet-accessible staging instance at https://staging.pierkeeper.com for testing and review.
Do not start or use a local development environment unless the user explicitly asks.
Source files may be edited in this checkout. Validate application behavior on the staging deployment.
This is the user's standing project preference, saved October 24, 2026.
Local setup, only when the user explicitly asks: `docs/architecture/development.md`.

## Finish each task

Run checks appropriate to the change. Inspect UI changes on live staging at relevant screen sizes.
Do not use the local application or database for validation unless the user explicitly asks.
Update this file, or the `docs/` file for the area, when architecture, conventions, setup, or
feature behavior changes.
Keep `dev.local/HANDOFF.md` short: current work, affected files, validation, and remaining work.
Treat the handoff as a current snapshot, not a growing transcript.
Keep changes local unless the user requests a commit, push, pull request, or deployment.

## Current status

This Mac's optional `dev.local/HANDOFF.md` records the current local work. Verify that snapshot against Git and the running services.

The product is **live in production** at `pierkeeper.com`, with a staging
environment at `staging.pierkeeper.com` (`docs/architecture/deployment.md`).

- **Delivered:** each built area has its own file under `docs/architecture/`. The index
  at the end of this file lists them.
- **Not built yet:** `docs/roadmap.md`. The largest items are finance slice 3b (cart and
  instant purchase), inventory slices 2 to 4, tenant theming end to end, and the
  audit-log viewer.
- **Specs and plans:** `docs/superpowers/specs/` and `docs/superpowers/plans/`.
- **The design system** (how the UI looks, reads and behaves): `docs/design-system/`.
- **Design briefs** for one page or feature: `docs/designs/<feature>/`, with a `README.md`,
  pictures in `screens/` and a copy of the canvas in `canvas/`
  (`docs/process/design-handoff.md`).

## How work moves

Work goes from an idea to production in seven columns across six steps.
Each developer uses the AI they like, so a step names a role, never a tool. One rule:
**the session that builds a change does not verify it.** The detail and the prompts for each
step: `docs/process/lifecycle.md`.

1. **Idea** (anyone): a short issue, a feature or a bug report ("Issues and the project
   board" below). Column: **backlog**.
2. **Context** (a person, or an agent for a design): what is missing to make the issue clear,
   and for a page the design in `docs/designs/<feature>/` with a picture of each screen in
   `screens/`. Column: **refinement**.
3. **Refine** (an agent): check the issue against the code on `staging`. Write it in the
   short form. Break a large issue into smaller issues. Column: **ready to build**.
4. **Build** (an agent): only from **ready to build**. Make the plan in the session, not in the issue.
   Write tests for what the issue describes. Column: **in progress**, then **staging review** when
   it deploys to staging.
5. **Verify** (an agent that did not build it): check on staging that the build does what the
   issue says, then post one comment on the issue (`docs/process/verifying.md`). The issue moves
   to **ready to promote**, or goes back to **in progress**.
6. **Release** (Arel approves and promotes; Pete's work needs Arel's approval). Column: **done**.

Until an issue is in **done**, the issue is the specification. After that, the code is.

### Work a column

A prompt can name a column instead of one issue, for example "Refine the issues in refinement"
or "Verify the issues in staging review". List that column with the command in
`docs/process/lifecycle.md`, "Work a column". Take the issues top first: `P1`, `P2`, `P3`,
then no priority label, and the lowest issue number inside one priority. Do your own step for
each issue, then move it. Who works each column:

- **backlog:** a person adds the context and moves the issue to **refinement**. An agent takes
  no issue from here, unless a person asks it to triage.
- **refinement:** an agent checks each issue against the code, writes it in the short form,
  breaks a large issue into smaller issues, and moves each to **ready to build**.
- **ready to build:** an agent takes the top issue when **in progress** has fewer than 3.
- **in progress:** the session that started the issue finishes it and moves it to
  **staging review**. First fix each issue that a verification sent back.
- **staging review:** an agent that did not build the issue verifies it and moves it to
  **ready to promote** (or back to **in progress**).
- **ready to promote:** Arel approves and promotes the issues to **done**.
- **done:** the issue is closed. Nothing to do.

## Git and release workflow

The full text, with the reasons and every command: `docs/process/git-and-release.md`.

### GitHub Actions CI is turned off (since October 26, 2026)

- **Every workflow runs only when started by hand,** to save GitHub Actions minutes, and
  Railway does not wait for CI (`checkSuites: false`). The test suite is still mandatory.
- **Before every push to `staging` or `master`:** commit, then run **`scripts/check.sh`** on
  the clean tree. It runs what CI ran and records the commit. `.githooks/pre-push` refuses the
  push unless the check passed on that exact commit. After a rebase, run it again.
- **Never skip the hook (`--no-verify`) and never write the record by hand.** Before a
  promotion to `master`, also run the CI workflow by hand for the security scans.
- Where the rules below say "CI", read "`scripts/check.sh` and the pre-push hook". Details,
  and how to turn CI back on: "GitHub Actions CI is turned off" in
  `docs/process/git-and-release.md`.

### Hard rule: every change goes through staging first

- **No change goes directly onto `master`. Only `staging` is promoted into `master`.** No
  exceptions: features, fixes, urgent hotfixes, docs, configuration, dependency updates and
  reverts all take the same path. A change that reaches `master` another way is a defect.
- **Nobody commits on `master`.** Work on `staging`, or on a short-lived branch that merges
  into `staging`.
- **`master` only receives a fast-forward to a commit on `origin/staging` with green CI**
  (`scripts/check.sh` passed on it).
  Release path: finish on staging (CI green) → validate on staging with the matching sections
  of `docs/prod-launch-checklist.md` and get approval → open the promotion pull request
  (`gh pr create --base master --head staging --title "Release: <summary>"`), whose body lists
  the commits, the issues that move to **done** and every production step (variables,
  migrations, manual checks) → `git push origin <green staging sha>:master` → verify
  production and move the issues to **done**. **Never use GitHub's merge button for a
  promotion.**
- **Never rewrite pushed history** of `master` or `staging`. Fix a mistake with `git revert`
  on `staging`. An urgent hotfix takes the same path, only faster. When `staging` holds work
  that is not approved for production, `git revert` that work on `staging` first (pushed, CI
  green), then promote the green head of `origin/staging`. Never cherry-pick onto `master`.
- **Rollback:** redeploy the previous production deployment in Railway, then fix forward or
  revert on `staging` and promote.
- **`staging` must always contain `master`.** If `master` ever has a commit that `staging`
  lacks, merge `master` into `staging` first.
- **The gates are local and on Railway.** GitHub's free plan cannot protect a branch, so
  GitHub does not block a direct push. Enable the hooks once per clone:
  `git config core.hooksPath .githooks`. The pre-push hook refuses a push to `staging` or
  `master` unless `scripts/check.sh` passed on that commit. Railway's Wait for CI is off
  while CI is off.

### Hard rule: pull the latest from the remote before any change

- **Start of work:** `git fetch origin`, then `git pull --ff-only origin staging`. Never
  start on a stale checkout.
- **Before every push:** fetch again. If `origin/staging` moved, rebase only your unpushed
  commits onto it, run the checks again, then push. Never force-push.
- **A shared checkout may hold another session's work.** Never stage, stash or discard files
  you did not change. Stage your own paths by name (`git add <paths>`), never `git add -A`
  or `git commit -a`.

### Hard rule: all work is covered by tests

- **Every change ships its tests in the same commit or push.** A bug fix gets a test that
  fails before the fix and passes after it. Documentation-only changes need no new test.
- **Coverage never goes down.** Never lower a floor, skip a test or delete a test to make a
  change pass.
- **A test that fails at random is a defect to fix,** not to retry.
- **Run the checks before you push:** `scripts/check.sh` runs the complete set (generated
  code, `go vet`, the backend suite and its floor, the web type checks, the web suite and
  its floors, the build, and the coverage of the changed lines).

### Automated checks and the board

- **`scripts/check.sh` is the gate in front of both environments** while GitHub Actions CI
  is off (see above). A failing check on `staging` is fixed before any other work.
  Do not turn a check off to make a change pass. The list of checks: "Automated checks on
  every change" in `docs/process/git-and-release.md`.
- **A real secret is NEVER ignored.** Rotate it, then remove it from the code. Only a
  gitleaks false positive goes in `.gitleaksignore`, by its fingerprint. A gosec finding is
  fixed, or annotated on its line with `// #nosec G<nnn> -- <why this is safe>`.
- **`staging` is reviewable work, not approval.** Promote only after the checks, staging
  validation and the stakeholder's approval.
- **Every push moves the board.** After a push to `staging` deploys, move its issues to
  **staging review** with a comment naming the commit. After a push to `master` deploys, move them
  to **done**.
- **Keep staging and production separate:** databases, buckets, credentials, Stripe modes
  and variables are never interchangeable.

## Issues and the project board

The full text: `docs/process/issues.md`.

- The **tracker** (`/admin/tracker`) is the board for all work and takes in ideas and feedback.
  **GitHub Issues** (`arelplane/harbormaster`) hold the full text of the work. People and agents
  build and merge on GitHub. Do not use "HMDB Kanban". Write issues in plain words.
- **A feature issue holds only two things:** what the feature does, and how it does it.
- **A bug report holds only three things:** what happened, what should have happened, and
  the steps to recreate it.
- **Nothing else goes in an issue:** no plan, no list of files, no code, no acceptance
  criteria, no background. Keep each comment to a few lines.
- **One issue is one block of work.** Break a large idea into smaller issues before the work
  starts.
- **Move work by its column in the tracker, or by the `status: <column>` label on GitHub; both stay the same:**
  move to **in progress** at the start, to **staging review** on staging, to **ready to promote**
  after review, and to **done** on production.
- **Columns** (`status: <column>` label on GitHub and column in the tracker): **backlog**
  (an idea that needs a person to add context) → **refinement** (enough context for an agent
  to check it against the code and break it up) → **ready to build** (clear, short and one block of work) →
  **in progress** (at most 3) → **staging review** (deployed to staging, waiting for review) →
  **ready to promote** (reviewed on staging, ready for `master`) → **done** (deployed to production, close the issue).
- **Build only from ready to build.** Keep at most 3 issues in **in progress**.
- **Labels:** exactly one priority label (`P1` needed to launch, `P2` soon after launch, `P3`
  nice to have) on each issue in **backlog**, **refinement** or **ready to build**, and one or more area
  labels. Remove the priority label when the work reaches **staging review**.
- **Sorted by priority.** Take work from the top of **ready to build**.
- **Triage first.** Check the request against the code on `staging` before you file or start
  it.
- **Agent tracker access:** an agent reads ideas and feedback from the tracker with `TRACKER_API_KEY`
  (one key for each person and each tool, in each instance, named like "Pete, Claude Code").
  Commands: `docs/process/lifecycle.md`, "The commands".
- Write **`Fixes #12`** in the commit message.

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

The full text of each convention, with its reasons and examples, is in
`docs/architecture/conventions.md`. Read it before you change code in that area.

1. **OpenAPI spec first.** Change `openapi/openapi.yaml`, then run `make generate` for both
   ends. The contract never drifts.
2. **sqlc is the DB boundary.** Write raw SQL in `backend/queries/` and run `sqlc generate`.
   No SQL strings in handlers. **Change the schema only with a migration**, then run
   `make schema` and commit `backend/internal/db/schema.sql`. A deploy stops when a database
   differs from that file, or when an older migration never ran.
3. **Every tenant-scoped table carries `tenant_id`** and has RLS enabled and forced. Treat
   any unscoped tenant access as a defect.
4. **The tenant comes from the resolved URL path only.** Never from a client id, header or
   body. Handlers use `tenancy.FromContext`; they MUST NOT read the `Host` header or the URL path.
5. **Two-layer scoping.** Queries run inside `db.Store.WithTenantTx`; Postgres RLS is the
   backstop. The app role `harbor_app` is never a superuser and never has BYPASSRLS, or RLS
   is silently bypassed. A request never needs a town record: 401 means no session, and a super
   user has no town admin power without a grant. A query shows an email from `identities`.
6. **Server is the source of truth** for spatial validation, authorization, and money.
7. **Explicit state machines** for lifecycles (applications, payments). No boolean soup.
8. **Security:** strict CORS, API key for programmatic access, validate and sanitize all
   input, permitted params only.
9. **Verbose and checkable beats clever and implicit.** A refusal says WHAT was wrong: a 400
   returns `ErrorResponse { message, field }`. A 500 logs the detail and returns a generic
   message, so internals don't leak. Extend the error-reporting framework
   (`docs/architecture/observability.md`); do not add a parallel mechanism.
10. **Branding is data, never code.** Name, colors and logo come from tenant config.
11. **Audit admin mutations** from the start.
12. **Keep the instructions current.** A change to architecture, conventions, commands,
    schema/migrations, the API contract, env/config, or the roadmap updates this file or the
    matching file under `docs/` ("Where everything else is") in the *same* change. Update the README too when
    user-facing setup or commands change.
13. **Every page sets a title** with `usePageTitle("…")` as its first hook. When routes
    change, update `routeTable` in `internal/webui`.
14. **Transient feedback uses the flash system; persistent states stay inline.** Forms show
    field-level errors with `web/src/lib/formErrors.tsx`.
15. **DRY — build for reuse from the start.** Use the shared shell, `web/src/ui` controls and
    `web/src/lib` helpers. Consume the generated `@harbor/core` types. List → detail pages use
    `useListDetail` and `RowLink`. One view per kind of data (`web/src/people/`).
16. **Sensitive data is never stored in the clear.** Passwords are argon2id. Tokens are
    stored as hashes. Secrets live only in env/Railway vars, never in git.
17. **All code ships with tests.** Go tests against a real PostGIS, a down test for each
    migration, and page integration tests (Vitest + RTL + MSW), not component unit tests.
18. **A saved form must show it, not only flash it.** Edit in place uses `SaveButton`. Add
    collapses the form and shows the new item. A single-form detail page returns to the list.
19. **Never nest a `<form>` inside another `<form>`.** Embeddable forms take `embedded` and
    render through `FormShell`. Test with `document.querySelectorAll("form form")`.
20. **Navigation lives in one place: `web/src/nav/`.** Links are data in `nav/navLinks.ts`.
    The URL decides the context (admin or personal), never who the viewer is.
21. **Every interaction goes in the live feed.** A new kind of interaction adds a
    `feed.Kinds` entry, a `feed.Record` call in the action's transaction, and a feed test.
    A feed write never fails the action: `feed.Record` runs inside `feed.Guard`, and the reads
    that only the row needs go inside it too. Use `feed.Service.RecordNow` only where the
    action has no transaction for the request's municipality.
22. **The design system follows the UI.** A change to the look updates `docs/design-system/`
    in the same change. The code is the source of truth. Never import
    `docs/design-system/components/*/preview.html` or `components/bundle.*` into `web/`.
23. **Every email uses the shared email design** (`email.Render` in `backend/internal/email`).
    Never write an email's HTML by hand. A guard test enforces it.
24. **Every error goes to Sentry.** Report an error with `slog.ErrorContext(ctx, "<area>: …",
    "err", err)`; the default logger makes a Sentry issue from it. Never discard an error.
    The browser uses `web/src/lib/sentry.ts` (`docs/architecture/observability.md`).
25. **A block offers the fix in the same place.** When the server refuses an action because of
    a state the user can change, the page lets the user change it in the same step. The refusal
    names the input in `field`. Never send the user to another page first.

## Where everything else is

Read the file for an area before you change that area. An older reference to a section of
`AGENTS.md` (in a comment, a workflow or a doc) leads here: find the section name in the
last column.

| File | What it holds | Former `AGENTS.md` section |
|---|---|---|
| `docs/process/lifecycle.md` | How work moves, step by step, who works each column, and the prompts for one issue or one column | (new) |
| `docs/process/issues.md` | What an issue holds (a feature, a bug report), how to break up a large idea, the board in full | Issues and the project board |
| `docs/process/design-handoff.md` | The design folder: `README.md`, `screens/`, `canvas/` | (new) |
| `docs/process/verifying.md` | Checking a build on staging against its issue | (new) |
| `docs/process/git-and-release.md` | Branches, promotion, hotfix, rollback, CI, every automated check, the board after a push | Git and release workflow; Automated checks on every change; CI is the gate |
| `docs/architecture/overview.md` | The full source tree and the tenancy mechanics | Architecture; Multi-tenancy mechanics (the spine) |
| `docs/architecture/conventions.md` | Each convention in full, with its reasons | Non-negotiable conventions |
| `docs/architecture/development.md` | Local setup, the test commands, toolchain versions | Local setup reference; Local development; Testing; Toolchain versions |
| `docs/architecture/deployment.md` | Railway, the staging environment, PR review environments, secret rotation | Deployment (Railway) |
| `docs/architecture/observability.md` | Errors, logs, alerts, Sentry and the health check | Error reporting + observability |
| `docs/architecture/auth.md` | Identity, sessions, email delivery, roles and permissions, workload identity | Auth; Permissions; Claude workload identity federation |
| `docs/architecture/maps.md` | Harbors, mooring fields, moorings, the harbor map, depth and sonar | Geospatial / maps |
| `docs/architecture/applications.md` | Applications, waitlists, permits, issuing in person, the notification bells | Applications / lifecycle; Issue a permit in person; Action items |
| `docs/architecture/permit-types.md` | The permit-type builder and document requirements | Permit types; Document requirements |
| `docs/architecture/inventory.md` | Inventory trees | Inventory |
| `docs/architecture/vessels.md` | Vessels, vessel photos, reading insurance certificates | Vessels; Insurance certificate reading |
| `docs/architecture/people.md` | The applicant profile | Applicant profile |
| `docs/architecture/messaging.md` | Messages, vessel conversations, the inbox, the vessel timeline | Messages to customers; Vessel conversations, the inbox and the vessel timeline |
| `docs/architecture/activity.md` | The Logbook (the live activity feed) | Logbook feed |
| `docs/architecture/finance.md` | GL registry, Stripe Connect, invoices, online payment, the charges ledger, the payments page, accounting reports | Finance; Online invoice payment; Invoices; Billing; Payments page; Accounting reports |
| `docs/architecture/sales.md` | Products, counter sales, products sold online | Products and counter sales; Products sold online |
| `docs/architecture/platform-console.md` | The platform super-admin console: municipalities, super users, the compliance section, the tracker | Platform console |
| `docs/roadmap.md` | What is not built yet | Roadmap |
| `docs/design-system/` | How the UI looks, reads and behaves | — |
| `docs/designs/<feature>/` | One design brief for each page or feature | — |
| `docs/superpowers/` | Specs and plans | — |
| `docs/prod-launch-checklist.md` | The checks before a release | — |
| `docs/security/` | Security program draft, control assessment and incident procedure; adoption and evidence remain open | Security program |
