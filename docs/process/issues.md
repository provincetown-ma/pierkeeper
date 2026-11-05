# Issues and acceptance criteria

How work moves from an idea to production is in [lifecycle.md](lifecycle.md). This file
says how to write an issue, how to write its acceptance criteria, and how the board works.

## The parts of an issue

An issue that builds a design uses the template "Build from a design"
(`.github/ISSUE_TEMPLATE/build-from-design.md`):
`gh issue create --template "Build from a design"`.

| Section | Who writes it | What it says |
|---|---|---|
| What changes for the person using it | The person who files it | One to three sentences in plain words. |
| Design | The person or agent that adds the context | The design folder and one commit: `docs/designs/<feature>/` at `<sha>`. The pictures in `screens/` that this issue builds. |
| What exists today | The agent that plans (step 3) | What the code on `staging` already does. Name the pages and the files. This is the triage in "The board" below. |
| Plan | The agent that plans (step 3) | The files to change and the steps. |
| Read first | The agent that plans (step 3) | The conventions and the `docs/architecture/` files for this area. |
| Acceptance criteria | The agent that writes the criteria (step 4) | Numbered checks (below). |
| Out of scope | The agent that writes the criteria (step 4) | What this issue does not build. Include "Not designed yet" from the design README. |
| Test data on staging | The agent that writes the criteria (step 4) | The records and the accounts that the checks need. Never real personal data. |

- Put every section in the issue body, not in a comment. The agent that builds reads the
  body.
- Edit only your own sections. Read the body first
  (`gh issue view <n> --json body --jq .body > body.md`), change your sections, then write
  it back (`gh issue edit <n> --body-file body.md`).
- The agent that writes the criteria also checks the scope. Compare the issue with the
  pictures in `screens/` and with "Not designed yet". Say in a comment what the plan leaves
  out or adds.

## Acceptance criteria

Each criterion is one check that a person or an agent can do on staging. The answer is
pass or fail.

A criterion names:

- the page, by its path (for example `/admin/vessels/<id>`);
- the width (1440 px or 390 px), when the look matters;
- the data or the state (for example "a vessel with no photo");
- the result that you can see;
- the design picture that it matches, when there is one.

A good criterion: "At 390 px on `/admin/vessels/<id>`, the facts come first and the Logbook
is below them. Matches `screens/main-phone.png`."

A criterion that cannot be checked: "The page looks like the design." "The page is
responsive."

- Write a criterion for each state that the design shows: empty, error, long text, no
  permission. When the design does not show a state, put it in "Out of scope", or ask Pete.
- Number the criteria. Do not renumber them after the build starts. Add a new criterion at
  the end. The verification comment uses the numbers.
- The builder writes a test for each criterion that a test can check (convention #17). The
  verification on staging checks the rest: the look, the widths and the words.

## Small changes

A bug fix or a change to words has no design. The person or agent that files it writes the
plan and the acceptance criteria in the same form, and can move it to **ready**.

## The `verified` label

The verifying agent adds `verified` when every criterion passes on staging
([verifying.md](verifying.md)).
A promotion lists each issue that it moves to **done**. Each issue has `verified`, or the
promotion says why not.

## The board

The text below moved from `AGENTS.md` on October 26, 2026. It has these changes: the column
names that the board uses since October 26, 2026; an issue moves to **ready** only with a
plan and acceptance criteria; issues in **ready** keep their priority label; and work starts
from the top of **ready**.

### Issues and the project board

The backlog lives in **GitHub Issues** (`arelplane/harbormaster`) on the project board
**"HMDB Kanban"** (https://github.com/orgs/arelplane/projects/3). It replaced the shared
feature note on 2026-10-24. A non-technical co-founder also works from this board, so write
issues in plain words (Simplified Technical English, below).

- **Columns** are the board's `Status` field:
  - **backlog**: an idea that needs a person to add context.
  - **refinement**: enough context that an agent can review it against the code and write the
    development tasks ("What exists today", "Plan").
  - **ready**: development tasks with acceptance criteria. Build only from here.
  - **in progress**: work in progress. The board allows at most 3.
  - **in review**: deployed to staging.
  - **done**: deployed to production.
  Who works each column, and how to work through all the issues in one column:
  [lifecycle.md](lifecycle.md), "Work a column".
  (There is no review column; staging is where work is reviewed.) An issue moves to
  **ready** only when it has a plan and acceptance criteria (see "Acceptance criteria"
  above). Put each new issue on the board and set its status. The board adds a new issue by
  itself, and it closes an issue that moves to **done** (and moves a closed issue to
  **done**).
- **The column says where the work is deployed. All contributors follow this rule:**
  - **in review** = deployed to the staging environment, NOT on production. The issue stays
    OPEN. Move it to **in review** as soon as the push to `staging` is deployed.
  - **done** = deployed to production (promoted to `master`). Only then close the issue.
  - Never put work that is only on staging in **done**. To check, compare the branches:
    `git log origin/master..origin/staging` lists the work that is not on production.
- **Priority is a label**, judged by what a town needs at launch:
  - `P1` **Needed to launch**: data safety, security and compliance, and the gaps a town
    hits in its first season (for example renewal notices, moving its existing records in).
  - `P2` **Soon after launch**: real work for the harbormaster that has a workaround today.
  - `P3` **Nice to have**.
  The board's own Priority field is an organization issue field and has no options, so do
  not use it. Every issue in **backlog**, **refinement** or **ready** has exactly one priority
  label; work in **in review** or **done** has none.
- **Area labels** say what part of the product an issue touches (one or more): `security`,
  `data`, `billing`, `permits`, `maps`, `messaging`, `vessels`, `inventory`, `accounts`,
  `mobile`. Add one to each new issue.
- **The backlog, refinement and ready columns are sorted by priority** (P1 at the top, then P2,
  then P3; inside a priority by issue number). Put a new issue in its place. Take work from
  the top of **ready**. A view of the board can sort by a different field, so an agent
  finds the top with the command in [lifecycle.md](lifecycle.md), "Work a column".
- **Triage as you go.** When you create or pick up an issue, check the request against the
  code on `staging` before you file or start it. Then:
  - Already built → say in the issue what does it (the page or the feature name). If it
    is on production, close it (**done**). If it is only on staging, keep it open in
    **in review**.
  - Partly built → keep it open, add the `partly built` label, and say what exists and
    what is left.
  - Not built → **backlog** (or **refinement** when it has enough context), with a priority label, an area label, and any useful fact (for
    example a privacy concern).
  Merge duplicates into one issue and quote every original wording in it.
- **Keep the board current with the work.** Move an issue to **in progress** when
  you start.
  Write **`Fixes #12`** in the commit message:
  `master` is the default branch, so GitHub closes the issue only when the commit reaches
  `master`, which moves it to **done** at the right time. When the work deploys to
  staging, move the issue to **in review** by hand. Say in the issue if a production step is still open
  (for example a missing variable).
