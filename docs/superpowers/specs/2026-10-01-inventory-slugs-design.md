# Inventory slugs and a public inventory page (design)

Date: 2026-10-01. Status: approved (option B). Builds on the inventory slice-1 and import specs.

## Goal

Every inventory tree (a root node) has a URL slug, like a permit type: "Kayak racks" →
`kayak-racks`. Staff use readable admin URLs, and the town shares a public page per tree.

- Admin: `/admin/inventory/kayak-racks` (replaces `/admin/inventory/<uuid>`).
- Public: `/inventory/kayak-racks` — that tree's locations, counts, map and "Apply for this".
- `/available` stays the overview and links each tree to its page.

## Rules (same as permit-type slugs)

- `inventory_nodes.slug text NOT NULL DEFAULT ''`; roots only (a group/unit keeps '').
  Partial unique index `inventory_nodes_tenant_slug_key ON (tenant_id, slug) WHERE slug <> ''`.
- Format `^[a-z0-9]+(?:-[a-z0-9]+)*$` (the shared `internal/slug` helpers), ≤ 80 chars.
- On root create (incl. the import's new root and Duplicate of a root): an omitted slug is
  derived from the name (`slug.Slugify`); on collision append `-2`, `-3`, … (server-side).
- A supplied slug is normalized (lower/trim) and validated: malformed → 400 `field: slug`;
  taken → 409 `field: slug` "kayak-racks is already used by Kayak racks.".
- Renaming a root never changes its slug; the slug changes only when edited explicitly.
- A slug on a non-root → 400 `field: slug`.
- Migration 0081 backfills every existing root from its name with the same dedupe loop
  (mirrors 0031 for permit types). Down drops index + column.

## API

- `InventoryRoot` and `InventoryNode` carry `slug` (required; '' on non-roots).
- `POST /admin/inventory {name, slug?}`; `PATCH /admin/inventory/nodes/{id} {slug?}` (roots).
- `GET /admin/inventory/by-slug/{slug}` → `InventoryTree` (404 unknown). The existing
  `GET /admin/inventory/{rootId}` stays.
- Public `GET /inventory/by-slug/{slug}` (tenant required, auth optional, apex 404) →
  `PublicInventory {root: {id, name, slug}, traitDefs, nodes, permitTypes: [{id, name, slug,
  nodeIds}]}`: the tree's ACTIVE nodes with counts (no holder, retired pruned, same as the
  public read), and the active permit types that sell from it, each with the linked node ids
  (so the web knows which types sell a given unit). Unknown slug, a retired root, or a tree
  no active type sells → 404.
- Audit: slug changes are part of the existing `inventory.node.update` / root-create rows.

## Web

- Admin routes: `/admin/inventory/:slug`. The page resolves by slug; a UUID in the path
  (old links, bookmarks) still works: it reads by id and `navigate(replace)` to the slug URL.
  Every in-app link (list rows, import result, permit-type "Sells from", unit holder pages)
  uses the slug URL.
- Builder: the root's panel shows a **Link** field (slug) with the public URL beside it
  ("Public page: /inventory/kayak-racks", copy button), saved with SaveButton; 409/400
  inline. New inventory (list page) and the import wizard's new-root name: slug auto-filled
  from the name (`lib/slugify`), editable until saved.
- Public page `/inventory/:slug` (`pages/InventoryPage.tsx`, `usePageTitle(root name)` after
  load, "Places" while loading): heading = root name; the `InventoryBrowser` (public mode)
  with the harbor map; for an open unit, "Apply for this" → `/apply/{typeSlug}?unit={id}`;
  when several permit types sell that unit, one button per type ("Apply · Resident",
  "Apply · Non-resident"). Not found → a not-found state with a link to `/available`.
- `/available`: each tree heading links to `/inventory/{slug}`.
- `internal/webui` routeTable: `/inventory/:slug` → "Places" (static, no DB lookup, per
  convention #13); `/admin/inventory/:slug` stays "Inventory".

## Tests

- Migration 0081 up/down + backfill with a name collision (two roots "Kayak racks" →
  `kayak-racks`, `kayak-racks-2`) + uniqueness.
- Service/e2e: create derives; create with explicit slug; collision suffix on derive; 409 on
  an explicit taken slug; 400 malformed / on non-root; rename keeps slug; PATCH slug; import's
  new root gets a slug; by-slug admin read; public by-slug read (no holder; retired pruned;
  permitTypes with nodeIds; 404 unknown / no active type; apex 404).
- Web: admin route by slug + UUID redirect; slug field save + 409; public page renders the
  tree, Apply link per type (one and two types), not-found; `/available` links; routeTable.
