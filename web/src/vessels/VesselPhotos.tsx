import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { formatDay } from "../lib/format";
import { Button } from "../ui/Button";
import { SaveButton } from "../ui/SaveButton";
import { Dialog } from "../ui/Dialog";
import { vesselPhotoUrl, type VesselMode } from "./photoUrl";
import { BATCH_MAX, uploadAdminVesselPhotos, uploadVesselPhoto } from "./uploadPhoto";
import { VesselPhotoViewer } from "./VesselPhotoViewer";

type VesselPhoto = components["schemas"]["VesselPhoto"];

const ACCEPT = "image/jpeg,image/png,image/webp";

export type VesselPhotoController = {
  openPhoto: (photoId: string, invoker: HTMLElement) => Promise<void>;
  openUpload: (invoker: HTMLElement, profilePhoto?: boolean) => void;
  refresh: () => Promise<void>;
};

/** Who added a photo, in the viewer's words. */
export function photoSourceLine(p: VesselPhoto, mode: VesselMode): string {
  if (p.source === "owner") return mode === "admin" ? "Added by the owner" : "";
  if (mode === "admin") {
    const who = p.uploadedByName ? ` · ${p.uploadedByName}` : "";
    return (p.sharedWithOwner ? "Shared with the owner" : "Not shared with the owner") + who;
  }
  return `Added by the ${p.municipalityName ?? "municipality"} harbormaster`;
}

/** Whether the viewer may caption or delete a photo: the owner their own, the staff theirs. */
function canEdit(p: VesselPhoto, mode: VesselMode): boolean {
  return mode === "admin" ? p.source === "harbormaster" : p.source === "owner";
}

/**
 * VesselPhotos manages the photos of a vessel in both areas. The owner adds photos, captions
 * and deletes their own, and picks the profile photo. The harbormaster adds photos, shared
 * with the owner or not, and manages only the municipality's own. Every change reloads the
 * list and tells the page, so the header and Logbook follow. The gallery is optional.
 */
export function VesselPhotos({
  vesselId,
  mode,
  ownerUnknown = false,
  controllerRef,
  onPhotosLoaded,
  showGallery = true,
  returnFocusRef,
  onChanged,
}: {
  vesselId: string;
  mode: VesselMode;
  ownerUnknown?: boolean;
  controllerRef?: Ref<VesselPhotoController>;
  onPhotosLoaded?: (photos: VesselPhoto[]) => void;
  showGallery?: boolean;
  returnFocusRef?: { current: HTMLButtonElement | null };
  onChanged: () => void;
}) {
  const flash = useFlash();
  const [photos, setPhotos] = useState<VesselPhoto[] | null>(null);
  const [photoLoadError, setPhotoLoadError] = useState(false);
  const [open, setOpen] = useState<VesselPhoto | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [profilePhoto, setProfilePhoto] = useState(false);
  const firstUploaded = useRef<string | null>(null);
  const [caption, setCaption] = useState("");
  const [shared, setShared] = useState(!ownerUnknown);
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [editCaption, setEditCaption] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const invoker = useRef<HTMLElement | null>(null);
  const uploadInput = useRef<HTMLInputElement | null>(null);
  const loadVersion = useRef(0);
  const dialogVersion = useRef(0);

  function closeViewer() {
    ++dialogVersion.current;
    setOpen(null);
    if (invoker.current?.isConnected) invoker.current.focus();
    else returnFocusRef?.current?.focus();
  }

  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    try {
      const res =
        mode === "admin"
          ? await api.GET("/admin/vessels/{id}/photos", { params: { path: { id: vesselId } } })
          : await api.GET("/vessels/{id}/photos", { params: { path: { id: vesselId } } });
      if (version !== loadVersion.current) return [];
      if (!res.response.ok || !res.data) { setPhotoLoadError(true); return []; }
      const list = res.data;
      setPhotoLoadError(false);
      setPhotos(list);
      onPhotosLoaded?.(list);
      setOpen((o) => (o ? list.find((p) => p.id === o.id) ?? null : null));
      return list;
    } catch { if (version === loadVersion.current) setPhotoLoadError(true); return []; }
  }, [mode, vesselId]);

  useEffect(() => {
    void load();
    return () => { ++loadVersion.current; ++dialogVersion.current; };
  }, [load]);

  const previousOpen = useRef<string | null>(null);
  useEffect(() => {
    if (previousOpen.current && !open) {
      if (invoker.current?.isConnected) invoker.current.focus();
      else returnFocusRef?.current?.focus();
    }
    previousOpen.current = open?.id ?? null;
  }, [open, returnFocusRef]);

  async function changed() {
    await load();
    onChanged();
  }

  function closeUpload() {
    if (uploading) return;
    setUploadOpen(false);
    setFiles([]);
    setCaption("");
    setUploadError(null);
  }

  async function upload() {
    if (!files.length || uploading) return;
    setUploadError(null);
    setUploading({ done: 0, total: files.length });
    let added = false;
    let complete = false;
    try {
      if (mode === "admin" && files.length > 1) {
        // One conversation entry and owner email per batch. Retry only files not yet saved.
        for (let i = 0; i < files.length; i += BATCH_MAX) {
          setUploading({ done: i, total: files.length });
          const up = await uploadAdminVesselPhotos(vesselId, files.slice(i, i + BATCH_MAX), { caption, shared: !ownerUnknown && shared });
          if (!up.ok) { setFiles(files.slice(i)); setUploadError(up.message); return; }
          added = true;
        }
      } else {
        for (let i = 0; i < files.length; i++) {
          setUploading({ done: i, total: files.length });
          const up = await uploadVesselPhoto(mode, vesselId, files[i], { caption, shared: !ownerUnknown && shared });
          if (!up.ok) { setFiles(files.slice(i)); setUploadError(up.message); return; }
          firstUploaded.current ??= up.photo.id;
          added = true;
        }
      }
      setFiles([]);
      setCaption("");
      flash.success(files.length === 1 ? "Photo added." : `${files.length} photos added.`);
      if (mode === "personal" && profilePhoto && firstUploaded.current) {
        try {
          const res = await api.PUT("/vessels/{id}/hero", { params: { path: { id: vesselId } }, body: { photoId: firstUploaded.current } });
          if (!res.response.ok) throw new Error("profile photo refused");
        } catch {
          setUploadError("Photos were added, but the profile photo could not be changed. Close this dialog and choose a profile photo from the Logbook.");
          return;
        }
      }
      complete = true;
    } finally {
      if (added) await changed();
      setUploading(null);
      if (complete) setUploadOpen(false);
    }
  }

  function show(p: VesselPhoto, origin: HTMLElement) {
    invoker.current = origin;
    setOpen(p);
    setEditCaption(p.caption);
    setConfirmDelete(false);
  }

  useImperativeHandle(controllerRef, () => ({
    openUpload: (origin, useAsProfile = false) => {
      if (uploadOpen || open) return;
      ++dialogVersion.current;
      origin.focus();
      setOpen(null);
      setFiles([]);
      setCaption("");
      setShared(!ownerUnknown);
      setProfilePhoto(mode === "personal" && useAsProfile);
      firstUploaded.current = null;
      setUploadError(null);
      setUploadOpen(true);
    },
    openPhoto: async (photoId, origin) => {
      if (uploadOpen) return;
      const version = ++dialogVersion.current;
      const photo = photos?.find((p) => p.id === photoId) ?? (await load()).find((p) => p.id === photoId);
      if (version !== dialogVersion.current) return;
      if (photo) show(photo, origin);
      else flash.error("This photo is no longer available.");
    },
    refresh: async () => { await load(); },
  }));

  async function saveCaption() {
    if (!open) return;
    setSaving(true);
    const body = { caption: editCaption };
    const call =
      mode === "admin"
        ? () => api.PATCH("/admin/vessels/{id}/photos/{photoId}", { params: { path: { id: vesselId, photoId: open.id } }, body })
        : () => api.PATCH("/vessels/{id}/photos/{photoId}", { params: { path: { id: vesselId, photoId: open.id } }, body });
    await apiCall(call, { flash, success: "Caption saved.", onSuccess: () => void changed() });
    setSaving(false);
  }

  async function shareWith(value: boolean) {
    if (!open) return;
    await apiCall(
      () =>
        api.PATCH("/admin/vessels/{id}/photos/{photoId}", {
          params: { path: { id: vesselId, photoId: open.id } },
          body: { sharedWithOwner: value },
        }),
      { flash, success: value ? "Shared with the owner." : "No longer shared with the owner.", onSuccess: () => void changed() },
    );
  }

  async function makeHero() {
    if (!open) return;
    await apiCall(() => api.PUT("/vessels/{id}/hero", { params: { path: { id: vesselId } }, body: { photoId: open.id } }), {
      flash,
      success: "This is now the profile photo.",
      onSuccess: () => void changed(),
    });
  }

  async function remove() {
    if (!open) return;
    const call =
      mode === "admin"
        ? () => api.DELETE("/admin/vessels/{id}/photos/{photoId}", { params: { path: { id: vesselId, photoId: open.id } } })
        : () => api.DELETE("/vessels/{id}/photos/{photoId}", { params: { path: { id: vesselId, photoId: open.id } } });
    await apiCall(call, {
      flash,
      success: "Photo deleted.",
      onSuccess: () => {
        setOpen(null);
        returnFocusRef?.current?.focus();
        void changed();
      },
    });
  }

  return (
    <div className={showGallery || photoLoadError ? "space-y-4" : "contents"}>
      {photoLoadError && <div className="space-y-2"><p role="alert" className="text-sm text-red-700">Photos could not be loaded.</p><Button variant="secondary" size="sm" onClick={() => void load()}>Retry photos</Button></div>}
      {uploadOpen && <Dialog name="Add photos" title="Add photos" description="Choose photos of this vessel. Add a caption before uploading." busy={uploading !== null} onClose={closeUpload}>
        <form className="min-w-0 space-y-5" onSubmit={(event) => { event.preventDefault(); void upload(); }}>
          <div className="min-w-0 rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-center">
            <input ref={uploadInput} type="file" className="sr-only" tabIndex={-1} accept={ACCEPT} multiple
              aria-label="Choose photos to upload" disabled={uploading !== null} onChange={(event) => {
                setFiles(Array.from(event.target.files ?? []));
                event.target.value = "";
                setUploadError(null);
              }} />
            <Button type="button" variant="secondary" className="min-h-10 bg-white text-sm font-medium" disabled={uploading !== null} onClick={() => uploadInput.current?.click()}>Choose photos</Button>
            <p className="mt-2 text-xs text-slate-600">JPEG, PNG or WebP. Up to 20 MB each.</p>
            {files.length > 0 && <ul aria-label="Selected photos" className="mt-3 space-y-1 text-left text-sm text-slate-700">
              {files.map((file, index) => <li key={index} className="wrap-anywhere">{file.name}</li>)}
            </ul>}
          </div>
          <label className="block text-sm font-medium text-slate-700">
            Caption (optional)
            <input value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={300} disabled={uploading !== null}
              className="mt-1 block w-full min-w-0 rounded-lg border border-slate-300 px-3 py-2 font-normal outline-hidden focus:ring-2 focus:ring-slate-400" />
          </label>
          {mode === "personal" && <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5" checked={profilePhoto} onChange={(event) => setProfilePhoto(event.target.checked)} disabled={uploading !== null} />
            Use the first photo as the profile photo
          </label>}
          {mode === "admin" && !ownerUnknown && <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5" checked={shared} onChange={(event) => setShared(event.target.checked)} disabled={uploading !== null} />
            Share these with the owner
          </label>}
          {ownerUnknown && <p className="text-sm text-slate-600">Photos stay private to this municipality while the owner is unknown.</p>}
          {uploading && <p className="text-sm text-slate-600" role="status">Uploading {uploading.done + 1} of {uploading.total}…</p>}
          {uploadError && <p className="text-sm text-red-700" role="alert">{uploadError}</p>}
          <div className="flex flex-col-reverse gap-2 border-t border-slate-200 pt-4 sm:flex-row sm:justify-end">
            <Button type="button" variant="secondary" disabled={uploading !== null} className="min-h-10 disabled:opacity-50" onClick={closeUpload}>Cancel</Button>
            <Button type="submit" disabled={files.length === 0 || uploading !== null} className="min-h-10 disabled:opacity-50">{uploading ? "Adding photos…" : "Add photos"}</Button>
          </div>
        </form>
      </Dialog>}


      {showGallery && (photos === null ? (
        <p className="text-sm text-slate-400">Loading photos…</p>
      ) : photos.length === 0 ? (
        <p className="text-sm text-slate-400">No photos yet.</p>
      ) : (
        <ul aria-label="Photos" className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
          {photos.map((p) => {
            const line = photoSourceLine(p, mode);
            return (
              <li key={p.id}>
                <button type="button" onClick={(event) => show(p, event.currentTarget)} className="block w-full text-left">
                  <img
                    src={vesselPhotoUrl(mode, vesselId, p.id, "thumb")}
                    alt={p.caption || "Photo"}
                    className="aspect-square w-full rounded-lg object-cover bg-slate-100"
                  />
                  <div className="mt-1 text-sm text-slate-800 truncate">{p.caption || " "}</div>
                  {p.isHero && <div className="text-xs font-medium text-emerald-700">Profile photo</div>}
                  {line && <div className="text-xs text-slate-500">{line}</div>}
                </button>
              </li>
            );
          })}
        </ul>
      ))}

      {open && (
        <VesselPhotoViewer name={open.caption || "Photo"} onClose={closeViewer}>
          <img
            src={vesselPhotoUrl(mode, vesselId, open.id, "full")}
            alt={open.caption || "Photo"}
            className="max-h-[70vh] w-full rounded-lg object-contain bg-slate-100"
          />
          <div className="text-xs text-slate-500">
            {open.width} × {open.height} · added {formatDay(open.createdAt.slice(0, 10))}
            {photoSourceLine(open, mode) && ` · ${photoSourceLine(open, mode)}`}
          </div>
          {canEdit(open, mode) ? (
            <div className="flex items-end gap-2">
              <label className="block flex-1">
                <span className="block text-sm font-medium text-slate-700 mb-1">Caption</span>
                <input
                  value={editCaption}
                  onChange={(e) => setEditCaption(e.target.value)}
                  maxLength={300}
                  className="w-full rounded-lg border px-3 py-2 outline-hidden focus:ring-2 focus:ring-slate-400"
                />
              </label>
              <SaveButton dirty={editCaption !== open.caption} busy={saving} onClick={() => void saveCaption()} />
            </div>
          ) : (
            open.caption && <p className="text-sm text-slate-800">{open.caption}</p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {mode === "personal" &&
              (open.isHero ? (
                <span className="text-sm font-medium text-emerald-700">Profile photo</span>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => void makeHero()}>
                  Make profile photo
                </Button>
              ))}
            {mode === "admin" && !ownerUnknown && canEdit(open, mode) && (
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={open.sharedWithOwner} onChange={(e) => void shareWith(e.target.checked)} />
                Share with the owner
              </label>
            )}
            {canEdit(open, mode) &&
              (confirmDelete ? (
                <span className="flex items-center gap-2 text-sm">
                  Delete this photo?
                  <Button variant="secondary" size="sm" onClick={() => void remove()}>
                    Delete
                  </Button>
                  <button type="button" className="text-slate-500 hover:underline" onClick={() => setConfirmDelete(false)}>
                    Keep it
                  </button>
                </span>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(true)}>
                  Delete
                </Button>
              ))}
          </div>
        </VesselPhotoViewer>
      )}
    </div>
  );
}
