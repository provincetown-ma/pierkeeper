# Console shell (Depth 3 Desk)

- **Date:** Dec 9, 2026
- **Status:** Implementation brief for issue #349 (D1/D2 confirmed). Replaces legacy blue `AdminBar` and white `AdminSidebar` in `web/src/nav/`.
- **Input:** `docs/designs/console-navigation/README.md`, `web/mock/prototypes/console-navigation/ConsoleNavigationApp.tsx`, and `docs/design-system/brief.md` (sections 3 and 4).
- **Design system:** Harbor Master (https://claude.ai/artifact/HE3JmkK3ETxKqyQEja5N3D) and `docs/design-system/`.
- **Prototype source:** `web/mock/prototypes/console-navigation/ConsoleNavigationApp.tsx`

This brief promotes the Depth 3 hovering Console shell from `docs/designs/console-navigation/` into production navigation (`web/src/nav/AppLayout.tsx`, `web/src/nav/AdminNav.tsx`, `web/src/nav/AdminNav.css`, `web/src/nav/AdminMenu.tsx`).

## 1. The screens

| File | Source | Width | State | What it shows |
| --- | --- | --- | --- | --- |
| `screens/console-desktop.png` | `ConsoleNavigationApp.tsx` | 1440 px | Authority Admin | Depth 3 hovering Console sheet over frosted chart (`tideline-veil-desk`), `Provincetown Harbor` + `Console` badge, Chart magenta `+ Issue a permit` action, `×` return to chart button, and Authority sidebar (`Helm Station`, `Manifest`, `Engine Room`). |
| `screens/console-superuser-desktop.png` | `ConsoleNavigationApp.tsx` | 1440 px | Superuser | Unified Console showing `Platform`, `Compliance`, and `Tracker` sections alongside Authority sections and Option A audit notice. |
| `screens/console-blocked-desktop.png` | `ConsoleNavigationApp.tsx` | 1440 px | Blocked (Customer) | Guard card (`Blocked from Console`) on `tideline-glass-desk` over `tideline-veil-desk` with `Return to chart` action. |
| `screens/console-phone.png` | `ConsoleNavigationApp.tsx` | 390 px | Phone default | 390 px hovering Console sheet with hamburger menu button, `Console` badge, `×` return button, and frosted chart margin. |
| `screens/console-drawer-phone.png` | `ConsoleNavigationApp.tsx` | 390 px | Phone drawer open | 390 px phone view with the Console navigation drawer open over the sheet body. |

## 2. Layout and depth

Depth 3 (`Desk`) places the Console in a hovering sheet over a static frosted chart:

1. The outer wrapper sets `.tideline-surface` (`#EDF0EF` Fog ground, `#0D1B1E` Abyss ink) and `.tideline-type` (Geist `13.5px`, `1.45` line height), renders `ImpersonationBar` above when active, and offsets the shell by `--env-banner-h` and `--impersonation-bar-h`.
2. `ChartBackdrop` renders the full-bleed nautical chart (`#F6F9F9` Deep ground) below `--env-banner-h` and `--impersonation-bar-h` (`print:hidden`).
3. `.tideline-veil-desk` (`70%` Paper veil, `26px` blur) frosts the chart behind the sheet.
4. A centered `.tideline-glass-desk` sheet (`max-w-6xl`, `rounded-2xl`, `border-t-[3px] border-t-tideline-abyss`) holds `AdminBar`, `AdminSidebar`, and the `<Outlet />` scroll pane (`bg-tideline-fog/60`), clearing print layout for CG-2554.

## 3. Main design decisions

1. **One hovering Console shell (#349, D1):** Promote the Depth 3 hovering Console sheet from `console-navigation` instead of keeping the legacy ocean-blue `AdminBar` and white `AdminSidebar`.
2. **Three ways back to the chart:** Clicking the frosted chart margin outside the sheet, clicking `×` (`Return to chart`), or pressing `Esc` navigates back to `"/"` (the harbor chart in a town, or the Region chart at the root). Open modal dialogs (`[role="dialog"][aria-modal="true"]`), open `NotificationBell` popovers, and open phone drawers close on `Esc` before dismissing the Console.
3. **Tideline palette and type:** Use Abyss (`#0D1B1E`), Slate (`#3F5157`), Muted (`#5F7075`), Paper (`#FBFCFB`), Fog (`#EDF0EF`), Line (`#D9E0E0`), Geist (`.tideline-type`), and Chart magenta (`#C8197C`, hover `#A8146A`) for primary actions (`+ Issue a permit`, `Save order`, focus rings).
4. **Keep existing navigation groups and permissions:** Preserve `Helm Station`, `Manifest`, and `Engine Room` for town admins and `Platform`, `Compliance`, and `Tracker` for superusers across both town and root Consoles (`#421`), along with `sales.record` gating, `NotificationBell`, `AdminMenu` autosaved ordering, and `--env-banner-h` + `--impersonation-bar-h` offsets.
5. **Phone drawer at 390 px:** Below `md`, `AdminBar` toggles `AdminSidebar` as an overlay drawer inside the sheet with a tap-outside scrim. Navigating closes the drawer automatically.
6. **Phased page rollout (D2):** Migrate the Console shell first (`#349`), then Authorities (`#547`), Accounts (`#418`), and Compliance (`#548`). Tracker pages (`#314`) already follow Tideline.

## 4. Tweaks

- **Authority vs. root context:** Town routes show `{tenant.name}` and town action links (`+ Issue a permit`, `+ Sell a Product`, `NotificationBell`). Root routes show `PierKeeper` and superuser groups (`Platform`, `Compliance`, `Tracker`).
- **Environment and impersonation bar offsets:** When `--env-banner-h` or `--impersonation-bar-h` is non-zero, the backdrop, veil, and sheet height subtract both variables.

## 5. Fits with

- `docs/design-system/brief.md`: follows Depth 3 Desk materials, Chart magenta primary actions, and Geist typography.
- `docs/design-system/README.md`: updated in the same change to replace the legacy ocean-blue `AdminBar` description with the Tideline Console shell.
- `docs/designs/console-navigation/README.md`: retains the interactive mock prototype for reference.

## 6. Not designed yet

- Inner Console page restyling for Authorities (`#547`), Accounts (`#418`), and the 9 Compliance pages (`#548`).

## 7. Data in the mockups

The screenshots in `screens/` render the synthetic fixtures from `web/mock/store.ts` (`Provincetown Harbor`, `Jane Doe`, `Sam Carter`, `Pat Quinn`, `hm@provincetown-ma.gov`, `pete@pierkeeper.com`).

## 8. Changes

- Dec 9, 2026: promoted the `console-navigation` Depth 3 hovering Console shell into `docs/designs/console/` with 5 screenshots for issue #349.
