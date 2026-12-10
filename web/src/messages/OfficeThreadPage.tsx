import { useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { formatMoment } from "../lib/format";
import { actionItemsChanged } from "../nav/useActionItems";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { MessageComposer } from "./MessageComposer";
import { Paragraphs } from "./Paragraphs";

type PersonThread = components["schemas"]["PersonThread"];
type PersonMessage = components["schemas"]["PersonMessage"];

export function OfficeThreadPage() {
  usePageTitle("Harbormaster Office");
  const [thread, setThread] = useState<PersonThread | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void api.GET("/me/office-thread").then(({ data, error }) => {
      if (!active) return;
      if (error || !data) {
        setLoadError("Could not load your conversation with the office.");
        return;
      }
      setThread(data);
      if (data.messages.some((m) => m.unread)) {
        void api.POST("/me/office-thread/read").then(() => actionItemsChanged());
      }
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleSend() {
    setSendError(null);
    setSending(true);
    try {
      const { data, error } = await api.POST("/me/office-thread/messages", {
        body: { body },
      });
      if (error || !data) {
        setSendError((error as { message?: string } | undefined)?.message ?? "Could not send your message.");
        return;
      }
      const sent = data as PersonMessage;
      setThread((cur) =>
        cur
          ? {
              ...cur,
              awaitingPerson: false,
              messages: [...cur.messages, sent],
            }
          : cur,
      );
      setBody("");
      actionItemsChanged();
    } finally {
      setSending(false);
    }
  }

  const back = { to: "/account/messages", label: "Messages" };

  if (loadError) {
    return (
      <PageShell title="Harbormaster Office" backLink={back} maxWidth="max-w-3xl">
        <Card className="p-6 text-sm text-red-600">{loadError}</Card>
      </PageShell>
    );
  }

  if (!thread) {
    return (
      <PageShell title="Harbormaster Office" backLink={back} maxWidth="max-w-3xl">
        <p className="text-sm text-slate-400">Loading…</p>
      </PageShell>
    );
  }

  return (
    <PageShell title="Harbormaster Office" subtitle="Direct conversation with the harbormaster's office." backLink={back} maxWidth="max-w-3xl">
      <div className="space-y-4">
        {thread.awaitingPerson && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            The harbormaster asked you to reply.
          </div>
        )}
        <Card className="divide-y divide-slate-100">
          {thread.messages.length === 0 ? (
            <p className="p-6 text-sm text-slate-500">No messages yet. Write below to start a conversation with the office.</p>
          ) : (
            thread.messages.map((m) => (
              <div key={m.id} className="space-y-1 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-slate-500">
                  <span className="font-semibold text-slate-700">
                    {m.authorRole === "person" ? "You" : m.authorName || "The harbormaster"}
                  </span>
                  <span>{formatMoment(m.createdAt)}</span>
                </div>
                <div className="text-sm text-slate-800">
                  <Paragraphs text={m.body} />
                </div>
              </div>
            ))
          )}
        </Card>
        <MessageComposer
          groupLabel="Write to the office"
          bodyLabel="Message"
          placeholder="Write a message to the harbormaster's office…"
          body={body}
          onBodyChange={setBody}
          onSend={() => void handleSend()}
          sending={sending}
          disabled={!thread.canSend}
          disabledReason={thread.cannotSendReason}
          emphasize={thread.awaitingPerson}
          sendLabel="Send message"
          error={sendError}
        />
      </div>
    </PageShell>
  );
}
