import type * as maplibregl from "maplibre-gl";

// setMapInput turns every way a person moves the map on or off: drag, wheel, box zoom, rotate,
// keyboard, double click and touch. The landing page turns them off while it covers the map.
export function setMapInput(map: maplibregl.Map, on: boolean) {
  for (const h of [map.dragPan, map.scrollZoom, map.boxZoom, map.dragRotate, map.keyboard, map.doubleClickZoom, map.touchZoomRotate, map.touchPitch]) {
    if (on) h.enable();
    else h.disable();
  }
}
