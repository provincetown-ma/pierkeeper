-- Inventory unit codes: the town's own identity for a unit (the number on the sticker and in
-- the office, e.g. "097"). Only a unit has a code; a group keeps ''. A non-empty code is
-- unique in a municipality; many units can have no code.
ALTER TABLE inventory_nodes ADD COLUMN code text NOT NULL DEFAULT '';
CREATE UNIQUE INDEX inventory_nodes_tenant_code_key ON inventory_nodes (tenant_id, code) WHERE code <> '';
