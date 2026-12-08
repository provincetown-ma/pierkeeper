#!/usr/bin/env bash
# build.sh: builds the Tideline chart PMTiles archives for New England.
#
# Prerequisites:
#   - pmtiles CLI (https://github.com/protomaps/go-pmtiles)
#   - tippecanoe (https://github.com/felt/tippecanoe)
#   - ogr2ogr (GDAL)
#   - curl, unzip, jq
#   - aws CLI (optional; needed only when S3_BUCKET is set)
#
# Optional environment variables:
#   OUT_DIR           Output directory for .pmtiles files (default: <repo>/dist/chart-tiles)
#   PROTOMAPS_SOURCE  Protomaps PMTiles URL or local path (default: latest Protomaps build)
#   NOAA_ENC_URLS     Space-separated NOAA ENC zip URLs (default: CT, MA, ME, NH, RI ENCs)
#   NE_BATHY_URL      Natural Earth 10 m bathymetry L_0 zip URL
#   S3_BUCKET         Target bucket name; when set, uploads both files to s3://$S3_BUCKET/chart-tiles/
#   S3_ENDPOINT       Optional S3 endpoint URL for aws s3 cp (for example Cloudflare R2)
#
# Usage:
#   scripts/chart/build.sh
#   S3_BUCKET=my-bucket scripts/chart/build.sh

set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/../.." && pwd)

out_dir="${OUT_DIR:-$repo_root/dist/chart-tiles}"
bbox="-74.0,40.5,-66.5,47.6"
bbox_args=(-74.0 40.5 -66.5 47.6)
ne_bathy_url="${NE_BATHY_URL:-https://naciscdn.org/naturalearth/10m/physical/ne_10m_bathymetry_L_0.zip}"
noaa_enc_urls="${NOAA_ENC_URLS:-https://charts.noaa.gov/ENCs/ME_ENCs.zip https://charts.noaa.gov/ENCs/NH_ENCs.zip https://charts.noaa.gov/ENCs/MA_ENCs.zip https://charts.noaa.gov/ENCs/RI_ENCs.zip https://charts.noaa.gov/ENCs/CT_ENCs.zip}"

for tool in pmtiles tippecanoe ogr2ogr curl unzip jq; do
  if ! command -v "$tool" > /dev/null 2>&1; then
    echo "build: $tool is missing. Install it and run again." >&2
    exit 1
  fi
done

if [ -n "${S3_BUCKET:-}" ] && ! command -v aws > /dev/null 2>&1; then
  echo "build: aws is missing. Install the AWS CLI or unset S3_BUCKET." >&2
  exit 1
fi

mkdir -p "$out_dir"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

protomaps_source="${PROTOMAPS_SOURCE:-}"
if [ -z "$protomaps_source" ]; then
  latest_key=$(curl -fsSL "https://build-metadata.protomaps.com/builds.json" | jq -r 'sort_by(.key) | last | .key')
  if [ -z "$latest_key" ] || [ "$latest_key" = "null" ]; then
    echo "build: cannot resolve latest Protomaps build key; set PROTOMAPS_SOURCE." >&2
    exit 1
  fi
  protomaps_source="https://build.protomaps.com/${latest_key}"
fi

echo "build: extracting Protomaps New England archive from $protomaps_source"
protomaps_out="$out_dir/protomaps-new-england.pmtiles"
pmtiles extract "$protomaps_source" "$protomaps_out" --bbox="$bbox" --maxzoom=14

echo "build: downloading Natural Earth 10 m bathymetry"
ne_zip="$work/ne_10m_bathymetry_L_0.zip"
curl -fsSL -o "$ne_zip" "$ne_bathy_url"
mkdir -p "$work/ne"
unzip -q "$ne_zip" -d "$work/ne"
ne_shp=$(find "$work/ne" -name "*.shp" | head -n 1)
if [ -z "$ne_shp" ]; then
  echo "build: Natural Earth shapefile is missing from $ne_bathy_url." >&2
  exit 1
fi

ogr2ogr -f GeoJSONSeq -t_srs EPSG:4326 -clipdst "${bbox_args[@]}" \
  "$work/ne_bathy.geojsonl" "$ne_shp"

combined="$work/shoals.geojsonl"
jq -c '. + {"properties": {}, "tippecanoe": {"layer": "shoals", "minzoom": 0, "maxzoom": 7}}' \
  "$work/ne_bathy.geojsonl" > "$combined"

echo "build: downloading and extracting NOAA ENC DEPARE shoals (DRVAL2 <= 5.5 m)"
mkdir -p "$work/enc"
enc_index=0
depare_raw="$work/depare_raw.geojsonl"
: > "$depare_raw"

for url in $noaa_enc_urls; do
  enc_index=$((enc_index + 1))
  enc_zip="$work/enc_${enc_index}.zip"
  enc_dir="$work/enc/part_${enc_index}"
  mkdir -p "$enc_dir"
  curl -fsSL -o "$enc_zip" "$url"
  unzip -q "$enc_zip" -d "$enc_dir"

  while IFS= read -r -d '' cell; do
    cell_out="$work/cell.geojsonl"
    rm -f "$cell_out"
    if ogr2ogr -f GeoJSONSeq -t_srs EPSG:4326 -clipdst "${bbox_args[@]}" \
      -where "DRVAL2 <= 5.5" "$cell_out" "$cell" DEPARE > /dev/null 2>&1; then
      if [ -s "$cell_out" ]; then
        cat "$cell_out" >> "$depare_raw"
      fi
    fi
  done < <(find "$enc_dir" -name "*.000" -print0)
done

if [ -s "$depare_raw" ]; then
  depare_dissolved="$work/depare_dissolved.geojsonl"
  if ogr2ogr -f GeoJSONSeq "$depare_dissolved" "$depare_raw" \
    -dialect SQLite -sql "SELECT ST_Union(geometry) AS geometry FROM depare_raw" > /dev/null 2>&1; then
    depare_final="$depare_dissolved"
  else
    # Fallback when GDAL lacks SpatiaLite ST_Union; tippecanoe merges adjacent polygons below.
    depare_final="$depare_raw"
  fi
  jq -c '. + {"properties": {}, "tippecanoe": {"layer": "shoals", "minzoom": 6, "maxzoom": 14}}' \
    "$depare_final" >> "$combined"
else
  echo "build: warning: no NOAA ENC DEPARE features found with DRVAL2 <= 5.5 m." >&2
fi

echo "build: generating shoals-new-england.pmtiles"
shoals_out="$out_dir/shoals-new-england.pmtiles"
tippecanoe -o "$shoals_out" --force -Z0 -z14 \
  --coalesce-densest-as-needed --extend-zooms-if-still-dropping \
  "$combined"

if [ -n "${S3_BUCKET:-}" ]; then
  aws_args=()
  if [ -n "${S3_ENDPOINT:-}" ]; then
    aws_args+=(--endpoint-url "$S3_ENDPOINT")
  fi
  echo "build: uploading archives to s3://$S3_BUCKET/chart-tiles/"
  aws "${aws_args[@]}" s3 cp "$protomaps_out" "s3://$S3_BUCKET/chart-tiles/protomaps-new-england.pmtiles" \
    --content-type "application/vnd.pmtiles"
  aws "${aws_args[@]}" s3 cp "$shoals_out" "s3://$S3_BUCKET/chart-tiles/shoals-new-england.pmtiles" \
    --content-type "application/vnd.pmtiles"
fi

echo "build: wrote $protomaps_out and $shoals_out"
