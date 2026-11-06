import { useRef } from "react";
import { apiPath, apiUrl } from "../lib/appBase";
import { postForm } from "../lib/postForm";
import type { UploadOptions } from "../lib/uploadForm";
import { csrfToken_, signalUnauthorized } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { PhotoPicker } from "../ui/PhotoPicker";
import { PersonAvatar, personPhotoUrl } from "./PersonAvatar";

// The profile photo routes are multipart + binary, hand-mounted and not in the OpenAPI spec
// (like /documents). Replacement uses the shared progress transport; removal uses fetch.
async function photoRequest(method: "DELETE", body?: FormData): Promise<Response> {
  const res = await fetch(apiUrl("/me/photo"), {
    method,
    body,
    credentials: "include",
    headers: { "X-CSRF-Token": await csrfToken_() },
  });
  if (res.status === 401) signalUnauthorized("/me/photo");
  return res;
}

async function serverMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as { message?: string };
    if (body.message) return body.message;
  } catch {
    // a plain-text body keeps the fallback
  }
  return fallback;
}

/**
 * PersonPhotoPicker is the signed-in person's PersonAvatar with the PhotoPicker overlay: one
 * click uploads a new profile photo (POST /me/photo). It then refreshes the signed-in state,
 * so every PersonAvatar of theirs (the account menu, the account page) shows the new photo.
 * Personal area only: the harbormaster never sets another person's photo.
 */
export function PersonPhotoPicker({ size = "lg" }: { size?: "sm" | "md" | "lg" }) {
  const { me, refresh } = useAuth();
  const flash = useFlash();
  const brand = useBrand();
  const name = me?.displayName || me?.email || "you";

  const saved = useRef<File | null>(null);
  async function onFile(file: File, options: UploadOptions) {
    const fd = new FormData();
    fd.append("file", file);
    if (saved.current !== file) {
      const res = await postForm(apiPath("/me/photo"), fd, options);
      if (!res.ok) return { ok: false, message: res.message };
      saved.current = file;
    }
    options.onProcessing?.();
    await refresh();
    flash.success("Profile photo updated.");
    saved.current = null;
    return { ok: true };
  }

  return (
    <PhotoPicker
      picture={<PersonAvatar name={name} photoUrl={personPhotoUrl("personal", null, me?.photoUpdatedAt)} brand={brand} size={size} />}
      hasPhoto={!!me?.photoUpdatedAt}
      size={size}
      onFile={onFile}
    />
  );
}

/** Removes the person's profile photo (DELETE /me/photo) and refreshes the signed-in state. */
export function RemovePersonPhotoButton() {
  const { me, refresh } = useAuth();
  const flash = useFlash();
  if (!me?.photoUpdatedAt) return null;
  async function remove() {
    const res = await photoRequest("DELETE");
    if (!res.ok && res.status !== 404) {
      flash.error(await serverMessage(res, "The photo could not be removed. Try again."));
      return;
    }
    await refresh();
    flash.success("Profile photo removed.");
  }
  return (
    <button type="button" onClick={() => void remove()} className="text-sm text-slate-500 hover:underline">
      Remove photo
    </button>
  );
}
