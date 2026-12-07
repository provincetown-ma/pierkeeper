# Plan: PierKeeper moves to the Tideline look

**Date:** Dec 7, 2026
**Owner:** Pete
**Issue:** #338 (the first part). The other parts are #339 to #349. #314 is part of #349.
**Direction:** `docs/design-system/brief.md` (Tideline).

## Summary

The work has 12 issues in 5 phases. Each phase deploys to staging by itself, one area at a
time. The brief forbids a restyle of the whole app in one change. So each page moves to
Tideline only with its own design in `docs/designs/<feature>/`.

1. **Design and decide (docs only).** The full Tideline canvas goes into the repository under
   the PierKeeper name. Section 7 of the brief records the open decisions.
2. **Foundation (no page changes).** The Tideline colors, materials, Geist fonts and state
   glyphs become shared code that a page can use.
3. **The public chart (first page).** The chart of New England, the town sheet on glass, and
   sign-in.
4. **Person pages.** "Request a mooring" as a Task over a frosted chart, and the resident pages.
5. **Administrator and console.** The Desk ("Needs you"), then the platform console with the
   tracker (#314).

Phases 1 and 2 are small and have a low risk. Phase 3 has the largest risk: a nautical base map
needs a data source that we do not have yet. Today the app draws OpenStreetMap tiles.

## The gap between staging and Tideline

Staging (commit 5af4647b) uses the look in `docs/design-system/README.md`. Only the marketing
page over the map (#263) is near Tideline today.

| Area | Staging today | Tideline target |
| --- | --- | --- |
| Color | Slate neutrals on a `slate-50` ground. The town brand color fills the primary button. The Provincetown sky blue fails contrast (2.8:1). | Abyss ink, Paper surfaces on Fog. Chart magenta only for what needs a person. The town color identifies the town only. |
| Type | System sans, 14 px on 20 px. No web fonts. | Geist 13.5 px on 1.45. Geist Mono for places and identifiers ("A-07"). Tabular figures for money and dates. |
| Base map | OpenStreetMap raster tiles, MassGIS layers. Towns on PierKeeper fill with their brand color. | A chart look: shoal tint, deep water almost white, land, graticule, italic water names. A filled dot for a PierKeeper town, a ring for a listed town. |
| Page shell | Sea-green resident bar, ocean-blue admin bar, one 672 px column for each page. | Glass panels over one chart, at four depths: Chart, Place, Task, Desk. |
| Status | Colored 100-tint badges. | One glyph shape for each state, with its word. Color is never the only signal. |
| Console and tracker | The current console look. | Not designed yet (brief, section 6). |
| Name | PierKeeper in the app. | The Tideline canvas still says harbormaster.boats and Harbor Master. |

The web app has 183 component files with about 2,300 fixed Tailwind color classes. This is
why the plan moves page by page, and not with one global swap of the colors.

## The issues

| Issue | Phase | Title | After | Priority |
| --- | --- | --- | --- | --- |
| #338 | 1 Design | PierKeeper moves to the Tideline look | none | P2 |
| #339 | 2 Foundation | Tideline colors and glass materials in the app | #338 | P2 |
| #340 | 2 Foundation | Geist and Geist Mono fonts | #338 | P2 |
| #341 | 2 Foundation | One glyph shape for each state | #339 | P2 |
| #342 | 3 Chart | A base map that looks like a nautical chart | #339 | P2 |
| #343 | 3 Chart | The public chart of New England | #342, #308 | P2 |
| #344 | 3 Chart | The town sheet on clear glass | #343 | P2 |
| #345 | 3 Chart | Sign-in and account pages use Tideline | #339, #340 | P2 |
| #346 | 4 Person | "Request a mooring" as a task over the chart | #344 | P2 |
| #347 | 4 Person | The resident pages use Tideline | #341 | P3 |
| #348 | 5 Admin | The Administrator's Desk: "Needs you" | #341 | P3 |
| #349 | 5 Admin | The platform console uses Tideline | #339, #340 | P3 |
| #314 | 5 Admin | The tracker pages use the Tideline look | #349 | P2 |

Not in this plan: the claim flow for a listed town (brief, section 6) and a native app. Both
need decisions and data first. The market issues #307 to #311 stay separate. #343 needs #308
for the "listed" mark.

## Open decisions

Each question has a recommendation. #338 records the answers in section 7 of the brief.

1. Priority: P2 for phases 1 to 3, P3 for phases 4 and 5. Recommendation: yes.
2. Brief decision 2: magenta replaces the town brand color as the fill of the primary button.
   Recommendation: yes. One accent then means one thing in every town, and it fixes the
   Provincetown contrast failure.
3. Brief decision 3: the mark on the chart and on sign-in. Recommendation: keep the current pin
   and waves for #343 and #345, and design a wordmark later.
4. Brief decision 1: the app words change to Person and Authority. Recommendation: not now.
   Keep Admin, Customer and resident until a separate issue changes them.
5. Brief decision 5: the public chart is the first page. Recommendation: yes.
6. Base map for #342: the refinement agent compares sources (NOAA chart data, OpenStreetMap
   coastline with NOAA depth contours, a paid vector provider) and brings a choice with costs.
   Recommendation: yes. This is the largest unknown.
7. Where the issues live: GitHub Issues until the in-app tracker (#305) is on production.
8. The source for #338: the larger Tideline export on the Notion "Claude Designs" page
   (15 artboards). Recommendation: yes.
