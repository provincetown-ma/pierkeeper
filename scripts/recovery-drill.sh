#!/usr/bin/env bash
# No network, host mounts, published ports or live credentials.
set -euo pipefail
docker run --rm --network none --user postgres -i imresamu/postgis:16-3.4 bash -seu <<'DRILL'
cd /tmp
mkdir archive
initdb -D source -A trust >/dev/null
cat >>source/postgresql.conf <<'CONF'
listen_addresses = ''
unix_socket_directories = '/tmp'
archive_mode = on
archive_command = 'test ! -f /tmp/archive/%f && cp %p /tmp/archive/%f'
CONF
export PGHOST=/tmp PGDATABASE=postgres
sql() { psql -XAtq -v ON_ERROR_STOP=1 "$@"; }
pg_ctl -D source -l /tmp/log -w start
sql <<'SQL'
CREATE EXTENSION postgis;
CREATE EXTENSION postgis_raster;
CREATE ROLE harbor_app NOSUPERUSER NOBYPASSRLS;
CREATE TABLE tiles (id integer PRIMARY KEY, rast raster NOT NULL);
GRANT SELECT ON tiles TO harbor_app;
ALTER TABLE tiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE tiles FORCE ROW LEVEL SECURITY;
CREATE POLICY sample ON tiles FOR SELECT TO harbor_app USING (id = 1);
SQL
pg_basebackup -D base -X stream --checkpoint=fast
pg_verifybackup base
sql <<'SQL'
INSERT INTO tiles SELECT i, ST_AddBand(ST_MakeEmptyRaster(1,1,0,0,1), '8BUI'::text, i, 0)
FROM generate_series(1,2) i;
SELECT pg_create_restore_point('before_loss');
SQL
verify() {
  test "$(sql -c 'SELECT count(*) FROM tiles')" = 2
  test "$(sql -c 'SET ROLE harbor_app; SELECT ST_Value(rast,1,1) FROM tiles')" = 1
}
pg_dump -Fc -f /tmp/survey.dump
createdb -T template0 logical
pg_restore --exit-on-error -d logical /tmp/survey.dump
PGDATABASE=logical verify
echo "Logical restore passed"
sql -c 'DELETE FROM tiles'
test "$(sql -c 'SELECT count(*) FROM tiles')" = 0
sql -c 'SELECT pg_switch_wal()'
pg_ctl -D source -w stop
cat >>base/postgresql.conf <<'CONF'
archive_mode = off
restore_command = 'cp /tmp/archive/%f %p'
recovery_target_name = 'before_loss'
recovery_target_action = 'promote'
CONF
touch base/recovery.signal
pg_ctl -D base -l /tmp/recovery.log -w start || { cat /tmp/recovery.log; exit 1; }
for i in {1..30}; do
  if test "$(sql -c 'SELECT pg_is_in_recovery()')" = f; then break; fi
  sleep 1
done
test "$(sql -c 'SELECT pg_is_in_recovery()')" = f
verify
pg_ctl -D base -w stop
echo "Point-in-time recovery passed with raster data and row security"
DRILL
