import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { usePageTitle } from "../usePageTitle";
import { AuthShell, AUTH_LINK_CLASS } from "../auth/ui";
import { api } from "../auth/csrf";

export default function MfaReset() {
  usePageTitle("Reset multi-factor authentication");
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [state, setState] = useState<"loading" | "scheduled" | "error">(token ? "loading" : "error");
  const [resetUntil, setResetUntil] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState("This reset link is invalid or has expired.");

  useEffect(() => {
    if (!token) {
      setState("error");
      return;
    }
    let active = true;
    void (async () => {
      const { data, error, response } = await api.POST("/auth/mfa/reset/confirm", {
        body: { token },
      });
      if (!active) return;
      if (response.ok && data?.resetPendingUntil) {
        setResetUntil(data.resetPendingUntil);
        setState("scheduled");
      } else {
        setErrorMessage((error as { message?: string } | undefined)?.message ?? "This reset link is invalid or has expired.");
        setState("error");
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  return (
    <AuthShell title="Reset multi-factor authentication">
      {state === "loading" && (
        <p role="status" className="text-sm text-tideline-slate">
          Confirming your reset link…
        </p>
      )}
      {state === "scheduled" && resetUntil && (
        <div role="status" className="space-y-3 text-sm text-tideline-slate">
          <p>
            Your 24-hour waiting period has started. Multi-factor authentication will be removed when you sign in after{" "}
            <strong className="text-tideline-abyss">{new Date(resetUntil).toLocaleString()}</strong>.
          </p>
          <p>
            If you still have your authenticator or did not request this, sign in to your profile and cancel the reset.
          </p>
        </div>
      )}
      {state === "error" && (
        <p role="alert" className="text-sm text-tideline-abyss">
          {errorMessage}
        </p>
      )}
      <div className="mt-4 text-sm">
        <Link to="/login" className={AUTH_LINK_CLASS}>
          Back to sign in
        </Link>
      </div>
    </AuthShell>
  );
}
