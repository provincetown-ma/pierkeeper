import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { AuthShell, AUTH_LINK_CLASS, AUTH_PRIMARY_BUTTON_CLASS, Notice } from "../auth/ui";

// The unsubscribe link of a tracker email (#314). Opening the page changes nothing: mail scanners
// open links. The button turns off the kind of email that the link came in. No sign-in: the
// token in the link is the proof.
const KIND_WORDS = { new_items: "new items", new_comments: "new comments" } as const;

export default function TrackerUnsubscribe() {
  usePageTitle("Unsubscribe");
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<"ready" | "busy" | "error">(token ? "ready" : "error");
  const [kind, setKind] = useState<keyof typeof KIND_WORDS | null>(null);
  const [message, setMessage] = useState("This unsubscribe link is not complete.");

  async function unsubscribe() {
    setState("busy");
    const { data, error } = await api.POST("/tracker/email-unsubscribe", { params: { query: { token } } });
    if (data) {
      setKind(data.kind);
      return;
    }
    setMessage(error?.message ?? "We could not unsubscribe you. Try again, or change your email settings in the tracker.");
    setState("error");
  }

  return (
    <AuthShell title="Unsubscribe from tracker emails">
      {kind ? (
        <Notice kind="success">
          You will not get emails about {KIND_WORDS[kind]} in the tracker. To change this, open the tracker and change your email settings.
        </Notice>
      ) : state === "error" ? (
        <Notice kind="error">{message}</Notice>
      ) : (
        <>
          <Notice>Stop the tracker emails of this kind for your account.</Notice>
          <button type="button" disabled={state === "busy"} onClick={() => void unsubscribe()}
            className={`inline-flex w-full items-center justify-center rounded-lg px-4 py-2 text-sm font-medium ${AUTH_PRIMARY_BUTTON_CLASS}`}>
            {state === "busy" ? "Unsubscribing…" : "Unsubscribe"}
          </button>
        </>
      )}
      <div className="mt-3 text-center">
        <Link to="/console/tracker" className={`text-sm ${AUTH_LINK_CLASS}`}>Open the tracker</Link>
      </div>
    </AuthShell>
  );
}
