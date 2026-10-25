-- A group can share its own map point with every place beneath it: a kayak rack sits at one
-- location and all its spots are at that same spot. shares_location is a flag, never a copy —
-- the spots keep no point of their own, so moving the group's point moves them with it.
ALTER TABLE inventory_nodes
  ADD COLUMN shares_location boolean NOT NULL DEFAULT false;
