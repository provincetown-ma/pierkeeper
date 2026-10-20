import type { components } from "@harbor/core";
import { csrfToken_, signalUnauthorized } from "../auth/csrf";
import type { VesselMode } from "./photoUrl";

type VesselPhoto = components["schemas"]["VesselPhoto"];

export type UploadResult = { ok: true; photo: VesselPhoto } | { ok: false; message: string };
export type BatchUploadResult = { ok: true; photos: VesselPhoto[] } | { ok: false; message: string };

// The most photos the harbormaster's batch route takes in one request.
export const BATCH_MAX = 10;

async function postForm(path: string, fd: FormData): Promise<{ ok: true; body: unknown } | { ok: false; message: string }> {
  const res = await fetch(`${window.location.origin}${path}`, {
    method: "POST",
    body: fd,
    credentials: "include",
    headers: { "X-CSRF-Token": await csrfToken_() },
  });
  if (res.status === 401) signalUnauthorized(path);
  if (!res.ok) {
    let message = "The upload failed. Try again.";
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      // a plain-text body keeps the generic line
    }
    return { ok: false, message };
  }
  return { ok: true, body: await res.json() };
}

/**
 * uploadVesselPhoto POSTs one photo as a multipart form to the viewer's own route (the
 * openapi-fetch client cannot model multipart). A refusal returns the server's message
 * (convention #9). The gallery and the profile-photo picker both go through here.
 */
export async function uploadVesselPhoto(
  mode: VesselMode,
  vesselId: string,
  file: File,
  opts: { caption?: string; shared?: boolean } = {},
): Promise<UploadResult> {
  const base = mode === "admin" ? `/api/v1/admin/vessels/${vesselId}/photos` : `/api/v1/vessels/${vesselId}/photos`;
  const fd = new FormData();
  fd.append("caption", opts.caption ?? "");
  if (mode === "admin") fd.append("shared", String(opts.shared ?? true));
  fd.append("file", file);
  const r = await postForm(base, fd);
  return r.ok ? { ok: true, photo: r.body as VesselPhoto } : r;
}

/**
 * uploadAdminVesselPhotos sends up to BATCH_MAX photos in ONE request to the harbormaster's
 * batch route, so sharing several photos makes one conversation entry and one email to the
 * owner, not one per photo.
 */
export async function uploadAdminVesselPhotos(
  vesselId: string,
  files: File[],
  opts: { caption?: string; shared?: boolean } = {},
): Promise<BatchUploadResult> {
  const fd = new FormData();
  fd.append("caption", opts.caption ?? "");
  fd.append("shared", String(opts.shared ?? true));
  for (const f of files) fd.append("file", f);
  const r = await postForm(`/api/v1/admin/vessels/${vesselId}/photos/batch`, fd);
  return r.ok ? { ok: true, photos: (r.body as { photos: VesselPhoto[] }).photos } : r;
}
