import type * as maplibregl from "maplibre-gl";

// setMapInput turns the map's 2D input handlers on or off, and enables 3D orbit and pitch
// rotation only when both `on` and `allow3D` are true. The landing page turns all input off
// while it covers the map.
export function setMapInput(map: maplibregl.Map, on: boolean, allow3D = false) {
  for (const h of [map.dragPan, map.scrollZoom, map.boxZoom, map.keyboard, map.doubleClickZoom, map.touchZoomRotate]) {
    if (on) h.enable();
    else h.disable();
  }
  const tilt = on && allow3D;
  for (const h of [map.dragRotate, map.touchPitch]) {
    if (tilt) h.enable();
    else h.disable();
  }
  if (tilt) map.touchZoomRotate.enableRotation?.();
  else map.touchZoomRotate.disableRotation?.();
}
