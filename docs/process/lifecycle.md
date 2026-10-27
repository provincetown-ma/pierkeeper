# How work moves

Work goes from a design to production in six steps. Each step has one owner, and each
step moves the issue on the board ("HMDB Kanban").

**The agent that builds a change does not verify it.** Codex plans and builds. Claude
writes the acceptance criteria and verifies the build. A person can do any step when the
agent is not available.

| Step | Who | What they do | The issue after the step |
|---|---|---|---|
| 1. Design | Claude, with Pete | Makes the design in Claude Design. Copies it to `docs/designs/<feature>/`, with a picture of each screen ([design-handoff.md](design-handoff.md)). | No issue yet |
| 2. Issue | Codex, or the person who files it | Files the issue from the template "Build from a design". Checks the code on `staging`. Writes "What exists today", "Plan" and "Read first". | **Backlog**, with a priority label and an area label |
| 3. Acceptance criteria | Claude | Reads the issue and the design. Writes "Acceptance criteria", "Out of scope" and "Test data on staging". Checks the scope against the design ([issues.md](issues.md)). | **Ready** |
| 4. Build | Codex | Takes the top issue in Ready. Opens every picture in the design's `screens/` folder before it plans. Writes a test for each criterion that a test can check. Pushes to `staging`. | **In progress**, then **Staging** |
| 5. Verify | Claude | Checks each criterion on staging. Posts one comment with the result ([verifying.md](verifying.md)). | **Staging** with the `verified` label, or back to **In progress** |
| 6. Release | Pete approves, Arel promotes | The promotion pull request and the fast-forward ([git-and-release.md](git-and-release.md)). | **Done** |

## Rules

- Build only from **Ready**. An issue moves to Ready only when it has acceptance criteria.
- Each agent edits only its own sections of the issue body ([issues.md](issues.md)).
- The issue names the design at one commit. A later change to the design does not change
  the issue. Claude must update the commit and the criteria in the issue first.
- Until the issue is Done, its acceptance criteria are the specification. After it is Done,
  the code is the source of truth for that page.
- A small change has no design, for example a bug fix or a change to words. It skips steps 1
  and 3: the person or agent that files it writes the criteria and moves it to Ready. Its
  verification is the tests, plus a check on staging when a page changes.
- A promotion lists each issue that it moves to Done. Each issue has the `verified` label,
  or the promotion says why not.

## When a check fails

1. Claude posts the failed criteria by number, with what it saw.
2. Claude moves the issue back to **In progress**.
3. Codex fixes the build and pushes. Claude verifies again.

Sometimes the design is wrong, not the build: it cannot be built, or the build is better.
Then Pete decides. Claude changes the criteria, and the design when necessary, and says
what changed in a comment on the issue. Do not accept a difference without a decision.

## Prompts that start each step

Use these prompts as they are, or change the names in them.

- **Step 2, Codex:** "File an issue for the design in `docs/designs/<feature>/`. Use the
  template 'Build from a design' and follow `docs/process/issues.md`."
- **Step 3, Claude:** "Add the acceptance criteria to issue #N. Follow
  `docs/process/issues.md`."
- **Step 4, Codex:** "Build issue #N. Before you plan, open every picture in
  @docs/designs/<feature>/screens/." Codex does not always open a picture from a path by
  itself, so name the pictures in the prompt with `@`.
- **Step 5, Claude:** "Verify issue #N on staging. Follow `docs/process/verifying.md`."
