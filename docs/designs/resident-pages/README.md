# Resident pages (Tideline Glass Task sheet)

**Date:** Dec 9, 2026
**Status:** Implementation brief for issue #347.
**Input:** `docs/designs/tideline/screens/layers-desktop.png` (Depth 2 Task) and `docs/design-system/brief.md`.

This folder defines the Tideline layout and surfaces for all signed-in Customer routes (`/account`, `/account/*`, `/applications`, `/permits/:key`, and `/invoices/:id`).

## 1. Glass Task sheet over the chart

All Customer routes render inside a Depth 2 Glass Task sheet over `ChartBackdrop`:

1. `AppLayout` wraps the viewport with `.tideline-surface`, `.tideline-type`, `ImpersonationBar`, and `ChartBackdrop`.
2. `.tideline-veil-task` (`data-resident-veil="1"`) blurs the chart behind the sheet.
3. On desktop (`sm:` and up), fine outer margins (`sm:p-3 lg:p-4`) keep the frosted chart visible around the sheet. Clicking the frosted margin or pressing `Esc` returns the Customer to `/`.
4. On mobile (`< 640 px`), outer margins collapse to zero (`p-0 rounded-none`) so the sheet fills the screen. A top swipe handle lets the Customer swipe down or tap **Back to chart** to return to `/`.

## 2. Resident bar

- Non-floating `ResidentBar` inside the sheet uses Paper (`#FBFCFB` at 92% opacity) with a `1 px` Line (`#D9E0E0`) bottom border, `PierKeeperMark`, and `← Chart`.
- Active links use `bg-tideline-abyss/8 text-tideline-abyss`. Inactive links use `text-tideline-slate`.
- The balance pill uses Chart magenta (`#C8197C`) only when money is due. Unbilled balances use Fog (`#EDF0EF`) with Slate ink.

## 3. Customer pages

- All Customer pages use Paper (`bg-tideline-paper`) cards on Fog (`bg-tideline-fog`), `1 px` Line (`border-tideline-line`) borders, and Abyss/Slate ink.
- Status badges pair `StateGlyph` with a short label.
- Chart magenta (`#C8197C`) marks only items that need the Customer to act (pay an invoice, answer an information request, accept an offer, or fix missing insurance).
- Currency amounts and dates use `.tideline-tabular`.

## 4. Changes

- Dec 9, 2026: created design brief for `#347`.
