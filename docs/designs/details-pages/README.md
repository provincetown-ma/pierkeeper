# Details and Index pages (harbormaster view): design draft 1

**Canvas (live, private until shared):** https://claude.ai/artifact/CQo3qzJ2W54ayyyYR4WWvP
**Date:** Oct 27, 2026
**Status:** Proposed, draft for review. This design does not change application code.
**Input:** the vessel detail brief (`docs/designs/vessel-details/`), the mooring details brief on the shared drive (`designs/mooring-details-page/README.md`) and `docs/design-system/information-architecture.md`. The mockups keep the admin bar and side menu of the Management Panel.
**Design system:** Harbor Master (https://claude.ai/artifact/HE3JmkK3ETxKqyQEja5N3D) and `docs/design-system/`.
**Issue:** #151 says what `master` has today and what is left to build.

The `canvas/` folder holds a copy of the canvas source files. The live canvas is the working copy. Edit and comment there.

The canvas has two pages:

- **Details Pages:** one layout for every record that the harbor office manages. The canvas draws it for a person (Maria Costa) and a mooring (M-114), and gives each other record its default layout.
- **Index Pages:** one list for every kind of record, drawn by one shared component, `IndexPage`.

## The screens

The pictures were rendered from the files in `canvas/` with Playwright, at 1 device pixel per CSS pixel, then reduced to 256 colors. A desktop picture is 1440 px wide and a phone picture is 390 px wide. The MessageComposer picture is 640 px wide, the width of its artboard.

### Details pages

| File | Artboard | Width | State | What it shows |
|---|---|---|---|---|
| `screens/details-pattern-desktop.png` | `Main.dc.html` | 1440 | Normal | The pattern: the layout, what fills each slot on each page, the boxes and their default positions, and the order to build the other records. |
| `screens/person-desktop.png` | `Person.dc.html` | 1440 | Has an account | The Person page for Maria Costa: FactsBox, Person details, Related people, Vessels, Permits, Documents, Billing, the message box and the Logbook. |
| `screens/person-arrange-desktop.png` | `Person.dc.html` | 1440 | Arrange boxes on | Each box shows its name and position (A0, A1… B1…), with Reset to default and Done. |
| `screens/person-no-account-desktop.png` | `Person.dc.html` | 1440 | No account | A banner offers "Send an invitation". The message box says why it cannot send. |
| `screens/person-phone.png` | `PersonPhone.dc.html` | 390 | Has an account | The same page in one column: column A first, then column B. |
| `screens/person-no-account-phone.png` | `PersonPhone.dc.html` | 390 | No account | The no-account banner and message box at phone width. |
| `screens/mooring-desktop.png` | `Mooring.dc.html` | 1440 | Assigned | The Mooring page for M-114: the buoy picture, the field map with the swing circle, Mooring details, Tackle, Related people, Vessels, Permits, the message box and the Logbook. |
| `screens/mooring-available-desktop.png` | `Mooring.dc.html` | 1440 | Available | A banner with "Offer to the next person" and "Issue a permit". There is no holder, and the message box is off. |
| `screens/mooring-phone.png` | `MooringPhone.dc.html` | 390 | Assigned | The Mooring page in one column. |
| `screens/mooring-available-phone.png` | `MooringPhone.dc.html` | 390 | Available | The available state at phone width. |
| `screens/message-composer-desktop.png` | `MessageComposer.dc.html` | 640 | Normal | The one message box: Send by (In app, Email, SMS not set up), Add photos, Ask for a reply, and the note that says how the message goes. |

### Index pages

| File | Artboard | Width | State | What it shows |
|---|---|---|---|---|
| `screens/index-pattern-desktop.png` | `IndexPattern.dc.html` | 1440 | Normal | The pattern: the numbered parts of an index, the table of every index, and the new Records group in the side menu. |
| `screens/people-index-desktop.png` | `IndexPage.dc.html` | 1440 | Normal | The People index: saved views as tabs with counts, search, filters, columns and pages of 25. |
| `screens/people-index-selected-desktop.png` | `IndexPage.dc.html` | 1440 | Rows selected | The bar for acting on many rows: Message, Export and the actions for the kind. |
| `screens/people-index-columns-desktop.png` | `IndexPage.dc.html` | 1440 | Columns panel open | Staff choose and order the columns. |
| `screens/people-index-phone.png` | `IndexPeoplePhone.dc.html` | 390 | Normal | Each row becomes a card. Columns and the bar for many rows are desktop only. |
| `screens/vessels-index-desktop.png` | `IndexVessels.dc.html` | 1440 | Normal | The Vessels index. |
| `screens/moorings-index-desktop.png` | `IndexMoorings.dc.html` | 1440 | List | The Moorings index as a list. |
| `screens/moorings-index-map-desktop.png` | `IndexMoorings.dc.html` | 1440 | Map | The same records on the harbor map, colored by status. |
| `screens/places-index-desktop.png` | `IndexPlaces.dc.html` | 1440 | Normal | The Racks, slips and dock boxes index. |
| `screens/permits-index-desktop.png` | `IndexPermits.dc.html` | 1440 | Normal | The Permits and licenses index. It opens on "Needs your action". |
| `screens/waitlists-index-desktop.png` | `IndexWaitlists.dc.html` | 1440 | Normal | The Waitlists index: one tab for each waitlist, sorted by place in line. |
| `screens/areas-index-desktop.png` | `IndexAreas.dc.html` | 1440 | List | The Mooring fields and areas index as a list. |
| `screens/areas-index-map-desktop.png` | `IndexAreas.dc.html` | 1440 | Map | The same areas on the harbor map. |

`canvas/canvas.json` is the canvas index: where each artboard and note sits. The buttons, tabs and logbook filters work in Play mode on the live canvas.

## Main design decisions

These are the canvas's "Decisions to review" notes.

### Details pages

1. Every Details page has two columns on desktop. Column A, the left third, holds facts and related records. Column B, the right two thirds, holds mainly the message box and the Logbook. On a phone, A comes first, then B. This replaces §0 of the mooring details brief.
2. FactsBox is the header, at A0. It spans both columns and stays at the top. It has three zones: a picture, who or what it is, and where it is on the map.
3. Every box is a component with a default position (A0, then A1, A2… and B1, B2…). Arrange boxes lets staff drag them. The layout of each staff member is saved for each page type.
4. "Type details" (FieldsBox, for example "Mooring details") always means the record's own facts. On the vessel page, "Person Details" becomes "Related people" and "Insurance" becomes "Documents".
5. Every linked row links to its own page and shows a role and where the link comes from.
6. One Logbook. It shows this record and the records linked to it, while they were linked. An entry about another record carries that record as a tag.
7. One MessageComposer. It writes to the person responsible for the thing.
8. Header pills show derived states only.
9. A banner shows a lifecycle state: vessel removed, person without an account, mooring available.

### Index pages

1. One component, IndexPage, draws every index. Each kind sets its title, saved views, filters, columns, sort and actions.
2. Saved views are tabs with counts. The first tab is the default. Permits open on "Needs your action".
3. Staff choose and order the columns. The choice is saved for each staff member and each list, like Arrange boxes.
4. Every row opens its Details page. Other names in the row link to their own pages.
5. Staff select rows to message, export or act on many at once.
6. Moorings and areas have List or Map.
7. A Records group in the side menu holds every index. Users becomes People.
8. Organizations are a tab of People, not an index of their own.

## Tweaks

| Artboard | Tweaks |
|---|---|
| `Main`, `IndexPattern` | Brand color. |
| `Person`, `PersonPhone` | Brand color, phone layout, Arrange boxes, account (has one or not), logbook filter (All, Messages, Permits, Payments). |
| `Mooring`, `MooringPhone` | Brand color, phone layout, Arrange boxes, state (assigned or available), logbook filter (All, Inspections, Photos, Messages). |
| `IndexPage` and each index artboard | Kind of record, brand color, phone layout, rows selected, columns panel, and Map for moorings and areas. |
| `MessageComposer` | Recipient, "about", Add photos, Ask for a reply, Send by choices, SMS (not set up or available), a reason that replaces the form, brand color. |

## Fits with

- **The vessel detail brief** (`docs/designs/vessel-details/`). This pattern controls the vessel page too. To match it, the vessel page:
  - uses the two columns and this default layout: A0 FactsBox, A1 Vessel details, A2 Related people, A3 Permits, A4 Documents, B1 MessageComposer, B2 Logbook. FactsBox spans both columns.
  - renames "Person Details" to "Related people", and "Insurance" to "Documents", with the policy as the first row.
  - shows a tag on a logbook entry about another record, such as "M-114".
  - gets Arrange boxes.

  Issue #134 and its child issues build the vessel page from the older brief. Update them to follow this pattern.
- **The mooring details brief** (shared drive). Its §0 put the activity in the main column and the details in a right rail. Decision 1 above replaces it.
- **Information architecture** (`docs/design-system/information-architecture.md`):
  - Every Thing and Agreement gets a Details page. Happenings show in the Logbook. Invoices keep their own page.
  - Tackle is an Item, shown as a card on the Mooring page, not a page.
  - An Organization is a kind of Person.
  - The IA says today's code has no links between people, no Items and no organizations. The design needs all three.
- **The side menu.** The design names the groups Work, Records and Setup. The code names them Helm Station, Manifest and Engine Room (`web/src/nav/navLinks.ts`, migration 0095). The Details page mockups also show older link names ("Users", "Inventory", "Permits & applications"). Decide the names before the menu changes.
- **The code today.** Issue #151 compares each part of this design with `master` at `7ae7774`.

## Not designed yet

The pattern gives a default layout for these pages, but the canvas does not draw them:

- Permit and license (marked "next"), and Organization (marked "next").
- Rack slot, slip and dock box; Waitlist entry; Mooring field and other areas (marked "later").

The canvas shows these as buttons, but does not design them:

- The edit forms: Edit on each box, + Add a vessel, + Add a document.
- Send an invitation, Offer to the next person, Log inspection and Record a payment.
- Dragging a box, and the keyboard menu (Move up, Move down, Move to the other column).
- The photo viewer, and "Show earlier entries".
- What Message and Export do after staff select rows, and the filter menus.
- The resident's own view of these pages. Only the harbormaster's view is drawn.
- A phone index for any kind except People.

## Data in the mockups

All the data is sample data:

- The people, organizations and staff: Maria, Ana and Luis Costa, Robert Silva, Flyer's Mooring Service and Dana Reyes.
- The record numbers: M-114, K-017, W-0341, the application and invoice numbers, and the Harborline Mutual policy.
- The address and the counts, for example 461 moorings and 41 people waiting.
- "$[FEE]" stands for a mooring fee that the design does not set.
- "Imported from LynxLog" shows a planned import (#68). Nothing imports from LynxLog today.

Phone numbers use 555, and emails use example.com.

## Changes

- Oct 27, 2026: copied into the repository at `docs/designs/details-pages/`. The files in `canvas/` match canvas version 1793074955-9df0. The pictures in `screens/` were rendered from those files.
- Dec 09, 2026: added physical evidence rules from issue #195 (`docs/architecture/maps.md`).

## Physical evidence rules for the mooring page (issue #195)

- **Inspections:** an inspection record requires a date, an inspector name, and a result (`pass`, `needs_work`, or `fail`). Corrections supersede the prior record instead of overwriting history. Incomplete records never display as passed.
- **Position checks:** an observed position records the offset in meters against the municipality tolerance (`10` meters by default) without moving the permitted mooring point. Only a Town Admin can adopt an observed point after spatial validation passes.
- **Depth readout:** the mooring page shows surveyed `MLLW` depth as the primary depth when available. It falls back to manual `measured_depth_m` when no survey covers the point, and displays `unknown` without a default value when neither exists.
- **Mooring photos:** inspection and hardware photos on a mooring are always visible to Town Admins and the current permit holder. Non-holders, former holders, and other municipalities cannot see them.
