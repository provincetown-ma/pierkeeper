import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { FieldError, fieldBorder, useFormErrors } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { Button } from "../ui/Button";
import { AudienceBuilder } from "./AudienceBuilder";
import { channelsSentence, hasAudience, type Audience } from "./messageText";

type Channel = components["schemas"]["MessageChannel"];
type Preview = components["schemas"]["AudiencePreview"];
type Broadcast = components["schemas"]["Broadcast"];

const SMS_LIMIT = 640;

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <Card className="p-5">
      <h2 className="mb-4 text-base font-semibold text-slate-800">
        <span className="mr-2 inline-grid h-6 w-6 place-items-center rounded-full bg-slate-800 text-xs text-white">{n}</span>
        {title}
      </h2>
      {children}
    </Card>
  );
}

// ComposeMessage writes a message to customers: who gets it, how, and what it says. Sending
// asks once more, with the count and the channels in words, because a message cannot be
// taken back.
export default function ComposeMessage() {
  usePageTitle("New message");
  const brand = useBrand();
  const flash = useFlash();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fe = useFormErrors();
  const to = params.get("to");
  const [audience, setAudience] = useState<Audience>(to ? { userIds: [to] } : {});
  const [channels, setChannels] = useState<Channel[]>([]);
  const [chosen, setChosen] = useState<string[]>(["email", "in_app"]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    void api.GET("/admin/messages/channels").then(({ data }) => setChannels((data as Channel[]) ?? []));
  }, []);

  // The live count: who the audience reaches now. Debounced, latest wins.
  useEffect(() => {
    setConfirming(false);
    if (!hasAudience(audience)) {
      setPreview(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      void api.POST("/admin/messages/preview", { body: { audience } }).then(({ data }) => {
        if (live) setPreview((data as Preview) ?? null);
      });
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [audience]);

  const sms = chosen.includes("sms");
  const smsLength = subject.length + 2 + body.length;
  const count = preview?.count ?? 0;
  const gap =
    !hasAudience(audience) ? "Choose who receives it." :
    count === 0 ? "Nobody matches your choices." :
    chosen.length === 0 ? "Choose how to send it." :
    !subject.trim() ? "Write a subject." :
    !body.trim() ? "Write the message." :
    sms && smsLength > SMS_LIMIT ? "The text message is too long." : "";

  const send = async () => {
    setSending(true);
    fe.clearAll();
    await apiCall(() => api.POST("/admin/messages", { body: { subject, body, channels: chosen as ("email" | "in_app" | "sms")[], audience } }), {
      flash,
      onSuccess: (b) => {
        const sent = b as Broadcast;
        flash.success(`Message sent to ${sent.recipientCount} ${sent.recipientCount === 1 ? "person" : "people"}.`);
        navigate(`/admin/messages/${sent.id}`);
      },
      onError: (_status, err) => {
        const field = serverField(err);
        if (field) fe.setFieldError(field, serverMessage(err) ?? "Check this.");
        return false;
      },
    });
    setSending(false);
    setConfirming(false);
  };

  return (
    <PageShell title="New message" backLink={{ to: "/admin/messages", label: "Messages" }} maxWidth="max-w-3xl">
      <div className="space-y-4">
        <Step n={1} title="Who receives it">
          <AudienceBuilder value={audience} onChange={setAudience} />
          <FieldError msg={fe.errors.audience} />
          {preview && (
            <div className="mt-4 rounded-lg bg-slate-50 px-4 py-3 text-sm" aria-live="polite">
              <div className="font-semibold text-slate-800">
                {preview.count === 0 ? "Nobody matches" : `${preview.count} ${preview.count === 1 ? "person" : "people"}`}
              </div>
              <div className="text-slate-600">{preview.summary}</div>
              {preview.sample.length > 0 && (
                <div className="mt-1 text-xs text-slate-500">
                  {preview.sample.slice(0, 8).map((r) => r.name || r.email).join(", ")}
                  {preview.count > 8 && ` and ${preview.count - 8} more`}
                </div>
              )}
            </div>
          )}
        </Step>

        <Step n={2} title="How to send it">
          <div className="space-y-2">
            {channels.map((c) => (
              <label key={c.key} className={`flex items-start gap-2 text-sm ${c.available ? "text-slate-700" : "text-slate-400"}`}>
                <input
                  type="checkbox"
                  className="mt-0.5 h-4 w-4"
                  disabled={!c.available}
                  checked={chosen.includes(c.key)}
                  onChange={(e) => setChosen((cur) => (e.target.checked ? [...cur, c.key] : cur.filter((k) => k !== c.key)))}
                />
                <span>
                  {c.label}
                  {!c.available && <span className="ml-2 rounded-sm bg-slate-100 px-1.5 py-0.5 text-xs">Not set up yet</span>}
                  <span className="block text-xs text-slate-500">{c.description}</span>
                </span>
              </label>
            ))}
          </div>
          {sms && preview && preview.withPhone < preview.count && (
            <p className="mt-2 text-xs text-amber-700">
              {preview.count - preview.withPhone} of them have no phone number and will not get a text.
            </p>
          )}
          <FieldError msg={fe.errors.channels} />
        </Step>

        <Step n={3} title="What it says">
          <label className="block text-sm font-medium text-slate-700" htmlFor="msg-subject">Subject</label>
          <input
            id="msg-subject"
            className={`mt-1 w-full rounded-sm border px-3 py-2 ${fieldBorder(fe.errors.subject)}`}
            maxLength={200}
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Storm warning: secure your boat by Wednesday"
          />
          <FieldError msg={fe.errors.subject} />
          <label className="mt-4 block text-sm font-medium text-slate-700" htmlFor="msg-body">Message</label>
          <textarea
            id="msg-body"
            rows={8}
            className={`mt-1 w-full rounded-sm border px-3 py-2 ${fieldBorder(fe.errors.body)}`}
            maxLength={10000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="mt-1 flex justify-between text-xs text-slate-500">
            <span>A blank line starts a new paragraph.</span>
            {sms && (
              <span className={smsLength > SMS_LIMIT ? "font-medium text-red-600" : ""}>
                Text: {smsLength} of {SMS_LIMIT} characters
              </span>
            )}
          </div>
          <FieldError msg={fe.errors.body} />
        </Step>

        <Card className="p-5">
          {confirming ? (
            <div className="space-y-3" role="alert">
              <p className="text-sm text-slate-800">
                Send <strong>“{subject.trim()}”</strong> by {channelsSentence(chosen)} to{" "}
                <strong>{count} {count === 1 ? "person" : "people"}</strong>? You cannot take a message back.
              </p>
              <div className="flex gap-2">
                <Button type="button" disabled={sending} onClick={() => void send()}>
                  {sending ? "Sending…" : "Yes, send it now"}
                </Button>
                <Button type="button" variant="secondary" onClick={() => setConfirming(false)}>Go back</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={!!gap}
                onClick={() => setConfirming(true)}
                className="rounded-lg px-4 py-2 font-medium text-white disabled:opacity-50"
                style={{ background: brand }}
              >
                {count > 0 ? `Send to ${count} ${count === 1 ? "person" : "people"}` : "Send"}
              </button>
              {gap && <span className="text-sm text-slate-500">{gap}</span>}
            </div>
          )}
        </Card>
      </div>
    </PageShell>
  );
}
