`TownSheet` displays a Depth 1 Clear glass summary panel for a selected harbor on the chart (`web/src/tideline/TownSheet.tsx`).

## Depth 1 glass styling and layout

- The panel uses `.tideline-glass-place` and `.tideline-type` so the live chart stays visible behind the glass.
- On viewports narrower than `md`, the panel sits at the bottom (`inset-x-3 bottom-3 max-h-[52dvh] overflow-y-auto`) and registers with `useBottomSheetObstacle` so floating controls clear its top edge.
- On `md` and wider viewports, the panel floats on the upper left below the top bar (`md:top-20 md:left-3 md:right-auto md:max-h-[calc(100%-6rem)] md:w-96`).
- The heading displays `town.municipality` or `town.name` in `text-tideline-abyss`.
- When `town.logoUrl` holds an approved `/api/v1/` Authority Logo path, `AuthorityLogo` renders that image beside the heading with accessible alt text.
- Unvalidated logo URLs and missing logos render no image and no broken icon.
- The secondary metadata line displays `town.state` and `town.season` in `text-tideline-slate`.
- When `town.color` is present, a decorative swatch dot appears beside the heading. Color identifies the town only and never fills a primary button.

## Props

- `town` (`TownSheetTown`): GeoJSON town properties (`geoid`, `name`, `state`, `slug`, `municipality`, `color`, `logoUrl`, `website`, `vhfChannel`, `season`, `description`, `waitlistCount`).
- `harborData` (`TownSheetHarborData | null`, optional): public harbor map data that supplies the `moorings` feature collection.
- `loadingHarbor` (`boolean`, optional): displays `—` for the three counts while harbor data loads.
- `onClose` (`() => void`): runs when the user activates the close button.
- `onShowMoorings` (`(slug: string) => void`, optional): runs when the user activates `Show the moorings`. If omitted, `Show the moorings` links to `/${slug}`.
- `canManage` (`boolean`, optional): displays **Manage `<Authority>`** linking to `/<slug>/console/permits?tab=queue` for Admins of that Authority and Superusers.
- `superAdmin`, `curationBusy`, `onAddToPierKeeper`, `onSetHidden` (optional): display Superuser curation actions on unlinked towns.
- `className` (`string`, optional): adds extra CSS classes to the outer `<section>`.

## Active vs. listed states

### Active town (`town.slug` present)

- Displays the `StateGlyph` `held` mark with the label `Runs on PierKeeper`.
- Displays a mobile-only (`md:hidden`) VHF badge (`VHF Ch <vhfChannel>`) when `town.vhfChannel` is present.
- Computes three counts from `harborData` and `town`, formatted with `.tideline-tabular`:
  - `Moorings`: total count of features in `harborData.moorings`.
  - `Open`: count of mooring features with `available === true` or `status === "available"`.
  - `Waitlist`: `town.waitlistCount ?? 0`.
- While `loadingHarbor` is `true`, all three counts display `—`.
- Renders the primary Chart magenta link `Request a mooring` (`bg-tideline-magenta hover:bg-tideline-magenta-hover text-white`) to `/${slug}/apply`.
- Renders the secondary action `Show the moorings` as a callback button or a link to `/${slug}`.
- When `canManage` is true, renders **Manage `<Authority>`** linking to `/${slug}/console/permits?tab=queue`.

### Listed harbor (`town.slug` absent)

- Displays the `StateGlyph` `open` mark with the label `Listed harbor`.
- Displays the notice `This harbor is listed on the chart and does not run on PierKeeper yet.`
- When `town.website` is present, `safeWebsiteUrl` checks that the protocol is `http:` or `https:` before rendering the external link `Visit town website`.
- Invalid or unsafe protocols (`javascript:`, `data:`, `vbscript:`, `ftp:`) produce no link.

## Accessibility

- The outer `<section>` sets `role="region"` and `aria-label` to the display title.
- The close `<button type="button">` sets `aria-label="Close town sheet"` and meets the 44 by 44 px minimum target size (`h-11 w-11`).
- Interactive controls use `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta`.
- While `loadingHarbor` is `true`, the counts `<dl>` sets `aria-busy="true"` and a `role="status"` element announces `Loading harbor counts.`.
- Text uses `text-tideline-abyss`, `text-tideline-slate`, and white on `bg-tideline-magenta` to keep WCAG 2.2 AA contrast over Clear glass.
