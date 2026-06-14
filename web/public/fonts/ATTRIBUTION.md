# Map font glyphs

`Noto Sans Regular/*.pbf` are pre-rendered SDF glyph ranges used by MapLibre GL for the
on-map text labels (mooring markers).

- **Font:** Noto Sans (Regular), © Google, licensed under the SIL Open Font License 1.1
  (https://scripts.sil.org/OFL). Redistribution of the font (including this derived glyph
  form) is permitted under the OFL.
- **Glyph PBFs** sourced from MapLibre's public font host (`demotiles.maplibre.org/font`),
  themselves generated from the OFL Noto Sans.
- Only the Latin + punctuation ranges are bundled (`0-255`, `256-511`, `8192-8447`) — enough
  for holder/vessel/mooring names. Any other range a label needs returns 404 and MapLibre
  renders the remaining glyphs (the `/fonts/` 404 guard lives in `internal/webui/embed.go`).
  Add more ranges here if non-Latin labels become common.
