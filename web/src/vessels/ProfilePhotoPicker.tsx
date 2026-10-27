import { useRef } from "react";
import type { UploadOptions } from "../lib/uploadForm";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { PhotoPicker } from "../ui/PhotoPicker";
import { VesselAvatar } from "./VesselAvatar";
import { uploadVesselPhoto } from "./uploadPhoto";

/**
 * ProfilePhotoPicker is the owner's VesselAvatar with the PhotoPicker overlay. One click opens
 * the file picker; the chosen file is uploaded as a photo of the vessel and set as its profile
 * photo in one go. Only the owner sets the profile photo, so this renders in the personal area
 * only; the admin area draws the plain VesselAvatar.
 */
export function ProfilePhotoPicker({
  vessel,
  size = "md",
  onChanged,
  onOpenPhoto,
}: {
  vessel: { id: string; name: string; heroPhotoId?: string | null };
  size?: "sm" | "md" | "lg";
  /** Called with the new profile photo id once it is set. */
  onChanged: (heroPhotoId: string) => void;
  onOpenPhoto?: (photoId: string, invoker: HTMLElement) => void;
}) {
  const flash = useFlash();

  const saved = useRef<{ file: File; id: string } | null>(null);
  async function onFile(file: File, options: UploadOptions) {
    if (saved.current?.file !== file) {
      const up = await uploadVesselPhoto("personal", vessel.id, file, options);
      if (!up.ok) return { ok: false, message: up.message };
      saved.current = { file, id: up.photo.id };
    }
    options.onProcessing?.();
    if (options.signal?.aborted) return { ok: false, message: "Upload cancelled." };
    const res = await api.PUT("/vessels/{id}/hero", { params: { path: { id: vessel.id } }, body: { photoId: saved.current!.id } });
    if (!res.response.ok) {
      return { ok: false, message: "The photo was added, but it could not be made the profile photo. Retry to set it without uploading again." };
    }
    flash.success("Profile photo updated.");
    onChanged(saved.current!.id);
    saved.current = null;
    return { ok: true };
  }

  const picture = <VesselAvatar vessel={vessel} mode="personal" size={size} />;
  return <PhotoPicker picture={vessel.heroPhotoId && onOpenPhoto ? <button type="button" aria-label="Open vessel photo" onClick={(event) => onOpenPhoto(vessel.heroPhotoId!, event.currentTarget)}>{picture}</button> : picture} hasPhoto={!!vessel.heroPhotoId} size={size} onFile={onFile} />;
}
