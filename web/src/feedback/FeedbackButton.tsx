import { useId, useState, type CSSProperties, type FormEvent } from "react";
import { useAuth } from "../auth/AuthProvider";
import { useBrand } from "../auth/ui";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { FieldError, fieldBorder, useFormErrors } from "../lib/formErrors";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { Segmented } from "../ui/Segmented";
import { useCornerInset } from "../lib/cornerInset";

type Kind = "problem" | "idea";

// The most characters in one message. The server checks the same limit (tracker.MaxFeedbackMessage).
const MAX_MESSAGE = 5000;

// FeedbackButton is the small "Feedback" button in the corner of every page (#25). Only a
// signed-in person sees it. The message becomes an item in the super-user tracker; the person
// never sees the tracker. The API of the current context (the root or a town) receives it, so
// the server takes the municipality from the path.
export function FeedbackButton() {
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  // A map legend in the lower right corner (lib/cornerInset.ts): on a wide screen the button
  // sits 12 px above it. On a phone the legend sits higher and the button stays under it.
  const inset = useCornerInset();
  if (!me) return null;
  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)}
          style={inset > 0 ? ({ "--corner-inset": `${inset}px` } as CSSProperties) : undefined}
          className="fixed bottom-12 md:bottom-[max(3rem,calc(var(--corner-inset,0px)+0.75rem))] right-3 z-40 inline-flex min-h-10 items-center gap-1.5 rounded-full border border-slate-300 bg-white/95 px-3 text-sm font-medium text-slate-700 shadow-md hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500 print:hidden sm:right-4">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.6">
            <path d="M3.5 4.5h13v9h-7l-4 3v-3h-2z" strokeLinejoin="round" />
          </svg>
          Feedback
        </button>
      )}
      {open && <FeedbackDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function FeedbackDialog({ onClose }: { onClose: () => void }) {
  const flash = useFlash();
  const brand = useBrand();
  const fe = useFormErrors();
  const [kind, setKind] = useState<Kind>("problem");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const messageId = useId();

  async function submit(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    if (message.trim() === "") {
      fe.setFieldError("message", "Write your message.");
      return;
    }
    setBusy(true);
    let sent = false;
    await apiCall(() => api.POST("/feedback", {
      body: {
        kind, message, pageUrl: window.location.href, browser: navigator.userAgent.slice(0, 300),
        screenWidth: window.innerWidth, screenHeight: window.innerHeight,
      },
    }), {
      flash,
      success: "Thank you. We got your message.",
      onSuccess: () => { sent = true; },
      onError: (_status, err) => {
        const field = serverField(err);
        if (field === "message" || field === "kind") {
          fe.setFieldError(field, serverMessage(err) ?? "Check this field.");
          return true;
        }
        return false;
      },
    });
    setBusy(false);
    if (sent) onClose();
  }

  return (
    <Dialog name="Send feedback" title="Send feedback" busy={busy} onClose={onClose}
      description="Tell us about a problem or an idea. We also get the address of this page and the size of your window.">
      <form onSubmit={submit} aria-label="Feedback" className="space-y-4">
        <div>
          <span className="mb-1 block text-sm font-medium text-slate-700">Is this a problem or an idea?</span>
          <Segmented label="Is this a problem or an idea?" value={kind} onChange={setKind} brand={brand}
            options={[{ value: "problem", label: "A problem" }, { value: "idea", label: "An idea" }]} />
          <FieldError msg={fe.errors.kind} />
        </div>
        <div>
          <label htmlFor={messageId} className="mb-1 block text-sm font-medium text-slate-700">Your message</label>
          <textarea id={messageId} value={message} aria-invalid={fe.errors.message ? true : undefined} rows={5} maxLength={MAX_MESSAGE} disabled={busy}
            placeholder={kind === "problem" ? "What happened, and what did you expect?" : "What do you want PierKeeper to do?"}
            onChange={(e) => { fe.clearField("message"); setMessage(e.target.value); }}
            className={`w-full rounded-lg border px-3 py-2 text-sm outline-hidden focus:ring-2 focus:ring-slate-400 ${fieldBorder(fe.errors.message)}`} />
          <FieldError msg={fe.errors.message} />
        </div>
        <div className="flex gap-2">
          <Button disabled={busy}>{busy ? "Sending…" : "Send"}</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </Dialog>
  );
}
