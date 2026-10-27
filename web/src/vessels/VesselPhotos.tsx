import { useCallback, useEffect, useImperativeHandle, useRef, useState, type ChangeEvent, type Ref } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { formatDay } from "../lib/format";
import { Button } from "../ui/Button";
import { SaveButton } from "../ui/SaveButton";
import { vesselPhotoUrl, type VesselMode } from "./photoUrl";
import { BATCH_MAX, uploadAdminVesselPhotos, uploadVesselPhoto } from "./uploadPhoto";
import { VesselPhotoViewer } from "./VesselPhotoViewer";

type VesselPhoto = components["schemas"]["VesselPhoto"];

const ACCEPT = "image/jpeg,image/png,image/webp";

export type VesselPhotoController = {
  openPhoto: (photoId: string, invoker: HTMLElement) => Promise<void>;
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
  uploadInputRef,
  controllerRef,
  onPhotosLoaded,
  showGallery = true,
  showUpload = true,
  returnFocusRef,
  onChanged,
}: {
  vesselId: string;
  mode: VesselMode;
  ownerUnknown?: boolean;
  uploadInputRef?: Ref<HTMLInputElement>;
  controllerRef?: Ref<VesselPhotoController>;
  onPhotosLoaded?: (photos: VesselPhoto[]) => void;
  showGallery?: boolean;
  showUpload?: boolean;
  returnFocusRef?: { current: HTMLButtonElement | null };
  onChanged: () => void;
}) {
  const flash = useFlash();
  const [photos, setPhotos] = useState<VesselPhoto[] | null>(null);
  const [photoLoadError, setPhotoLoadError] = useState(false);
  const [open, setOpen] = useState<VesselPhoto | null>(null);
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

  function closeViewer() {
    setOpen(null);
    if (invoker.current?.isConnected) invoker.current.focus();
    else (returnFocusRef?.current ?? uploadInput.current)?.focus();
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
    return () => { ++loadVersion.current; };
  }, [load]);

  const previousOpen = useRef<string | null>(null);
  useEffect(() => {
    if (previousOpen.current && !open) {
      if (invoker.current?.isConnected) invoker.current.focus();
      else (returnFocusRef?.current ?? uploadInput.current)?.focus();
    }
    previousOpen.current = open?.id ?? null;
  }, [open, returnFocusRef]);

  async function changed() {
    await load();
    onChanged();
  }

  async function upload(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setUploadError(null);
    setUploading({ done: 0, total: files.length });
    let added = false;
    try {
      if (mode === "admin" && files.length > 1) {
        // Several photos go up in batches: one conversation entry and one owner email per batch.
        for (let i = 0; i < files.length; i += BATCH_MAX) {
          setUploading({ done: i, total: files.length });
          const up = await uploadAdminVesselPhotos(vesselId, files.slice(i, i + BATCH_MAX), { caption, shared: !ownerUnknown && shared });
          if (!up.ok) {
            setUploadError(up.message);
            return;
          }
          added = true;
        }
      } else {
        for (let i = 0; i < files.length; i++) {
          setUploading({ done: i, total: files.length });
          const up = await uploadVesselPhoto(mode, vesselId, files[i], { caption, shared: !ownerUnknown && shared });
          if (!up.ok) {
            setUploadError(up.message);
            return;
          }
          added = true;
        }
      }
      setCaption("");
      flash.success(files.length === 1 ? "Photo added." : `${files.length} photos added.`);
    } finally {
      if (added) await changed();
      setUploading(null);
    }
  }

  function show(p: VesselPhoto, origin: HTMLElement) {
    invoker.current = origin;
    setOpen(p);
    setEditCaption(p.caption);
    setConfirmDelete(false);
  }

  useImperativeHandle(controllerRef, () => ({
    openPhoto: async (photoId, origin) => {
      const photo = photos?.find((p) => p.id === photoId) ?? (await load()).find((p) => p.id === photoId);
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
        (returnFocusRef?.current ?? uploadInput.current)?.focus();
        void changed();
      },
    });
  }

  return (
    <div className="space-y-4">
      {photoLoadError && <div className="space-y-2"><p role="alert" className="text-sm text-red-700">Photos could not be loaded.</p><Button variant="secondary" size="sm" onClick={() => void load()}>Retry photos</Button></div>}
      <div hidden={!showUpload} className="rounded-xl border bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="block flex-1 min-w-48">
            <span className="block text-sm font-medium text-slate-700 mb-1">Caption (optional)</span>
            <input
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              maxLength={300}
              className="w-full rounded-lg border px-3 py-2 outline-hidden focus:ring-2 focus:ring-slate-400"
            />
          </label>
          <label className="block">
            <span className="block text-sm font-medium text-slate-700 mb-1">Add photos</span>
            <input ref={(input) => {
              uploadInput.current = input;
              if (typeof uploadInputRef === "function") uploadInputRef(input);
              else if (uploadInputRef) uploadInputRef.current = input;
            }} type="file" className="block w-full min-w-0 text-sm" accept={ACCEPT} multiple onChange={(e) => void upload(e)} disabled={uploading !== null} aria-label="Add photos" />
          </label>
        </div>
        {mode === "admin" && !ownerUnknown && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Share these with the owner
          </label>
        )}
        {ownerUnknown && <p className="text-sm text-slate-500">Photos stay private to this municipality while the owner is unknown.</p>}
        <p className="text-xs text-slate-400">JPEG or PNG, up to 20 MB each.</p>
        {uploading && (
          <p className="text-sm text-slate-500" role="status">
            Uploading {uploading.done + 1} of {uploading.total}…
          </p>
        )}
        {uploadError && (
          <p className="text-sm text-red-600" role="alert">
            {uploadError}
          </p>
        )}
      </div>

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
