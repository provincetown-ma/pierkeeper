#!/usr/bin/env bash
# build.sh: builds backend/internal/towns/new-england.geojson.gz, the boundary of every New
# England town, from the Census TIGER/Line county subdivisions.
#
# Run it by hand when the Census publishes a new year (change `year`), check the result, and
# commit the file. The next deploy imports it: /migrate compares the file's SHA-256 with the
# last import (internal/towns). The script needs the network, curl, unzip, gzip, jq and pnpm.
# It runs mapshaper 0.7.96 through `pnpm dlx`. mapshaper is not a project dependency, so the
# web build does not install it.
#
#   scripts/towns/build.sh
#
# What it does:
#   1. Downloads the county subdivisions of CT (09), ME (23), MA (25), NH (33), RI (44) and
#      VT (50). These files are not clipped at the shore, so a coastal town covers its waters.
#   2. Drops the rows with COUSUBFP 00000 ("county subdivision not defined": open water).
#   3. Keeps three properties: geoid (10 digits), name and state (two letters).
#   4. Simplifies to about 10 m and writes GeoJSON with 5 decimals (about 1 m).
#   5. Compresses with `gzip -n` (no name, no time), so the same input gives the same bytes.
# The file must stay under 5 MB. On 2026-11-06 it held 1,603 towns in 1,686,309 bytes.
#
# Second step, by hand, after each run: build the test fixture again from the new file. The
# fixture holds Provincetown (2500155500), Truro (2500170605) and Wellfleet (2500174385).
# The tests of internal/towns and internal/api import it. Run from the repository root:
#
#   gzip -dc backend/internal/towns/new-england.geojson.gz \
#     | jq -c '{type: "FeatureCollection", features: [.features[] | select(.properties.geoid == "2500155500" or .properties.geoid == "2500170605" or .properties.geoid == "2500174385")]}' \
#     | gzip -9 -n > backend/internal/towns/testdata/three-towns.geojson.gz
#   gzip -dc backend/internal/towns/testdata/three-towns.geojson.gz | jq -c '[.features[].properties.name] | sort'
#
# The last command must print ["Provincetown","Truro","Wellfleet"]. Commit both files.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
out="$root/backend/internal/towns/new-england.geojson.gz"
year=2024

for tool in curl unzip gzip jq pnpm; do
  if ! command -v "$tool" > /dev/null; then
    echo "build: $tool is missing. Install it and run again." >&2
    exit 1
  fi
done

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

shps=()
for fips in 09 23 25 33 44 50; do
  zip="$work/tl_${year}_${fips}_cousub.zip"
  curl -fsSL -o "$zip" "https://www2.census.gov/geo/tiger/TIGER${year}/COUSUB/tl_${year}_${fips}_cousub.zip"
  mkdir "$work/$fips"
  unzip -q "$zip" -d "$work/$fips"
  shps+=("$work/$fips/tl_${year}_${fips}_cousub.shp")
done

pnpm dlx mapshaper@0.7.96 -i "${shps[@]}" combine-files \
  -merge-layers force name=towns \
  -filter 'COUSUBFP != "00000"' \
  -each 'geoid = GEOID, name = NAME, state = STATEFP == "09" ? "CT" : STATEFP == "23" ? "ME" : STATEFP == "25" ? "MA" : STATEFP == "33" ? "NH" : STATEFP == "44" ? "RI" : "VT"' \
  -filter-fields geoid,name,state \
  -proj wgs84 \
  -simplify interval=10 keep-shapes \
  -o format=geojson precision=0.00001 "$work/new-england.geojson"

gzip -9 -n -c "$work/new-england.geojson" > "$out"
size=$(wc -c < "$out" | tr -d ' ')
count=$(gzip -dc "$out" | jq '.features | length')
echo "build: wrote $out: $count towns, $size bytes"
if [ "$size" -ge 5000000 ]; then
  echo "build: the file is 5 MB or more. Raise the simplify interval and run again." >&2
  exit 1
fi
