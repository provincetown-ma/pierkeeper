#!/usr/bin/env bash
# build.sh: builds the New England town files from Census TIGER/Line county subdivisions.
# It writes a 10 m boundary file (new-england.geojson.gz) and a 25 m display file
# (new-england-display.geojson.gz) under backend/internal/towns/.
#
# Run it by hand when the Census publishes a new year (change `year`), check the result, and
# commit both files. The next deploy imports them: /migrate compares the combined SHA-256 of
# both files with the last import (internal/towns). The script needs the network, curl, unzip,
# gzip, jq and pnpm. It runs mapshaper 0.7.96 through `pnpm dlx`. mapshaper is not a project
# dependency, so the web build does not install it.
#
#   scripts/towns/build.sh
#
# What it does:
#   1. Downloads the county subdivisions of CT (09), ME (23), MA (25), NH (33), RI (44) and
#      VT (50). These files are not clipped at the shore, so a coastal town covers its waters.
#   2. Downloads the Census TIGER/Line COASTLINE shapefile (tl_<year>_us_coastline.zip).
#   3. Drops the rows with COUSUBFP 00000 ("county subdivision not defined": open water).
#   4. Keeps six properties: geoid (10 digits), name, state (two letters), lsad, namelsad, and coastal.
#   5. Projects both layers to WGS 84 and marks coastal = true where the coastline intersects a
#      town polygon before cleaning and simplifying.
#   6. Cleans overlapping arcs so shared borders align.
#   7. Simplifies to about 10 m and writes new-england.geojson.gz with 5 decimals (about 1 m).
#   8. Simplifies to about 25 m and writes new-england-display.geojson.gz with 5 decimals.
#   9. Compresses both files with `gzip -n` (no name, no time) for deterministic bytes.
# The 10 m file must stay under 5 MB. The 25 m display file must stay under 2 MB.
#
# Second step, by hand, after each run: build both test fixtures from the new files. Each
# fixture holds Provincetown (2500155500), Truro (2500170605) and Wellfleet (2500174385).
# The tests of internal/towns, internal/api, and internal/previewdb import them. Run from the
# repository root:
#
#   for pair in "new-england.geojson.gz:three-towns.geojson.gz" "new-england-display.geojson.gz:three-towns-display.geojson.gz"; do
#     src="${pair%%:*}"; dst="${pair##*:}"
#     gzip -dc "backend/internal/towns/$src" \
#       | jq -c '{type: "FeatureCollection", features: [.features[] | select(.properties.geoid == "2500155500" or .properties.geoid == "2500170605" or .properties.geoid == "2500174385")]}' \
#       | gzip -9 -n > "backend/internal/towns/testdata/$dst"
#     gzip -dc "backend/internal/towns/testdata/$dst" | jq -c '[.features[].properties.name] | sort'
#   done
#
# Both checks must print ["Provincetown","Truro","Wellfleet"]. Commit all four files.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
out="$root/backend/internal/towns/new-england.geojson.gz"
display_out="$root/backend/internal/towns/new-england-display.geojson.gz"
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

coast_zip="$work/tl_${year}_us_coastline.zip"
curl -fsSL -o "$coast_zip" "https://www2.census.gov/geo/tiger/TIGER${year}/COASTLINE/tl_${year}_us_coastline.zip"
mkdir "$work/coastline"
unzip -q "$coast_zip" -d "$work/coastline"

CI=true pnpm dlx mapshaper@0.7.96 -i "${shps[@]}" combine-files \
  -merge-layers force name=towns \
  -filter 'COUSUBFP != "00000"' \
  -each 'geoid = GEOID, name = NAME, state = STATEFP == "09" ? "CT" : STATEFP == "23" ? "ME" : STATEFP == "25" ? "MA" : STATEFP == "33" ? "NH" : STATEFP == "44" ? "RI" : "VT", lsad = LSAD, namelsad = NAMELSAD' \
  -filter-fields geoid,name,state,lsad,namelsad \
  -proj wgs84 target=towns \
  -i "$work/coastline/tl_${year}_us_coastline.shp" name=coastline \
  -proj wgs84 target=coastline \
  -divide target=coastline source=towns fields=geoid \
  -filter 'geoid != null' target=coastline \
  -each 'is_coastal = true' target=coastline \
  -join target=towns source=coastline keys=geoid,geoid fields=is_coastal \
  -each 'coastal = Boolean(is_coastal)' target=towns \
  -filter-fields geoid,name,state,lsad,namelsad,coastal target=towns \
  -drop target=coastline \
  -target towns \
  -clean snap-interval=0.00003 \
  -simplify interval=10 keep-shapes \
  -snap precision=0.00001 fix-geometry \
  -clean \
  -o format=geojson precision=0.00001 "$work/new-england.geojson" \
  -simplify interval=25 keep-shapes \
  -snap precision=0.00001 fix-geometry \
  -clean \
  -o format=geojson precision=0.00001 "$work/new-england-display.geojson" < /dev/null

gzip -9 -n -c "$work/new-england.geojson" > "$out"
gzip -9 -n -c "$work/new-england-display.geojson" > "$display_out"
size=$(wc -c < "$out" | tr -d ' ')
count=$(gzip -dc "$out" | jq '.features | length')
display_size=$(wc -c < "$display_out" | tr -d ' ')
display_count=$(gzip -dc "$display_out" | jq '.features | length')
echo "build: wrote $out: $count towns, $size bytes"
echo "build: wrote $display_out: $display_count towns, $display_size bytes"
if [ "$count" -ne "$display_count" ]; then
  echo "build: town count mismatch ($count vs $display_count)." >&2
  exit 1
fi
if [ "$size" -ge 5000000 ]; then
  echo "build: $out is 5 MB or more. Raise the simplify interval and run again." >&2
  exit 1
fi
if [ "$display_size" -ge 2000000 ]; then
  echo "build: $display_out is 2 MB or more. Raise the display simplify interval and run again." >&2
  exit 1
fi
