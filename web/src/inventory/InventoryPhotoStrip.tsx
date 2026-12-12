import { useEffect, useState } from "react";
import type { InventoryPhoto, InventoryPhotoScope } from "@harbor/core";
import { apiPath } from "../lib/appBase";

// scopeLabel maps an InventoryPhotoScope to a short human-readable label.
export function scopeLabel(scope: InventoryPhotoScope): string {
  if (scope === "group") return "Group";
  if (scope === "unit") return "Unit";
  return "Group & unit";
}

// photoImageUrl builds the tenant-aware image URL for a thumbnail or full photo.
export function photoImageUrl(photoId: string, size: "thumb" | "full"): string {
  return apiPath(`/inventory/photos/${photoId}/image?size=${size}`);
}

// adminPhotoImageUrl builds the authenticated admin image URL (supporting archived photos).
export function adminPhotoImageUrl(photoId: string, size: "thumb" | "full", archived = false): string {
  return apiPath(`/admin/inventory/photos/${photoId}/image?size=${size}${archived ? "&archived=true" : ""}`);
}

// InventoryPhotoStrip renders an inline thumbnail strip for an inventory place and opens an
// accessible lightbox modal when a thumbnail is clicked.
export function InventoryPhotoStrip({
  photos,
  placeName,
  compact = false,
}: {
  photos?: InventoryPhoto[];
  placeName: string;
  compact?: boolean;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const list = photos ?? [];

  useEffect(() => {
    if (activeIndex === null) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setActiveIndex(null);
      } else if (e.key === "ArrowRight") {
        setActiveIndex((i) => (i === null ? null : (i + 1) % list.length));
      } else if (e.key === "ArrowLeft") {
        setActiveIndex((i) => (i === null ? null : (i - 1 + list.length) % list.length));
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeIndex, list.length]);

  if (list.length === 0) return null;

  const activePhoto = activeIndex !== null ? list[activeIndex] : undefined;

  return (
    <>
      <div
        className={compact ? "flex flex-wrap items-center gap-1.5" : "flex flex-wrap items-center gap-2"}
        aria-label={`Photos of ${placeName}`}
      >
        {list.map((p, idx) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setActiveIndex(idx)}
            aria-label={p.caption ? `View photo: ${p.caption}` : `View photo ${idx + 1} of ${placeName}`}
            className="group relative overflow-hidden rounded border border-slate-200 bg-slate-100 hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-500"
          >
            <img
              src={photoImageUrl(p.id, "thumb")}
              alt={p.caption || `${placeName} photo ${idx + 1}`}
              className={compact ? "h-12 w-12 object-cover" : "h-16 w-20 object-cover"}
              loading="lazy"
            />
          </button>
        ))}
      </div>

      {activePhoto && activeIndex !== null && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Photo ${activeIndex + 1} of ${list.length} for ${placeName}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setActiveIndex(null)}
        >
          <div
            className="relative max-h-[90vh] w-full max-w-3xl overflow-hidden rounded-lg bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b px-4 py-2.5">
              <div className="flex items-center gap-2 text-sm text-slate-700">
                <span className="font-medium text-slate-900">{placeName}</span>
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                  {scopeLabel(activePhoto.scope)}
                </span>
                <span className="text-xs text-slate-500">
                  {activeIndex + 1} / {list.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveIndex(null)}
                aria-label="Close photo viewer"
                className="rounded border px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Close
              </button>
            </div>

            <div className="flex max-h-[70vh] items-center justify-center bg-slate-900 p-2">
              <img
                src={photoImageUrl(activePhoto.id, "full")}
                alt={activePhoto.caption || `${placeName} photo ${activeIndex + 1}`}
                className="max-h-[66vh] max-w-full object-contain"
              />
            </div>

            <div className="flex items-center justify-between gap-3 border-t px-4 py-2.5 text-sm">
              <p className="min-w-0 truncate text-slate-700">
                {activePhoto.caption || <span className="text-slate-400">No caption</span>}
              </p>
              {list.length > 1 && (
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveIndex((activeIndex - 1 + list.length) % list.length)}
                    className="rounded border px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveIndex((activeIndex + 1) % list.length)}
                    className="rounded border px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Next
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
