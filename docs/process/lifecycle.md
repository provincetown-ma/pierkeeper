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
