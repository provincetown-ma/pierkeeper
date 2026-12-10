import { useEffect, useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, AUTH_LINK_CLASS, AUTH_PRIMARY_BUTTON_CLASS, AUTH_SECONDARY_BUTTON_CLASS } from "../auth/ui";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { useFlash } from "../flash/FlashProvider";
import type { components } from "@harbor/core";
import { api, resetCsrf } from "../auth/csrf";
import { TestLoginPicker } from "../auth/TestLoginPicker";
import { goNext, safeNext } from "../auth/safeNext";
import { landingFor } from "../auth/landing";
import { tenantSlugFromPath } from "../tenant/base";

export default function Login() {
  usePageTitle("Sign in");
  const { login, verifyMfa, fetchMemberships } = useAuth();
  const flash = useFlash();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [mfaChallenge, setMfaChallenge] = useState<components["schemas"]["MfaChallengeResponse"] | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [resetSent, setResetSent] = useState(false);
  const [testState, setTestState] = useState<components["schemas"]["TestLoginState"] | null>(null);
  const [credentials, setCredentials] = useState(false);
  const [testError, setTestError] = useState(false);
  async function loadTestState() {
    setTestError(false);
    try {
      const { data, response } = await api.GET("/auth/test-login");
      if (!response.ok || !data) throw new Error("state unavailable");
      if (!data.unlocked) resetCsrf();
      setTestState(data);
    } catch {
      setTestError(true);
      setTestState({ enabled: false, unlocked: false });
    }
  }
  useEffect(() => { void loadTestState(); }, []);

  // Where to land after sign-in: the ?next= the guard set (e.g. from an email link), defaulting
  // to home. Only same-app relative paths are honored (no open redirect / protocol-relative).
  const next = safeNext(params.get("next"));
  const named = params.get("next") !== null;

  // After sign-in: a link that names a page (?next=) goes there. Without one, the person lands by
  // role (auth/landing.ts). This is the only place the role landing applies: "/" never redirects.
  // When the memberships cannot be read, the person goes to "/".
  async function afterSignIn() {
    if (named) {
      goNext(nav, next);
      return;
    }
    let to = "/";
    try {
      const ml = await fetchMemberships();
      if (ml) to = landingFor(ml);
    } catch {
      // The memberships are not available: "/" is a safe place.
    }
    goNext(nav, to);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await login(email, password);
    setBusy(false);
    if (res.ok) {
      await afterSignIn();
    } else if (res.status === 202 && res.mfa) {
      setMfaChallenge(res.mfa);
      setMfaCode("");
      setResetSent(false);
    } else {
      flash.error("Invalid email or password.");
    }
  }

  async function onVerifyMfa(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const res = await verifyMfa(mfaCode.trim());
    setBusy(false);
    if (res.ok) {
      await afterSignIn();
    } else {
      flash.error("Invalid or expired verification code.");
    }
  }

  async function onResendMfa() {
    setBusy(true);
    const { response } = await api.POST("/auth/mfa/resend");
    setBusy(false);
    if (response.ok) flash.success("Sent a new verification code.");
    else flash.error("Could not resend the code.");
  }

  async function onRequestMfaReset() {
    setBusy(true);
    const { response } = await api.POST("/auth/mfa/reset/request", { body: {} });
    setBusy(false);
    if (response.ok) setResetSent(true);
    else flash.error("Could not start the reset request.");
  }

  return (
    <AuthShell title="Sign in">
      {testError && <p role="alert" className="mb-4 text-sm text-tideline-abyss">
        Could not check test sign-in. <button type="button" onClick={() => void loadTestState()} className="font-medium text-tideline-magenta underline hover:text-tideline-magenta-hover">Retry</button>
      </p>}
      {mfaChallenge ? (
        <div className="space-y-4">
          <p className="text-sm text-tideline-slate">
            {mfaChallenge.method === "totp"
              ? "Enter the 6-digit code from your authenticator app."
              : `Enter the 6-digit code sent to ${mfaChallenge.maskedDestination || "your email"}.`}
          </p>
          {mfaChallenge.resetPendingUntil && (
            <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              An MFA reset is scheduled for {new Date(mfaChallenge.resetPendingUntil).toLocaleString()}.
            </p>
          )}
          <form onSubmit={onVerifyMfa} className="space-y-3">
            <TextField
              label="Verification code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={12}
              value={mfaCode}
              onChange={(e) => setMfaCode(e.target.value)}
              required
            />
            <Button type="submit" className={`w-full ${AUTH_PRIMARY_BUTTON_CLASS}`} disabled={busy}>
              {busy ? "Verifying…" : "Verify"}
            </Button>
          </form>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            {mfaChallenge.method !== "totp" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void onResendMfa()}
                className={AUTH_LINK_CLASS}
              >
                Resend code
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => void onRequestMfaReset()}
              className={AUTH_LINK_CLASS}
            >
              Lost access to your authenticator?
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setMfaChallenge(null);
                setMfaCode("");
              }}
              className={AUTH_LINK_CLASS}
            >
              Back to sign in
            </button>
          </div>
          {resetSent && (
            <p role="status" className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-tideline-slate">
              If your account has a verified email, we sent a reset link. Confirming it starts a 24-hour waiting period.
            </p>
          )}
        </div>
      ) : testState === null ? <p role="status" className="text-sm text-tideline-slate">Loading sign-in options…</p> : testState.enabled && !credentials ? <>
        <TestLoginPicker initiallyUnlocked={testState.unlocked} town={tenantSlugFromPath(next)} onSignedIn={() => void afterSignIn()} onBusyChange={setBusy} />
        <Button type="button" variant="secondary" className={`mt-4 w-full ${AUTH_SECONDARY_BUTTON_CLASS}`} disabled={busy} onClick={() => setCredentials(true)}>Use email and password</Button>
      </> : <>
      <form onSubmit={onSubmit}>
        <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <Button type="submit" className={`w-full ${AUTH_PRIMARY_BUTTON_CLASS}`} disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
      </form>
      {testState.enabled && <Button type="button" variant="secondary" className={`mt-4 w-full ${AUTH_SECONDARY_BUTTON_CLASS}`} disabled={busy} onClick={() => setCredentials(false)}>Use test sign-in</Button>}
      </>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-tideline-slate">
        <Link to={next !== "/" ? `/register?next=${encodeURIComponent(next)}` : "/register"} className={AUTH_LINK_CLASS}>Create account</Link>
        <Link to="/reset" className={AUTH_LINK_CLASS}>Forgot / set password</Link>
      </div>
      <p className="mt-3 text-center text-xs text-tideline-muted">
        Need help? <a href="mailto:support@pierkeeper.com" className="font-medium text-tideline-slate underline hover:text-tideline-abyss">support@pierkeeper.com</a>
      </p>
    </AuthShell>
  );
}
