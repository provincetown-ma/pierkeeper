import { apiPath } from "./appBase";

export type PhotoViewerMode = "personal" | "admin";
export type PhotoImageSize = "thumb" | "full";

/** Build the authorized image stream URL for a record photo inside the active municipality. */
export function recordPhotoImageUrl(
  recordBasePath: string,
  photoId: string,
  size: PhotoImageSize = "full",
  archived = false,
): string {
  const base = apiPath(recordBasePath);
  return `${base}/photos/${photoId}/image?size=${size}${archived ? "&archived=true" : ""}`;
}
