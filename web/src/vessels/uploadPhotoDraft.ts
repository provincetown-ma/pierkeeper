import type { components } from "@harbor/core";
import { api, csrfToken_, signalUnauthorized } from "../auth/csrf";
import { serverMessage } from "../lib/apiCall";
import type { VesselMode } from "./photoUrl";

export type PhotoDraft = components["schemas"]["VesselPhotoDraft"];
export type DraftUploadResult = { ok: true; draft: PhotoDraft } | { ok: false; message: string; status: number; aborted?: boolean; expired?: boolean };
export type UploadBytes = { loaded: number; total: number };
export type DraftUploadOptions = { signal: AbortSignal; retry?: boolean; onProgress: (bytes?: UploadBytes) => void; onProcessing: () => void };

export async function uploadPhotoDraft(mode: VesselMode, vesselId: string, draftId: string, file: File, options: DraftUploadOptions): Promise<DraftUploadResult> {
  const aborted = (): DraftUploadResult => ({ ok: false, message: "Upload cancelled.", status: 0, aborted: true });
  if (options.signal.aborted) return aborted();
  const params = { path: { id: vesselId, draftId } };
  if (options.retry) {
    try {
      const read = mode === "admin"
        ? await api.GET("/admin/vessels/{id}/photo-drafts/{draftId}", { params, signal: options.signal })
        : await api.GET("/vessels/{id}/photo-drafts/{draftId}", { params, signal: options.signal });
      if (options.signal.aborted) return aborted();
      if (read.data?.status === "ready") return { ok: true, draft: read.data };
      if (read.response.status === 410) return { ok: false, message: "This upload expired or was cancelled. Retry the photo.", status: 410, expired: true };
      if (!read.response.ok && read.response.status !== 404) return { ok: false, message: serverMessage(read.error) ?? "The upload could not be checked. Try again.", status: read.response.status };
    } catch {
      if (options.signal.aborted) return aborted();
      return { ok: false, message: "The upload could not be checked. Check your connection and try again.", status: 0 };
    }
  }
  let token: string;
  try { token = await csrfToken_(); } catch { return { ok: false, message: "The upload could not start. Try again.", status: 0 }; }
  if (options.signal.aborted) return aborted();
  const path = `${mode === "admin" ? "/api/v1/admin" : "/api/v1"}/vessels/${vesselId}/photo-drafts/${draftId}`;
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    let settled = false;
    const finish = (result: DraftUploadResult) => {
      if (settled) return;
      settled = true;
      options.signal.removeEventListener("abort", cancel);
      resolve(result);
    };
    const cancel = () => { xhr.abort(); finish(aborted()); };
    xhr.open("PUT", `${window.location.origin}${path}`);
    xhr.withCredentials = true;
    xhr.timeout = 5 * 60 * 1000;
    xhr.setRequestHeader("X-CSRF-Token", token);
    xhr.upload.onprogress = (event) => options.onProgress(event.lengthComputable && event.total > 0 ? { loaded: event.loaded, total: event.total } : undefined);
    xhr.upload.onload = options.onProcessing;
    xhr.onload = () => {
      if (xhr.status === 401) signalUnauthorized(path);
      let body: unknown;
      try { body = JSON.parse(xhr.responseText); } catch { /* The generic reason covers non-JSON replies. */ }
      if (xhr.status === 201 && body && typeof body === "object" && "id" in body && body.id === draftId && "status" in body && body.status === "ready" && "expiresAt" in body && typeof body.expiresAt === "string") {
        finish({ ok: true, draft: body as PhotoDraft });
      } else finish({ ok: false, status: xhr.status, expired: xhr.status === 410, message: serverMessage(body) ?? "The photo could not be uploaded. Try again." });
    };
    xhr.onerror = () => finish({ ok: false, status: 0, message: "The upload stopped. Check your connection and retry this photo." });
    xhr.ontimeout = () => finish({ ok: false, status: 0, message: "The upload took too long. Retry this photo." });
    xhr.onabort = () => finish(aborted());
    options.signal.addEventListener("abort", cancel, { once: true });
    if (options.signal.aborted) { cancel(); return; }
    const form = new FormData();
    form.append("file", file);
    try { xhr.send(form); } catch { finish({ ok: false, status: 0, message: "The upload could not start. Retry this photo." }); }
  });
}

// Best-effort immediate cleanup. Server expiry handles interrupted navigation or offline cleanup.
export async function discardPhotoDraft(mode: VesselMode, vesselId: string, draftId: string): Promise<void> {
  const params = { path: { id: vesselId, draftId } };
  try {
    if (mode === "admin") await api.DELETE("/admin/vessels/{id}/photo-drafts/{draftId}", { params, keepalive: true });
    else await api.DELETE("/vessels/{id}/photo-drafts/{draftId}", { params, keepalive: true });
  } catch { /* The private reservation expires on the server. */ }
}
