import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { components } from "@harbor/core";
import { api } from "./csrf";
import { checkWithPasskey } from "./passkey";
import { useAuth } from "./AuthProvider";
import { needsTwoFactorStep, strengthRank } from "./twoFactorNeed";
import { TwoFactorCodeForm, type TwoFactorMethod } from "./TwoFactorCodeForm";
import { TwoFactorCard } from "../account/TwoFactorCard";
import { Button } from "../ui/Button";

type Status = components["schemas"]["TwoFactorStatus"];
type ApiError = { message?: string; field?: string } | undefined;

const METHOD_STRENGTH: Record<TwoFactorMethod, "weak" | "strong"> = { passkey: "strong", totp: "strong", recovery: "strong", email: "weak" };

// TwoFactorGate shows the page, or, when the place needs a stronger session than the viewer has
// (#634), the two-factor step in its place (convention 25): a check with a factor that is strong
// enough, or else the setup of one. When the step passes, the page shows.
export function TwoFactorGate({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  if (!needsTwoFactorStep(me)) return <>{children}</>;
  return <TwoFactorStep />;
}

function TwoFactorStep() {
  const { me, refresh, logout } = useAuth();
  const [status, setStatus] = useState<Status | null>(null);
  const [loadError, setLoadError] = useState(false);
  // The setup stays on the page once it shows, so new recovery codes stay in view.
  const [setupShown, setSetupShown] = useState(false);
  // The session is strong enough after a change in the setup. The person continues when ready.
  const [ready, setReady] = useState(false);
  const required = me?.twoFactor?.required ?? "strong";

  const load = useCallback(async () => {
    setLoadError(false);
    const { data, response } = await api.GET("/me/two-factor");
    if (response.ok && data) setStatus(data);
    else setLoadError(true);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  // The card reports each change. A session that is now strong enough offers Continue; the
  // person first saves any new recovery codes that the card shows.
  const onCardStatus = useCallback((s: Status) => {
    setStatus(s);
    setReady(strengthRank(s.sessionStrength) >= strengthRank(s.requiredStrength));
  }, []);

  const strongStaff = required === "strong";
  const why = me?.isPlatformAdmin
    ? "Super users must use an authenticator app, a passkey or a recovery code to continue."
    : strongStaff
      ? "This town requires staff to use an authenticator app, a passkey or a recovery code to continue."
      : "This town requires a second step at sign-in to continue.";

  const methods = (status?.factors.length ? ((status.checkMethods as TwoFactorMethod[]) ?? []) : []).filter(
    (m) => strengthRank(METHOD_STRENGTH[m]) >= strengthRank(required),
  );
  useEffect(() => {
    if (status && methods.length === 0) setSetupShown(true);
  }, [status, methods.length]);

  return (
    <main className="mx-auto w-full max-w-xl px-4 py-8 sm:py-12">
      <section aria-label="Two-step check" className="tideline-surface rounded-xl border border-tideline-line p-5 sm:p-6">
        <h1 className="text-lg font-semibold text-tideline-abyss">Confirm it is you</h1>
        <p className="mt-2 text-sm text-tideline-slate">{why}</p>

        {loadError && (
          <div role="alert" className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            <span>We could not load your two-factor sign-in.</span>
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              Retry
            </Button>
          </div>
        )}

        {ready && (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-tideline-abyss">Two-factor sign-in is ready. Save any recovery codes below, then continue.</p>
            <Button type="button" onClick={() => void refresh()}>
              Continue
            </Button>
          </div>
        )}

        {!ready && status && methods.length > 0 && (
          <div className="mt-4">
            <TwoFactorCodeForm
              methods={methods}
              submitLabel="Continue"
              submit={async (method, code) => {
                const { error, response } = await api.POST("/me/two-factor/check", { body: { method, code } });
                if (response.ok) {
                  await refresh();
                  return { ok: true };
                }
                return { ok: false, message: (error as ApiError)?.message };
              }}
              passkey={async () => {
                const r = await checkWithPasskey();
                if (r.ok) {
                  await refresh();
                  return { ok: true };
                }
                return { ok: false, message: r.message };
              }}
              sendEmail={async () => {
                const { data, error, response } = await api.POST("/auth/two-factor/email-code");
                return { ok: response.ok, maskedEmail: data?.maskedEmail, message: (error as ApiError)?.message };
              }}
            />
          </div>
        )}

        {!ready && status && methods.length === 0 && (
          <p className="mt-4 text-sm text-tideline-abyss">
            {strongStaff
              ? "Add a passkey or an authenticator app below. Then you can continue."
              : "Add a passkey, an authenticator app or email codes below. Then you can continue."}
          </p>
        )}

        <div className="mt-4 text-right">
          <Button type="button" variant="secondary" size="sm" onClick={() => void logout()}>
            Sign out
          </Button>
        </div>
      </section>
      {setupShown && <TwoFactorCard onStatus={onCardStatus} />}
    </main>
  );
}
