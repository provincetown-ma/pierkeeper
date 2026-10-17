import type { components } from "@harbor/core";
import { csrfToken_, signalUnauthorized } from "../auth/csrf";
import type { VesselMode } from "./photoUrl";

type VesselPhoto = components["schemas"]["VesselPhoto"];

export type UploadResult = { ok: true; photo: VesselPhoto } | { ok: false; message: string };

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
  const res = await fetch(`${window.location.origin}${base}`, {
    method: "POST",
    body: fd,
    credentials: "include",
    headers: { "X-CSRF-Token": await csrfToken_() },
  });
  if (res.status === 401) signalUnauthorized(base);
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
  return { ok: true, photo: (await res.json()) as VesselPhoto };
}
