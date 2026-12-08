import { useEffect, useState } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useSearchParams } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, AUTH_PRIMARY_BUTTON_CLASS, Notice } from "../auth/ui";

export default function VerifyEmail() {
  usePageTitle("Verify email");
  const { verifyEmail, refresh } = useAuth();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<"pending" | "ok" | "error">("pending");

  useEffect(() => {
    if (!token) {
      setState("error");
      return;
    }
    void verifyEmail(token).then(async ({ ok }) => {
      if (ok) await refresh();
      setState(ok ? "ok" : "error");
    });
  }, [token, verifyEmail, refresh]);

  return (
    <AuthShell title="Verify email">
      {state === "pending" && <Notice>Verifying…</Notice>}
      {state === "ok" && <Notice kind="success">Your email is verified.</Notice>}
      {state === "error" && <Notice kind="error">This link is invalid or has expired.</Notice>}
      <Link
        to="/"
        className={`inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium ${AUTH_PRIMARY_BUTTON_CLASS}`}
      >
        Continue
      </Link>
    </AuthShell>
  );
}
