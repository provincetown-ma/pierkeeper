import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import type { UploadOptions } from "../lib/uploadForm";
import { Dialog } from "./Dialog";
import { Button } from "./Button";
import { PhotoUploadList, type PhotoUploadItem } from "./PhotoUploadList";
import { usePhotoPreviews } from "./usePhotoPreviews";

import { PHOTO_ACCEPT, photoFileError } from "../lib/photoFiles";
export type PhotoPickerResult = { ok: boolean; message?: string };

/** The file picker's existing confirmation starts saving; show the same progress UI for person and vessel profiles. */
export function PhotoPicker({ picture, hasPhoto, size = "md", onFile }: {
  picture: ReactNode; hasPhoto: boolean; size?: "sm" | "md" | "lg";
  onFile: (file: File, options: UploadOptions) => Promise<PhotoPickerResult>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [state, setState] = useState<Partial<PhotoUploadItem>>({ state: "selected" });
  const [error, setError] = useState<string | null>(null);
  const selected = useMemo(() => file ? [file] : [], [file]);
  const previews = usePhotoPreviews(selected);
  const alive = useRef(true);
  const active = useRef<AbortController | null>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; active.current?.abort(); }; }, []);
  const label = hasPhoto ? "Change profile photo" : "Add a profile photo";

  async function save(chosen: File) {
    if (active.current) return;
    const invalid = photoFileError(chosen);
    if (invalid) { setState({ state: "error" }); setError(invalid); return; }
    const controller = new AbortController(); active.current = controller;
    setBusy(true); setError(null); setState({ state: "uploading" });
    try {
      const result = await onFile(chosen, { signal: controller.signal,
        onProgress: (progress) => { if (alive.current && active.current === controller) setState((s) => ({ ...s, progress })); },
        onProcessing: () => { if (alive.current && active.current === controller) setState((s) => ({ ...s, state: "processing" })); },
      });
      if (!alive.current) return;
      if (result.ok) { setFile(null); setState({ state: "saved" }); }
      else { setState((s) => ({ ...s, state: "error" })); setError(result.message ?? "The profile photo could not be updated. Retry or cancel."); }
    } catch {
      if (alive.current) { setState((s) => ({ ...s, state: "error" })); setError("The profile photo could not be updated. Retry or cancel."); }
    } finally { active.current = null; if (alive.current) setBusy(false); }
  }
  function pick(event: ChangeEvent<HTMLInputElement>) {
    const chosen = event.target.files?.[0]; event.target.value = "";
    if (!chosen || busy) return;
    setFile(chosen);
    void save(chosen);
  }
  const iconSize = size === "lg" ? "h-9 w-9" : size === "md" ? "h-7 w-7" : "h-5 w-5";
  return <>
    <div className="relative inline-block shrink-0">
      {picture}
      <button type="button" aria-label={label} title={label} disabled={busy} onClick={() => input.current?.click()}
        className={`absolute bottom-0 right-0 ${iconSize} grid place-items-center rounded-full bg-white/90 text-slate-700 shadow-sm ring-1 ring-slate-200 hover:bg-white disabled:opacity-60`}>
        {busy ? <span className="text-[10px]">…</span> : <svg viewBox="0 0 24 24" className="h-[60%] w-[60%]" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>}
      </button>
      <input ref={input} type="file" accept={PHOTO_ACCEPT} className="hidden" onChange={pick} aria-hidden="true" tabIndex={-1} />
    </div>
    {file && <Dialog name="Updating profile photo" title="Updating profile photo" busy={busy} onClose={() => setFile(null)}>
      <div className="space-y-4"><PhotoUploadList items={previews.map((item) => ({ ...item, state: "selected", ...state }))} />
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => setFile(null)}>Cancel</Button>
          {error && <Button type="button" onClick={() => void save(file)}>Retry</Button>}
        </div>
      </div>
    </Dialog>}
  </>;
}
