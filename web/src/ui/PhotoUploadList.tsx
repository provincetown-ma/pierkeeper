import type { UploadBytes } from "../lib/uploadForm";

export type PhotoUploadState = "selected" | "queued" | "uploading" | "processing" | "ready" | "saved" | "error" | "cancelled";
export type PhotoUploadItem = { id: string; file: File; preview: string; state: PhotoUploadState; progress?: UploadBytes; error?: string };

/** Explicit track/fill styling works on Safari as well as Chromium, including indeterminate uploads. */
export function UploadProgress({ name, value, error = false }: { name: string; value?: number; error?: boolean }) {
  return <div role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}
    className="relative h-2 w-full overflow-hidden rounded-full bg-slate-200">
    <span aria-hidden="true" className={`absolute inset-y-0 left-0 rounded-full ${error ? "bg-red-600" : "bg-slate-700"} ${value === undefined ? "motion-safe:animate-pulse" : ""}`}
      style={{ width: value === undefined ? "40%" : `${Math.max(0, Math.min(100, value))}%` }} />
  </div>;
}

export function PhotoUploadList({ items, label = "Selected photos", disabled = false, readyLabel = "Ready to send", onCancel, onRemove, onRetry }: {
  items: PhotoUploadItem[]; label?: string; disabled?: boolean; readyLabel?: string;
  onCancel?: (id: string) => void; onRemove?: (id: string) => void; onRetry?: (id: string) => void;
}) {
  if (!items.length) return null;
  return <ul aria-label={label} className="grid min-w-0 grid-cols-2 gap-3 text-left sm:grid-cols-3 lg:grid-cols-4">
    {items.map((item, index) => {
      const percent = item.progress ? Math.max(0, Math.min(100, Math.floor(item.progress.loaded / item.progress.total * 100))) : undefined;
      const active = ["queued", "uploading", "processing"].includes(item.state);
      const status = item.state === "selected" ? "Ready to upload" : item.state === "queued" ? "Waiting to upload" : item.state === "uploading" ? percent === undefined ? "Uploading…" : `Uploading ${percent}%` : item.state === "processing" ? "Processing photo…" : item.state === "ready" ? readyLabel : item.state === "saved" ? "Photo added" : item.state === "cancelled" ? "Cancelled" : "Upload failed";
      const value = ["saved", "ready"].includes(item.state) ? 100 : ["selected", "queued"].includes(item.state) ? 0 : ["error", "cancelled"].includes(item.state) ? percent ?? 0 : percent;
      return <li key={item.id} className="min-w-0 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
        <img src={item.preview} alt={item.file.name} className="mx-auto h-20 w-20 rounded-md bg-slate-100 object-cover" />
        <p className="line-clamp-2 text-xs text-slate-700 wrap-anywhere" title={item.file.name}>{item.file.name}</p>
        <UploadProgress name={`Upload progress for ${item.file.name}`} value={value} error={item.state === "error"} />
        <p role="status" aria-label={`Upload status for ${item.file.name}`} className={`text-xs ${item.state === "error" ? "text-red-700" : "text-slate-600"}`}>{status}</p>
        {item.error && <p role="alert" className="text-xs text-red-700 wrap-anywhere">{item.error}</p>}
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {active && onCancel && <button type="button" disabled={disabled} aria-label={`Cancel upload ${item.file.name}`} className="rounded-sm py-1 underline disabled:opacity-50" onClick={() => onCancel(item.id)}>Cancel</button>}
          {(item.state === "error" || item.state === "cancelled") && onRetry && <button type="button" disabled={disabled} aria-label={`Retry upload ${item.file.name}`} className="rounded-sm py-1 underline disabled:opacity-50" onClick={() => onRetry(item.id)}>Retry</button>}
          {onRemove && <button type="button" disabled={disabled} aria-label={`Remove photo ${index + 1}`} className="rounded-sm py-1 text-slate-600 underline disabled:opacity-50" onClick={() => onRemove(item.id)}>Remove</button>}
        </div>
      </li>;
    })}
  </ul>;
}
