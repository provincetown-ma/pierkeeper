# Issues

Board stages, column ownership, verification, and commands live in [lifecycle.md](lifecycle.md). This file explains how to write and size an issue.

## What an issue holds

An issue holds only what a person needs to understand the request. Write it in plain words (`AGENTS.md`, "How to write").

### A feature

Template "Feature" (`.github/ISSUE_TEMPLATE/feature.md`): `gh issue create --template "Feature"`.

| Section | What it says |
|---|---|
| What it does | What the feature does for the person who uses it. |
| How it does it | How the feature works for that person: the page, the steps, the rules, and the result. When a design or mockup exists, name its folder: `docs/designs/<feature>/`. |

### A bug report

Template "Bug report" (`.github/ISSUE_TEMPLATE/bug-report.md`): `gh issue create --template "Bug report"`.

| Section | What it says |
|---|---|
| What happened | What the person saw. Give the page and the exact words of an error. |
| What should have happened | The correct result. |
| Steps to recreate | Numbered steps that make the bug occur again. Name the page and the kind of account. |

### The Plan

At refinement, an agent with a person adds a **Plan** section: the ordered steps to build it, in plain words. It can name the main files. An issue moves to **ready to build** only when it has a Plan. The builder follows the Plan and updates it in the issue when it changes.

### What does not go in an issue

- No code. A Plan is added only at refinement.
- No history of the request and no text copied from `docs/`.
- No section that the template does not have.
- Never put real personal data in an issue.

Give the issue a short title that names the feature or the bug. Keep comments short and factual (the commit that deployed, the verification result, or a question for a person).

### One issue is one block of work

- Size an issue so one session can build it in one pull request.
- Split large ideas before work starts so each issue can deploy and be used by itself.
- Rewrite the large issue as the first part and open new issues for the remaining parts.
- Name dependencies in one line: "After #12".

### Old issues

Issues filed before November 10, 2026 can have a long form. When refining one, rewrite its body in the short form. GitHub keeps the old text in the edit history.
