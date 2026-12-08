# How work moves

Work goes from an idea to production in six steps. Each step has one owner. The tracker is
the board for all work and takes in ideas and feedback. GitHub Issues hold the full text of
the work, and people and agents build and merge on GitHub. Move work by its column in the
tracker, or by the `status: <column>` label on GitHub; both stay the same. Do not use
"HMDB Kanban".

Each developer uses the AI they like. A step names a role, never a tool. One rule:
**the session that builds a change does not verify it.** The same agent can refine an issue
and build it. A different session checks the build on staging.
A person can do any step when an agent is not available.

| Step | Who | What they do | The column after the step |
|---|---|---|---|
| 1. Idea | Anyone, usually Pete | Files an idea or feedback in the tracker (or with the Feedback button), or files a GitHub issue in the short form ([issues.md](issues.md)). | **backlog** |
| 2. Context | A person, or an agent for a design | Adds what is missing, so that the issue is clear. For a page, makes the design in Claude Design and copies it to `docs/designs/<feature>/`, with a picture of each screen ([design-handoff.md](design-handoff.md)). | **refinement** |
| 3. Refine | An agent | Checks the issue against the code on `staging`. Writes the body in the short form. Breaks a large issue into smaller issues ([issues.md](issues.md)). | **ready** |
| 4. Build | An agent | Takes the top issue in **ready**. Makes its plan in its own session, not in the issue. Writes tests for what the issue describes. Pushes to `staging`. | **in progress**, then **in review** when it deploys to staging |
| 5. Verify | An agent that did not build it | Checks on staging that the build does what the issue says. Posts one comment with the result ([verifying.md](verifying.md)). | **in review** with the `verified` label, or back to **in progress** |
| 6. Release | Arel approves and promotes | The promotion pull request and the fast-forward ([git-and-release.md](git-and-release.md)). | **done** |

## Rules

- Build only from **ready**. An issue moves to **ready** only when it is clear, has the
  short form and is small enough for one block of work.
- Check for active work on an issue before you start. Finish or hand off your active issue before taking another from the queue.
- When the user names a ready issue, take that issue. Keep each issue's status current.
- An issue holds only what [issues.md](issues.md) allows. A plan stays in the session that
  builds. It does not go in the issue.
- Until the issue is in **done**, the issue is the specification. After that, the code is
  the source of truth for that page.
- A small change has no design, for example a bug fix or a change to words. The person or
  agent that files it in the short form can move it to **ready**. Its verification is the
  tests, plus a check on staging when a page changes.
- A promotion lists each issue that it moves to **done**. Each issue has the `verified`
  label, or the promotion says why not.

## Work a column

A prompt can name a column of the board instead of one issue. For example: "Refine the
issues in refinement", or "Verify the issues in in review". Then the agent works through the
issues in that column, one at a time.

1. List the issues in the column with the command in "The commands" below.
2. Take the issues in priority order: `P1`, then `P2`, then `P3`, then no priority label.
   Inside one priority, take the lowest issue number first.
3. Read the body of each issue and its comments before you start it.
4. Do your step from the table below. Then move the issue to the column that the table
   names.
5. When an issue is not ready for your step, do not do the step. Say in one comment on the
   issue what is missing. Move it only when the table says so.
6. At the end, tell the person what you did: each issue, your step, and its column now.

"The top of a column" is the first issue in this order. Do not use the order on the screen.
A view of the board can sort by a different field, for example by the date of the last
change.

A prompt usually names one step. Do only that step and leave the other issues alone. When
a person asks for more than one step, do them in order. But a session never verifies a
build that it made.

| Column | Who works it | What to do with each issue | The next column |
|---|---|---|---|
| **backlog** | A person | The person adds what is missing, so that the issue is clear. For a page, the person asks an agent for a design (step 2). Then the person moves the issue to **refinement**. An agent takes no issue from **backlog** by itself. When a person asks an agent to triage **backlog**, the agent checks each issue against the code on `staging` ("Triage as you go" in [issues.md](issues.md)). It sets the labels and says in a comment what is missing. | **refinement**, when a person moves it. An issue that is already built goes to **in review** or **done** ([issues.md](issues.md)). |
| **refinement** | An agent | Step 3. When the issue names a design, open every picture in its `screens/` folder. Check the issue against the code on `staging`. Write the body in the short form. Break a large issue into smaller issues, and put each new issue on the board. | **ready**. It goes back to **backlog**, with one comment, when the issue does not say clearly what to build. |
| **ready** | An agent | Step 4. For queue work, finish fixes that verification sent back to you, then take the top issue in **ready**. Check that nobody else is working on it. Move it to **in progress** when you start. Write tests and follow the [Git workflow](git-and-release.md). | **in progress**. Send it back to **refinement** if it needs more detail or covers more than one block of work. |
| **in progress** | The session that started the issue | Finish the work. Do not take an issue that a different session works on. You can take an issue when its last comment is a verification that sent it back. Then fix the failed checks. When the push deploys to staging, move the issue with a comment that names the commit. Remove its priority label. | **in review** |
| **in review**, without `verified` | An agent that did not build it | Step 5. Verify on staging that the build does what the issue says ([verifying.md](verifying.md)). | It stays in **in review** with the label `verified`. It goes back to **in progress** when a check fails. |
| **in review**, with `verified` | Arel approves and promotes | Step 6 ([git-and-release.md](git-and-release.md)). An agent does not promote without Arel's approval. Pete's work needs Arel's approval; Arel's own work needs no other approval. After the push to `master` deploys, move each issue whose commits are on `master`. | **done** |
| **done** | Nobody | Close the issue on GitHub (or let `Fixes #N` close it on `master`). Work that you find later is a new item in **backlog**. | None |

### The commands

#### GitHub issues

Columns are `status: <column>` labels on GitHub and columns in the tracker. Moving work in
either place keeps both the same.

List the issues in one column, top first. Write the column name in lower case. Change
`refinement` to the column that you work:

```sh
gh issue list --repo arelplane/harbormaster --state open --label "status: refinement" --limit 300 --json number,title,labels --jq '
  map({n: .number, t: .title,
       p: ((.labels // []) | map(.name | select(test("^P[123]$"))) | first // "none")})
  | sort_by(.p, .n)[] | "\(.p) #\(.n) \(.t)"'
```

Always give `--limit`. Without it, `gh` lists only 30 items.

Read one issue: `gh issue view <n> --repo arelplane/harbormaster --json body,labels,comments`.

Move one issue to a column. Define the function once in the shell, then run it, for example
`board_move 56 "in progress"`. It replaces any existing `status: ` label.

```sh
board_move() {
  cur=$(gh issue view "$1" --repo arelplane/harbormaster --json labels \
    --jq '[.labels[].name | select(startswith("status: "))] | join(",")')
  if [ -n "$cur" ]; then
    gh issue edit "$1" --repo arelplane/harbormaster --remove-label "$cur" --add-label "status: $2"
  else
    gh issue edit "$1" --repo arelplane/harbormaster --add-label "status: $2"
  fi
}
```

#### Tracker ideas and feedback (agent API)

Create one key for each person and each tool, in each instance (`staging.pierkeeper.com` and
`pierkeeper.com`), on `/admin/tracker/api-keys`. Name each key like `"Pete, Claude Code"`.
Put the key in `TRACKER_API_KEY` and set `TRACKER_BASE` (for example
`https://staging.pierkeeper.com`).

List open ideas and feedback (`source=other`; leave out `source=other` to include mirrored
GitHub issues):

```sh
curl -fsS -H "Authorization: Bearer $TRACKER_API_KEY" \
  "$TRACKER_BASE/api/v1/tracker/items?source=other"
```

Read one tracker item (with links, comments, and history):

```sh
curl -fsS -H "Authorization: Bearer $TRACKER_API_KEY" \
  "$TRACKER_BASE/api/v1/tracker/items/<number>"
```

Add a comment to a tracker item:

```sh
curl -fsS -X POST -H "Authorization: Bearer $TRACKER_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"body":"Your comment."}' \
  "$TRACKER_BASE/api/v1/tracker/items/<number>/comments"
```

## When a check fails

1. The verifying agent posts each failed check, with what it saw.
2. It moves the issue back to **in progress**.
3. The building session fixes the build and pushes. The verifying agent checks again.

Sometimes the issue or the design is wrong, not the build: it cannot be built, or the build
is better. Then Pete decides. Change the issue, and the design when necessary, and say what
changed in a comment on the issue. Do not accept a difference without a decision.

## Prompts that start each step

Use these prompts as they are, or change the names in them. They work with any agent.

- **Step 1:** "File an issue for <the idea>. Follow `docs/process/issues.md`."
- **Step 3:** "Refine issue #N. Follow `docs/process/issues.md`."
- **Step 4:** "Build issue #N. Before you start, open every picture in
  @docs/designs/<feature>/screens/." Some agents do not open a picture from a path by
  themselves, so name the pictures in the prompt with `@`.
- **Step 5, in a session that did not build it:** "Verify issue #N on staging. Follow
  `docs/process/verifying.md`."

## Prompts that name a column

Each prompt makes the agent work through all the issues in one column ("Work a column"
above).

- **backlog (only when a person asks):** "Triage the issues in backlog. Follow
  `docs/process/lifecycle.md`, "Work a column"."
- **refinement:** "Refine the issues in refinement. Follow `docs/process/lifecycle.md`,
  "Work a column"."
- **ready:** "Build the top issue in ready. Follow `docs/process/lifecycle.md`,
  "Work a column"."
- **in review, in a session that built none of them:** "Verify the issues in in review.
  Follow `docs/process/lifecycle.md`, "Work a column"."
- **done, after a promotion:** "Move the promoted issues from in review to done.
  Follow `docs/process/lifecycle.md`, "Work a column"."

The short prompt "Work refinement" (or the name of a different column) also works. The agent
then does the steps of that column from the table.
