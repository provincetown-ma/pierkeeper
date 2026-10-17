import { useRef, useState, type ChangeEvent } from "react";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { VesselAvatar } from "./VesselAvatar";
import { uploadVesselPhoto } from "./uploadPhoto";

const ACCEPT = "image/jpeg,image/png,image/webp";

/**
 * ProfilePhotoPicker is the owner's VesselAvatar with an overlay button. One click opens
 * the file picker; the chosen file is uploaded as a photo of the vessel and set as its
 * profile photo in one go. Only the owner sets the profile photo, so this renders in the
 * personal area only; the admin area draws the plain VesselAvatar.
 */
export function ProfilePhotoPicker({
  vessel,
  size = "md",
  onChanged,
}: {
  vessel: { id: string; name: string; heroPhotoId?: string | null };
  size?: "sm" | "md" | "lg";
  /** Called with the new profile photo id once it is set. */
  onChanged: (heroPhotoId: string) => void;
}) {
  const flash = useFlash();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const label = vessel.heroPhotoId ? "Change profile photo" : "Add a profile photo";

  async function pick(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const up = await uploadVesselPhoto("personal", vessel.id, file);
      if (!up.ok) {
        flash.error(up.message);
        return;
      }
      const res = await api.PUT("/vessels/{id}/hero", { params: { path: { id: vessel.id } }, body: { photoId: up.photo.id } });
      if (!res.response.ok) {
        flash.error("The photo was added, but it could not be made the profile photo.");
        return;
      }
      flash.success("Profile photo updated.");
      onChanged(up.photo.id);
    } finally {
      setBusy(false);
    }
  }

  const iconSize = size === "lg" ? "h-9 w-9" : size === "md" ? "h-7 w-7" : "h-5 w-5";
  return (
    <div className="relative inline-block shrink-0">
      <VesselAvatar vessel={vessel} mode="personal" size={size} />
      <button
        type="button"
        aria-label={label}
        title={label}
        disabled={busy}
        onClick={() => input.current?.click()}
        className={`absolute bottom-1 right-1 ${iconSize} grid place-items-center rounded-full bg-white/90 text-slate-700 shadow ring-1 ring-slate-200 hover:bg-white disabled:opacity-60`}
      >
        {busy ? (
          <span className="text-[10px]">…</span>
        ) : (
          <svg viewBox="0 0 24 24" className="h-[60%] w-[60%]" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
            <circle cx="12" cy="13" r="3.5" />
          </svg>
        )}
      </button>
      <input ref={input} type="file" accept={ACCEPT} className="hidden" onChange={(e) => void pick(e)} aria-hidden="true" tabIndex={-1} />
    </div>
  );
}
