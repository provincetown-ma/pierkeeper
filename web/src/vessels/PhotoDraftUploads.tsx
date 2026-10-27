import type { PhotoDraftItem } from "./usePhotoDraftUploads";

export function PhotoDraftUploads({ items, disabled, onCancel, onRemove, onRetry }: {
  items: PhotoDraftItem[]; disabled: boolean; onCancel: (id: string) => void; onRemove: (id: string) => void; onRetry: (id: string) => void;
}) {
  if (!items.length) return null;
  return <ul aria-label="Photos to send" className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
    {items.map((item, index) => {
      const percent = item.progress ? Math.max(0, Math.min(100, Math.floor(item.progress.loaded / item.progress.total * 100))) : undefined;
      const active = ["queued", "uploading", "processing"].includes(item.state);
      const label = item.state === "queued" ? "Waiting to upload" : item.state === "uploading" ? percent === undefined ? "Uploading…" : `Uploading ${percent}%` : item.state === "processing" ? "Processing photo…" : item.state === "ready" ? "Ready to send" : item.state === "cancelled" ? "Cancelled" : "Upload failed";
      return <li key={item.id} className="min-w-0 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
        <img src={item.preview} alt={item.file.name} className="mx-auto h-20 w-20 rounded-md bg-slate-100 object-cover" />
        <p className="line-clamp-2 text-xs text-slate-700 wrap-anywhere" title={item.file.name}>{item.file.name}</p>
        {item.state !== "error" && item.state !== "cancelled" && <progress aria-label={`Upload progress for ${item.file.name}`} max={100}
          value={item.state === "ready" ? 100 : item.state === "queued" ? 0 : percent}
          className="block h-1.5 w-full overflow-hidden rounded-full accent-slate-700" />}
        <p role="status" aria-label={`Upload status for ${item.file.name}`} className={`text-xs ${item.state === "error" ? "text-red-700" : "text-slate-600"}`}>{label}</p>
        {item.error && <p role="alert" className="text-xs text-red-700 wrap-anywhere">{item.error}</p>}
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {active && <button type="button" disabled={disabled} aria-label={`Cancel upload ${item.file.name}`} className="rounded-sm py-1 underline disabled:opacity-50" onClick={() => onCancel(item.id)}>Cancel</button>}
          {(item.state === "error" || item.state === "cancelled") && <button type="button" disabled={disabled} aria-label={`Retry upload ${item.file.name}`} className="rounded-sm py-1 underline disabled:opacity-50" onClick={() => onRetry(item.id)}>Retry</button>}
          <button type="button" disabled={disabled} aria-label={`Remove photo ${index + 1}`} className="rounded-sm py-1 text-slate-600 underline disabled:opacity-50" onClick={() => onRemove(item.id)}>Remove</button>
        </div>
      </li>;
    })}
  </ul>;
}
