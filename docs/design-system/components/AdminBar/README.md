The ocean blue bar of the admin area: "{municipality} · Management Panel", the Issue a permit and Sell a Product shortcuts, the admin bell, the email, ← Exit admin and Sign out.

- The ground is a 110° gradient `admin-ocean-start` → `admin-ocean-mid` (55%) → `admin-ocean-end`, with `shadow-admin-bar` under it. Three faint wave lines in white (4–12% opacity) cross it. The waves are decoration only (`aria-hidden`).
- The municipality name is `nav-brand` in white. The chip beside it reads **Management Panel** (or **Platform** on the apex) in `admin-chip` style: `sky-100` text on the `admin-chip` ground with a matching 1px inset ring.
- The two shortcuts are white buttons with `slate-900` text. "+ Sell a Product" shows only with the `sales.record` permission. Neither shows on the apex.
- Light-text links use `sky-50` (Exit admin) and `sky-100` (Sign out, the email). They hover to `admin-hover`. Focus is a 2px `sky-100` outline, offset 3px. Clicking **← Exit admin** navigates to `"/"` in both a town and the platform console.
- The bell lists the municipality's action items, with a `red-600` count (over 99 reads "99+"). Its icon is `sky-100` and it hovers to `admin-hover`, like the bar's other light buttons.
- The Management Panel chip and side menu identify the admin area. The user banner is sea-green. Both areas share static waves through `OceanBar`.
- On a phone the bar shows a menu button that opens the side menu as a drawer, the name drops to 14px with the chip under it, and the shortcuts and Sign out hide. This preview shows the desktop width.
- The consumer provides the municipality name, the email, whether the person may sell, and the action-item count.

Hand-written from `web/src/nav/AdminNav.tsx`, `web/src/nav/AdminNav.css`, `web/src/nav/OceanBar.tsx` and `web/src/nav/NotificationBell.tsx` (staging@11e6bd4).
