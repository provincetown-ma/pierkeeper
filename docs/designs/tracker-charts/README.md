# Tracker charts and compact summary

- **Date:** Dec 8, 2026
- **Status:** Draft for review (issue `#460`). No application code changed.
- **Issue:** `#460`
- **Input:** `/console/tracker` on staging and `docs/design-system/brief.md`
- **Design system:** `docs/design-system/`
- **Mockup:** `docs/designs/tracker-charts/mockup.html`

## 1. The screens

| File | View | Width | What it shows |
|---|---|---|---|
| `screens/charts-desktop.png` | `Charts` | 1440 px | Range bar, Launch burnup, Live column aging cards, Waiting longest list, and Cumulative flow diagram. |
| `screens/charts-phone.png` | `Charts` | 390 px | Mobile header, stacked filters, two-column KPI and aging grids, and responsive SVG charts. |
| `screens/board-strip-desktop.png` | `Board` | 1440 px | Compact status strip above the seven-column board with magenta highlights on stale columns. |
| `screens/list-strip-phone.png` | `List` | 390 px | Compact status strip wrapped above the mobile item list. |

## 2. Main design decisions

1. **Effective priority after `Staging review`:** Priority labels come off when an issue moves to `Staging review` (`docs/process/issues.md`). Each item keeps its last priority (`P1`, `P2`, or `P3`) from before `Staging review` so completed items stay in priority burnups.
2. **Compact status strip:** `List` and `Board` show one thin summary bar with `P1` launch progress and counts for `Staging review` and `Ready to promote`. The strip hides when `Charts` is open.
3. **Three-series launch burnup:** The burnup plots total scope (dashed Slate line with hollow rings), on staging or done (shaded Shoal band), and done on production (solid Abyss line with filled dots), plus a four-week pace forecast. Items closed as `Will not do` or `Duplicate` drop from total scope on the day they close.
4. **Live column aging and waiting items:** Seven cards show the item count, median age, and oldest age in each column (`Done` shows the last 14 days). `Staging review` (default limit `2` days) and `Ready to promote` (default limit `5` days) show a Chart magenta (`#C8197C`) border and ring when items exceed the limit.
5. **Cumulative flow diagram:** The stacked area chart plots daily column counts across the selected range (`30d`, `90d`, `6m`, or `All`). `Show backlog` starts unchecked so active columns stay tall and clear, and `Show done in range` starts checked.
6. **GitHub label history backfill:** Sync backfills past GitHub issue label, close, and reopen events, then records new transitions on each sync, webhook, and tracker update.
7. **Tideline rules:** Charts pair shape with color, keep Chart magenta (`#C8197C`) for stale items that need action, use `tabular-nums`, and use no emoji.

## 3. Interactive mockup

Open `docs/designs/tracker-charts/mockup.html` directly over `file://` in any browser. It compiles Tailwind styles inline and works offline with no server.

You can test these controls in the mockup:

- Switch the viewport bar between `Full width`, `Desktop 1440 px`, and `Phone 390 px`.
- Switch between `List`, `Board`, and `Charts`.
- Apply `Search`, `Source`, `Kind`, `Status`, `Priority`, and `Area` filters.
- Toggle `Keep priority after Staging review` and `Show staging band` to compare the curves.
- Change the day limits for `Staging review` and `Ready to promote` to test the magenta warning rings.
- Toggle `Show backlog` and `Show done in range` on the cumulative flow diagram.
- Move any item with its column menu in `List` or `Board` to update the strip and charts immediately.

## 4. Fits with

- `docs/design-system/brief.md`: uses Abyss (`#0D1B1E`), Slate (`#3F5157`), Paper (`#FBFCFB`), Fog (`#EDF0EF`), Line (`#D9E0E0`), Shoal (`#D2E4EB`), and Chart magenta (`#C8197C`) only for items that need action.
- `web/src/tracker/TrackerList.tsx`: extends the existing view switch (`List | Board | Charts`) and URL filter parameters.
- `docs/process/issues.md`: preserves the priority-removal rule at `Staging review` through effective priority.

## 5. Not designed yet

- Empty state for a brand-new tracker with zero items.
- Print styles for the `Charts` view.

## 6. Data in the mockup

All tracker items (`#170` to `#255`), pull requests (`#416` and `#418`), transition dates, and reporter names are synthetic sample data.

## 7. Changes

- Dec 8, 2026: initial interactive mockup, screenshots, and design brief for `#460`.
