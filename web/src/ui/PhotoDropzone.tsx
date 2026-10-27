import { useEffect, useId, useRef, useState, type DragEvent, type ReactNode } from "react";

const ACCEPT = "image/jpeg,image/png,image/webp";
const MAX_BYTES = 20 * 1024 * 1024;

function hasFiles(transfer: DataTransfer | null) {
  return !!transfer && (Array.from(transfer.types ?? []).includes("Files") || (transfer.files?.length ?? 0) > 0);
}

/** Selection only. The modal still owns captions, sharing and explicit upload confirmation. */
export function PhotoDropzone({ busy = false, disabled = false, compact = false, inputLabel = "Choose photos to upload", onFiles, onError, children }: {
  busy?: boolean;
  disabled?: boolean;
  compact?: boolean;
  inputLabel?: string;
  children?: ReactNode;
  onFiles: (files: File[]) => void;
  onError: (message: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const depth = useRef(0);
  const [dragging, setDragging] = useState(false);
  const hintId = useId();
  const resetDrag = () => { depth.current = 0; setDragging(false); };

  useEffect(() => {
    // Dropping a file outside the target must not navigate away from the draft.
    const preventNavigation = (event: globalThis.DragEvent) => {
      if (hasFiles(event.dataTransfer)) event.preventDefault();
    };
    const finishDrop = (event: globalThis.DragEvent) => { preventNavigation(event); resetDrag(); };
    document.addEventListener("dragover", preventNavigation);
    document.addEventListener("drop", finishDrop);
    document.addEventListener("dragend", resetDrag);
    window.addEventListener("blur", resetDrag);
    return () => {
      document.removeEventListener("dragover", preventNavigation);
      document.removeEventListener("drop", finishDrop);
      document.removeEventListener("dragend", resetDrag);
      window.removeEventListener("blur", resetDrag);
    };
  }, []);

  useEffect(() => { if (busy || disabled) resetDrag(); }, [busy, disabled]);

  function select(files: File[]) {
    if (busy || disabled || files.length === 0) return;
    for (const file of files) {
      const supported = file.type ? ACCEPT.split(",").includes(file.type) : /\.(jpe?g|png|webp)$/i.test(file.name);
      if (!supported) { onError(`${file.name}: use a JPEG, PNG or WebP photo.`); return; }
      if (file.size === 0) { onError(`${file.name} is empty. Choose another photo.`); return; }
      if (file.size > MAX_BYTES) { onError(`${file.name}: each photo must be 20 MB or smaller.`); return; }
    }
    onFiles(files);
  }

  function dragOver(event: DragEvent) {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = busy || disabled ? "none" : "copy";
  }

  return <div role="region" aria-label="Drop photos here" aria-disabled={busy || disabled || undefined}
    className={`min-w-0 rounded-lg border-2 border-dashed ${compact ? "p-3" : "p-4"} text-center transition-colors ${dragging ? "border-slate-600 bg-slate-100 ring-2 ring-slate-300" : "border-slate-300 bg-slate-50"}`}
    onDragEnter={(event) => {
      if (!hasFiles(event.dataTransfer)) return;
      event.preventDefault();
      if (!busy && !disabled) { depth.current++; setDragging(true); }
    }}
    onDragOver={dragOver}
    onDragLeave={(event) => {
      event.preventDefault();
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    }}
    onDrop={(event) => {
      event.preventDefault();
      event.stopPropagation();
      resetDrag();
      if (busy || disabled) return;
      const files = Array.from(event.dataTransfer.files);
      if (!files.length) { onError("Drop photo files here, or choose photos."); return; }
      select(files);
    }}>
    <input ref={input} type="file" className="sr-only" tabIndex={-1} accept={ACCEPT} multiple aria-label={inputLabel} disabled={busy || disabled}
      onChange={(event) => { select(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
    <button type="button" aria-label="Choose photos" aria-describedby={hintId} disabled={busy || disabled} onClick={() => input.current?.click()}
      className={`block ${compact ? "min-h-12 py-1" : "min-h-16 py-2"} w-full rounded-lg px-2 text-slate-700 focus-visible:outline-2 focus-visible:outline-offset-4 disabled:opacity-50`}>
      <span className="block font-medium" aria-live="polite">{busy ? "Uploading photos…" : dragging ? "Release to add photos" : "Drop photos here"}</span>
      <span className="mt-1 block text-sm underline underline-offset-2">or choose photos</span>
    </button>
    <p id={hintId} className="mt-2 text-xs text-slate-600">JPEG, PNG or WebP. Up to 20 MB each.</p>
    {children}
  </div>;
}
