-- Back to one active permit on a unit. The unique index cannot hold a place with two active
-- permits, so the migration stops and names the count. End or move those permits first.
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM (
    SELECT inventory_unit_id FROM permits
     WHERE status = 'active' AND inventory_unit_id IS NOT NULL
     GROUP BY inventory_unit_id HAVING count(*) > 1) shared;
  IF n > 0 THEN
    RAISE EXCEPTION '0115 down: % place(s) hold more than one active permit', n;
  END IF;
END $$;

DROP TRIGGER permits_unit_capacity ON permits;
DROP FUNCTION permits_unit_capacity_check();
DROP INDEX permits_active_unit_idx;
CREATE UNIQUE INDEX permits_active_unit_key ON permits (inventory_unit_id)
    WHERE status = 'active' AND inventory_unit_id IS NOT NULL;
ALTER TABLE inventory_nodes DROP CONSTRAINT inventory_nodes_capacity_check;
ALTER TABLE inventory_nodes DROP COLUMN capacity;
-- The permit types keep capacity_mode 'inventory': the old quantity is not recorded.
