import { useCallback, useEffect, useState } from "react";
import { api } from "../auth/csrf";
import { ThreadComposer } from "./ThreadComposer";
import { fmtDateTime } from "./format";

export type Message = {
  id?: string;
  authorRole: string; // "hm" | "applicant" | "system"
  authorName: string;
  body: string;
  createdAt: string;
};

// RecordThread is the compact correspondence under an application card on My permits: the
// applicant's own thread (GET /applications/{id}/messages) and a reply box. It stays behind a
// small "Message the harbormaster" link until there is a message or the harbormaster is waiting
// on them (`emphasize`). The permit record page shows the same messages inside its History.
export function RecordThread({
  applicationId,
  emphasize,
  onPosted,
}: {
  applicationId: string;
  emphasize: boolean;
  onPosted: () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [open, setOpen] = useState(emphasize);

  const load = useCallback(async () => {
    const { data } = await api.GET("/applications/{id}/messages", { params: { path: { id: applicationId } } });
    setMessages((data as Message[]) ?? []);
  }, [applicationId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (messages.length === 0 && !emphasize && !open) {
    return (
      <button onClick={() => setOpen(true)} className="mt-2 text-xs text-slate-400 hover:text-slate-600 hover:underline">
        Message the harbormaster
      </button>
    );
  }

  return (
    <div className="mt-3 rounded-lg border bg-slate-50 p-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Correspondence</h3>
      {messages.length === 0 ? (
        <p className="mt-2 text-xs text-slate-400">No messages yet — start the conversation below.</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {messages.map((m) => (
            <li key={m.id ?? m.createdAt} className="rounded-md border bg-white p-2.5">
              <div className="mb-1 flex items-center gap-2 text-xs">
                <span className={`rounded-full px-2 py-0.5 font-medium ${roleBadge(m.authorRole)}`}>{roleLabel(m.authorRole)}</span>
                <span className="text-slate-500">{m.authorName}</span>
                <span className="text-slate-300">·</span>
                <span className="text-slate-400">{fmtDateTime(m.createdAt)}</span>
              </div>
              <div className="whitespace-pre-wrap text-sm text-slate-700">{m.body}</div>
            </li>
          ))}
        </ul>
      )}
      <ThreadComposer
        mode="personal"
        applicationId={applicationId}
        emphasize={emphasize}
        onPosted={() => {
          void load();
          onPosted();
        }}
      />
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
