import { useCallback, useEffect, useState } from "react";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";

export type Message = {
  id?: string;
  authorRole: string; // "hm" | "applicant" | "system"
  authorName: string;
  body: string;
  createdAt: string;
};

const fmtDateTime = (s?: string | null): string =>
  s ? new Date(s).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—";

// ApplicationThread is the HM↔applicant correspondence for one application: the message thread
// + a reply box (owner-scoped GET/POST /applications/{id}/messages). Shared by the lifecycle
// list (MyApplications) and the permit/application show page (PermitShow), so a "view & reply"
// email link lands somewhere the applicant can actually read and reply. The block shows when
// there are messages OR the application is awaiting the applicant's reply (`emphasize`);
// otherwise it stays out of the way behind a subtle affordance.
export function ApplicationThread({
  applicationId,
  emphasize,
  onPosted,
}: {
  applicationId: string;
  emphasize: boolean;
  onPosted: () => void;
}) {
  const brand = useBrand();
  const flash = useFlash();
  const [messages, setMessages] = useState<Message[]>([]);
  const [open, setOpen] = useState(emphasize);
  const [draft, setDraft] = useState("");

  const loadThread = useCallback(async () => {
    const { data } = await api.GET("/applications/{id}/messages", { params: { path: { id: applicationId } } });
    setMessages((data as Message[]) ?? []);
  }, [applicationId]);

  useEffect(() => {
    void loadThread();
  }, [loadThread]);

  async function send() {
    const body = draft.trim();
    if (!body) {
      flash.error("Write a message first.");
      return;
    }
    await apiCall(
      () => api.POST("/applications/{id}/messages", { params: { path: { id: applicationId } }, body: { body } }),
      {
        flash,
        success: "Message sent to the harbormaster.",
        onSuccess: () => {
          setDraft("");
          void loadThread();
          onPosted();
        },
      },
    );
  }

  const hasMessages = messages.length > 0;
  if (!hasMessages && !emphasize && !open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="mt-2 text-xs text-slate-400 hover:text-slate-600 hover:underline"
      >
        Message the harbormaster
      </button>
    );
  }

  return (
    <div className="mt-3 rounded-lg border bg-slate-50 p-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Correspondence</h3>
      {hasMessages ? (
        <ul className="mt-2 space-y-2">
          {messages.map((m) => (
            <li key={m.id ?? m.createdAt} className="rounded-md border bg-white p-2.5">
              <div className="mb-1 flex items-center gap-2 text-xs">
                <span className={`rounded-full px-2 py-0.5 font-medium ${roleBadge(m.authorRole)}`}>
                  {roleLabel(m.authorRole)}
                </span>
                <span className="text-slate-500">{m.authorName}</span>
                <span className="text-slate-300">·</span>
                <span className="text-slate-400">{fmtDateTime(m.createdAt)}</span>
              </div>
              <div className="whitespace-pre-wrap text-sm text-slate-700">{m.body}</div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-xs text-slate-400">No messages yet — start the conversation below.</p>
      )}
      <textarea
        className={`mt-2 w-full rounded-lg border p-2 text-sm ${emphasize ? "border-amber-400 ring-1 ring-amber-200" : "border-slate-300"}`}
        rows={3}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder="Reply to the harbormaster…"
        autoFocus={emphasize}
      />
      <div className="mt-2">
        <button onClick={() => void send()} className="rounded px-3 py-1.5 text-white text-sm" style={{ background: brand }}>
          Send
        </button>
      </div>
    </div>
  );
}

function roleLabel(role: string): string {
  if (role === "hm") return "Harbormaster";
  if (role === "system") return "System";
  return "You";
}

function roleBadge(role: string): string {
  if (role === "hm") return "bg-blue-100 text-blue-800";
  if (role === "system") return "bg-slate-200 text-slate-600";
  return "bg-emerald-100 text-emerald-800";
}
