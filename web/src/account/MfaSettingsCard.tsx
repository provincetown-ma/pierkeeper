import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { Button } from "../ui/Button";
import { TextField } from "../ui/TextField";
import { useFlash } from "../flash/FlashProvider";

type MfaStatus = components["schemas"]["MfaStatusResponse"];

function methodLabel(method?: string | null): string {
  switch (method) {
    case "totp":
      return "Authenticator app (TOTP)";
    case "email_otp":
      return "Email one-time code";
    case "sms_otp":
      return "Text message (SMS)";
    default:
      return "Off";
  }
}

export function MfaSettingsCard() {
  const { refresh } = useAuth();
  const flash = useFlash();
  const [status, setStatus] = useState<MfaStatus | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState(false);

  const [totpSetup, setTotpSetup] = useState<components["schemas"]["MfaTotpSetupResponse"] | null>(null);
  const [totpCode, setTotpCode] = useState("");

  const [otpPending, setOtpPending] = useState<"email_otp" | "sms_otp" | null>(null);
  const [otpCode, setOtpCode] = useState("");

  const [disabling, setDisabling] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [inlineError, setInlineError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoadError(false);
    const { data, response } = await api.GET("/auth/mfa/status");
    if (!response.ok || !data) {
      setLoadError(true);
      return;
    }
    setStatus(data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function startTotpSetup() {
    setBusy(true);
    setInlineError(null);
    setOtpPending(null);
    const { data, response } = await api.POST("/auth/mfa/totp/setup");
    setBusy(false);
    if (!response.ok || !data) {
      setInlineError("Could not start authenticator setup.");
      return;
    }
    setTotpSetup(data);
    setTotpCode("");
  }

  async function confirmTotp(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setInlineError(null);
    const { data, error, response } = await api.POST("/auth/mfa/totp/enable", {
      body: { code: totpCode.trim() },
    });
    setBusy(false);
    if (!response.ok || !data) {
      setInlineError((error as { message?: string } | undefined)?.message ?? "Invalid verification code.");
      return;
    }
    setTotpSetup(null);
    setTotpCode("");
    setStatus(data);
    await refresh();
    flash.success("Authenticator app enabled.");
  }

  async function startOtpSetup(method: "email_otp" | "sms_otp") {
    setBusy(true);
    setInlineError(null);
    setTotpSetup(null);
    const { error, response } = await api.POST("/auth/mfa/otp/enable", {
      body: { method },
    });
    setBusy(false);
    if (!response.ok) {
      setInlineError((error as { message?: string } | undefined)?.message ?? "Could not send verification code.");
      return;
    }
    setOtpPending(method);
    setOtpCode("");
    flash.success("Verification code sent to your email.");
  }

  async function confirmOtp(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setInlineError(null);
    const { data, error, response } = await api.POST("/auth/mfa/otp/confirm", {
      body: { code: otpCode.trim() },
    });
    setBusy(false);
    if (!response.ok || !data) {
      setInlineError((error as { message?: string } | undefined)?.message ?? "Invalid verification code.");
      return;
    }
    setOtpPending(null);
    setOtpCode("");
    setStatus(data);
    await refresh();
    flash.success("Email one-time code MFA enabled.");
  }

  async function onDisable(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setInlineError(null);
    const { data, error, response } = await api.POST("/auth/mfa/disable", {
      body: { password: disablePassword, code: disableCode.trim() },
    });
    setBusy(false);
    if (!response.ok || !data) {
      setInlineError((error as { message?: string } | undefined)?.message ?? "Could not disable MFA.");
      return;
    }
    setDisabling(false);
    setDisablePassword("");
    setDisableCode("");
    setStatus(data);
    await refresh();
    flash.success("Multi-factor authentication disabled.");
  }

  async function onCancelReset() {
    setBusy(true);
    setInlineError(null);
    const { response } = await api.POST("/auth/mfa/reset/cancel");
    setBusy(false);
    if (!response.ok) {
      setInlineError("Could not cancel the scheduled reset.");
      return;
    }
    await load();
    await refresh();
    flash.success("Scheduled MFA reset cancelled.");
  }

  return (
    <section className="mt-6 rounded-xl border border-tideline-line bg-tideline-paper p-5" aria-labelledby="mfa-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="mfa-heading" className="text-sm font-semibold uppercase tracking-wide text-tideline-slate">
            Multi-factor authentication
          </h2>
          <p className="mt-1 text-sm text-tideline-slate">
            Protect your account with a second verification step when you sign in.
          </p>
        </div>
        {status && (
          <span className="rounded-full border border-tideline-line bg-tideline-fog px-3 py-1 text-xs font-medium text-tideline-abyss">
            {status.enabled ? `Active: ${methodLabel(status.method)}` : "Not enabled"}
          </span>
        )}
      </div>

      {inlineError && (
        <p role="alert" className="mt-3 rounded-lg border border-tideline-magenta/30 bg-tideline-magenta/5 p-3 text-sm text-tideline-magenta">
          {inlineError}
        </p>
      )}

      {loadError ? (
        <p className="mt-3 text-sm text-slate-500">
          Couldn't load MFA settings.{" "}
          <button type="button" onClick={() => void load()} className="underline">
            Retry
          </button>
        </p>
      ) : !status ? (
        <p className="mt-3 text-sm text-slate-400">Loading…</p>
      ) : (
        <div className="mt-4 space-y-4">
          {status.resetPendingUntil && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <span>
                MFA reset scheduled for {new Date(status.resetPendingUntil).toLocaleString()}.
              </span>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => void onCancelReset()}>
                Cancel reset
              </Button>
            </div>
          )}

          {!status.enabled && (
            <div className="space-y-3">
              <p className="text-xs text-slate-500">
                Recommended for your role: <strong>{methodLabel(status.recommendedMethod)}</strong>
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant={status.recommendedMethod === "totp" ? "primary" : "secondary"} disabled={busy} onClick={() => void startTotpSetup()}>
                  Set up authenticator app
                </Button>
                <Button type="button" variant={status.recommendedMethod === "email_otp" ? "primary" : "secondary"} disabled={busy} onClick={() => void startOtpSetup("email_otp")}>
                  Use email code
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!status.smsAvailable || busy}
                  title={status.smsAvailable ? "Use text message code" : "Coming soon — SMS not configured yet"}
                  onClick={() => void startOtpSetup("sms_otp")}
                >
                  {status.smsAvailable ? "Use SMS code" : "SMS code (Coming soon)"}
                </Button>
              </div>
            </div>
          )}

          {totpSetup && (
            <form onSubmit={confirmTotp} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-sm font-medium text-slate-800">
                Add this key to your authenticator app, then enter the 6-digit code.
              </p>
              <div className="space-y-1 text-xs text-slate-600">
                <div>
                  Setup key: <code className="rounded bg-white px-2 py-0.5 font-mono text-slate-900">{totpSetup.secret}</code>
                </div>
                <div className="break-all">
                  URI: <code className="font-mono text-slate-700">{totpSetup.otpauthUrl}</code>
                </div>
              </div>
              <TextField
                label="Authenticator code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={12}
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                required
              />
              <div className="flex gap-2">
                <Button type="submit" disabled={busy}>
                  {busy ? "Verifying…" : "Confirm authenticator"}
                </Button>
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setTotpSetup(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}

          {otpPending && (
            <form onSubmit={confirmOtp} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-sm font-medium text-slate-800">
                Enter the 6-digit code sent to your email to turn on email MFA.
              </p>
              <TextField
                label="Verification code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={12}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                required
              />
              <div className="flex gap-2">
                <Button type="submit" disabled={busy}>
                  {busy ? "Verifying…" : "Confirm email MFA"}
                </Button>
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setOtpPending(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}

          {status.enabled && !disabling && (
            <div>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setDisabling(true)}>
                Disable MFA
              </Button>
            </div>
          )}

          {status.enabled && disabling && (
            <form onSubmit={onDisable} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <p className="text-sm font-medium text-slate-800">
                Confirm your password and current verification code to disable MFA.
              </p>
              <TextField
                label="Current password"
                type="password"
                value={disablePassword}
                onChange={(e) => setDisablePassword(e.target.value)}
                required
              />
              <TextField
                label="Current verification code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={12}
                value={disableCode}
                onChange={(e) => setDisableCode(e.target.value)}
                required
              />
              <div className="flex gap-2">
                <Button type="submit" disabled={busy}>
                  {busy ? "Disabling…" : "Confirm disable"}
                </Button>
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setDisabling(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
