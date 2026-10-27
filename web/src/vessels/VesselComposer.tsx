import { useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { PhotoDropzone } from "../ui/PhotoDropzone";
import { MessageComposer } from "../messages/MessageComposer";
import { vesselPhotoUrl, type VesselMode } from "./photoUrl";
import { BATCH_MAX, uploadVesselPhoto } from "./uploadPhoto";

type VesselThread = components["schemas"]["VesselThread"];
type VesselPhoto = components["schemas"]["VesselPhoto"];

/**
 * VesselComposer writes in the vessel's conversation, in both areas. Selections stay local
 * until Send. Photos upload first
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
  const [pending, setPending] = useState<File[]>([]);
  const [asksReply, setAsksReply] = useState(false);
  const [notifyEmail, setNotifyEmail] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function addPhotos(files: File[]) {
    if (!thread.canSend || uploading || sending) return;
    if (photos.length + pending.length + files.length > BATCH_MAX) {
      setError(`Attach at most ${BATCH_MAX} photos to one message.`);
      return;
    }
    setError(null);
    setPending((current) => [...current, ...files]);
  }

  async function send() {
    if (!thread.canSend || sending || uploading) return;
    setSending(true);
    setError(null);
    const saved = [...photos];
    let added = false;
    try {
      if (pending.length > 0) {
        setUploading(true);
        for (let i = 0; i < pending.length; i++) {
          // Upload only after Send. Staff attachments stay private until the message succeeds.
          const up = await uploadVesselPhoto(mode, vesselId, pending[i], asAdmin ? { shared: false } : {});
          if (!up.ok) { setError(up.message); return; }
          saved.push(up.photo);
          added = true;
          setPhotos([...saved]);
          setPending(pending.slice(i + 1));
        }
        setUploading(false);
      }
      const photoIds = saved.map((photo) => photo.id);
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
      if (res.response.ok) {
        // The sent message replaces the draft (convention #18): the composer empties and the
        // timeline reads again with the new entry.
        setBody("");
        setPhotos([]);
        setPending([]);
        setAsksReply(false);
        setNotifyEmail(true);
        onSent();
      }
    } finally {
      setUploading(false);
      setSending(false);
      if (added) onPhotosUploaded?.();
    }
  }

  const empty = body.trim() === "" && photos.length === 0 && pending.length === 0;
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
      {(photos.length > 0 || pending.length > 0) && (
        <ul aria-label="Photos to send" className="flex flex-wrap gap-2">
          {photos.map((p, i) => (
            <li key={p.id} className="relative">
              <img src={vesselPhotoUrl(mode, vesselId, p.id, "thumb")} alt={p.caption || `Photo ${i + 1}`} className="h-20 w-20 rounded-md bg-slate-100 object-cover" />
              <button
                type="button"
                aria-label={`Remove photo ${i + 1}`}
                disabled={uploading || sending}
                onClick={() => setPhotos((ps) => ps.filter((x) => x.id !== p.id))}
                className="absolute -right-2 -top-2 h-6 w-6 rounded-full bg-slate-800 text-xs text-white disabled:opacity-50"
              >
                ✕
              </button>
            </li>
          ))}
          {pending.map((file, i) => <li key={`pending-${i}`} className="flex min-w-0 items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700">
            <span className="wrap-anywhere">{file.name}</span>
            <button type="button" aria-label={`Remove photo ${photos.length + i + 1}`} disabled={uploading || sending}
              className="shrink-0 rounded-sm px-2 py-1 text-slate-600 underline disabled:opacity-50"
              onClick={() => setPending((current) => current.filter((_, index) => index !== i))}>Remove</button>
          </li>)}
        </ul>
      )}
      <PhotoDropzone compact busy={uploading} disabled={!thread.canSend || sending} inputLabel="Add photos to the message" onFiles={addPhotos} onError={setError} />
      {uploading && <span className="text-sm text-slate-500" role="status">Uploading attachments…</span>}
      </>}
    />
  );
}
