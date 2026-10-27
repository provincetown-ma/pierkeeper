# Security incident procedure

**Draft companion to the [written security program](wisp.md). Refs #10.**

Management must name the incident lead, backup, counsel, and municipal contacts before adoption.
Keep their contact methods in the restricted evidence register and test the backup method.
This procedure does not send notifications or authorize production changes by itself.

## Report and preserve

1. Report suspected loss, disclosure, unauthorized use, or compromised access immediately to the incident lead.
2. Use the backup contact if the lead is unavailable.
3. Open a restricted incident record with an incident identifier and UTC timeline.
4. Record the reporter, discovery time, affected systems, environments, and known facts.
5. Preserve relevant logs, deployment identifiers, access records, and provider event records with restricted access.
6. Record who collected evidence, when they collected it, and its original source.
7. Keep original evidence and record integrity checks for exported files.
8. Do not paste personal information or usable credentials into GitHub issues or ordinary chat.
9. Distinguish confirmed facts from hypotheses and record changes to the assessment.

## Contain and assess

The incident lead coordinates engineering, management, counsel, providers, and affected municipalities.
An authorized operator contains active harm under the applicable operational approval process.
Possible actions include revoking sessions, removing compromised access, rotating secrets, or isolating an affected service.
Record each action, authority, time, result, and effect on evidence.
Do not delete evidence or reset systems merely to remove visible symptoms.
Use the secret rotation runbook in AGENTS.md when authorized.

Determine the affected people, municipalities, data elements, systems, and time range.
Assess whether a Massachusetts resident's covered personal information was acquired or used without authorization.
Assess encryption and whether the relevant keys or confidential process were also compromised.
Check attachments, logs, exports, backups, payment flows, and provider copies.
Do not assume that hashed passwords establish encryption of the affected records.
Record known access, possible access, and limits on the investigation.

## Decide and perform required notifications

Counsel and the incident lead determine duties under current law and each applicable contract.
Use [M.G.L. c. 93H, section 3](https://malegislature.gov/Laws/GeneralLaws/PartI/TitleXV/Chapter93H/Section3)
and the state's [notification requirements](https://www.mass.gov/info-details/requirements-for-data-breach-notifications).
Use the [Attorney General's guidance](https://www.mass.gov/info-details/reporting-data-breaches-to-the-attorney-generals-office) for current reporting instructions.

Section 3 distinguishes maintaining or storing information from owning or licensing it.
Record Harbor Master's role for the affected information instead of assuming one role for all records.
A maintainer or storer that does not own or license the information must notify the owner or licensor and cooperate as required.
An owner or licensor must assess notices to the Attorney General, OCABR, and affected residents.
The law requires applicable notices as soon as practicable and without unreasonable delay.
Do not substitute a generic 72-hour deadline or wait for a complete forensic report before assessing notice duties.
Do not assume that a municipality's regulatory exclusion removes chapter 93H duties for persons or agencies.

Record the decision, legal and contractual basis, decision maker, recipients, required contents, delivery method, and delivery evidence.
Apply contractual notice deadlines alongside legal duties.
Verify special requirements for affected Social Security numbers and the current resident notice contents.
Keep agency notices and resident notices separate where their required contents differ.
Record supplemental notices when new information changes the assessment.
Document any lawful delay with counsel, including its basis and the instruction permitting notices to resume.

## Recover and review

1. Remove the cause and test the affected security controls.
2. Confirm provider access, tenant isolation, credentials, and monitoring before restoring service.
3. Use an approved recovery source and preserve applicable retention and deletion decisions.
4. Record the recovery authority, validation results, and service restoration time.
5. Monitor for repeated unauthorized activity.
6. Conduct a mandatory review after a breach and document the responsive actions.
7. Identify failed safeguards and changes to the program or business practices.
8. Assign each corrective action a responsible person, target date, and verification method.
9. Retain the incident record under the approved schedule and any legal hold.

The program also requires a tabletop exercise at adoption and annually thereafter.
Use a synthetic lost-license-document scenario and a compromised-provider-account scenario.
Record contact success, notification decisions, evidence handling, and improvement work.
