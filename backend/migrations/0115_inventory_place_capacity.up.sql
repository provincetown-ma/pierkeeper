-- A place says how many permits it holds (issue #276). Before this migration every unit held
-- at most one active permit, and the permit type also set a quantity. Now the quantity is on
-- the place: 1 (a kayak rack slot), a number, or NULL = no limit (a beach where the town sells
-- any number of storage permits for one spot).
ALTER TABLE inventory_nodes ADD COLUMN capacity integer DEFAULT 1;
ALTER TABLE inventory_nodes ADD CONSTRAINT inventory_nodes_capacity_check
    CHECK (capacity IS NULL OR capacity >= 1);
COMMENT ON COLUMN inventory_nodes.capacity IS
    'How many active permits a unit holds. NULL = no limit. Not used on a group.';

-- The unique index allowed one active permit on a unit. A trigger replaces it, because the
-- limit is now a column of another table. The trigger locks the unit row, so two grants for
-- one place run one after the other, then it counts the active permits. A refusal carries the
-- old constraint name, so the server maps it to the same "That spot was just taken" answer.
DROP INDEX permits_active_unit_key;
CREATE INDEX permits_active_unit_idx ON permits (inventory_unit_id)
    WHERE status = 'active' AND inventory_unit_id IS NOT NULL;

CREATE FUNCTION permits_unit_capacity_check() RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  cap integer;
  held integer;
BEGIN
  IF NEW.inventory_unit_id IS NULL OR NEW.status <> 'active' THEN
    RETURN NEW;
  END IF;
  -- A permit that already holds this place as active takes no new room.
  IF TG_OP = 'UPDATE' AND OLD.status = 'active'
     AND OLD.inventory_unit_id IS NOT DISTINCT FROM NEW.inventory_unit_id THEN
    RETURN NEW;
  END IF;
  SELECT capacity INTO cap FROM inventory_nodes WHERE id = NEW.inventory_unit_id FOR UPDATE;
  IF cap IS NULL THEN
    RETURN NEW;
  END IF;
  SELECT count(*) INTO held FROM permits
   WHERE inventory_unit_id = NEW.inventory_unit_id AND status = 'active' AND id <> NEW.id;
  IF held >= cap THEN
    RAISE EXCEPTION 'place % is full: it holds % of % permits', NEW.inventory_unit_id, held, cap
      USING ERRCODE = 'unique_violation', CONSTRAINT = 'permits_active_unit_key';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER permits_unit_capacity BEFORE INSERT OR UPDATE OF status, inventory_unit_id ON permits
    FOR EACH ROW EXECUTE FUNCTION permits_unit_capacity_check();

-- The quantity of a permit type that sells places now comes only from its places.
UPDATE permit_types SET capacity_mode = 'inventory', capacity = 0
 WHERE spatial_mode = 'inventory' AND capacity_mode <> 'inventory';
