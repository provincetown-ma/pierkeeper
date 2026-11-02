# Compliance in the platform console — design

**November 2, 2026. Refs #10. Decisions by Arel on November 2, 2026.**

## Goal

The super users keep the company's security program (201 CMR 17.00) in the app, not in a
folder of documents. The app shows what is current and what is due. It emails the super
users when something is due and says what they must do. The records in the app are the
evidence register that the program (`docs/security/wisp.md`) asks for.

Rule from Arel: build what the law requires and what makes the work easier for the people
who use it. Nothing more.

## Decisions

| Question | Decision |
|---|---|
| Name in the left bar | **Compliance** (a new group, below **Platform**) |
| Who sees it | Platform super users only (`auth.RequireSuperAdmin`, apex host) |
| Responsible person | Arel English (super user) |
| Backup | Pete Whinn (`peter.whinn@gmail.com`), made a super user by migration |
| Legal entity | Menantic Aviation LLC, editable (a spin-off is possible) |
| Reminder emails | 30 days before a due date, on the due date, then every 7 days while late |
| Training | A built-in briefing. The person confirms "I read and understood this". Once a year. |
| Who trains and checks devices | Super users only. Municipal staff fall under their town's rules. |

## Pages (apex host, super users only)

Left bar, group **Platform**: Municipalities, **Super users** (new).
Left bar, group **Compliance** (new):

1. **Overview** `/admin/compliance` — one row per requirement: OK, due soon, late, or
   missing, with the next date and a link to the page that fixes it. This is the page to
   open after a reminder email.
2. **Program** `/admin/compliance/program` — legal entity, responsible person, backup
   (both chosen from the super users), adoption date and adopter, next review date.
   "Record a review": a checklist of the review questions, notes, and the next review date
   (default: one year later). The list of past reviews.
3. **Evidence** `/admin/compliance/evidence` — the evidence register. Each entry: the
   requirement (for example 17.04(5)), a title, notes, an optional file (PDF, image or
   text, at most 25 MB), the date, who recorded it, an optional next review date. Files go
   to the private bucket under `compliance/`.
4. **Providers** `/admin/compliance/providers` — one entry per provider: purpose, the data
   it receives, security certifications, the data-protection terms and their state
   (accepted / action needed), links, incident terms, last review, next review (one year).
   Filled in for Railway, Postmark, Stripe, Anthropic and GitHub.
5. **Devices** `/admin/compliance/devices` — one entry per computer that can reach personal
   information: owner, name, disk encryption, automatic updates, firewall, malware
   protection, checked on, next check (one year). A check that fails shows "action needed".
6. **Training** `/admin/compliance/training` — the briefing text and the confirm button.
   A table of the super users: last confirmed, due date.
7. **Offboarding** `/admin/compliance/offboarding` — start a checklist for a person who
   leaves: app account, super user role, Railway, GitHub, Postmark, Stripe, Anthropic,
   shared secrets, devices and copies. Each step is done or not applicable. The record is
   complete when every step is.
8. **Incidents and drills** `/admin/compliance/incidents` — a record of each drill and each
   real incident: date, kind, what happened, who took part, actions, personal information
   involved, notices sent, follow-up. A link to `docs/security/incident-response.md`.
   One drill a year is due.

**Super users** `/admin/platform/people` — search accounts by email or name. Promote to
super user, remove the role, deactivate or reactivate an account. Rules:

- A super user cannot remove their own role or deactivate their own account.
- The last active super user cannot lose the role.
- A new super user gets an email that says so.
- Every change writes `platform_audit_log`.

The responsible person and the backup must be super users. Removing the role of one of
them is refused (409) until the program names someone else.

## Reminders

A daily job (the same pattern as the expiration sweep in `cmd/server/main.go`) lists the
due items:

- the program review (`next_review_on`);
- each provider's and each device's next review;
- each super user's training (last confirmation + 1 year; none = due now);
- the yearly drill (last drill + 1 year; none = due now);
- each evidence entry with a next review date.

An item triggers on: 30 days before, the due date, and every 7 days after it. When at least
one item triggers, each active super user gets one email. It lists every due or late item,
what to do, and a link to `/admin/compliance`. `compliance_reminders_sent` (item key, due
date, stage) keeps the job from sending the same reminder twice, also after a restart.

## Data

Migration `0101_compliance`. Platform tables: no `tenant_id` and no RLS, the same as
`tenants` and `platform_audit_log`. Only `RequireSuperAdmin` routes reach them.

- `compliance_program` (one row): `legal_entity`, `responsible_identity_id`,
  `backup_identity_id`, `adopted_on`, `adopted_by_identity_id`, `next_review_on`.
- `compliance_reviews`, `compliance_evidence`, `compliance_providers`,
  `compliance_devices`, `compliance_training`, `compliance_offboarding`,
  `compliance_incidents`, `compliance_reminders_sent`.

The migration sets the legal entity, makes `peter.whinn@gmail.com` a super user when that
account exists, and names Arel and Pete as responsible person and backup. It adds the
provider entries (from the review on November 2, 2026) and this Mac's device check.

## Delivery

Three pushes to staging, each with its tests and `scripts/check.sh`:

1. Super users, Program with reviews, Evidence, Overview, reminder emails.
2. Providers and Devices, with the entries filled in.
3. Training, Offboarding, Incidents and drills.

## Out of scope

Training or device checks for municipal staff. Alerts for the Logbook. A public compliance
claim. Legal advice: the lawyer confirms applicability and the review frequency.
