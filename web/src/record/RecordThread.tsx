import { useCallback, useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { EmailStatusTimeline } from "./EmailActivity";
import { fmtDateTime } from "./format";

type EmailRecord = components["schemas"]["EmailRecord"];

export type Message = {
  id?: string;
  authorRole: string; // "hm" | "applicant" | "system"
  authorName: string;
  body: string;
  createdAt: string;
};

// RecordThread is the correspondence between the harbormaster and the applicant on one record.
// One thread, two contexts:
//   personal — the applicant reads their own thread (GET /applications/{id}/messages) and
//              replies. It stays behind a small "Message the harbormaster" link until there is
//              a message or the harbormaster is waiting on them (`emphasize`).
//   admin    — the harbormaster reads the thread from the record's admin read (`messages`),
//              sees each message's email delivery beside it, and sends a message or asks for
//              information.
export type RecordThreadProps =
  | { mode: "personal"; applicationId: string; emphasize: boolean; onPosted: () => void }
  | {
      mode: "admin";
      applicationId: string;
      messages: Message[];
      emailByMessage: Map<string, EmailRecord>;
      onPosted: () => void;
    };

export function RecordThread(props: RecordThreadProps) {
  const { applicationId, onPosted } = props;
  const brand = useBrand();
  const flash = useFlash();
  const admin = props.mode === "admin";
  const [own, setOwn] = useState<Message[]>([]);
  const [open, setOpen] = useState(props.mode === "personal" && props.emphasize);
  const [draft, setDraft] = useState("");

  const loadOwn = useCallback(async () => {
    const { data } = await api.GET("/applications/{id}/messages", { params: { path: { id: applicationId } } });
    setOwn((data as Message[]) ?? []);
  }, [applicationId]);

  useEffect(() => {
    if (!admin) void loadOwn();
  }, [admin, loadOwn]);

  const messages = props.mode === "admin" ? props.messages : own;
  const emphasize = props.mode === "personal" && props.emphasize;

  async function post(kind: "message" | "request-info") {
    const body = draft.trim();
    if (!body) {
      flash.error(kind === "request-info" ? "Write what you need from the applicant first." : "Write a message first.");
      return;
    }
    const done = () => {
      setDraft("");
      if (!admin) void loadOwn();
      onPosted();
    };
    if (!admin) {
      await apiCall(() => api.POST("/applications/{id}/messages", { params: { path: { id: applicationId } }, body: { body } }), {
        flash,
        success: "Message sent to the harbormaster.",
        onSuccess: done,
      });
      return;
    }
    if (kind === "request-info") {
      await apiCall(
        () => api.POST("/admin/applications/{id}/request-info", { params: { path: { id: applicationId } }, body: { body } }),
        {
          flash,
          success: "Requested more info — the applicant has been notified.",
          errors: { 409: "Can't request info from the current status." },
          onSuccess: done,
        },
      );
      return;
    }
    await apiCall(() => api.POST("/admin/applications/{id}/messages", { params: { path: { id: applicationId } }, body: { body } }), {
      flash,
      success: "Message sent.",
      onSuccess: done,
    });
  }

  if (!admin && messages.length === 0 && !emphasize && !open) {
    return (
      <button onClick={() => setOpen(true)} className="mt-2 text-xs text-slate-400 hover:text-slate-600 hover:underline">
        Message the harbormaster
      </button>
    );
  }

  const list =
    messages.length === 0 ? (
      <p className="mt-2 text-sm text-slate-400">
        {admin ? "No messages yet." : "No messages yet — start the conversation below."}
      </p>
    ) : (
      <ul className="mt-2 space-y-2">
        {messages.map((m) => {
          const rec = props.mode === "admin" ? props.emailByMessage.get(m.id ?? "") : undefined;
          return (
            <li key={m.id ?? m.createdAt} className="rounded-md border bg-white p-2.5">
              <div className={`flex flex-col gap-3 ${rec ? "sm:flex-row sm:items-start sm:gap-4" : ""}`}>
                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-center gap-2 text-xs">
                    <span className={`rounded-full px-2 py-0.5 font-medium ${roleBadge(m.authorRole)}`}>
                      {roleLabel(m.authorRole, admin)}
                    </span>
                    <span className="text-slate-500">{m.authorName}</span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-400">{fmtDateTime(m.createdAt)}</span>
                  </div>
                  <div className="whitespace-pre-wrap text-sm text-slate-700">{m.body}</div>
                </div>
                {rec && (
                  <div className="shrink-0 border-t border-slate-200 pt-3 sm:w-40 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
                    <EmailStatusTimeline rec={rec} />
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    );

  const box = (
    <textarea
      className={`mt-2 w-full rounded-lg border p-2 text-sm ${emphasize ? "border-amber-400 ring-1 ring-amber-200" : "border-slate-300"}`}
      rows={3}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      placeholder={admin ? "Write a message to the applicant…" : "Reply to the harbormaster…"}
      autoFocus={emphasize}
    />
  );

  if (admin) {
    return (
      <Card className="mt-5 p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-500">Correspondence</h2>
        {list}
        {box}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void post("message")}>Send</Button>
          <Button variant="secondary" onClick={() => void post("request-info")}>Request info</Button>
        </div>
      </Card>
    );
  }
  return (
    <div className="mt-3 rounded-lg border bg-slate-50 p-3">
      <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Correspondence</h3>
      {list}
      {box}
      <div className="mt-2">
        <button onClick={() => void post("message")} className="rounded px-3 py-1.5 text-white text-sm" style={{ background: brand }}>
          Send
        </button>
      </div>
    </div>
  );
}

// The author as the reader knows them: the harbormaster reads "HM" / "Applicant"; the
// applicant reads "Harbormaster" / "You".
function roleLabel(role: string, admin: boolean): string {
  if (role === "hm") return admin ? "HM" : "Harbormaster";
  if (role === "system") return "System";
  return admin ? "Applicant" : "You";
}

function roleBadge(role: string): string {
  if (role === "hm") return "bg-blue-100 text-blue-800";
  if (role === "system") return "bg-slate-200 text-slate-600";
  return "bg-emerald-100 text-emerald-800";
}
