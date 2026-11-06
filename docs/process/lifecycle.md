# How work moves

Work goes from an idea to production in seven steps. Each step has one owner. The issue
moves through the six columns of the board "HMDB Kanban".

Each developer uses the AI they like. A step names a role, never a tool. One rule:
**the session that builds a change does not verify it.** The same agent can plan an issue,
write its acceptance criteria and build it. A different session checks the build on staging.
A person can do any step when an agent is not available.

| Step | Who | What they do | The column after the step |
|---|---|---|---|
| 1. Idea | Anyone, usually Pete | Files an issue that says what the person using it needs. | **backlog** |
| 2. Context | A person, or an agent for a design | Adds the goal, the users and the limits. For a page, makes the design in Claude Design and copies it to `docs/designs/<feature>/`, with a picture of each screen ([design-handoff.md](design-handoff.md)). | **refinement** |
| 3. Plan | An agent | Opens every picture in the design's `screens/` folder. Checks the issue against the code on `staging`. Writes "What exists today", "Plan" (the development tasks) and "Read first" ([issues.md](issues.md)). | **refinement** |
| 4. Acceptance criteria | An agent | Reads the issue, the plan and the design. Writes "Acceptance criteria", "Out of scope" and "Test data on staging". Checks the scope against the design. | **ready** |
| 5. Build | An agent | Takes the top issue in **ready**. Writes a test for each criterion that a test can check. Pushes to `staging`. | **in progress**, then **in review** when it deploys to staging |
| 6. Verify | An agent that did not build it | Checks each criterion on staging. Posts one comment with the result ([verifying.md](verifying.md)). | **in review** with the `verified` label, or back to **in progress** |
| 7. Release | Pete approves, Arel promotes | The promotion pull request and the fast-forward ([git-and-release.md](git-and-release.md)). | **done** |

## Rules

- Build only from **ready**. An issue moves to **ready** only when it has a plan and
  acceptance criteria.
- Keep at most 3 issues in **in progress**. The board shows this limit.
- Each agent edits only its own sections of the issue body ([issues.md](issues.md)).
- The issue names the design at one commit. A later change to the design does not change
  the issue. The agent that owns the criteria updates the commit and the criteria in the
  issue first.
- Until the issue is in **done**, its acceptance criteria are the specification. After
  that, the code is the source of truth for that page.
- A small change has no design, for example a bug fix or a change to words. The person or
  agent that files it can write the plan and the criteria and move it to **ready**. Its
  verification is the tests, plus a check on staging when a page changes.
- A promotion lists each issue that it moves to **done**. Each issue has the `verified`
  label, or the promotion says why not.

## Work a column

A prompt can name a column of the board instead of one issue. For example: "Plan the issues
in refinement", or "Verify the issues in in review". Then the agent works through the issues in
that column, one at a time.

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
| **backlog** | A person | The person adds the context: the goal, the users and the limits. For a page, the person asks an agent for a design (step 2). Then the person moves the issue to **refinement**. An agent takes no issue from **backlog** by itself. When a person asks an agent to triage **backlog**, the agent checks each issue against the code on `staging` ("Triage as you go" in [issues.md](issues.md)). It sets the labels and says in a comment what context is missing. | **refinement**, when a person moves it. An issue that is already built goes to **in review** or **done** ([issues.md](issues.md)). |
| **refinement**, without a plan | An agent | Step 3. When the issue names a design, open every picture in its `screens/` folder. When you cannot open a picture, do not plan the issue. Check the issue against the code on `staging`. Write "What exists today", "Plan" and "Read first". | It stays in **refinement** for step 4. It goes back to **backlog** when the context is not sufficient for a plan. |
| **refinement**, with a plan | An agent | Step 4. Write "Acceptance criteria", "Out of scope" and "Test data on staging". Compare the scope with the design. When the plan does not match the design, say so in a comment and leave the issue in **refinement**. | **ready** |
| **ready** | An agent | Step 5. First, fix each issue that a verification sent back to **in progress**. Then take the top issue in **ready**, but only when **in progress** has fewer than 3 issues. Do one issue at a time. Make sure that the issue has acceptance criteria. Move it to **in progress** before you start. Write a test for each criterion that a test can check. Push to `staging`. | **in progress**. It goes back to **refinement** when it has no acceptance criteria. |
| **in progress** | The session that started the issue | Finish the work. Do not take an issue that a different session works on. You can take an issue when its last comment is a verification that sent it back. Then fix the failed criteria by their numbers. When the push deploys to staging, move the issue with a comment that names the commit. Remove its priority label. | **in review** |
| **in review**, without `verified` | An agent that did not build it | Step 6. Verify each criterion on staging ([verifying.md](verifying.md)). When the issue has no acceptance criteria, do not verify it. Tell the person. | It stays in **in review** with the label `verified`. It goes back to **in progress** when a criterion fails. |
| **in review**, with `verified` | Pete approves, Arel promotes | Step 7 ([git-and-release.md](git-and-release.md)). An agent does not promote without the approval of Pete. After the push to `master` deploys, move each issue whose commits are on `master`. | **done** |
| **done** | Nobody | Nothing. The board closes the issue. Work that you find later is a new issue in **backlog**. | None |

An issue "has a plan" when its "Plan" section has text, not only the help comment of the
template. The same test applies to "Acceptance criteria".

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
example `board_move 56 "in progress"`: It works in bash and zsh (zsh reserves the name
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

1. The verifying agent posts the failed criteria by number, with what it saw.
2. It moves the issue back to **in progress**.
3. The building session fixes the build and pushes. The verifying agent checks again.

Sometimes the design is wrong, not the build: it cannot be built, or the build is better.
Then Pete decides. The agent that owns the criteria changes them, and the design when
necessary, and says what changed in a comment on the issue. Do not accept a difference
without a decision.

## Prompts that start each step

Use these prompts as they are, or change the names in them. They work with any agent.

- **Step 3:** "Plan issue #N. First open every picture in
  @docs/designs/<feature>/screens/. Then follow `docs/process/issues.md`." Some agents do
  not open a picture from a path by themselves, so name the pictures in the prompt with `@`.
- **Step 4:** "Add the acceptance criteria to issue #N. Follow `docs/process/issues.md`."
- **Step 5:** "Build issue #N. Before you start, open every picture in
  @docs/designs/<feature>/screens/."
- **Step 6, in a session that did not build it:** "Verify issue #N on staging. Follow
  `docs/process/verifying.md`."

## Prompts that name a column

Each prompt makes the agent work through all the issues in one column ("Work a column"
above).

- **backlog (only when a person asks):** "Triage the issues in backlog. Follow
  `docs/process/lifecycle.md`, "Work a column"."
- **refinement, step 3:** "Plan the issues in refinement. Follow `docs/process/lifecycle.md`,
  "Work a column"."
- **refinement, step 4:** "Add the acceptance criteria to the issues in refinement. Follow
  `docs/process/lifecycle.md`, "Work a column"."
- **ready:** "Build the top issue in ready. Follow `docs/process/lifecycle.md`,
  "Work a column"."
- **in review, in a session that built none of them:** "Verify the issues in in review.
  Follow `docs/process/lifecycle.md`, "Work a column"."
- **done, after a promotion:** "Move the promoted issues from in review to done.
  Follow `docs/process/lifecycle.md`, "Work a column"."

The short prompt "Work refinement" (or the name of a different column) also works. The agent
then does the steps of that column from the table.
