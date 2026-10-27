# Agreements

This folder holds the text of the agreements that HarborMaster.boats makes with municipalities.

| File | What it is |
|---|---|
| `subscription-agreement.md` | The HarborMaster.boats Subscription Agreement: the Order Form, the Subscription Terms and the exhibits. |

## The source of the text

- The legal master today is the Word file `business/HarborMaster Subscription Agreement (Template).docx` in the HMDB shared drive. Counsel reviews that file with tracked changes.
- This Markdown file says the same thing, word for word. Only the layout is different.
- When the Word file changes, change this file in the same words. Write the reason in the commit message.
- The commit history shows when each clause came in, and why.

## Fields: `{{…}}`

The app fills in a field from the records of the municipality and the claim. A person does not type a field into this file.

| Field | What it is | Who gives it | Example |
|---|---|---|---|
| `{{customer.name}}` | The legal name of the municipality | The directory entry | Town of Provincetown |
| `{{customer.state}}` | The state of the municipality | The directory entry | Massachusetts |
| `{{customer.contact}}` | Name, title, email and phone of the town's contact | The town official, at the claim | Jane Doe, Harbormaster, harbormaster@town.example.gov, 508-555-0100 |
| `{{agreement.date}}` | The date the app makes the agreement | The app | October 27, 2026 |
| `{{agreement.go_live_target}}` | The target date for go-live | The town official, with HarborMaster.boats | May 1, 2027 |
| `{{agreement.procurement_reference}}` | PO number, contract number or procurement method | The town official | PO 2027-0113 |

## Choices: `[…]`

Text in square brackets is a choice that the parties make or confirm before they sign. The app does not fill it in.

- **Initial Term:** `[12 months] from go-live, or through [June 30, 20__]` to match the town's fiscal year.
- **Insurance minimums (8.7):** technology errors and omissions, and cyber liability, `$[2,000,000]` each.
- **Additional customer signatures:** the roles that a town needs, for example `[Town Manager / Select Board]`, `[Department head]` and `[Town Counsel]`.

## How the app uses this text

Issue #149 makes this agreement the first Agreement of a new municipality: a town official claims their municipality on harbormaster.boats, and the town and HarborMaster.boats sign this agreement in the app. The rules:

- The Agreement has two parties: Menantic Aviation LLC, doing business as HarborMaster.boats, and the municipality. Each party has its signers.
- The app keeps the full text that each party signed, and the commit of this file that it came from.
- A change to this file makes a new version of the template. It never changes an agreement that is already signed.
