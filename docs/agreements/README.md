# Agreements

This folder holds the text of the agreements that HarborMaster.boats makes with municipalities.

| File | What it is |
|---|---|
| `subscription-agreement.md` | The HarborMaster.boats Subscription Agreement: the Order Form, the Subscription Terms and the exhibits. One template for every state. |
| `states/<state>.yaml` | The values of the `{{state.*}}` fields for one state. Today only `massachusetts.yaml` exists. |

## The source of the text

- The legal master today is the Word file `business/HarborMaster Subscription Agreement (Template).docx` in the HMDB shared drive. Counsel reviews that file with tracked changes. The Word file is the Massachusetts version.
- This template with the Massachusetts values says the same thing as the Word file, word for word, with one difference. The words "for Massachusetts customers" (2.5, 3.7 and 8.6) are not in the template, because each agreement now uses the values of its own state.
- When the Word file changes, change this file in the same words. Write the reason in the commit message.
- The commit history shows when each clause came in, and why.

## Fields: `{{…}}`

The app fills in a field from the records of the municipality, the application and the review. A person does not type a field into this file.

| Field | What it is | Who gives it | Example |
|---|---|---|---|
| `{{customer.name}}` | The legal name of the municipality | The directory entry | Town of Provincetown |
| `{{customer.contact}}` | Name, title, email and phone of the town's contact | The town official, in the application | Jane Doe, Harbormaster, harbormaster@town.example.gov, 508-555-0100 |
| `{{agreement.date}}` | The date the app makes the agreement (at approval) | The app | October 27, 2026 |
| `{{agreement.annual_fee}}` | The annual subscription fee | HarborMaster.boats staff, at review (see "The price") | $6,000 |
| `{{agreement.go_live_target}}` | The target date for go-live | HarborMaster.boats staff, at review | May 1, 2027 |
| `{{agreement.procurement_reference}}` | PO number, contract number or procurement method | The town official, before signing | PO 2027-0113 |
| `{{exhibit_b.kickoff_date}}` | Target date for phase 1 of Exhibit B (Kickoff) | HarborMaster.boats staff, at review | January 15, 2027 |
| `{{exhibit_b.setup_date}}` | Target date for phase 2 (Setup) | HarborMaster.boats staff, at review | February 15, 2027 |
| `{{exhibit_b.migration_date}}` | Target date for phase 3 (Data migration) | HarborMaster.boats staff, at review | March 15, 2027 |
| `{{exhibit_b.training_date}}` | Target date for phase 4 (Training) | HarborMaster.boats staff, at review | April 15, 2027 |
| `{{state.*}}` | The terms that change by state | The state file of the municipality (see "State values") | M.G.L. c. 93H |

## State values: `{{state.*}}`

One template serves every state. The parts that change by state are `{{state.*}}` fields. The app takes their values from the file in `states/` for the state of the municipality.

| Key | Where | What it is | Massachusetts |
|---|---|---|---|
| `name` | Cover, Order Form | The name of the state | Massachusetts |
| `governing_law` | 9.1 | The law that governs the agreement | the State of New York |
| `venue` | 9.1 | Where a lawsuit is brought | the State of New York |
| `public_records_law` | 2.5 | The public records and records retention laws | M.G.L. c. 66, § 10 and c. 4, § 7(26) |
| `appropriation_law` | 3.7 | The law on appropriation of funds | M.G.L. c. 44, § 31 |
| `data_security_regulation` | 6.1 | The data security standard for personal information | 201 CMR 17.00 |
| `breach_notice_law` | 6.3 | The law on notices after a security incident | M.G.L. c. 93H |
| `tort_claims_law` | 8.6 | The law on the liability of the town | M.G.L. c. 258 |
| `tax_compliance_law` | 9.9 | The tax compliance certification | M.G.L. c. 62C, § 49A |
| `non_collusion_law` | 9.9 | The non-collusion certification | M.G.L. c. 30B, § 10 |

Rules:

- Governing law and venue are New York in the Massachusetts file, as in the current contract. A state file can change them.
- To add a state, copy `massachusetts.yaml`, change every value, and get counsel's approval. Write the approval in the commit message.
- HarborMaster.boats staff cannot approve an application from a state that has no approved file.

## The price

- HarborMaster.boats staff set `{{agreement.annual_fee}}` for each agreement, at review.
- The town cannot see or change the price setting. No page and no endpoint for a town or a resident shows it.
- The town reads the amount only in the Order Form of its own agreement, after approval and before it signs. A town cannot agree to pay an amount it cannot read: clause 3.1 says the town pays only the fees in the Order Form. The signed agreement is also a public record (2.5).
- The directory and the application form never show a price.

## Choices: `[…]`

Text in square brackets is a choice that the parties make or confirm before they sign. The app does not fill it in.

- **Initial Term:** `[12 months] from go-live, or through [June 30, 20__]` to match the town's fiscal year. HarborMaster.boats staff choose it at review.
- **Insurance minimums (8.7):** technology errors and omissions, and cyber liability, `$[2,000,000]` each.
- **Additional customer signatures:** the roles that a town needs, for example `[Town Manager / Select Board]`, `[Department head]` and `[Town Counsel]`. These signatures are optional. The town official who applied confirms that they have the authority to sign.
- **Review periods (1.10 and 1.11):** `[10]` business days for the town to review go-live, and `[10]` business days for HarborMaster.boats to answer a change request.
- **Not included in onboarding (B.4):** `[converting paper records into electronic form]` and `[custom development or integrations with other Customer systems]`. The Order Form says that data migration is included, so remove an item if HarborMaster.boats will do that work.

## Clauses that are drafts

These clauses came in on October 27, 2026, because the insurance broker asked for them. Arel and counsel have not approved them yet:

- 1.10 Go-live and acceptance
- 1.11 Change control
- The exclusive-remedy sentences at the end of 7.2, 8.5 and A.2
- The changes to 9.3 (Exhibit B and change orders)
- Exhibit B, Statement of Work

When they are approved, remove this section. If one is rejected, remove it from the agreement and from the Word file.

## How the app uses this text

Issue #149 makes this agreement the first Agreement of a new municipality. A town official applies to claim their municipality on harbormaster.boats. HarborMaster.boats staff review the application, set the price and approve it. Then the town signs this agreement in the app. The rules:

- The Agreement has two parties: Menantic Aviation LLC, doing business as HarborMaster.boats, and the municipality. Each party has its signers.
- The app keeps the full text that each party signed, the commit of this file, and the commit of the state file that it came from.
- A change to this file or to a state file makes a new version. It never changes an agreement that is already signed.
