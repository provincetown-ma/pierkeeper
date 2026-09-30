import { useState } from "react";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { Button } from "../ui/Button";

// ThreadComposer is the reply box of a record's conversation. One box, two contexts:
//   personal — the applicant writes to the harbormaster (POST /applications/{id}/messages).
//   admin    — the harbormaster sends a message, or asks for information, which also puts the
//              record in awaiting_applicant (POST /admin/applications/{id}/messages | request-info).
export function ThreadComposer({
  mode,
  applicationId,
  emphasize = false,
  onPosted,
}: {
  mode: "personal" | "admin";
  applicationId: string;
  emphasize?: boolean;
  onPosted: () => void;
}) {
  const flash = useFlash();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const admin = mode === "admin";

  async function post(kind: "message" | "request-info") {
    const body = draft.trim();
    if (!body) {
      flash.error(kind === "request-info" ? "Write what you need from the applicant first." : "Write a message first.");
      return;
    }
    const done = () => {
      setDraft("");
      onPosted();
    };
    setBusy(true);
    const path = { params: { path: { id: applicationId } }, body: { body } };
    if (!admin) {
      await apiCall(() => api.POST("/applications/{id}/messages", path), {
        flash,
        success: "Message sent to the harbormaster.",
        onSuccess: done,
      });
    } else if (kind === "request-info") {
      await apiCall(() => api.POST("/admin/applications/{id}/request-info", path), {
        flash,
        success: "Requested more info — the applicant has been notified.",
        errors: { 409: "Can't request info from the current status." },
        onSuccess: done,
      });
    } else {
      await apiCall(() => api.POST("/admin/applications/{id}/messages", path), {
        flash,
        success: "Message sent.",
        onSuccess: done,
      });
    }
    setBusy(false);
  }

  return (
    <div className="mt-3">
      <textarea
        className={`w-full rounded-lg border p-2 text-sm ${emphasize ? "border-amber-400 ring-1 ring-amber-200" : "border-slate-300"}`}
        rows={3}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={admin ? "Write a message to the applicant…" : "Reply to the harbormaster…"}
        aria-label={admin ? "Message to the applicant" : "Message to the harbormaster"}
        autoFocus={emphasize}
      />
      <div className="mt-2 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void post("message")} disabled={busy}>
          Send
        </Button>
        {admin && (
          <Button size="sm" variant="secondary" onClick={() => void post("request-info")} disabled={busy}>
            Request info
          </Button>
        )}
      </div>
    </div>
  );
}
