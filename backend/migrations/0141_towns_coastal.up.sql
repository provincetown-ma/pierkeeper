-- Coastal flag on New England towns (#425). Computed from Census TIGER/Line COASTLINE in
-- scripts/towns/build.sh and synced during /migrate. harbor_app keeps SELECT only (no UPDATE).
ALTER TABLE towns ADD COLUMN coastal boolean NOT NULL DEFAULT false;
