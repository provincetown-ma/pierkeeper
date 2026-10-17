export type VesselMode = "personal" | "admin";

/** The image route of a vessel photo, in the viewer's own area (convention #20). */
export function vesselPhotoUrl(mode: VesselMode, vesselId: string, photoId: string, size: "thumb" | "full"): string {
  const base = mode === "admin" ? `/api/v1/admin/vessels/${vesselId}` : `/api/v1/vessels/${vesselId}`;
  return `${base}/photos/${photoId}/image?size=${size}`;
}

/** The vessel page of a vessel, in the viewer's own area. */
export function vesselPagePath(mode: VesselMode, vesselId: string): string {
  return mode === "admin" ? `/admin/vessels/${vesselId}` : `/account/vessels/${vesselId}`;
}
