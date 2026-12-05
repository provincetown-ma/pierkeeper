# PierKeeper design brief

**Status:** Draft for review. No application code changed.
**Date:** Dec 5, 2026
**Owner:** Pete. **Reviewer:** Arel.
**Direction:** Tideline (Pete decided this on Dec 5, 2026). See "Sources" at the end.

This brief says where the design of PierKeeper goes. Read it before you start a new design
or a design brief in `docs/designs/<feature>/`.

- **This brief** sets the direction: who the app is for, the principles, and the visual
  language that new designs use.
- **`README.md` and `tokens.json` in this folder** say how the built app looks today. The code
  is the source of truth for a built page.
- **When the two differ:** a built page keeps its current look until a design brief for that
  page changes it. A new design follows this brief. Do not restyle the whole app in one change.

## 1. What PierKeeper is

PierKeeper is a tool between **Persons** and **Authorities**. A Person uses it to find,
understand, apply for and pay for an Authority's services. A subscribed Authority uses it to
manage those services and to serve its Customers. PierKeeper is not a party to the permit.

- One account serves a Person in every town. The Person never types the same facts twice.
- The public chart shows the waterfront of every town, also where the town is not a customer.
  A subscribed town transacts in PierKeeper. For other towns, PierKeeper shows the public
  facts and links out.
- Most Authorities are municipalities. A private marina can be an Authority. PierKeeper (the
  company) is the Authority for its own subscriptions.

The words come from the information architecture: `information-architecture.md` here, and
the canonical "pk Information Architecture" pages in Notion.

## 2. Who uses it

| Who | Where they are | What they need |
|---|---|---|
| **Visitor** (not signed in) | A phone or a laptop, anywhere | Find a harbor, see what is open, see how to apply. |
| **Person** as an applicant, a waitlisted Customer or a permit holder | Often a phone. Can deal with several towns. | Apply, pay, renew, keep the vessel and the insurance current, answer the town. |
| **Harbormaster** (the town's admin) | The office, the dock and the boat | See what needs a decision, act on it with the history in view, configure the town. |
| **Deputy or field staff** | On patrol, on a boat or on foot | Record an observation or an action fast, with the history of the vessel and the place. |
| **Town finance or the clerk** | The office | Money goes to the right fund. Records meet the retention rules. They can stop a purchase. |
| **Auditor** (read only) | The office | Read the records for a period. Change nothing. Every read is logged. |
| **PierKeeper support and super users** | The platform console | Help a town only with the town's grant. Every view is logged. |

**Persona zero** is a working New England harbormaster. Every harbormaster in New England is
the buyer.

**Words.** Today the app shows "Admin", "Customer" and "resident". The information
architecture uses Person, Authority and Customer. Until a decision changes the app, keep the
words that the app uses. Never write "member" or "Boater" as a role (`README.md`, "Content
fundamentals").

## 3. Principles

1. **The chart is home.** Everyone starts on one chart of the coast. A town that runs on
   PierKeeper and a town that is only listed show on the same chart, with different marks.
2. **Four depths over one chart.** Each screen is at one depth:
   - **Chart (depth 0):** the live chart. It pans and zooms. No glass.
   - **Place (depth 1):** a harbor, a field or a mooring, on clear glass. The chart stays live
     under it.
   - **Task (depth 2):** one job, such as "Request a mooring, step 2 of 3", on frosted glass.
     The chart stops moving.
   - **Desk (depth 3):** the harbormaster's work, such as "Needs you · 7". The chart is a still
     picture under the desk. It does not load while the person works. One click brings it back.
3. **One app, one record, many viewers.** All people see the same page for a record. The
   relationship of the viewer to the record, their permissions and the towns that share data
   decide what shows and which buttons appear. A viewer sees "Seen as …" when it helps. The
   URL still decides the area (resident or admin), as `information-architecture.md` says.
4. **One accent, and it means that a person must act.** The accent color marks only what
   needs a decision. Everything else is ink on paper.
5. **Shape first.** Color is never the only signal. Each state has a glyph shape, such as held,
   open, asked for, offered, in grace and lapses soon.
6. **Say where each fact comes from.** A fact that PierKeeper did not get from the town shows
   its source and how sure we are: Charted, Public, Estimate or Unknown, with the date it was
   checked. Never show an estimate as a fact.
7. **History at the moment of action.** The correct history shows next to the action, without
   a search. A new staff member acts the same as a staff member with ten years.
8. **Built for the dock.** Design for a phone on a moving boat first: large targets, one hand,
   short words. Assume a live connection. Do not design offline sync.
9. **Help the public through problems.** When a Person meets a problem, such as insurance or
   registration, the app says the exact problem, the exact fix, and offers to do it.
10. **Automation underneath, people decide.** The system does the checks and the reminders. A
    step with consequences, such as the next offer on a waitlist, waits for a person. A step
    that cannot be undone says so on its button ("A message cannot be taken back").
11. **Design quality is the product.** We win against the incumbents because the app looks
    and feels better. UI is part of the work, not a step at the end.
12. **Write in Simplified Technical English.** See `README.md`, "Content fundamentals".
13. **Accessible to WCAG 2.2 AA.** Check text contrast on glass over the busiest part of the
    chart, not over plain water. Respect reduced motion.

## 4. Visual language (Tideline)

This is the target. The built app does not use it yet (see "When the two differ" above).

### Color

| Name | Value | Use |
|---|---|---|
| Abyss | `#0D1B1E` | Ink: text, held marks, primary buttons |
| Chart magenta | `#C8197C` | The accent: only what needs a person. Hover `#A8146A`. |
| Slate | `#3F5157` | Second ink: labels and secondary text |
| Muted | `#5F7075` | Small notes. Not for text that a person must read to act. |
| Paper | `#FBFCFB` | Surfaces: cards and panels |
| Fog | `#EDF0EF` | The ground behind surfaces |
| Line | `#D9E0E0` | Hairlines |
| Shoal | `#D2E4EB` | Shallow water |
| Deep | `#F6F9F9` | Deep water |
| Land | `#E8EAE4` | The shore and the town |

As on a nautical chart, shallow water has a tint and deep water is almost white. Magenta
marks what needs a decision, as a chart marks lights and cautions.

Contrast, measured: white on magenta 5.4:1, magenta on paper 5.3:1, slate on paper 8.1:1,
muted on paper 5.0:1, abyss on shoal 13.5:1. Magenta text on shoal is 4.1:1: use it only for
large text there.

### Type

- **Geist** for all text. **Geist Mono** for places and identifiers, because they are the
  names that people say: "A-07", "SH-214".
- Body text is 13.5 px on 1.45 line height.
- Money and dates use tabular figures: "$3,165 · Oct 31".

### Materials

| Depth | Material | Values |
|---|---|---|
| 0 Chart | No glass | The chart is live. |
| 1 Place | Clear glass | White 66%, blur 26, saturation 1.7. The chart is live under it. |
| 2 Task | Frosted glass | Blur 10, veil 34%. The chart stops moving. |
| 3 Desk | Frozen | Blur 26, veil 70%. A still picture, not a map. |

### Marks on the chart

Runs on PierKeeper (a filled dot), listed harbor (a ring), selected (magenta with a halo),
open mooring (a green ring), taken mooring (a small filled dot).

## 5. The brand

- **PierKeeper's own look** is the Tideline palette and type above. It shows on the chart, the
  marketing page, sign-in and the platform console.
- **A town's brand is data, never code** (convention #10). In Tideline, the town's name and
  brand color identify the town. They do not replace the magenta accent, because magenta has
  one meaning in every town. This changes the current rule that the brand color fills the
  primary button (`README.md`, "Color"). Decision 2 below confirms it.
- **The mark.** Today PierKeeper has an app icon (a pin over two waves) and no wordmark. The
  Tideline concept shows an anchor. Decision 3 below chooses the mark.

## 6. Not designed yet

- The full Desk for the harbormaster, beyond "Needs you" and the main surface in the Tideline
  canvas.
- The platform console in the Tideline look.
- The claim flow after "Start the claim", and how a town proves that the person works for it.
- The data behind "every harbor" and the estimates, such as counts from aerial photos.
- A base map that looks like a nautical chart. The app uses OpenStreetMap today.

## 7. Open decisions

1. Do the words in the app move to the information architecture (Person, Authority)? Today the
   app says Admin, Customer and resident.
2. Does magenta replace the town's brand color as the fill of the primary button?
3. What is the PierKeeper mark: the current pin and waves, the Tideline anchor, or a new
   wordmark?
4. Does the app keep a native mobile app as a goal (the 2026 product requirements), or stay
   one web app that works on a phone?
5. Which page moves to the Tideline look first? A good first choice is the public chart and
   the town page, because the landing page over the map (#263) already starts there.

## Sources

- **Tideline concept,** Oct 29, 2026: the export on the Notion page "Harbor Master — Tideline
  concept" in "Claude Designs" (15 artboards: Chart, Layers, Glass, GlassPhone, Claim,
  Language, Main, Resident, Offer, Assign, Ledger, OneApp, OnePhone, Viewers, Audit). A
  smaller copy with 5 artboards is on the pierkeeper drive in `designs/tideline/`.
- **High Level** layout study (Notion, "Claude Designs"): the app shell for the visitor, the
  resident, the harbormaster and staff.
- **Product requirements,** May 2026: `designs/Harbor-Management-PRD.md` on the pierkeeper
  drive, sections 7 (users) and 12 (UX principles).
- **Product vision and positioning** and **pk Information Architecture** (Notion, PierKeeperHQ).
- **The built app:** `README.md`, `tokens.json` and `information-architecture.md` in this folder.

## Changes

- Dec 5, 2026: first draft, from Tideline, High Level, the product requirements and the
  information architecture.
