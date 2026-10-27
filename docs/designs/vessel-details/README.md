# Vessel Detail Page (harbormaster view): design draft 1

**Canvas (live, private until shared):** https://claude.ai/artifact/DnoHXwabpuL61RdqwB6pf3
**Date:** Oct 26, 2026
**Status:** Proposed, draft for review. This design does not change application code.
**Input:** the staging admin vessel page (`/admin/vessels/<id>` on provincetown.staging.harbormaster.boats). The mockup keeps the staging admin bar and side menu.
**Design system:** Harbor Master (https://claude.ai/artifact/HE3JmkK3ETxKqyQEja5N3D and `docs/design-system/`).
**Also in:** the shared drive brief `designs/vessel-details-page/`, listed on the "hmdb designs" hub.

The `canvas/` folder holds a copy of the canvas source files. The live canvas is the working copy. Edit and comment there.

## The screens

| Artboard | File | What it shows |
| --- | --- | --- |
| Admin vessel page · desktop | `canvas/Main.dc.html` | The vessel *Blue Heron*. Header, a left column of facts (Vessel Details, Person Details, Permits, Insurance) and the Logbook on the right. |
| Admin vessel page · phone | `canvas/Phone.dc.html` | The same page at 390 px. The facts come first, then the logbook. It renders `Main` with `phone` on. |
| MessageComposer (component) | `canvas/MessageComposer.dc.html` | The one shared message box. |
| Message composer · where it goes | `canvas/ComposerStates.dc.html` | Six uses of the composer on different pages and in different states. |

`canvas/canvas.json` is the canvas index: where each artboard and note sits. The buttons, logbook filters and Send by choices work in Play mode on the live canvas.

## The page in detail

**Header.** A photo, the vessel name, then make, model and year. Then the registration number and hull ID. Then the owner with email and phone (the phone is a call link), the permit status ("Mooring permit M-114 · Active") and the insurance status ("Insured until Jun 30, 2027"). When a permit here has a location, a small map of mooring M-114 sits in the header, and **Open map →** opens the harbor map. **Add photos** sits under the vessel photo.

**Vessel Details.** Registration number, Hull ID, Make, Model, Year, Color, Length, Beam, Draft, Propulsion, Commercial. Labels come from the vessel type. An **Edit** button.

**Person Details.** Everyone tied to the vessel, each with a role and where the facts come from:
- Maria Costa: Owner, with phone, email, address and a link to her emergency contact (Ana Costa).
- Luis Costa: Operator. "Named on application 2026-0005 · no account."
- Sam Pereira: Insurance agent. "Harborline Mutual · from the insurance policy."

**Permits.** One row per permit or application with its status, term and payment: "Mooring permit M-114 · Active · Sep 28, 2026 – Sep 27, 2027 · Paid", "Application 2026-0003 · Withdrawn". A **+ Issue a permit** button.

**Insurance.** Provider, policy number, expiry date and liability limit, with **View certificate →** and **Edit**.

**Logbook.** The message box sits at the top. Entries are below it, newest first, grouped by day. Filters: All, Photos (6), Messages (2).
- Messages show who sent them, their role, the time, and how they were sent (an **SMS** or **Email** pill; nothing for in-app). They also show "New" and "Asked for a reply" where those apply.
- Photos appear as thumbnails in the entry where they were added, with their sharing state ("shared with the owner", "Not shared").
- System events appear here too: application made, application withdrawn, permit granted.

**Removed vessel.** A banner at the top of the page: "Removed by the owner on Oct 20, 2026. The owner no longer sees this vessel. Its permits, photos and messages stay here." The message box is replaced by a reason.

## Main design decisions

These are the canvas's "Decisions to review" note:

1. The facts sit in a left column and the logbook on the right. On a phone, the facts come first.
2. The header shows the registration number, the owner and the permit status.
3. The logbook shows a thumbnail of each photo where it was added. Filters show All, Photos or Messages. There is no separate photo gallery.
4. The newest logbook entry is at the top, under the message box.
5. Labels come from the vessel type ("Beam", not "BEAM FT").
6. Small labels are slate-500, because slate-400 fails contrast.
7. The message box is one shared component, MessageComposer.
8. When a permit here has a location, the header shows a small map of it. A click opens the harbor map.
9. Person Details lists the owner and the other people tied to the vessel. Each has a role and says where the facts come from.

## MessageComposer

One component sends a message to a person from any page. The page passes in:

| Prop | What it does |
| --- | --- |
| `recipient` | Who gets it ("Maria Costa", "the harbormaster"). |
| `about` | What it is about (a vessel, a permit). Empty shows nothing. |
| `photos` | Shows **Add photos**. |
| `askReply` | Shows **Ask for a reply** (harbormaster only). |
| `channels` | Shows **Send by** (harbormaster only). In app is always on. Email is on by default. |
| `sms` | `"available"` when texting is set up and the person has a phone number. Otherwise the composer shows "SMS · not set up". |
| `disabledReason` | One sentence that replaces the form. |
| `brand` | The municipality color. |

Under the form, a note says how the message will go, such as "Maria Costa gets this in the app and by email. Photos you add go with it." The logbook marks a message that went by email or SMS with a pill.

The six uses on the "where it goes" artboard:
- **Vessel page, harbormaster view:** photos, Ask for a reply, send by email.
- **Vessel page, owner view:** writes to the harbormaster in the app only, so there is no Send by choice.
- **Permit record:** Ask for a reply does the work of today's Request info.
- **Person page:** a general message, about nothing in particular.
- **Texting set up:** SMS appears as a choice.
- **Cannot send:** "You cannot send a message. Maria Costa has no account at Provincetown."

The app has two message boxes today: `web/src/record/ThreadComposer.tsx` (permit record) and `web/src/vessels/VesselComposer.tsx` (vessel page). MessageComposer would replace both.

## The app today (staging, Oct 26, 2026)

The staging vessel page (`web/src/vessels/VesselPage.tsx`) shows three separate parts where this design shows one Logbook:
- `VesselConversation`: the vessel messages and the message box.
- `VesselPhotos`: the photo gallery with upload, captions and sharing.
- `Logbook` (`web/src/activity/Logbook.tsx`, admin only): the activity feed for this vessel. Commit `5fab7a9` (#132) renamed the Live activity page to "Logbook" and made it reusable.

So "Logbook" in the app means the activity feed. In this design it means the conversation, the photos and the events together. A build must make them one thing, or rename one of them.

## Fits with

- **Details page pattern.** The mooring details brief (shared drive, `designs/mooring-details-page/README.md` §0) puts activity in the main column and a Details block in a right rail. This design flips it: the facts are on the left, the logbook is on the right. Pick one before more Details pages are built.
- **Information architecture.** `docs/design-system/information-architecture.md` says that events live in several stores today (the Logbook feed, application events, the admin audit log) and are put together at read time. The longer brief in the shared drive (`designs/information-architecture/README.md`) calls the Logbook "one timeline component filtered by subject". This design is that component for one vessel. The page has no Location field: permits say where the vessel may be, and the logbook shows where it was seen. Person Details uses dated roles (Owner, Operator, Insurance agent), not fixed fields. Insurance is shown as its own block. In the IA it becomes the first Document type.

## Not designed yet

The canvas shows these as buttons but doesn't design them:
- The photo viewer. With no gallery, a click on a thumbnail must open a viewer that keeps today's caption, sharing, profile photo and delete controls.
- The Edit forms for vessel, people and insurance.
- Issue a permit from this page.
- The owner's own view of the vessel page. Only the owner's message box is shown.

## Not in the app yet

The design uses these, and the app does not have them:
- An emergency contact that links to a person.
- An "operator" role on a vessel.
- Sending and receiving SMS.
- Email replies that reach the logbook. Today an owner replies only in the app.

## Data in the mockups

All the data is sample data. That covers the vessel, the people, the addresses, the permit and application numbers, the policy and the staff name (Dana Reyes). Phone numbers use 555 and emails use example.com.

## Changes

- Oct 26, 2026: first export to the shared drive (canvas version 1793046675-7f7e).
- Oct 26, 2026: canvas heading renamed to "Vessel Detail Page" (canvas version 1793047029-8ab0).
- Oct 26, 2026: copied into the repository at `docs/designs/vessel-details/`. The files in `canvas/` match canvas version 1793050162-a1ea.
