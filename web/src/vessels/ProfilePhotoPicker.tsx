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

  async function onFile(file: File): Promise<boolean> {
    const up = await uploadVesselPhoto("personal", vessel.id, file);
    if (!up.ok) {
      flash.error(up.message);
      return false;
    }
    const res = await api.PUT("/vessels/{id}/hero", { params: { path: { id: vessel.id } }, body: { photoId: up.photo.id } });
    if (!res.response.ok) {
      flash.error("The photo was added, but it could not be made the profile photo.");
      return false;
    }
    flash.success("Profile photo updated.");
    onChanged(up.photo.id);
    return true;
  }

  const picture = <VesselAvatar vessel={vessel} mode="personal" size={size} />;
  return <PhotoPicker picture={vessel.heroPhotoId && onOpenPhoto ? <button type="button" aria-label="Open vessel photo" onClick={(event) => onOpenPhoto(vessel.heroPhotoId!, event.currentTarget)}>{picture}</button> : picture} hasPhoto={!!vessel.heroPhotoId} size={size} onFile={onFile} />;
}
