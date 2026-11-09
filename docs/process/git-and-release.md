# Git and release workflow

> Moved from `AGENTS.md` on October 26, 2026, without changes except the board's column names, renamed on October 26, 2026. `AGENTS.md` keeps
> the rules for every change and an index of these files. Update this file in the same
> change as the code it describes (convention #12).

## Git and release workflow

The working-environment preference is under "Working environment" at the top of this file.

### GitHub Actions CI is turned off (since October 26, 2026)

GitHub Actions minutes ran short (90% of the plan's 2,000 a month), so every workflow
(`ci.yml`, `ai-review.yml`, `pr-hygiene.yml`, `smoke.yml`) now runs **only when started by
hand** (Actions → the workflow → Run workflow), and Railway no longer waits for CI
(`checkSuites: false` in `.railway/railway.ts`). **The test suite is still mandatory. Each
agent and person runs it locally before every push:**

1. Commit your change (the working tree must be clean).
2. Run **`scripts/check.sh`**. It runs what CI ran: `make generate` with no diff, `go vet`,
   the complete backend suite against PostGIS with the coverage floor, the web type checks,
   the web suite with its coverage floors, the production build, and the diff-coverage check
   on the lines the change adds. When all pass, it records the commit in
   `.git/harbor-checked/<sha>`. The backend tests need PostGIS with raster: Docker
   (testcontainers), or an external server in `HARBOR_TEST_DATABASE_URL`.
3. Push. **`.githooks/pre-push` refuses a push to `staging` or `master` unless
   `scripts/check.sh` passed on that exact commit.** If you rebase or add a commit, run it
   again.

Never skip the hook (`--no-verify`) and never create the record by hand. A pull request from
a branch other than `staging` is not tested by anyone else now: its author runs
`scripts/check.sh` on the head commit before asking for review. The security scans (gitleaks,
govulncheck, gosec, `pnpm audit`) and the smoke tests are not in `scripts/check.sh`; run the
CI workflow by hand before a promotion to `master`. Text below that says "CI" now means
`scripts/check.sh` plus this hook. To turn CI back on, restore the triggers commented at the
top of each workflow AND set `checkSuites: true`, then `railway config apply` in both
environments; one without the other skips every deploy or gates nothing.

**Production still has Wait for CI on** until this change is promoted: `master` keeps the old
workflows until then. At the promotion, run `railway config apply --environment production`
(plan first; it must destroy nothing).

### Hard rule: every change goes through staging first

**No change goes directly onto `master`. Only `staging` is promoted into `master`.** This
rule has no exceptions: features, fixes, urgent hotfixes, documentation, configuration,
dependency updates and reverts all take the same path. It binds every person and every
agent. A change that reaches `master` another way is a defect, even when the change is good.

- **Nobody commits on `master`.** Do all work on `staging` (or on a short-lived branch that
  merges into `staging`). The pre-commit hook refuses a commit while `master` is checked out.
- **`master` only receives commits that are already on `origin/staging`.** A push to
  `master` must be a fast-forward to a commit that `origin/staging` contains, and
  `scripts/check.sh` must have passed on that exact commit. The pre-push hook refuses anything else.
- **Never rewrite pushed history** of `master` or `staging`: no force push, no reset, no
  rebase of pushed commits. Fix a mistake with a new commit (`git revert`) on `staging`.
- **One release path, in this order:**
  1. **Finish on staging.** Every commit of the release is on `origin/staging`, Railway has
     deployed it to staging, and CI is green on the head commit.
  2. **Validate on staging.** Run the checks for the release (the matching sections of
     `docs/prod-launch-checklist.md`) and get the stakeholder's approval. The release of the
     account model (#263) also needs the data checks and the town admin grants of section A0.
  3. **Open the promotion pull request** from `staging` into `master`:
     `gh pr create --base master --head staging --title "Release: <summary>"`. Its body lists
     the commits (`git log --oneline origin/master..origin/staging`), the issues that move to
     **done**, and every production step (variables to set, migrations, manual checks). CI runs
     on the pull request. The pull request is the release record and the approval.
  4. **Complete it with a fast-forward:** `git push origin <green staging sha>:master`.
     GitHub then marks the pull request as merged by itself. **Never use GitHub's merge
     button** for a promotion (merge, squash or rebase): each one makes a new commit that CI
     did not run on, and it breaks the next fast-forward.
  5. **Verify production** (`/api/v1/health`, the deploy log), then move the issues to **done**.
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
- **Nothing deploys without green CI** (while CI was on; now `checkSuites: false`, see "GitHub
  Actions CI is turned off"). Railway's **Wait for CI** (`checkSuites` in
  `.railway/railway.ts`) holds each deploy of both environments until the workflow finishes,
  and skips the deploy when it fails. GitHub's free plan cannot protect a branch of a private
  repository, so GitHub itself does not block a push. Two more gates cover that:
  - **`.githooks/pre-push`** refuses a push to `staging` or `master` unless `scripts/check.sh`
    passed on that exact commit (it used to check CI),
    and refuses any push that does not move `master` forward. Enable it once per clone:
    `git config core.hooksPath .githooks`.
  - **Promote only by fast-forward**, as "Hard rule: every change goes through staging first" above describes.
- **Every push moves the board** ("Issues and the project board" below). It is part of the
  push, not a follow-up:
  - After a push to `staging` deploys, move every issue the pushed commits work on to
    **in review**, with a comment naming the commit. Say in the issue what production still
    needs, for example a missing variable.
  - After a push to `master` deploys, move every issue in **in review** whose work is now in
    `master` to **done** and close it, with a comment naming the commit. Check with
    `git log origin/master..origin/staging`: an issue whose commits are not listed there is
    on production.
  - The commands: `gh project item-list 3 --owner arelplane --limit 300 --format json`
    lists the items and their `status` (without `--limit`, it lists only 30);
    `gh project item-edit --id <item> --project-id <project>
    --field-id <Status field> --single-select-option-id <option>` moves one;
    `gh project field-list 3 --owner arelplane` gives the ids. The function `board_move` in
    `docs/process/lifecycle.md`, "Work a column", does these steps for one issue.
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
  `SMOKE_TENANT_URL=https://staging.harbormaster.boats/provincetown SMOKE_APEX_URL=https://staging.harbormaster.boats pnpm --filter @harbor/e2e smoke`
  (the sign-in checks need `SMOKE_APEX_URL`, because sign-in is at the root),
  or from the Actions tab (Smoke tests → Run workflow). When you add a main page, add it to
  `e2e/tests/`.
- **Small, issue-linked changes.** Every PR says `Fixes #N` or `Refs #N` (else the label
  `no-issue`), and changes at most about 1,000 lines not counting generated code, lockfiles
  and docs (else the label `large-change`, with the reason). A promotion PR (staging → master)
  is exempt from both. Fill in the template: what changes for the person, the issue, the
  tests, the checklist.
- **Dependabot** opens grouped minor/patch PRs into **staging** each Monday, and security
  updates at once. Each one goes through CI and staging like any other change.
