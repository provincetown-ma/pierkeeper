import type { components } from "@harbor/core";
import { apiPath } from "../lib/appBase";
import { recordPhotoImageUrl, type PhotoImageSize, type PhotoViewerMode } from "../lib/photoUrl";
import { postForm } from "../lib/postForm";
import type { UploadOptions } from "../lib/uploadForm";

export type MooringPhoto = components["schemas"]["MooringPhoto"];
export type MooringPhotoKind = components["schemas"]["MooringPhotoKind"];

export const MOORING_PHOTO_BATCH_MAX = 20;

export const MOORING_PHOTO_KINDS: readonly { value: MooringPhotoKind; label: string }[] = [
  { value: "inspection", label: "Inspection" },
  { value: "hardware", label: "Hardware" },
];

export function mooringPhotoKindLabel(kind: MooringPhotoKind | string): string {
  return kind === "hardware" ? "Hardware" : "Inspection";
}

/** Build the authorized image stream URL for a mooring photo in Admin or Holder context. */
export function mooringPhotoUrl(
  mode: PhotoViewerMode,
  mooringId: string,
  photoId: string,
  size: PhotoImageSize = "full",
  archived = false,
): string {
  return recordPhotoImageUrl(
    mode === "admin" ? `/admin/moorings/${mooringId}` : `/moorings/${mooringId}`,
    photoId,
    size,
    mode === "admin" ? archived : false,
  );
}

export type MooringPhotoUploadResult =
  | { ok: true; photo: MooringPhoto }
  | { ok: false; message: string; field?: string; status: number; aborted?: boolean };

/** Upload one inspection or hardware photo to a mooring as multipart form data. */
export async function uploadMooringPhoto(
  mooringId: string,
  file: File,
  opts: { kind: MooringPhotoKind; caption?: string; inspectionId?: string } & UploadOptions,
): Promise<MooringPhotoUploadResult> {
  const fd = new FormData();
  fd.append("kind", opts.kind);
  fd.append("caption", opts.caption ?? "");
  if (opts.inspectionId) fd.append("inspectionId", opts.inspectionId);
  fd.append("file", file);

  const hasProgressHooks = Boolean(opts.onProgress || opts.onProcessing || opts.signal);
  const res = await postForm(
    apiPath(`/admin/moorings/${mooringId}/photos`),
    fd,
    hasProgressHooks ? opts : undefined,
  );
  if (res.ok) {
    return { ok: true, photo: res.body as MooringPhoto };
  }
  return {
    ok: false,
    message: res.message,
    field: res.field,
    status: res.status,
    aborted: "aborted" in res && typeof res.aborted === "boolean" ? res.aborted : undefined,
  };
}
