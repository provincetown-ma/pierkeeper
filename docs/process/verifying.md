# Verifying a build against its issue

An agent verifies each build against its issue. It runs in a session that did
not build the change, so the check is independent. Any AI can do it. The verification does
not replace the tests in CI. It does not replace Arel's approval before a release.

## When

Verify after the change reaches `origin/staging` and the issue is in **staging review**:

- **Deployed changes (application, API, schema, or assets):** verify on
  `https://staging.pierkeeper.com` after Railway deploys the commit, or on a PR review
  environment before the merge.
- **Documentation-only changes (`docs/`, `*.md`, `.github/`):** Railway does not deploy these
  commits (`watchPatterns` in `.railway/railway.ts` excludes them). Verify them directly at
  the merged GitHub commit on `origin/staging`.

## What you need

- The issue. A feature says what it does and how it does it. A bug report says what
  happened, what should have happened, and the steps to recreate it.
- The pull request checklist (`.github/pull_request_template.md`). Use it for manual pull
  request hygiene, because a manual workflow run of `.github/workflows/pr-hygiene.yml` has no
  pull request payload.
- The design folder, when the issue names one: the README and the pictures in `screens/`.
- The commit on `origin/staging`. The comment that moved the issue to **staging review** names it.
- For deployed changes only: a staging-only test account. Never sign in to production for a
  verification.

## Steps

### Deployed changes (on staging)

1. Read the issue. When it names a design, read the design README and open every picture
   in `screens/`.
2. List the checks. For a feature, make one check for each thing that the issue says the
   feature does. For a bug report, the check is its steps: the correct result must occur.
3. Open each page that the issue names on staging, for example
   `https://staging.pierkeeper.com/provincetown/console/vessels/<id>`.
4. Do each check. When a page changed, check it at 1440 px and at 390 px.
5. Take a screenshot of each page at each width.
6. Read the browser console. Record each error.
7. When the change affects core routes, auth, or release readiness, run the smoke tests by hand
   (`docs/process/git-and-release.md`, "Automated checks").
8. Write the result for each check: **Pass** or **Fail**, and what you saw.
9. Post one comment on the issue, in the form below.
10. When all checks pass, move the issue to **ready to promote**. When one or more fail, move
    the issue back to **in progress**.

### Documentation-only changes (at the GitHub commit)

1. Read the issue and open the merged commit on GitHub (or inspect it locally on
   `origin/staging`).
2. Confirm the pull request links its issue and changes only documentation or supporting files
   (no application code).
3. Check each item in the issue against the exact commit diff.
4. Check that every changed link resolves to a current procedure, active file, or historical
   Git evidence.
5. Do not open staging or run smoke tests when no application code changed.
6. Post one comment on the issue, in the form below (naming the GitHub commit), and move the
   issue to **ready to promote** or back to **in progress**.

## Rules

- Read only. Create nothing on staging unless a check needs it. Put "(test)" in the
  name of each test record, and list each one in the comment.
- Never post a screenshot that shows a real person's data. Staging can hold data from the
  LynxLog import.
- Describe each failure so that the builder can fix it from the words alone: the page, the width,
  what the issue or the design says (name the picture), and what you saw.
- Check only what the issue says. Report other problems in a new issue.
- When the issue or the design looks wrong and the build looks right, say so. Pete decides
  ([lifecycle.md](lifecycle.md), "When a check fails").
- Do not commit screenshots to the repository. When you can reach the shared drive, save
  them in `designs/<feature>/verification/<date>/` and give the folder in the comment.

## The comment

```markdown
## Verification (staging or GitHub commit)

Commit: `<sha>` · Date: <date> · Checked by: <the agent and the person who ran it>
Scope: staging (`https://staging.pierkeeper.com`) or documentation at GitHub commit
Design: `docs/designs/<feature>/`, or none

| Check | Result | What I saw |
|---|---|---|
| The admin adds a vessel photo | Pass | |
| The facts come first on a phone | Fail | At 390 px the Logbook is above the facts. `screens/main-phone.png` shows the facts first. |

Console errors: none (or "not applicable — docs only").
Test records: none.
Screenshots: <the folder, or "not saved" / "not applicable — docs only">

Result: ready to promote
```

The last line is "ready to promote" or "back to in progress".
