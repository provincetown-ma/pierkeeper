# Verifying a build against its design

An agent verifies each build that has acceptance criteria. It runs in a session that did
not build the change, so the check is independent. Any AI can do it. The verification does
not replace the tests in CI. It does not replace Pete's approval before a release.

## When

Verify after the build deploys to staging and the issue is in **in review**. When the build
has a pull request with a review environment, you can verify there before the merge.

The prompt can name the column: "Verify the issues in in review". Then verify each issue in
**in review** that does not have the label `verified`, top first
([lifecycle.md](lifecycle.md), "Work a column").

## What you need

- The issue: its acceptance criteria and its test data.
- The design folder at the commit that the issue names: the README and the pictures in
  `screens/`.
- The commit that staging runs. The comment that moved the issue to **in review** names it.
- A staging-only test account. Never sign in to production for a verification.

## Steps

1. Read the issue and the design README. Open every picture in `screens/`.
2. Open each page that a criterion names on staging, for example
   `https://provincetown.staging.harbormaster.boats/admin/vessels/<id>`.
3. Check each criterion at the width that it names. When it names no width, check 1440 px
   and 390 px.
4. Take a screenshot of each page at each width.
5. Read the browser console. Record each error.
6. Write the result for each criterion: **Pass** or **Fail**, and what you saw.
7. Post one comment on the issue, in the form below.
8. When all criteria pass, add the label `verified`. When one or more fail, move the issue
   back to **in progress**.

## Rules

- Read only. Create nothing on staging unless a criterion needs it. Put "(test)" in the
  name of each test record, and list each one in the comment.
- Never post a screenshot that shows a real person's data. Staging can hold data from the
  LynxLog import.
- Describe each failure so that the builder can fix it from the words alone: the page, the width,
  what the design shows (name the picture), and what you saw.
- Check only the criteria. Report other problems in a separate comment or a new issue.
- When the design looks wrong and the build looks right, say so. Pete decides
  ([lifecycle.md](lifecycle.md), "When a check fails").
- Do not commit screenshots to the repository. When you can reach the shared drive, save
  them in `designs/<feature>/verification/<date>/` and give the folder in the comment.

## The comment

```markdown
## Verification on staging

Commit: `<sha>` · Date: <date> · Checked by: <the agent and the person who ran it>
Design: `docs/designs/<feature>/` at `<sha>`

| # | Result | What I saw |
|---|---|---|
| 1 | Pass | |
| 2 | Fail | At 390 px the Logbook is above the facts. `screens/main-phone.png` shows the facts first. |

Console errors: none.
Test records: none.
Screenshots: <the folder, or "not saved">

Result: verified
```

The last line is "verified" or "back to in progress".
