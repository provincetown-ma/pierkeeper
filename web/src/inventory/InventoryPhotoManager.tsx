import { useRef, useState } from "react";
import type { InventoryNode, InventoryPhoto, InventoryPhotoScope } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverMessage } from "../lib/apiCall";
import { apiPath } from "../lib/appBase";
import { postForm } from "../lib/postForm";
import { photoImageUrl } from "./InventoryPhotoStrip";

const SCOPE_OPTIONS: { value: InventoryPhotoScope; label: string }[] = [
  { value: "group", label: "Group" },
  { value: "unit", label: "Unit" },
  { value: "both", label: "Group & unit" },
];

// InventoryPhotoManager lets staff upload, label, and delete photos for an inventory node.
// It uses plain controls without a <form> wrapper so it never nests forms.
export function InventoryPhotoManager({
  node,
  brand,
  onChanged,
}: {
  node: InventoryNode;
  brand: string;
  onChanged: () => void;
}) {
  const flash = useFlash();
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadScope, setUploadScope] = useState<InventoryPhotoScope>(
    node.kind === "group" ? "group" : "unit",
  );
  const [uploadCaption, setUploadCaption] = useState("");
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const photos = node.photos ?? [];

  async function handleFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(null);
    setUploading(true);
    let uploaded = 0;
    try {
      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("scope", uploadScope);
        if (uploadCaption.trim()) fd.append("caption", uploadCaption.trim());
        const res = await postForm(apiPath(`/admin/inventory/nodes/${node.id}/photos`), fd);
        if (!res.ok) {
          setError(res.message);
          flash.error(res.message);
          break;
        }
        uploaded++;
      }
      if (uploaded > 0) {
        setUploadCaption("");
        if (fileRef.current) fileRef.current.value = "";
        flash.success(uploaded === 1 ? "Photo added." : `${uploaded} photos added.`);
        onChanged();
      }
    } finally {
      setUploading(false);
    }
  }

  async function updatePhoto(photo: InventoryPhoto, patch: { scope?: InventoryPhotoScope; caption?: string }) {
    setError(null);
    setBusyId(photo.id);
    try {
      const { error: apiErr } = await api.PATCH("/admin/inventory/photos/{photoId}", {
        params: { path: { photoId: photo.id } },
        body: patch,
      });
      if (apiErr) {
        const msg = serverMessage(apiErr) ?? "Could not update photo.";
        setError(msg);
        flash.error(msg);
        return;
      }
      onChanged();
    } finally {
      setBusyId(null);
    }
  }

  async function deletePhoto(photoId: string) {
    setError(null);
    setBusyId(photoId);
    try {
      const { error: apiErr } = await api.DELETE("/admin/inventory/photos/{photoId}", {
        params: { path: { photoId } },
      });
      if (apiErr) {
        const msg = serverMessage(apiErr) ?? "Could not delete photo.";
        setError(msg);
        flash.error(msg);
        return;
      }
      flash.success("Photo removed.");
      onChanged();
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="inventory-photos-heading" className="space-y-3 border-t pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="inventory-photos-heading" className="text-sm font-semibold text-slate-800">
          Photos ({photos.length})
        </h3>
      </div>

      <div className="space-y-2 rounded-md border bg-slate-50 p-3 text-sm">
        <div className="flex flex-wrap items-end gap-2">
          <label className="block text-xs text-slate-600">
            Applies to
            <select
              aria-label="New photo scope"
              value={uploadScope}
              onChange={(e) => setUploadScope(e.target.value as InventoryPhotoScope)}
              className="mt-1 block rounded-sm border bg-white px-2 py-1 text-sm text-slate-800"
            >
              {SCOPE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </label>
          <label className="min-w-44 flex-1 text-xs text-slate-600">
            Caption (optional)
            <input
              type="text"
              aria-label="New photo caption"
              value={uploadCaption}
              onChange={(e) => setUploadCaption(e.target.value)}
              placeholder="e.g. North pier approach"
              className="mt-1 block w-full rounded-sm border bg-white px-2 py-1 text-sm text-slate-800"
            />
          </label>
          <div>
            <input
              ref={fileRef}
              id={`inv-photo-upload-${node.id}`}
              type="file"
              accept="image/*"
              multiple
              disabled={uploading}
              onChange={(e) => void handleFiles(e.target.files)}
              className="sr-only"
            />
            <label
              htmlFor={`inv-photo-upload-${node.id}`}
              className="inline-block cursor-pointer rounded-sm px-3 py-1.5 text-xs font-medium text-white"
              style={{ backgroundColor: brand, opacity: uploading ? 0.6 : 1 }}
            >
              {uploading ? "Uploading…" : "Add photos"}
            </label>
          </div>
        </div>
        {error && <p role="alert" className="text-xs text-red-700">{error}</p>}
      </div>

      {photos.length === 0 ? (
        <p className="text-xs text-slate-500">No photos on this place yet.</p>
      ) : (
        <ul className="space-y-2">
          {photos.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-3 rounded border bg-white p-2">
              <img
                src={photoImageUrl(p.id, "thumb")}
                alt={p.caption || `Photo of ${node.name}`}
                className="h-14 w-16 shrink-0 rounded object-cover"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label={`Scope for photo ${p.caption || p.id}`}
                    value={p.scope}
                    disabled={busyId === p.id}
                    onChange={(e) => void updatePhoto(p, { scope: e.target.value as InventoryPhotoScope })}
                    className="rounded-sm border px-2 py-0.5 text-xs text-slate-700"
                  >
                    {SCOPE_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                  <input
                    type="text"
                    aria-label={`Caption for photo ${p.id}`}
                    defaultValue={p.caption}
                    disabled={busyId === p.id}
                    placeholder="Add a caption"
                    onBlur={(e) => {
                      const next = e.target.value.trim();
                      if (next !== p.caption) void updatePhoto(p, { caption: next });
                    }}
                    className="min-w-36 flex-1 rounded-sm border px-2 py-0.5 text-xs text-slate-800"
                  />
                </div>
              </div>
              <button
                type="button"
                disabled={busyId === p.id}
                onClick={() => void deletePhoto(p.id)}
                className="rounded border px-2 py-1 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
