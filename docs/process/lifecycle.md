# How work moves

Work goes from an idea to production in six steps. Each step has one owner. The issue
moves through the six columns of the board "HMDB Kanban".

Each developer uses the AI they like. A step names a role, never a tool. One rule:
**the session that builds a change does not verify it.** The same agent can refine an issue
and build it. A different session checks the build on staging.
A person can do any step when an agent is not available.

| Step | Who | What they do | The column after the step |
|---|---|---|---|
| 1. Idea | Anyone, usually Pete | Files an issue in the short form: a feature or a bug report ([issues.md](issues.md)). | **backlog** |
| 2. Context | A person, or an agent for a design | Adds what is missing, so that the issue is clear. For a page, makes the design in Claude Design and copies it to `docs/designs/<feature>/`, with a picture of each screen ([design-handoff.md](design-handoff.md)). | **refinement** |
| 3. Refine | An agent | Checks the issue against the code on `staging`. Writes the body in the short form. Breaks a large issue into smaller issues ([issues.md](issues.md)). | **ready** |
| 4. Build | An agent | Takes the top issue in **ready**. Makes its plan in its own session, not in the issue. Writes tests for what the issue describes. Pushes to `staging`. | **in progress**, then **in review** when it deploys to staging |
| 5. Verify | An agent that did not build it | Checks on staging that the build does what the issue says. Posts one comment with the result ([verifying.md](verifying.md)). | **in review** with the `verified` label, or back to **in progress** |
| 6. Release | Arel approves and promotes | The promotion pull request and the fast-forward ([git-and-release.md](git-and-release.md)). | **done** |

## Rules

- Build only from **ready**. An issue moves to **ready** only when it is clear, has the
  short form and is small enough for one block of work.
- Keep at most 3 issues in **in progress**. The board shows this limit.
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
| **ready** | An agent | Step 4. First, fix each issue that a verification sent back to **in progress**. Then take the top issue in **ready**, but only when **in progress** has fewer than 3 issues. Do one issue at a time. Move it to **in progress** before you start. Write tests for what the issue describes. Push to `staging`. | **in progress**. It goes back to **refinement** when it is not clear or is larger than one block of work. |
| **in progress** | The session that started the issue | Finish the work. Do not take an issue that a different session works on. You can take an issue when its last comment is a verification that sent it back. Then fix the failed checks. When the push deploys to staging, move the issue with a comment that names the commit. Remove its priority label. | **in review** |
| **in review**, without `verified` | An agent that did not build it | Step 5. Verify on staging that the build does what the issue says ([verifying.md](verifying.md)). | It stays in **in review** with the label `verified`. It goes back to **in progress** when a check fails. |
| **in review**, with `verified` | Arel approves and promotes | Step 6 ([git-and-release.md](git-and-release.md)). An agent does not promote without Arel's approval. Pete's work needs Arel's approval; Arel's own work needs no other approval. After the push to `master` deploys, move each issue whose commits are on `master`. | **done** |
| **done** | Nobody | Nothing. The board closes the issue. Work that you find later is a new issue in **backlog**. | None |

### The commands

List the issues in one column, top first. Write the name of the column exactly, in lower
case. Change `refinement` to the column that you work:

```sh
gh project item-list 3 --owner arelplane --limit 300 --format json --jq '
  .items | map(select(.status == "refinement" and .content.type == "Issue")
    | {n: .content.number, t: .content.title,
       p: ((.labels // []) | map(select(test("^P[123]$"))) | first // "none")})
  | sort_by(.p, .n)[] | "\(.p) #\(.n) \(.t)"'
```

Always give `--limit`. Without it, the command lists only 30 items, and the board has more.

Read one issue: `gh issue view <n> --json body,labels,comments`.

Move one issue to a column. Define the function once in the shell, then use it, for
example `board_move 56 "in progress"`. It works in bash and zsh (zsh reserves the name
`status`, so the function does not use it).

```sh
board_move() {
  project=$(gh project view 3 --owner arelplane --format json --jq .id)
  sfield=$(gh project field-list 3 --owner arelplane --format json \
    --jq '.fields[] | select(.name == "Status")')
  field=$(printf '%s' "$sfield" | jq -r .id)
  option=$(printf '%s' "$sfield" | jq -r --arg c "$2" '.options[] | select(.name == $c) | .id')
  item=$(gh project item-list 3 --owner arelplane --limit 300 --format json \
    --jq ".items[] | select(.content.number == $1) | .id")
  gh project item-edit --id "$item" --project-id "$project" \
    --field-id "$field" --single-select-option-id "$option"
}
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
