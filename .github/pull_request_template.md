<!--
Write in plain words: a harbormaster or a treasurer may read this. Keep the change small and
about ONE issue. Delete the help text in each section.
-->

## What changes for the person using it

<!-- One to three sentences. What can someone do now that they could not do before, or what is fixed? -->

## Issue

<!-- Required. Write "Fixes #123" (closes the issue) or "Refs #123". If there is truly no issue, add the label `no-issue` and say why. -->

Fixes #

## How it was tested

<!-- Name the tests you added or changed. Every change ships with tests (AGENTS.md, convention #17). -->

- [ ] New or changed behavior has tests (backend: `go test ./...`; web: `pnpm --filter web test`)
- [ ] I checked it on the staging or the PR review environment (link below)
- [ ] The issue has acceptance criteria. A session that did not build this verifies them on the review environment before the merge, or on staging after it (`docs/process/verifying.md`). Link the verification comment when there is one:

Review environment:

## Checklist

- [ ] The change is small (under about 1,000 changed lines, not counting generated code and lockfiles). Otherwise add the label `large-change` and say why it cannot be split.
- [ ] I pulled the latest `staging` before I started.
- [ ] API change? I edited `openapi/openapi.yaml` first and ran `make generate`.
- [ ] New database migration? It has an up-and-down test.
- [ ] New table holding municipality data? It has `tenant_id` and forced row-level security.
- [ ] No secrets, passwords, tokens or real personal data are in the code, tests or fixtures.
- [ ] `AGENTS.md` and the matching file under `docs/` still match how the code works (convention #12).
