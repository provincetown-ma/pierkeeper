# Inventory GPS inheritance + missing-GPS indicator

**Date:** 2026-10-23

## Problem

Some inventory places carry their own GPS point (a floating-dock slip is in a unique
spot). Others share one location (a kayak rack sits at one place, and all its spots are
at that same place). Today every node either has its own `geom` or none, so a harbormaster
cannot say "these spots are all at the rack's location", and nothing shows which places
still have no location on the map.

## Model: effective GPS

A node's **effective GPS** resolves in order:

1. its own point (from its own `geom`); else
2. the point of the **nearest ancestor group** whose new `shares_location` flag is on and
   that has its own point; else
3. nothing — the place is "missing".

`shares_location` is a stored boolean on `inventory_nodes` (default false). It is a flag,
not a copy: the spots keep no point of their own, so moving the sharing group's point moves
them with it, and a spot given its own point later overrides the inherited one.

This covers both cases with no special-casing:

- **Kayak rack / location:** place one point on the group, turn on sharing; every spot
  beneath it resolves to that point.
- **Floating dock:** leave sharing off; each slip keeps its own point, as imported.

## The three UI pieces

1. **Missing-GPS indicator (tree rows).** A small amber "GPS missing" button on a row with
   no effective GPS. A **unit** shows it when it has no own point and inherits none. A
   **group** shows it only when it has no own point, inherits none, **and** no unit beneath
   it is placed (so a dock group whose slips are all placed does not nag, but an empty kayak
   location does). Clicking selects the row so its map is at hand.
2. **Kebab action.** On a group that has its own point, the "⋯" menu offers **"Spots inherit
   this location's GPS"** (and, once on, **"Stop sharing GPS"**). It sets `shares_location`.
3. **Detail-pane coordinates.** Next to the map, the effective point as plain text
   (`42.0506, -70.1831`), noting when it is inherited (`inherited from Washington Ave`) or an
   area center, and `No location yet` when missing.

## Scope / rules

- Sharing reaches the **whole subtree** (nearest sharing ancestor wins), not only direct
  children.
- `shares_location` may be turned **on** only for a **group that has its own `geom`**
  (else 400, field `sharesLocation`). Turning it off is always allowed.
- No new audit action or feed kind: the change rides the existing `inventory.node.update`.

## Touch points

- **Backend:** migration 0088 adds `inventory_nodes.shares_location boolean NOT NULL
  DEFAULT false`; `ListInventoryNodes` selects it; `UpdateInventoryNode` COALESCE-sets it;
  `UpdateInput.SharesLocation *bool` with the group-has-point rule; the `Node`/contract carry
  `sharesLocation`.
- **Frontend:** a pure `effectiveGps(node, nodes)` in `tree.ts`; the badge in
  `InventoryTreeList`; the menu item in `InventoryNodeActions`; the coordinate line in
  `InventoryNodePanel`. Unit tests for the helper and tests for the three UI pieces.
