import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, AUTH_PRIMARY_BUTTON_CLASS, Notice } from "../auth/ui";

export default function VerifyEmailChange() {
  usePageTitle("Verify email change");
  const { refresh } = useAuth();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<"pending" | "ok" | "error">("pending");
  const [errorMessage, setErrorMessage] = useState("This link is invalid or has expired.");

  useEffect(() => {
    if (!token) {
      setState("error");
      return;
    }
    let cancelled = false;
    void api
      .POST("/auth/confirm-email-change", { body: { token } })
      .then(async ({ error, response }) => {
        if (cancelled) return;
        if (response.ok) {
          await refresh();
          if (!cancelled) setState("ok");
          return;
        }
        const msg = (error as { message?: string } | undefined)?.message;
        if (msg) setErrorMessage(msg);
        setState("error");
      });
    return () => {
      cancelled = true;
    };
  }, [token, refresh]);

  return (
    <AuthShell title="Verify email change">
      {state === "pending" && <Notice>Confirming your new email…</Notice>}
      {state === "ok" && <Notice kind="success">Your email address has been updated.</Notice>}
      {state === "error" && <Notice kind="error">{errorMessage}</Notice>}
      <Link
        to="/"
        className={`inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium ${AUTH_PRIMARY_BUTTON_CLASS}`}
      >
        Continue
      </Link>
    </AuthShell>
  );
}
