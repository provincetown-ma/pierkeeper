# How work moves

Work goes from an idea to production in seven steps. Each step has one owner. The issue
moves through the six columns of the board "HMDB Kanban".

**The agent that builds a change does not verify it.** Codex plans and builds. Claude
writes the acceptance criteria and verifies the build. A person can do any step when the
agent is not available.

| Step | Who | What they do | The column after the step |
|---|---|---|---|
| 1. Idea | Anyone, usually Pete | Files an issue that says what the person using it needs. | **dugout** |
| 2. Context | A person, or Claude for a design | Adds the goal, the users and the limits. For a page, makes the design in Claude Design and copies it to `docs/designs/<feature>/`, with a picture of each screen ([design-handoff.md](design-handoff.md)). | **on deck** |
| 3. Plan | Codex | Opens every picture in the design's `screens/` folder. Checks the issue against the code on `staging`. Writes "What exists today", "Plan" (the development tasks) and "Read first" ([issues.md](issues.md)). | **on deck** |
| 4. Acceptance criteria | Claude | Reads the issue, the plan and the design. Writes "Acceptance criteria", "Out of scope" and "Test data on staging". Checks the scope against the design. | **at bat** |
| 5. Build | Codex | Takes the top issue in **at bat**. Writes a test for each criterion that a test can check. Pushes to `staging`. | **swinging at the pitch**, then **on base** when it deploys to staging |
| 6. Verify | Claude | Checks each criterion on staging. Posts one comment with the result ([verifying.md](verifying.md)). | **on base** with the `verified` label, or back to **swinging at the pitch** |
| 7. Release | Pete approves, Arel promotes | The promotion pull request and the fast-forward ([git-and-release.md](git-and-release.md)). | **home run** |

## Rules

- Build only from **at bat**. An issue moves to **at bat** only when it has a plan and
  acceptance criteria.
- Keep at most 3 issues in **swinging at the pitch**. The board shows this limit.
- Each agent edits only its own sections of the issue body ([issues.md](issues.md)).
- The issue names the design at one commit. A later change to the design does not change
  the issue. Claude must update the commit and the criteria in the issue first.
- Until the issue is in **home run**, its acceptance criteria are the specification. After
  that, the code is the source of truth for that page.
- A small change has no design, for example a bug fix or a change to words. The person or
  agent that files it can write the plan and the criteria and move it to **at bat**. Its
  verification is the tests, plus a check on staging when a page changes.
- A promotion lists each issue that it moves to **home run**. Each issue has the `verified`
  label, or the promotion says why not.

## Work a column

A prompt can name a column of the board instead of one issue. For example: "Plan the issues
in on deck", or "Verify the issues in on base". Then the agent works through the issues in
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

Some columns have steps for two agents, for example **on deck**. Then each agent does only
its own step and leaves the other issues for the other agent. When a person asks an agent
for the step of the other agent, the agent can do it. But an agent never verifies a build
that it made.

| Column | Who works it | What to do with each issue | The next column |
|---|---|---|---|
| **dugout** | A person | The person adds the context: the goal, the users and the limits. For a page, the person asks Claude for a design (step 2). Then the person moves the issue to **on deck**. An agent takes no issue from **dugout** by itself. When a person asks an agent to triage **dugout**, the agent checks each issue against the code on `staging` ("Triage as you go" in [issues.md](issues.md)). It sets the labels and says in a comment what context is missing. | **on deck**, when a person moves it. An issue that is already built goes to **on base** or **home run** ([issues.md](issues.md)). |
| **on deck**, without a plan | Codex | Step 3. When the issue names a design, open every picture in its `screens/` folder. When you cannot open a picture, do not plan the issue. Check the issue against the code on `staging`. Write "What exists today", "Plan" and "Read first". | It stays in **on deck** for Claude. It goes back to **dugout** when the context is not sufficient for a plan. |
| **on deck**, with a plan | Claude | Step 4. Write "Acceptance criteria", "Out of scope" and "Test data on staging". Compare the scope with the design. When the plan does not match the design, say so in a comment and leave the issue for Codex. | **at bat** |
| **at bat** | Codex | Step 5. First, fix each issue that a verification sent back to **swinging at the pitch**. Then take the top issue in **at bat**, but only when **swinging at the pitch** has fewer than 3 issues. Do one issue at a time. Make sure that the issue has acceptance criteria. Move it to **swinging at the pitch** before you start. Write a test for each criterion that a test can check. Push to `staging`. | **swinging at the pitch**. It goes back to **on deck** when it has no acceptance criteria. |
| **swinging at the pitch** | Codex: the session that started the issue | Finish the work. Do not take an issue that a different session works on. You can take an issue when its last comment is a verification that sent it back. Then fix the failed criteria by their numbers. When the push deploys to staging, move the issue with a comment that names the commit. Remove its priority label. | **on base** |
| **on base**, without `verified` | Claude | Step 6. Verify each criterion on staging ([verifying.md](verifying.md)). When the issue has no acceptance criteria, do not verify it. Tell the person. | It stays in **on base** with the label `verified`. It goes back to **swinging at the pitch** when a criterion fails. |
| **on base**, with `verified` | Pete approves, Arel promotes | Step 7 ([git-and-release.md](git-and-release.md)). An agent does not promote without the approval of Pete. After the push to `master` deploys, move each issue whose commits are on `master`. | **home run** |
| **home run** | Nobody | Nothing. The board closes the issue. Work that you find later is a new issue in **dugout**. | None |

An issue "has a plan" when its "Plan" section has text, not only the help comment of the
template. The same test applies to "Acceptance criteria".

### The commands

List the issues in one column, top first. Write the name of the column exactly, in lower
case. Change `on deck` to the column that you work:

```sh
gh project item-list 3 --owner arelplane --limit 300 --format json --jq '
  .items | map(select(.status == "on deck" and .content.type == "Issue")
    | {n: .content.number, t: .content.title,
       p: ((.labels // []) | map(select(test("^P[123]$"))) | first // "none")})
  | sort_by(.p, .n)[] | "\(.p) #\(.n) \(.t)"'
```

Always give `--limit`. Without it, the command lists only 30 items, and the board has more.

Read one issue: `gh issue view <n> --json body,labels,comments`.

Move one issue to a column. Define the function once in the shell, then use it, for
example `board_move 56 "swinging at the pitch"`:

```sh
board_move() {
  project=$(gh project view 3 --owner arelplane --format json --jq .id)
  status=$(gh project field-list 3 --owner arelplane --format json \
    --jq '.fields[] | select(.name == "Status")')
  field=$(printf '%s' "$status" | jq -r .id)
  option=$(printf '%s' "$status" | jq -r --arg c "$2" '.options[] | select(.name == $c) | .id')
  item=$(gh project item-list 3 --owner arelplane --limit 300 --format json \
    --jq ".items[] | select(.content.number == $1) | .id")
  gh project item-edit --id "$item" --project-id "$project" \
    --field-id "$field" --single-select-option-id "$option"
}
```

## When a check fails

1. Claude posts the failed criteria by number, with what it saw.
2. Claude moves the issue back to **swinging at the pitch**.
3. Codex fixes the build and pushes. Claude verifies again.

Sometimes the design is wrong, not the build: it cannot be built, or the build is better.
Then Pete decides. Claude changes the criteria, and the design when necessary, and says
what changed in a comment on the issue. Do not accept a difference without a decision.

## Prompts that start each step

Use these prompts as they are, or change the names in them.

- **Step 3, Codex:** "Plan issue #N. First open every picture in
  @docs/designs/<feature>/screens/. Then follow `docs/process/issues.md`." Codex does not
  always open a picture from a path by itself, so name the pictures in the prompt with `@`.
- **Step 4, Claude:** "Add the acceptance criteria to issue #N. Follow
  `docs/process/issues.md`."
- **Step 5, Codex:** "Build issue #N. Before you start, open every picture in
  @docs/designs/<feature>/screens/."
- **Step 6, Claude:** "Verify issue #N on staging. Follow `docs/process/verifying.md`."

## Prompts that name a column

Each prompt makes the agent work through all the issues in one column ("Work a column"
above).

- **dugout, any agent (only when a person asks):** "Triage the issues in dugout. Follow
  `docs/process/lifecycle.md`, "Work a column"."
- **on deck, Codex:** "Plan the issues in on deck. Follow `docs/process/lifecycle.md`,
  "Work a column"."
- **on deck, Claude:** "Add the acceptance criteria to the issues in on deck. Follow
  `docs/process/lifecycle.md`, "Work a column"."
- **at bat, Codex:** "Build the top issue in at bat. Follow `docs/process/lifecycle.md`,
  "Work a column"."
- **on base, Claude:** "Verify the issues in on base. Follow `docs/process/lifecycle.md`,
  "Work a column"."
- **home run, after a promotion:** "Move the promoted issues from on base to home run.
  Follow `docs/process/lifecycle.md`, "Work a column"."

The short prompt "Work on deck" (or the name of a different column) also works. Each agent
then does only its own step from the table.
