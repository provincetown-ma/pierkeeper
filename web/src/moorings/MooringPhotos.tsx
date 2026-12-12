import { useCallback, useEffect, useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { formatDay, formatMoment } from "../lib/format";
import { FieldError, useFormErrors } from "../lib/formErrors";
import type { PhotoViewerMode } from "../lib/photoUrl";
import { useAutosave } from "../lib/useAutosave";
import { DetailsCard } from "../tideline/DetailsLayout";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { PhotoDropzone } from "../ui/PhotoDropzone";
import { PhotoUploadList, type PhotoUploadItem } from "../ui/PhotoUploadList";
import { PhotoViewer } from "../ui/PhotoViewer";
import { SaveStatus } from "../ui/SaveStatus";
import { usePhotoPreviews } from "../ui/usePhotoPreviews";
import {
  MOORING_PHOTO_BATCH_MAX,
  MOORING_PHOTO_KINDS,
  mooringPhotoKindLabel,
  mooringPhotoUrl,
  uploadMooringPhoto,
  type MooringPhoto,
  type MooringPhotoKind,
} from "./uploadMooringPhoto";

export type MooringPhotoController = {
  openPhoto: (photoId: string, invoker?: HTMLElement | null) => Promise<void>;
  openUpload: (invoker?: HTMLElement | null) => void;
  refresh: () => Promise<void>;
};

export interface MooringPhotosProps {
  mooringId: string;
  mode: PhotoViewerMode;
  readOnly?: boolean;
  showAddButton?: boolean;
  controllerRef?: Ref<MooringPhotoController>;
  returnFocusRef?: { current: HTMLElement | null };
  inspectionId?: string;
  onPhotosLoaded?: (photos: MooringPhoto[]) => void;
  onChanged?: () => void;
}

const PRIMARY_MAGENTA_BUTTON_CLASS =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-transparent bg-tideline-magenta px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50 motion-reduce:transition-none";

const SECONDARY_TIDELINE_BUTTON_CLASS =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3.5 py-2 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50 motion-reduce:transition-none";

function photoDisplayTitle(p: MooringPhoto): string {
  return p.caption.trim() || `${mooringPhotoKindLabel(p.kind)} photo`;
}

/**
 * MooringPhotos manages mooring inspection and hardware photos.
 * Admins upload, caption, soft-delete, and restore photos.
 * Current permit-holder Customers view active photos read-only; non-holders are denied.
 */
export function MooringPhotos({
  mooringId,
  mode,
  readOnly = false,
  showAddButton = true,
  controllerRef,
  returnFocusRef,
  inspectionId,
  onPhotosLoaded,
  onChanged,
}: MooringPhotosProps) {
  const flash = useFlash();
  const isAdmin = mode === "admin";
  const canMutate = isAdmin && !readOnly;

  const [photos, setPhotos] = useState<MooringPhoto[] | null>(null);
  const photosRef = useRef<MooringPhoto[] | null>(null);
  const [loadError, setLoadError] = useState<{ message: string; retryable: boolean } | null>(null);
  const [accessDenied, setAccessDenied] = useState<string | null>(null);

  const [galleryView, setGalleryView] = useState<"active" | "archived">("active");
  const [archivedPhotos, setArchivedPhotos] = useState<MooringPhoto[] | null>(null);
  const archivedPhotosRef = useRef<MooringPhoto[] | null>(null);
  const [archiveLoading, setArchiveLoading] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const [open, setOpen] = useState<{ photo: MooringPhoto; archived: boolean } | null>(null);
  const openRef = useRef<{ photo: MooringPhoto; archived: boolean } | null>(null);
  const captionTargetRef = useRef<MooringPhoto | null>(null);
  const [editCaption, setEditCaption] = useState("");
  const editCaptionRef = useRef("");
  const [captionFieldError, setCaptionFieldError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const previews = usePhotoPreviews(files);
  const [fileStates, setFileStates] = useState(new Map<File, Partial<PhotoUploadItem>>());
  const fileStatesRef = useRef(fileStates);
  fileStatesRef.current = fileStates;
  const [kind, setKind] = useState<MooringPhotoKind>("inspection");
  const [caption, setCaption] = useState("");
  const [uploading, setUploading] = useState<{ done: number; total: number } | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const uploadFieldErrors = useFormErrors();

  const viewerInvoker = useRef<HTMLElement | null>(null);
  const uploadInvoker = useRef<HTMLElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const loadVersion = useRef(0);
  const archiveVersion = useRef(0);
  const dialogVersion = useRef(0);
  const uploadVersion = useRef(0);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  const onPhotosLoadedRef = useRef(onPhotosLoaded);
  onPhotosLoadedRef.current = onPhotosLoaded;
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;

  useEffect(() => {
    setFileStates((previous) => {
      if ([...previous.keys()].every((file) => files.includes(file))) return previous;
      const next = new Map([...previous].filter(([file]) => files.includes(file)));
      fileStatesRef.current = next;
      return next;
    });
  }, [files]);

  function markFiles(targets: File[], patch: Partial<PhotoUploadItem>) {
    const base = fileStatesRef.current;
    const next = new Map(base);
    for (const file of targets) {
      next.set(file, { ...next.get(file), ...patch });
    }
    fileStatesRef.current = next;
    setFileStates(next);
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      uploadAbortRef.current?.abort();
    };
  }, []);

  const load = useCallback(async (): Promise<MooringPhoto[]> => {
    const version = ++loadVersion.current;
    if (!mooringId) {
      setPhotos([]);
      photosRef.current = [];
      onPhotosLoadedRef.current?.([]);
      return [];
    }
    try {
      const res = isAdmin
        ? await api.GET("/admin/moorings/{id}/photos", { params: { path: { id: mooringId } } })
        : await api.GET("/moorings/{id}/photos", { params: { path: { id: mooringId } } });
      if (!mounted.current || version !== loadVersion.current) return [];

      if (res.response.status === 401 || res.response.status === 403) {
        photosRef.current = [];
        setPhotos([]);
        setLoadError(null);
        setAccessDenied(
          serverMessage(res.error) ?? "You do not have permission to view photos for this mooring.",
        );
        onPhotosLoadedRef.current?.([]);
        return [];
      }
      if (!res.response.ok || !res.data) {
        const retryable = res.response.status >= 500 || res.response.status === 0;
        setAccessDenied(null);
        setLoadError({
          message: serverMessage(res.error) ?? "Mooring photos could not be loaded.",
          retryable,
        });
        return [];
      }

      const list = res.data;
      setAccessDenied(null);
      setLoadError(null);
      photosRef.current = list;
      setPhotos(list);
      onPhotosLoadedRef.current?.(list);

      setOpen((prev) => {
        if (!prev || prev.archived) return prev;
        const fresh = list.find((p) => p.id === prev.photo.id) ?? null;
        const next = fresh ? { photo: fresh, archived: false } : null;
        openRef.current = next;
        if (fresh) captionTargetRef.current = fresh;
        return next;
      });
      return list;
    } catch {
      if (!mounted.current || version !== loadVersion.current) return [];
      setAccessDenied(null);
      setLoadError({
        message: "Mooring photos could not be loaded.",
        retryable: true,
      });
      return [];
    }
  }, [isAdmin, mooringId]);

  const loadArchived = useCallback(async () => {
    if (!isAdmin || !mooringId) return;
    const version = ++archiveVersion.current;
    setArchiveLoading(true);
    setArchiveError(null);
    setRestoreError(null);
    try {
      const res = await api.GET("/admin/moorings/{id}/photos", {
        params: { path: { id: mooringId }, query: { archived: true } },
      });
      if (!mounted.current || version !== archiveVersion.current) return;
      if (!res.response.ok || !res.data) {
        setArchiveError(serverMessage(res.error) ?? "Archived photos could not be loaded.");
        return;
      }
      archivedPhotosRef.current = res.data;
      setArchivedPhotos(res.data);
    } catch {
      if (!mounted.current || version !== archiveVersion.current) return;
      setArchiveError("Archived photos could not be loaded.");
    } finally {
      if (mounted.current && version === archiveVersion.current) {
        setArchiveLoading(false);
      }
    }
  }, [isAdmin, mooringId]);

  const changed = useCallback(async () => {
    await load();
    onChangedRef.current?.();
  }, [load]);

  const saveCaption = useCallback(async () => {
    const current = openRef.current;
    const target = current && !current.archived ? current.photo : captionTargetRef.current;
    if (!target || !canMutate) return { ok: true };

    const res = await api.PATCH("/admin/moorings/{id}/photos/{photoId}", {
      params: { path: { id: mooringId, photoId: target.id } },
      body: { caption: editCaptionRef.current },
    });
    if (!mounted.current) return { ok: true };
    if (!res.response.ok) {
      const msg = serverMessage(res.error) ?? "Could not save caption.";
      const field = serverField(res.error);
      if (field === "caption") setCaptionFieldError(msg);
      return { ok: false, error: msg };
    }
    setCaptionFieldError(null);
    void changed();
    return { ok: true };
  }, [canMutate, changed, mooringId]);

  const captionAutosave = useAutosave({
    save: saveCaption,
    enabled: Boolean(open && !open.archived && canMutate),
  });
  const { reset: resetCaptionAutosave } = captionAutosave;

  useEffect(() => {
    ++loadVersion.current;
    ++archiveVersion.current;
    ++dialogVersion.current;
    ++uploadVersion.current;
    uploadAbortRef.current?.abort();
    uploadAbortRef.current = null;

    photosRef.current = null;
    archivedPhotosRef.current = null;
    openRef.current = null;
    captionTargetRef.current = null;
    editCaptionRef.current = "";

    setPhotos(null);
    setArchivedPhotos(null);
    setGalleryView("active");
    setLoadError(null);
    setAccessDenied(null);
    setArchiveError(null);
    setRestoreError(null);
    setOpen(null);
    setUploadOpen(false);
    setFiles([]);
    fileStatesRef.current = new Map();
    setFileStates(new Map());
    setUploadError(null);
    setUploading(null);
    setEditCaption("");
    setCaptionFieldError(null);
    setDeleteError(null);
    setConfirmDelete(false);
    resetCaptionAutosave();

    void load();
    return () => {
      ++loadVersion.current;
      ++archiveVersion.current;
      ++dialogVersion.current;
      ++uploadVersion.current;
    };
  }, [load, mooringId, mode, resetCaptionAutosave]);

  const previousOpenId = useRef<string | null>(null);
  useEffect(() => {
    if (previousOpenId.current && !open) {
      if (viewerInvoker.current?.isConnected) viewerInvoker.current.focus();
      else if (returnFocusRef?.current?.isConnected) returnFocusRef.current.focus();
      else if (addButtonRef.current?.isConnected) addButtonRef.current.focus();
    }
    previousOpenId.current = open?.photo.id ?? null;
  }, [open, returnFocusRef]);

  const previousUploadOpen = useRef(false);
  useEffect(() => {
    if (previousUploadOpen.current && !uploadOpen) {
      if (uploadInvoker.current?.isConnected) uploadInvoker.current.focus();
      else if (returnFocusRef?.current?.isConnected) returnFocusRef.current.focus();
      else if (addButtonRef.current?.isConnected) addButtonRef.current.focus();
    }
    previousUploadOpen.current = uploadOpen;
  }, [uploadOpen, returnFocusRef]);

  const showPhoto = useCallback(
    (photo: MooringPhoto, origin?: HTMLElement | null, archived = false) => {
      resetCaptionAutosave();
      if (origin) {
        viewerInvoker.current = origin;
      } else if (!viewerInvoker.current) {
        viewerInvoker.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      const next = { photo, archived };
      openRef.current = next;
      captionTargetRef.current = archived ? null : photo;
      editCaptionRef.current = photo.caption;
      setEditCaption(photo.caption);
      setCaptionFieldError(null);
      setConfirmDelete(false);
      setDeleteError(null);
      setOpen(next);
    },
    [resetCaptionAutosave],
  );

  function closeViewer() {
    if (captionAutosave.status === "pending") {
      void captionAutosave.saveNow();
    }
    ++dialogVersion.current;
    openRef.current = null;
    setOpen(null);
  }

  function openUploadDialog(origin?: HTMLElement | null) {
    if (!canMutate || uploadOpen || open) return;
    ++dialogVersion.current;
    const invokerEl =
      origin ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    uploadInvoker.current = invokerEl;
    invokerEl?.focus();
    resetCaptionAutosave();
    openRef.current = null;
    captionTargetRef.current = null;
    setOpen(null);
    setFiles([]);
    fileStatesRef.current = new Map();
    setFileStates(new Map());
    setKind("inspection");
    setCaption("");
    setUploadError(null);
    uploadFieldErrors.clearAll();
    setUploadOpen(true);
  }

  function closeUploadDialog() {
    if (uploading) return;
    setUploadOpen(false);
    setFiles([]);
    fileStatesRef.current = new Map();
    setFileStates(new Map());
    setCaption("");
    setUploadError(null);
    uploadFieldErrors.clearAll();
  }

  useImperativeHandle(controllerRef, () => ({
    openPhoto: async (photoId, origin) => {
      if (uploadOpen) return;
      const version = ++dialogVersion.current;
      const invokerEl =
        origin ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      let list = photosRef.current ?? (await load());
      if (!mounted.current || version !== dialogVersion.current) return;
      let photo = list.find((p) => p.id === photoId);
      if (!photo && photosRef.current !== null) {
        list = await load();
        if (!mounted.current || version !== dialogVersion.current) return;
        photo = list.find((p) => p.id === photoId);
      }
      if (photo) {
        showPhoto(photo, invokerEl, false);
      } else {
        flash.error("This photo is no longer available.");
      }
    },
    openUpload: (origin) => openUploadDialog(origin),
    refresh: async () => {
      await load();
    },
  }));

  async function runUpload(targets: File[]) {
    if (!canMutate || targets.length === 0 || uploading) return;
    const version = ++uploadVersion.current;
    uploadFieldErrors.clearAll();
    setUploadError(null);

    const pending = targets.filter((file) => fileStatesRef.current.get(file)?.state !== "saved");
    if (pending.length === 0) {
      setUploadOpen(false);
      return;
    }

    markFiles(pending, { state: "queued", progress: undefined, error: undefined });
    setUploading({ done: 0, total: pending.length });

    const controller = new AbortController();
    uploadAbortRef.current = controller;
    let added = false;
    let savedCount = 0;
    let firstFailure: { message: string; field?: string } | null = null;

    try {
      for (let i = 0; i < pending.length; i++) {
        if (controller.signal.aborted || !mounted.current || version !== uploadVersion.current) return;
        const file = pending[i];
        markFiles([file], { state: "uploading", progress: undefined, error: undefined });

        const res = await uploadMooringPhoto(mooringId, file, {
          kind,
          caption,
          inspectionId,
          signal: controller.signal,
          onProgress: (progress) => {
            if (mounted.current && version === uploadVersion.current) {
              markFiles([file], { progress });
            }
          },
          onProcessing: () => {
            if (mounted.current && version === uploadVersion.current) {
              markFiles([file], { state: "processing" });
            }
          },
        });

        if (controller.signal.aborted || !mounted.current || version !== uploadVersion.current) return;

        if (res.ok) {
          savedCount += 1;
          added = true;
          markFiles([file], { state: "saved", error: undefined });
        } else {
          markFiles([file], {
            state: res.aborted ? "cancelled" : "error",
            error: res.message,
          });
          firstFailure ??= { message: res.message, field: res.field };
        }
        setUploading({ done: i + 1, total: pending.length });
      }

      if (!mounted.current || version !== uploadVersion.current) return;

      const anyUnsaved = files.some((file) => {
        if (pending.includes(file)) {
          const idx = pending.indexOf(file);
          return idx >= 0 && fileStatesRef.current.get(file)?.state !== "saved";
        }
        return fileStatesRef.current.get(file)?.state !== "saved";
      });

      if (firstFailure || anyUnsaved) {
        if (firstFailure?.field) {
          uploadFieldErrors.setFieldError(firstFailure.field, firstFailure.message);
        }
        setUploadError(
          firstFailure?.message ?? "Some photos could not be uploaded. Retry below.",
        );
        return;
      }

      setFiles([]);
      fileStatesRef.current = new Map();
      setFileStates(new Map());
      setCaption("");
      setUploadError(null);
      flash.success(savedCount === 1 ? "Photo added." : `${savedCount} photos added.`);
      setUploadOpen(false);
    } finally {
      uploadAbortRef.current = null;
      if (mounted.current && version === uploadVersion.current) {
        setUploading(null);
      }
      if (added && mounted.current && version === uploadVersion.current) {
        await changed();
      }
    }
  }

  async function retrySingleFile(itemId: string) {
    const index = previews.findIndex((item) => item.id === itemId);
    if (index < 0) return;
    const file = files[index];
    if (!file) return;
    await runUpload([file]);
  }

  function cancelSingleFile(itemId: string) {
    const index = previews.findIndex((item) => item.id === itemId);
    if (index < 0) return;
    const file = files[index];
    if (file && fileStatesRef.current.get(file)?.state === "uploading") {
      uploadAbortRef.current?.abort();
    }
  }

  async function removeOpenPhoto() {
    if (!open || open.archived || !canMutate || deleting) return;
    const targetId = open.photo.id;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await api.DELETE("/admin/moorings/{id}/photos/{photoId}", {
        params: { path: { id: mooringId, photoId: targetId } },
      });
      if (!mounted.current) return;
      if (!res.response.ok) {
        const msg = serverMessage(res.error) ?? "Could not delete photo.";
        setDeleteError(msg);
        flash.error(msg);
        return;
      }
      resetCaptionAutosave();
      openRef.current = null;
      captionTargetRef.current = null;
      viewerInvoker.current = null;
      setOpen(null);
      flash.success("Photo deleted.");
      await changed();
      if (galleryView === "archived" || archivedPhotosRef.current !== null) {
        void loadArchived();
      }
    } catch {
      if (mounted.current) {
        const msg = "Could not delete photo.";
        setDeleteError(msg);
        flash.error(msg);
      }
    } finally {
      if (mounted.current) setDeleting(false);
    }
  }

  async function restorePhoto(p: MooringPhoto) {
    if (!canMutate || restoringId) return;
    setRestoringId(p.id);
    setRestoreError(null);
    try {
      const res = await api.POST("/admin/moorings/{id}/photos/{photoId}/restore", {
        params: { path: { id: mooringId, photoId: p.id } },
      });
      if (!mounted.current) return;
      if (!res.response.ok) {
        const msg = serverMessage(res.error) ?? "Could not restore photo.";
        setRestoreError(msg);
        flash.error(msg);
        return;
      }
      flash.success("Photo restored.");
      if (openRef.current?.photo.id === p.id) {
        openRef.current = null;
        viewerInvoker.current = null;
        setOpen(null);
      }
      await Promise.all([loadArchived(), changed()]);
    } catch {
      if (mounted.current) {
        const msg = "Could not restore photo.";
        setRestoreError(msg);
        flash.error(msg);
      }
    } finally {
      if (mounted.current) setRestoringId(null);
    }
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const keys: Array<"active" | "archived"> = ["active", "archived"];
    const currentIdx = keys.indexOf(galleryView);
    let nextIdx = -1;
    if (event.key === "ArrowRight") nextIdx = (currentIdx + 1) % keys.length;
    else if (event.key === "ArrowLeft") nextIdx = (currentIdx - 1 + keys.length) % keys.length;
    else if (event.key === "Home") nextIdx = 0;
    else if (event.key === "End") nextIdx = keys.length - 1;
    if (nextIdx < 0) return;
    event.preventDefault();
    const nextView = keys[nextIdx];
    setGalleryView(nextView);
    if (nextView === "archived") void loadArchived();
    tabRefs.current[nextIdx]?.focus();
  }

  const viewerList = open ? (open.archived ? archivedPhotos ?? [] : photos ?? []) : [];
  const openIndex = open ? viewerList.findIndex((p) => p.id === open.photo.id) : -1;
  const hasPrevious = openIndex > 0;
  const hasNext = openIndex >= 0 && openIndex < viewerList.length - 1;

  function stepViewer(delta: -1 | 1) {
    if (!open || openIndex < 0) return;
    const nextPhoto = viewerList[openIndex + delta];
    if (!nextPhoto) return;
    if (captionAutosave.status === "pending") {
      void captionAutosave.saveNow();
    }
    showPhoto(nextPhoto, null, open.archived);
  }

  const hasFailedFiles = files.some((f) => fileStates.get(f)?.state === "error" || fileStates.get(f)?.state === "cancelled");
  const hasUploadableFiles = files.some((f) => fileStates.get(f)?.state !== "saved");

  const cardAction =
    canMutate && showAddButton ? (
      <button
        ref={addButtonRef}
        type="button"
        aria-haspopup="dialog"
        onClick={(event) => openUploadDialog(event.currentTarget)}
        className={PRIMARY_MAGENTA_BUTTON_CLASS}
      >
        + Add photos
      </button>
    ) : undefined;

  const activeContent = accessDenied ? (
    <div role="alert" className="rounded-lg border border-tideline-line bg-tideline-deep p-3 text-sm text-tideline-abyss">
      {accessDenied}
    </div>
  ) : loadError ? (
    <div role="alert" className="space-y-2.5">
      <p className="text-sm text-tideline-abyss">{loadError.message}</p>
      {loadError.retryable && (
        <button
          type="button"
          onClick={() => void load()}
          className={SECONDARY_TIDELINE_BUTTON_CLASS}
        >
          Retry
        </button>
      )}
    </div>
  ) : photos === null ? (
    <p role="status" className="text-sm text-tideline-slate">
      Loading photos…
    </p>
  ) : photos.length === 0 ? (
    <p className="text-sm text-tideline-slate">No photos yet.</p>
  ) : (
    <ul aria-label="Mooring photos" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {photos.map((p) => {
        const title = photoDisplayTitle(p);
        return (
          <li key={p.id} className="min-w-0">
            <button
              type="button"
              aria-label={`Open photo: ${title}`}
              onClick={(event) => showPhoto(p, event.currentTarget, false)}
              className="group block min-h-11 w-full rounded-lg border border-tideline-line bg-tideline-paper p-2 text-left transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none"
            >
              <img
                src={mooringPhotoUrl(mode, mooringId, p.id, "thumb", false)}
                alt={p.caption || `${mooringPhotoKindLabel(p.kind)} photo`}
                className="aspect-square w-full rounded-md bg-tideline-fog object-cover"
              />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5">
                <span className="inline-flex rounded-full border border-tideline-line bg-tideline-deep px-2 py-0.5 text-[11px] font-medium text-tideline-slate">
                  {mooringPhotoKindLabel(p.kind)}
                </span>
                <time
                  dateTime={p.createdAt}
                  className="tideline-tabular text-[11px] text-tideline-muted"
                >
                  {formatDay(p.createdAt.slice(0, 10))}
                </time>
              </div>
              <p className="mt-1 truncate text-xs font-medium text-tideline-abyss">
                {p.caption || "—"}
              </p>
            </button>
          </li>
        );
      })}
    </ul>
  );

  const archivedContent = archiveLoading && archivedPhotos === null ? (
    <p role="status" className="text-sm text-tideline-slate">
      Loading archived photos…
    </p>
  ) : archiveError ? (
    <div role="alert" className="space-y-2.5">
      <p className="text-sm text-tideline-abyss">{archiveError}</p>
      <button
        type="button"
        onClick={() => void loadArchived()}
        className={SECONDARY_TIDELINE_BUTTON_CLASS}
      >
        Retry
      </button>
    </div>
  ) : !archivedPhotos || archivedPhotos.length === 0 ? (
    <p className="text-sm text-tideline-slate">No archived photos.</p>
  ) : (
    <div className="space-y-3">
      {restoreError && (
        <p role="alert" className="text-sm text-red-700">
          {restoreError}
        </p>
      )}
      <ul aria-label="Archived mooring photos" className="divide-y divide-tideline-line rounded-lg border border-tideline-line bg-tideline-paper">
        {archivedPhotos.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
            <button
              type="button"
              aria-label={`Open archived photo: ${photoDisplayTitle(p)}`}
              onClick={(event) => showPhoto(p, event.currentTarget, true)}
              className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta"
            >
              <img
                src={mooringPhotoUrl("admin", mooringId, p.id, "thumb", true)}
                alt={p.caption || "Archived mooring photo"}
                className="h-14 w-14 shrink-0 rounded-md bg-tideline-fog object-cover"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex rounded-full border border-tideline-line bg-tideline-deep px-2 py-0.5 text-[11px] font-medium text-tideline-slate">
                    {mooringPhotoKindLabel(p.kind)}
                  </span>
                  <span className="truncate text-sm font-medium text-tideline-abyss">
                    {photoDisplayTitle(p)}
                  </span>
                </div>
                <div className="tideline-tabular mt-0.5 text-xs text-tideline-muted">
                  {p.width} × {p.height}
                  {p.removedAt && ` · Removed ${formatMoment(p.removedAt)}`}
                </div>
              </div>
            </button>
            {canMutate && (
              <button
                type="button"
                disabled={restoringId === p.id}
                onClick={() => void restorePhoto(p)}
                className={SECONDARY_TIDELINE_BUTTON_CLASS}
              >
                {restoringId === p.id ? "Restoring…" : "Restore"}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );

  const kindError = uploadFieldErrors.errors.kind;
  const captionError = uploadFieldErrors.errors.caption;

  return (
    <DetailsCard title="Photos" action={cardAction}>
      <div className="tideline-type space-y-4">
        {isAdmin && (
          <div
            role="tablist"
            aria-label="Mooring photo views"
            onKeyDown={handleTabKeyDown}
            className="inline-flex flex-wrap rounded-xl border border-tideline-line bg-tideline-deep p-0.5"
          >
            {(
              [
                { key: "active", label: "Active", count: photos?.length },
                { key: "archived", label: "Archived", count: archivedPhotos?.length },
              ] as const
            ).map((tab, index) => {
              const selected = galleryView === tab.key;
              return (
                <button
                  key={tab.key}
                  ref={(el) => {
                    tabRefs.current[index] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => {
                    setGalleryView(tab.key);
                    if (tab.key === "archived") void loadArchived();
                  }}
                  className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta motion-reduce:transition-none ${
                    selected
                      ? "bg-tideline-abyss text-white"
                      : "text-tideline-slate hover:text-tideline-abyss"
                  }`}
                >
                  <span>{tab.label}</span>
                  {tab.count !== undefined && (
                    <span className="tideline-tabular opacity-80">{tab.count}</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {isAdmin && galleryView === "archived" ? archivedContent : activeContent}
      </div>

      {uploadOpen && (
        <Dialog
          name="Add photos"
          title="Add photos"
          description="Choose inspection or hardware photos for this mooring."
          busy={uploading !== null}
          onClose={closeUploadDialog}
        >
          <form
            className="tideline-type min-w-0 space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              void runUpload(files);
            }}
          >
            <PhotoDropzone
              busy={uploading !== null}
              onFiles={(selected) => {
                if (selected.length > MOORING_PHOTO_BATCH_MAX) {
                  setUploadError(`Select at most ${MOORING_PHOTO_BATCH_MAX} photos at once.`);
                  return;
                }
                setFiles(selected);
                fileStatesRef.current = new Map();
                setFileStates(new Map());
                setUploadError(null);
                uploadFieldErrors.clearAll();
              }}
              onError={setUploadError}
            >
              <div className="mt-3">
                <PhotoUploadList
                  items={previews.map((item) => ({
                    ...item,
                    state: "selected",
                    ...fileStates.get(item.file),
                  }))}
                  disabled={uploading !== null}
                  readyLabel="Ready to upload"
                  onCancel={cancelSingleFile}
                  onRetry={(id) => void retrySingleFile(id)}
                  onRemove={(id) => {
                    const nextFiles = files.filter((_file, idx) => previews[idx]?.id !== id);
                    setFiles(nextFiles);
                    if (nextFiles.length === 0) {
                      setUploadError(null);
                      uploadFieldErrors.clearAll();
                    }
                  }}
                />
              </div>
            </PhotoDropzone>

            <div>
              <label
                htmlFor="mooring-photo-kind"
                className="block text-sm font-medium text-tideline-abyss"
              >
                Photo type
              </label>
              <select
                id="mooring-photo-kind"
                value={kind}
                disabled={uploading !== null}
                aria-invalid={Boolean(kindError)}
                onChange={(event) => {
                  setKind(event.target.value as MooringPhotoKind);
                  uploadFieldErrors.clearField("kind");
                }}
                className={`mt-1 min-h-11 w-full rounded-lg border ${
                  kindError ? "border-red-400" : "border-tideline-line"
                } bg-tideline-paper px-3 py-2 text-sm text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50`}
              >
                {MOORING_PHOTO_KINDS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <FieldError msg={kindError} />
            </div>

            <div>
              <label
                htmlFor="mooring-photo-caption"
                className="block text-sm font-medium text-tideline-abyss"
              >
                Caption (optional)
              </label>
              <input
                id="mooring-photo-caption"
                value={caption}
                maxLength={300}
                disabled={uploading !== null}
                aria-invalid={Boolean(captionError)}
                onChange={(event) => {
                  setCaption(event.target.value);
                  uploadFieldErrors.clearField("caption");
                }}
                className={`mt-1 block min-h-11 w-full min-w-0 rounded-lg border ${
                  captionError ? "border-red-400" : "border-tideline-line"
                } bg-tideline-paper px-3 py-2 text-sm text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50`}
              />
              <FieldError msg={captionError} />
            </div>

            {uploading && (
              <p className="tideline-tabular text-sm text-tideline-slate" role="status">
                {uploading.done >= uploading.total
                  ? "Finishing upload…"
                  : `Uploading ${uploading.done + 1} of ${uploading.total}…`}
              </p>
            )}
            {uploadError && (
              <p className="text-sm text-red-700" role="alert">
                {uploadError}
              </p>
            )}

            <div className="flex flex-col-reverse gap-2 border-t border-tideline-line pt-4 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={uploading !== null}
                onClick={closeUploadDialog}
                className={SECONDARY_TIDELINE_BUTTON_CLASS}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!hasUploadableFiles || uploading !== null}
                className={PRIMARY_MAGENTA_BUTTON_CLASS}
              >
                {uploading
                  ? "Uploading…"
                  : hasFailedFiles
                    ? "Retry failed"
                    : "Add photos"}
              </button>
            </div>
          </form>
        </Dialog>
      )}

      {open && (
        <PhotoViewer
          name={photoDisplayTitle(open.photo)}
          src={mooringPhotoUrl(mode, mooringId, open.photo.id, "full", open.archived)}
          alt={open.photo.caption || `${mooringPhotoKindLabel(open.photo.kind)} photo`}
          busy={deleting}
          onClose={closeViewer}
          onPrevious={viewerList.length > 1 ? () => stepViewer(-1) : undefined}
          onNext={viewerList.length > 1 ? () => stepViewer(1) : undefined}
          hasPrevious={hasPrevious}
          hasNext={hasNext}
          meta={
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex rounded-full border border-tideline-line bg-tideline-deep px-2 py-0.5 text-[11px] font-medium text-tideline-slate">
                {mooringPhotoKindLabel(open.photo.kind)}
              </span>
              <span className="tideline-tabular">
                {open.photo.width} × {open.photo.height}
              </span>
              <span>
                · added{" "}
                <time dateTime={open.photo.createdAt} className="tideline-tabular">
                  {formatDay(open.photo.createdAt.slice(0, 10))}
                </time>
              </span>
              {open.photo.uploadedByName && <span>· {open.photo.uploadedByName}</span>}
              {open.photo.removedAt && (
                <span>
                  · removed{" "}
                  <time dateTime={open.photo.removedAt} className="tideline-tabular">
                    {formatMoment(open.photo.removedAt)}
                  </time>
                </span>
              )}
            </div>
          }
        >
          {canMutate && !open.archived ? (
            <div className="space-y-1.5">
              <label className="block">
                <span className="mb-1 block text-sm font-medium text-tideline-abyss">
                  Caption
                </span>
                <input
                  value={editCaption}
                  maxLength={300}
                  aria-invalid={Boolean(captionFieldError)}
                  onChange={(event) => {
                    const value = event.target.value;
                    editCaptionRef.current = value;
                    setEditCaption(value);
                    setCaptionFieldError(null);
                    captionAutosave.schedule();
                  }}
                  onBlur={() => void captionAutosave.flush()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      void captionAutosave.flush();
                    }
                  }}
                  className={`min-h-11 w-full rounded-lg border ${
                    captionFieldError ? "border-red-400" : "border-tideline-line"
                  } bg-tideline-paper px-3 py-2 text-sm text-tideline-abyss focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta`}
                />
              </label>
              <FieldError msg={captionFieldError ?? undefined} />
              <SaveStatus
                status={captionAutosave.status}
                error={captionAutosave.error}
                onRetry={() => void captionAutosave.retry()}
              />
            </div>
          ) : (
            open.photo.caption && (
              <p className="text-sm text-tideline-abyss">{open.photo.caption}</p>
            )
          )}

          {deleteError && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-700">
              <span>{deleteError}</span>
              <Button type="button" variant="secondary" size="sm" onClick={() => void removeOpenPhoto()}>
                Retry
              </Button>
            </div>
          )}

          {canMutate && (
            <div className="flex flex-wrap items-center gap-2">
              {open.archived ? (
                <button
                  type="button"
                  disabled={restoringId === open.photo.id}
                  onClick={() => void restorePhoto(open.photo)}
                  className={SECONDARY_TIDELINE_BUTTON_CLASS}
                >
                  {restoringId === open.photo.id ? "Restoring…" : "Restore"}
                </button>
              ) : confirmDelete ? (
                <div className="flex flex-wrap items-center gap-2 text-sm text-tideline-abyss">
                  <span>Delete this photo?</span>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => void removeOpenPhoto()}
                    className={SECONDARY_TIDELINE_BUTTON_CLASS}
                  >
                    {deleting ? "Deleting…" : "Delete"}
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setConfirmDelete(false)}
                    className={SECONDARY_TIDELINE_BUTTON_CLASS}
                  >
                    Keep it
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className={SECONDARY_TIDELINE_BUTTON_CLASS}
                >
                  Delete
                </button>
              )}
            </div>
          )}
        </PhotoViewer>
      )}
    </DetailsCard>
  );
}
