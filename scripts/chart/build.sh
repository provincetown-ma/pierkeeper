#!/usr/bin/env bash
# build.sh: builds the Tideline chart PMTiles archives for New England.
#
# Archives written to OUT_DIR:
#   - protomaps-new-england.pmtiles  Base land, water, and place vectors (z0-z14)
#   - shoals-new-england.pmtiles     Dissolved NOAA ENC shoal tint (z0-z9)
#   - noaa-enc-new-england.pmtiles   NOAA ENC depth bands, contours, soundings,
#                                    seabed, dredged areas, and sand waves (z10-z14)
#
# Prerequisites:
#   - pmtiles CLI (https://github.com/protomaps/go-pmtiles)
#   - tippecanoe (https://github.com/felt/tippecanoe)
#   - ogr2ogr (GDAL with S-57 and SQLite/SpatiaLite)
#   - curl, unzip, jq
#   - aws CLI (optional; needed only when S3_BUCKET is set)
#
# Optional environment variables:
#   OUT_DIR           Output directory for .pmtiles files (default: <repo>/dist/chart-tiles)
#   PROTOMAPS_SOURCE  Protomaps PMTiles URL or local path (default: latest Protomaps build)
#   NOAA_ENC_URLS     Space-separated NOAA ENC zip URLs (default: CT, MA, ME, NH, RI ENCs)
#   S3_BUCKET         Target bucket name; when set, uploads all archives to s3://$S3_BUCKET/chart-tiles/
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

# The shoals layer holds only NOAA ENC depth areas at z0-z9. The Natural Earth 0 m contour
# covered the whole ocean, so the chart lost its deep water.
combined="$work/shoals.geojsonl"
: > "$combined"

echo "build: downloading NOAA ENC cells and extracting shoals (DRVAL2 <= 5.5 m)"
mkdir -p "$work/enc" "$work/seen_cells" "$work/bands/6" "$work/bands/5" "$work/bands/4"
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
    cell_name=$(basename "$cell")
    if [ -e "$work/seen_cells/$cell_name" ]; then
      continue
    fi
    touch "$work/seen_cells/$cell_name"

    case "$cell_name" in
      US6*) ln -sf "$cell" "$work/bands/6/$cell_name" ;;
      US5*) ln -sf "$cell" "$work/bands/5/$cell_name" ;;
      US4*) ln -sf "$cell" "$work/bands/4/$cell_name" ;;
    esac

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
  jq -c '. + {"properties": {}, "tippecanoe": {"layer": "shoals", "minzoom": 0, "maxzoom": 9}}' \
    "$depare_final" >> "$combined"
else
  echo "build: warning: no NOAA ENC DEPARE features found with DRVAL2 <= 5.5 m." >&2
fi

echo "build: generating shoals-new-england.pmtiles (z0-z9)"
shoals_out="$out_dir/shoals-new-england.pmtiles"
tippecanoe -o "$shoals_out" --force -Z0 -z9 \
  --coalesce-densest-as-needed --extend-zooms-if-still-dropping \
  "$combined"

# Build detailed NOAA ENC vector layers (z10-z14), preferring the largest-scale cell
# (US6 > US5 > US4) by clipping lower-scale cell footprints against higher-scale footprints.
bbox_geojson="$work/bbox.geojson"
jq -nc --argjson west "${bbox_args[0]}" --argjson south "${bbox_args[1]}" \
  --argjson east "${bbox_args[2]}" --argjson north "${bbox_args[3]}" \
  '{
    type: "FeatureCollection",
    features: [{
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [[[$west, $south], [$east, $south], [$east, $north], [$west, $north], [$west, $south]]]
      }
    }]
  }' > "$bbox_geojson"

extract_footprint() {
  local cell="$1"
  local out="$2"
  rm -f "$out"
  if ogr2ogr -f GeoJSONSeq -t_srs EPSG:4326 -clipdst "${bbox_args[@]}" \
    -where "CATCOV = 1" "$out" "$cell" M_COVR > /dev/null 2>&1 && [ -s "$out" ]; then
    return 0
  fi
  rm -f "$out"
  if ogr2ogr -f GeoJSONSeq -t_srs EPSG:4326 -clipdst "${bbox_args[@]}" \
    "$out" "$cell" DEPARE > /dev/null 2>&1 && [ -s "$out" ]; then
    return 0
  fi
  rm -f "$out"
  return 1
}

build_difference_mask() {
  local higher_fp="$1"
  local out_mask="$2"
  if [ ! -s "$higher_fp" ]; then
    cp "$bbox_geojson" "$out_mask"
    return
  fi
  local layer_name
  layer_name=$(basename "$higher_fp" .geojsonl)
  if ! ogr2ogr -f GeoJSON "$out_mask" "$bbox_geojson" -dialect SQLite \
    -sql "SELECT ST_Difference(a.geometry, (SELECT ST_Union(ST_Buffer(b.geometry, 0)) FROM '$higher_fp'.\"$layer_name\" b)) AS geometry FROM bbox a" \
    > /dev/null 2>&1 || [ ! -s "$out_mask" ]; then
    echo "build: warning: footprint difference failed for $layer_name; falling back to bbox mask." >&2
    cp "$bbox_geojson" "$out_mask"
  fi
}

echo "build: computing scale-band footprints (US6 > US5 > US4)"
fp_6="$work/fp_6.geojsonl"
fp_56="$work/fp_56.geojsonl"
: > "$fp_6"
for cell in "$work/bands/6/"*.000; do
  [ -e "$cell" ] || continue
  if extract_footprint "$cell" "$work/fp_cell.geojsonl"; then
    cat "$work/fp_cell.geojsonl" >> "$fp_6"
  fi
done

cp "$fp_6" "$fp_56"
for cell in "$work/bands/5/"*.000; do
  [ -e "$cell" ] || continue
  if extract_footprint "$cell" "$work/fp_cell.geojsonl"; then
    cat "$work/fp_cell.geojsonl" >> "$fp_56"
  fi
done

clip_6="$bbox_geojson"
clip_5="$work/clip_5.geojson"
clip_4="$work/clip_4.geojson"
build_difference_mask "$fp_6" "$clip_5"
build_difference_mask "$fp_56" "$clip_4"

noaa_combined="$work/noaa_enc.geojsonl"
: > "$noaa_combined"

extract_noaa_class() {
  local cell="$1"
  local clip_mask="$2"
  local s57_class="$3"
  local layer_name="$4"
  local minzoom="$5"
  local raw_out="$work/noaa_class.geojsonl"
  rm -f "$raw_out"
  if ogr2ogr -f GeoJSONSeq -t_srs EPSG:4326 -clipdst "$clip_mask" \
    -oo SPLIT_MULTIPOINT=ON -oo ADD_SOUNDG_DEPTH=ON -oo LIST_AS_STRING=ON \
    "$raw_out" "$cell" "$s57_class" > /dev/null 2>&1 && [ -s "$raw_out" ]; then
    jq -c --arg layer "$layer_name" --argjson minz "$minzoom" '
      def strip_z:
        if type == "array" and (length >= 2) and (.[0] | type == "number") then .[0:2]
        elif type == "array" then map(strip_z)
        else . end;
      .geometry.coordinates |= strip_z
      | .properties |= (
          {
            DRVAL1: .DRVAL1,
            DRVAL2: .DRVAL2,
            VALDCO: .VALDCO,
            VALSOU: (.VALSOU // .DEPTH),
            NATSUR: (
              if .NATSUR == null then null
              elif (.NATSUR | type) == "array" then (.NATSUR | map(tostring) | join(","))
              else (.NATSUR | tostring)
              end
            ),
            OBJNAM: .OBJNAM
          }
          | with_entries(select(.value != null and .value != ""))
        )
      | . + {"tippecanoe": {"layer": $layer, "minzoom": $minz, "maxzoom": 14}}
    ' "$raw_out" >> "$noaa_combined"
  fi
}

echo "build: extracting DEPARE, DEPCNT, SOUNDG, SBDARE, DRGARE, SNDWAV"
for band in 6 5 4; do
  case "$band" in
    6) clip_mask="$clip_6" ;;
    5) clip_mask="$clip_5" ;;
    4) clip_mask="$clip_4" ;;
  esac
  for cell in "$work/bands/$band/"*.000; do
    [ -e "$cell" ] || continue
    extract_noaa_class "$cell" "$clip_mask" "DEPARE" "depare" 10
    extract_noaa_class "$cell" "$clip_mask" "DEPCNT" "depcnt" 12
    extract_noaa_class "$cell" "$clip_mask" "SOUNDG" "soundg" 14
    extract_noaa_class "$cell" "$clip_mask" "SBDARE" "sbdare" 14
    extract_noaa_class "$cell" "$clip_mask" "DRGARE" "drgare" 10
    extract_noaa_class "$cell" "$clip_mask" "SNDWAV" "sndwav" 12
  done
done

echo "build: generating noaa-enc-new-england.pmtiles (z10-z14)"
noaa_out="$out_dir/noaa-enc-new-england.pmtiles"
if [ -s "$noaa_combined" ]; then
  tippecanoe -o "$noaa_out" --force -Z10 -z14 \
    --coalesce-densest-as-needed --drop-densest-as-needed \
    "$noaa_combined"
else
  echo "build: warning: no NOAA ENC detail features found." >&2
  tippecanoe -o "$noaa_out" --force -Z10 -z14 --allow-empty "$noaa_combined"
fi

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
  aws "${aws_args[@]}" s3 cp "$noaa_out" "s3://$S3_BUCKET/chart-tiles/noaa-enc-new-england.pmtiles" \
    --content-type "application/vnd.pmtiles"
fi

echo "build: wrote $protomaps_out, $shoals_out, and $noaa_out"
