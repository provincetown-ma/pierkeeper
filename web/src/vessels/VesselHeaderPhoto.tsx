import { VesselAvatar } from "./VesselAvatar";

/** The owner's header photo. Both photo actions use the page's shared upload dialog. */
export function VesselHeaderPhoto({ vessel, onAddPhotos, onOpenPhoto }: {
  vessel: { id: string; name: string; heroPhotoId?: string | null };
  onAddPhotos: (invoker: HTMLButtonElement) => void;
  onOpenPhoto: (photoId: string, invoker: HTMLElement) => void;
}) {
  const picture = <VesselAvatar vessel={vessel} mode="personal" size="lg" />;
  const label = vessel.heroPhotoId ? "Change profile photo" : "Add a profile photo";
  return <div className="relative h-40 w-40 shrink-0">
    {vessel.heroPhotoId ? <button type="button" className="block rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2" aria-label="Open vessel photo" onClick={(event) => onOpenPhoto(vessel.heroPhotoId!, event.currentTarget)}>{picture}</button> : picture}
    <button type="button" aria-label={label} title={label} aria-haspopup="dialog" onClick={(event) => onAddPhotos(event.currentTarget)}
      className="absolute right-2 bottom-2 grid h-10 w-10 place-items-center rounded-full border border-slate-200 bg-white text-slate-700 shadow-sm hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2">
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
    </button>
  </div>;
}
