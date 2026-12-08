# Plan: PierKeeper moves to the Tideline look

**Date:** Dec 7, 2026
**Owner:** Pete
**Issue:** #338 (the first part). The other parts are #339 to #349 and #314.
**Direction:** `docs/design-system/brief.md` (Tideline).

## Summary

The work has 13 issues in 5 phases. Each phase deploys to staging by itself, one area at a
time. The brief forbids a restyle of the whole app in one change. So each page moves to
Tideline only with its own design in `docs/designs/<feature>/`.

1. **Design and decide (docs only).** The full Tideline canvas goes into the repository under
   the PierKeeper name. Section 7 of the brief records the decisions from Dec 7, 2026.
2. **Foundation (no page changes).** The Tideline colors, materials, Geist fonts and state
   glyphs become shared code that a page can use.
3. **The public chart (first page).** Sign-in and account pages prove the scoped foundation,
   followed by the nautical base map, the chart of New England, and the town sheet on glass.
4. **Customer pages.** "Request a mooring" as a Task over frosted glass, then the Customer
   pages.
5. **Admin and Superuser console.** The Admin Desk ("Needs you"), the platform console, and
   the tracker (#314).

Phases 1 and 2 are small and have a low risk. Phase 3 has the largest risk: a nautical base map
needs a data source that we do not have yet. Today the app draws OpenStreetMap tiles.

## The gap between staging and Tideline

Staging (commit 5af4647b) uses the look in `docs/design-system/README.md`. Only the marketing
page over the map (#263) is near Tideline today.

| Area | Staging today | Tideline target |
| --- | --- | --- |
| Color | Slate neutrals on a `slate-50` ground. The town brand color fills the primary button. The Provincetown sky blue fails contrast (2.8:1). | Chart magenta (`#C8197C`) fills primary buttons and marks items that need a person to act. Abyss (`#0D1B1E`) is ink and held marks. The town brand color identifies the town only. |
| Type | System sans, 14 px on 20 px. No web fonts. | Geist 13.5 px on 1.45. Geist Mono for places and identifiers ("A-07"). Tabular figures for money and dates. |
| Base map | OpenStreetMap raster tiles, MassGIS layers. Towns on PierKeeper fill with their brand color. | A chart look: shoal tint, deep water almost white, land, graticule, italic water names. A filled dot for a PierKeeper town, a ring for a listed town. |
| Page shell | Sea-green resident bar, ocean-blue admin bar, one 672 px column for each page. | Glass panels over one chart, at four depths: Chart, Place, Task, Desk. |
| Status | Colored 100-tint badges. | One glyph shape for each state, with its word. Color is never the only signal. |
| Terminology | Mixes Admin, Customer, resident, and super user. | Four role words: **Superuser** (PierKeeper staff member), **Admin** (control over an Authority), **Customer** (person with an account who interacts with Authorities), and **Visitor** (non-logged-in user who views data). |
| Console and tracker | The current console look. | Not designed yet (brief, section 6). |
| Name | PierKeeper in the app. | The Tideline canvas still says harbormaster.boats and Harbor Master. |

The web app has 183 component files with about 2,300 fixed Tailwind color classes. This is
why the plan moves page by page, and not with one global swap of the colors.

## Ordered build pathway

### Ordering rule for agents

- Every issue in this sequence carries priority **`P1`**.
- Do not use priority labels to choose work order.
- Start an issue only after every issue in its `Blocked by` column merges to `staging`.
- For `#347`, `#348`, and `#349`, stop until the design brief in `docs/designs/<feature>/` and its child issues exist.

### GitHub issue flow header

Every GitHub issue in this sequence must carry the `P1` label and start with these three lines in its body:

```text
Flow step: Step <X> of 13 (<Phase>)
Blocked by: <issue numbers, or none>
Unblocks: <issue numbers, or none>
```

Any agent that reads one issue sees its exact step and does not build it out of order.

### The 13 steps

| Step | Issue | Phase | Title | Blocked by | Parallel with | Priority |
| --- | --- | --- | --- | --- | --- | --- |
| Step 1 | #338 | 1 Design | PierKeeper moves to the Tideline look | none | none | P1 |
| Step 2 | #339 | 2 Foundation | Tideline colors and glass materials in the app (strictly scoped) | #338 | #340, #342 refinement | P1 |
| Step 3 | #340 | 2 Foundation | Geist and Geist Mono fonts (strictly scoped) | #338 | #339, #342 refinement | P1 |
| Step 4 | #341 | 2 Foundation | One glyph shape for each state | #339 | #345, #342 | P1 |
| Step 5 | #345 | 3 Chart | Sign-in and account pages use Tideline (low-risk proof of scoped tokens, fonts, and magenta primary buttons) | #339, #340 | #341, #342 | P1 |
| Step 6 | #342 | 3 Chart | A base map that looks like a nautical chart (research starts after #338; build after #339) | #339 (research: #338) | #341, #345 | P1 |
| Step 7 | #343 | 3 Chart | The public chart of New England (Depth 0; active towns can land first if #308 is not merged yet) | #342, #339, #340 (#308 for listed marks) | none | P1 |
| Step 8 | #344 | 3 Chart | The town sheet on clear glass (Depth 1 Place) | #343 | none | P1 |
| Step 9 | #346 | 4 Customer | "Request a mooring" as a Task over the chart (Depth 2 frosted glass) | #344, #341 | none | P1 |
| Step 10 | #347 | 4 Customer | The Customer pages use Tideline (**Design gate:** design brief + child issues first) | #346, #339, #340, #341 | #348, #349 | P1 |
| Step 11 | #348 | 5 Admin | The Admin Desk: "Needs you" (Depth 3; **Design gate:** design brief + child issues first) | #339, #340, #341 | #347, #349 | P1 |
| Step 12 | #349 | 5 Superuser | The platform console uses Tideline (**Design gate:** design brief + child issues first) | #339, #340, #341 | #347, #348 | P1 |
| Step 13 | #314 | 5 Superuser | The tracker pages use the Tideline look | #349 | none | P1 |

Not in this plan: the claim flow for a listed town (brief, section 6) and native mobile apps
for iOS and Android (planned separately; this plan covers the web app). The market issues
`#307` to `#311` stay separate. `#343` needs `#308` for the listed-town ring mark, but active
towns can deploy first if `#308` is not merged yet.

## Rollout safeguards

1. **Early base map research (`#342`).** Start `#342` refinement in parallel with Phases 1 and 2. Compare sources and costs, and verify compatibility with existing MassGIS layers, depth hillshade, and sonar imagery.
2. **Scoped foundation (`#339`, `#340`).** Scope Tideline CSS variables, glass utilities, and Geist fonts so legacy pages keep their current look until their own migration issue runs.
3. **Design gate for large issues (`#347`, `#348`, `#349`).** Write a design brief in `docs/designs/<feature>/` and break each issue into small child issues before coding begins.

## Decisions (resolved Dec 7, 2026)

`#338` records the brief decisions in section 7 of `docs/design-system/brief.md`.

1. **Sequencing and priority:** All 13 issues carry `P1`. Flow position and `Blocked by` prerequisites govern work order, not priority labels.
2. **Primary button color:** Chart magenta (`#C8197C`) replaces the town brand color on primary buttons. One accent then means one thing in every town, and it fixes the Provincetown contrast failure.
3. **Brand mark:** Keep the current pin and waves for `#343` and `#345`. Design a wordmark later.
4. **Role terminology:** Use **Superuser** (PierKeeper staff member), **Admin** (control over an Authority), **Customer** (person with an account who interacts with Authorities), and **Visitor** (non-logged-in user who views data).
5. **First page:** Move the public chart first (after foundation and the low-risk sign-in proof in `#345`).
6. **Base map research:** The refinement agent compares sources, costs, and compatibility with MassGIS, depth hillshade, and sonar layers for `#342`.
7. **Issue home:** Issues always live in GitHub. The in-app Tracker mirrors them.
8. **Design source for `#338`:** Use the 15-artboard Tideline export on the Notion "Claude Designs" page.
9. **Mobile apps (Brief decision 4):** Plan native mobile apps for iOS and Android (outside this web rollout plan).
