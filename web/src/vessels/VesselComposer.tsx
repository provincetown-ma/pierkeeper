import { useState, type ChangeEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { Button } from "../ui/Button";
import { vesselPhotoUrl, type VesselMode } from "./photoUrl";
import { uploadVesselPhoto } from "./uploadPhoto";

type VesselThread = components["schemas"]["VesselThread"];
type VesselPhoto = components["schemas"]["VesselPhoto"];

const ACCEPT = "image/jpeg,image/png,image/webp";

/**
 * VesselComposer writes in the vessel's conversation, in both areas. Photos upload first
 * through the photo route of the viewer's own area (the harbormaster's as NOT shared, so an
 * abandoned message leaves only private photos), then the message sends their ids. It is a
 * plain block, not a <form>: the vessel page also holds the owner's vessel form, and forms
 * must never nest (convention #19).
 */
export function VesselComposer({
  thread,
  mode,
  vesselId,
  onSent,
  onPhotosUploaded,
}: {
  thread: VesselThread;
  mode: VesselMode;
  vesselId: string;
  onSent: () => void;
  onPhotosUploaded?: () => void;
}) {
  const flash = useFlash();
  const asAdmin = mode === "admin";
  const [body, setBody] = useState("");
  const [photos, setPhotos] = useState<VesselPhoto[]>([]);
  const [asksReply, setAsksReply] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function addPhotos(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    setError(null);
    setUploading(true);
    try {
      for (const f of files) {
        // The harbormaster's photo stays private until the message shares it (shared=false
        // is sent EXPLICITLY: the route defaults to shared).
        const up = asAdmin
          ? await uploadVesselPhoto("admin", vesselId, f, { shared: false })
          : await uploadVesselPhoto("personal", vesselId, f);
        if (!up.ok) {
          setError(up.message);
          return;
        }
        setPhotos((ps) => [...ps, up.photo]);
      }
    } finally {
      setUploading(false);
      onPhotosUploaded?.();
    }
  }

  async function send() {
    setSending(true);
    setError(null);
    const photoIds = photos.map((p) => p.id);
    const onError = (_status: number, data?: unknown) => {
      setError(serverMessage(data) ?? "The message was not sent. Try again.");
      return true; // the reason shows inline above the button

    };
    const res = asAdmin
      ? await apiCall(
          () =>
            api.POST("/admin/vessels/{id}/messages", {
              params: { path: { id: vesselId } },
              body: { body: body.trim(), photoIds, asksReply },
            }),
          { flash, success: "Message sent.", onError },
        )
      : await apiCall(
          () => api.POST("/vessels/{id}/messages", { params: { path: { id: vesselId } }, body: { body: body.trim(), photoIds } }),
          { flash, success: "Reply sent.", onError },
        );
    setSending(false);
    if (res.response.ok) {
      // The sent message replaces the draft (convention #18): the composer empties and the
      // timeline reads again with the new entry.
      setBody("");
      setPhotos([]);
      setAsksReply(false);
      onSent();
    }
  }

  const empty = body.trim() === "" && photos.length === 0;
  const disabled = !thread.canSend || empty || uploading || sending;
  const label = asAdmin ? `Send to ${thread.ownerName || "the owner"}` : "Send reply";

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" aria-label={asAdmin ? "Write to the owner" : "Reply"} role="group">
      {!thread.canSend && thread.cannotSendReason && (
        <p className="rounded-md bg-slate-100 px-3 py-2 text-sm text-slate-700">{thread.cannotSendReason}</p>
      )}
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Message</span>
        <textarea
          className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
          rows={3}
          maxLength={5000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          disabled={!thread.canSend}
        />
      </label>
      {photos.length > 0 && (
        <ul aria-label="Photos to send" className="flex flex-wrap gap-2">
          {photos.map((p, i) => (
            <li key={p.id} className="relative">
              <img src={vesselPhotoUrl(mode, vesselId, p.id, "thumb")} alt={p.caption || `Photo ${i + 1}`} className="h-20 w-20 rounded-md bg-slate-100 object-cover" />
              <button
                type="button"
                aria-label={`Remove photo ${i + 1}`}
                onClick={() => setPhotos((ps) => ps.filter((x) => x.id !== p.id))}
                className="absolute -right-2 -top-2 h-6 w-6 rounded-full bg-slate-800 text-xs text-white"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-4">
        {/* Not a <label>: the gallery below has its own "Add photos" input. */}
        <div className="text-sm text-slate-700">
          <span className="mr-2 font-medium" aria-hidden="true">Add photos</span>
          <input
            type="file"
            accept={ACCEPT}
            multiple
            aria-label="Add photos to the message"
            onChange={(e) => void addPhotos(e)}
            disabled={!thread.canSend || uploading}
          />
        </div>
        {uploading && <span className="text-sm text-slate-500">Uploading…</span>}
        {asAdmin && (
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={asksReply} onChange={(e) => setAsksReply(e.target.checked)} disabled={!thread.canSend} />
            Ask the owner to reply
          </label>
        )}
      </div>
      {asAdmin && <p className="text-xs text-slate-500">Photos you send are shared with the owner and emailed to them.</p>}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      <Button type="button" onClick={() => void send()} disabled={disabled} className="disabled:opacity-50">
        {sending ? "Sending…" : label}
      </Button>
    </div>
  );
}
