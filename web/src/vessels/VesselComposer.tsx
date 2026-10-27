import { useState, type ChangeEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { MessageComposer } from "../messages/MessageComposer";
import { vesselPhotoUrl, type VesselMode } from "./photoUrl";
import { BATCH_MAX, uploadVesselPhoto } from "./uploadPhoto";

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
  const [notifyEmail, setNotifyEmail] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function addPhotos(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    if (photos.length + files.length > BATCH_MAX) {
      setError(`Attach at most ${BATCH_MAX} photos to one message.`);
      return;
    }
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
              body: { body: body.trim(), photoIds, asksReply, ...(typeof thread.emailAvailable === "boolean" ? { notifyEmail: thread.emailAvailable && notifyEmail } : {}) },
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
      setNotifyEmail(true);
      onSent();
    }
  }

  const empty = body.trim() === "" && photos.length === 0;
  const disabled = !thread.canSend || empty || uploading || sending;
  const label = asAdmin ? `Send to ${thread.ownerName || "the owner"}` : "Send reply";

  return (
    <MessageComposer
      groupLabel={asAdmin ? "Write to the owner" : "Reply"}
      recipient={asAdmin ? thread.ownerName || "the owner" : "the harbormaster"}
      about={thread.vesselName}
      body={body}
      onBodyChange={setBody}
      onSend={() => void send()}
      sendLabel={label}
      sending={sending}
      disabled={disabled}
      disabledReason={!thread.canSend ? thread.cannotSendReason || "You cannot send a message to this vessel's owner." : undefined}
      askReply={asAdmin ? { checked: asksReply, onChange: setAsksReply, label: "Ask the owner to reply" } : undefined}
      note={asAdmin ? typeof thread.emailAvailable === "boolean"
        ? `Send to ${thread.ownerName || "the owner"} in the app${thread.emailAvailable && notifyEmail ? " and by email" : ""}. Photos you add go with it.`
        : "Photos you send are shared with the owner and emailed to them." : "Your reply goes to the harbormaster in the app."}
      channels={asAdmin && typeof thread.emailAvailable === "boolean" ? <div className="flex flex-wrap gap-4 text-sm text-slate-700">
        <label className="flex items-center gap-2"><input type="checkbox" checked disabled />In app</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={thread.emailAvailable && notifyEmail} disabled={!thread.emailAvailable || sending} onChange={(event) => setNotifyEmail(event.target.checked)} />Email{!thread.emailAvailable && " · unavailable"}</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={false} disabled />SMS · not set up</label>
      </div> : undefined}
      error={error}
      attachments={<>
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
            disabled={!thread.canSend || uploading || sending}
            className="block w-full min-w-0"
          />
        </div>
        {uploading && <span className="text-sm text-slate-500">Uploading…</span>}
      </div>
      </>}
    />
  );
}
