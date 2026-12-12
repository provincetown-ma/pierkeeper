import { recordPhotoImageUrl, type PhotoImageSize, type PhotoViewerMode } from "../lib/photoUrl";

export type VesselMode = PhotoViewerMode;

/** The image route of a vessel photo, in the viewer's own area (convention #20). */
export function vesselPhotoUrl(
  mode: VesselMode,
  vesselId: string,
  photoId: string,
  size: PhotoImageSize,
  archived = false,
): string {
  return recordPhotoImageUrl(
    mode === "admin" ? `/admin/vessels/${vesselId}` : `/vessels/${vesselId}`,
    photoId,
    size,
    archived,
  );
}

/** The vessel page of a vessel, in the viewer's own area. */
export function vesselPagePath(mode: VesselMode, vesselId: string): string {
  return mode === "admin" ? `/console/vessels/${vesselId}` : `/account/vessels/${vesselId}`;
}
