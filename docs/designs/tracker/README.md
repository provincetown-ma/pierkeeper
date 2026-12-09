# Tracker pages (Tideline design)

- **Date:** Dec 9, 2026
- **Status:** Built for issue `#314`. Code in [`web/src/tracker/`](../../../web/src/tracker/) matches this design.
- **Issue:** `#314`
- **Input:** [`docs/designs/tracker-charts/`](../tracker-charts/README.md), [`docs/design-system/brief.md`](../../design-system/brief.md), [`docs/design-system/README.md`](../../design-system/README.md)
- **Design system:** [`docs/design-system/`](../../design-system/README.md) and [`web/src/tideline/`](../../../web/src/tideline/tideline.css)
- **Mockup:** [`docs/designs/tracker/mockup.html`](./mockup.html)

This folder extends [`docs/designs/tracker-charts/`](../tracker-charts/README.md) to cover every page in the tracker.

## 1. The screens

| File | Page | Width | What it shows |
|---|---|---|---|
| `screens/list-desktop.png` | `Items` (`/console/tracker`) | 1440 px | Tideline Fog workspace inside `PageShell`, `LaunchSummaryStrip`, shape-plus-word badges, mono `#12` numbers, and Chart magenta `New item` button. |
| `screens/list-phone.png` | `Items` (`/console/tracker`) | 390 px | Responsive filters, stacked summary strip, and full-width item rows on a phone. |
| `screens/board-desktop.png` | `Items` (`/console/tracker?view=board`) | 1440 px | Seven-column board on `Deep` (`#F6F9F9`) with `Paper` (`#FBFCFB`) cards and Chart magenta borders on stale columns and cards. |
| `screens/board-phone.png` | `Items` (`/console/tracker?view=board`) | 390 px | Side-scrolling 15 rem columns on a phone without stacking or page overflow. |
| `screens/new-desktop.png` | `New tracker item` (`/console/tracker/new`) | 1440 px | Feature/bug template form on a `Paper` card with mono areas and a Chart magenta `File the item` button. |
| `screens/new-phone.png` | `New tracker item` (`/console/tracker/new`) | 390 px | Single-column form layout with responsive action buttons on a phone. |
| `screens/detail-desktop.png` | `Item detail` (`/console/tracker/:number`) | 1440 px | Two-column GitHub mirror detail with `Description`, `Board column` autosave, `GitHub pull requests`, and `Comments and history`. |
| `screens/detail-phone.png` | `Item detail` (`/console/tracker/:number`) | 390 px | Single-column stack of detail cards and timeline on a phone. |
| `screens/api-keys-desktop.png` | `Tracker API keys` (`/console/tracker/api-keys`) | 1440 px | One-time key notice with Chart magenta border and `Copy` button, create key form, and key list with mono hints. |
| `screens/api-keys-phone.png` | `Tracker API keys` (`/console/tracker/api-keys`) | 390 px | Stacked fresh-key notice, create form, and key list on a phone. |
| `screens/unsubscribe-desktop.png` | `Unsubscribe` (`/unsubscribe`) | 1440 px | Tideline `AuthShell` card over `ChartBackdrop` with `Notice` and Chart magenta `Unsubscribe` button. |
| `screens/unsubscribe-phone.png` | `Unsubscribe` (`/unsubscribe`) | 390 px | Centered Tideline `AuthShell` card on a phone. |

See [`docs/designs/tracker-charts/`](../tracker-charts/README.md) for the `Progress` (`/console/tracker/progress`) charts screenshots (`screens/progress-desktop.png` and `screens/progress-phone.png`).

## 2. Main design decisions

1. **Scoped Tideline opt-in inside `PageShell`:** `TrackerList`, `TrackerNew`, `TrackerItemPage`, and `TrackerApiKeys` keep `PageShell` (`maxWidth="max-w-none"`). They wrap their content in `.tideline-surface` and `.tideline-type`. Other platform console pages stay unchanged until `#349`.
2. **Tideline palette on Fog and Paper:** Tracker workspaces use `Fog` (`#EDF0EF`) ground, `Paper` (`#FBFCFB`) cards, `Deep` (`#F6F9F9`) board columns, `Line` (`#D9E0E0`) hairlines, `Abyss` (`#0D1B1E`) ink, and `Slate` (`#3F5157`) or `Muted` (`#5F7075`) secondary text.
3. **Chart magenta only where a person must act:** Chart magenta (`#C8197C`) fills primary action buttons (`New item`, `File the item`, `Create GitHub issue`, `Add the link`, `Attach the file`, `Add the comment`, `Create key`, `Copy`, `Unsubscribe`, and `Sync GitHub` when sync is needed) and marks `P1`, `Staging review`, `Ready to promote`, stale age limits, and one-time API key notices.
4. **Shape first, never color alone:** Every status, kind, priority, GitHub state, pull request state, and area badge pairs a Tideline `StateGlyph` or SVG shape with its visible word.
5. **Geist and Geist Mono typography:** Body text uses `Geist` (`13.5 px` on `1.45`). Item numbers (`#12`), area names, GitHub links, pull request branches, and API key tokens use `Geist Mono` (`.tideline-mono`). Counts and timestamps use `.tideline-tabular`.
6. **Public `Unsubscribe` uses `AuthShell`:** `TrackerUnsubscribe` uses `AuthShell` (`ChartBackdrop`, `.tideline-glass-task`, `Notice`, and Chart magenta button) with Tideline link colors.

## 3. Interactive mockup

Open [`docs/designs/tracker/mockup.html`](./mockup.html) in any browser over `file://`. No server is required.

You can use the top bar to switch between screens (`Items · List`, `Items · Board`, `Progress`, `New item`, `Detail · GitHub`, `Detail · Local`, `API keys`, `Unsubscribe`) and viewport widths (`Desktop 1440 px`, `Phone 390 px`).

## 4. Fits with

- [`docs/design-system/brief.md`](../../design-system/brief.md): follows the Tideline color tokens, typography, shape-first glyphs, and magenta action rule.
- [`docs/designs/tracker-charts/README.md`](../tracker-charts/README.md): keeps the `Progress` page and the compact `LaunchSummaryStrip` on `Items`.
- [`web/src/tideline/`](../../../web/src/tideline/StateGlyph.tsx): reuses `tideline.css`, `fonts.css`, `tokens.ts`, and `StateGlyph`.

## 5. Not designed yet

- Moving the console `OceanBar`, `AdminSidebar`, and `PageShell` to the Depth 3 Desk shell (`#349`).
- Scoped agent API keys UI (`#423`).

## 6. Data in the mockups

All tracker items (`#19`, `#220` to `#314`), pull requests (`#512`), API keys, and reporter names are sample data.

## 7. Changes

- Dec 9, 2026: created full Tideline tracker design brief, interactive mockup, and 12 screenshots (`1440 px` and `390 px`) for `#314`.
