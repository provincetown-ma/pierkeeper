import { apiPath } from "../lib/appBase";

export type VesselMode = "personal" | "admin";

/** The image route of a vessel photo, in the viewer's own area (convention #20). */
export function vesselPhotoUrl(mode: VesselMode, vesselId: string, photoId: string, size: "thumb" | "full", archived = false): string {
  const base = apiPath(mode === "admin" ? `/admin/vessels/${vesselId}` : `/vessels/${vesselId}`);
  return `${base}/photos/${photoId}/image?size=${size}${archived ? "&archived=true" : ""}`;
}

/** The vessel page of a vessel, in the viewer's own area. */
export function vesselPagePath(mode: VesselMode, vesselId: string): string {
  return mode === "admin" ? `/console/vessels/${vesselId}` : `/account/vessels/${vesselId}`;
}
