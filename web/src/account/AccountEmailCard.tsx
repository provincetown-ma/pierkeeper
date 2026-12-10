import { useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { Button } from "../ui/Button";
import { TextField } from "../ui/TextField";
import { RecentCheck } from "./RecentCheck";

type ApiErrorBody = { message?: string; field?: string } | undefined;
type TwoFactorStatus = components["schemas"]["TwoFactorStatus"];

export function AccountEmailCard() {
  const { me, refresh } = useAuth();
  const flash = useFlash();
  const [newEmail, setNewEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  // A person with a second factor confirms it is them before the change (#632).
  const [checkStatus, setCheckStatus] = useState<TwoFactorStatus | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await submitChange();
  }

  async function submitChange() {
    setBusy(true);
    setEmailError(null);
    setPasswordError(null);
    setFormError(null);

    const { error, response } = await api.POST("/me/email-change", {
      body: {
        currentPassword,
        newEmail: newEmail.trim(),
      },
    });
    setBusy(false);

    if (!response.ok) {
      const err = error as ApiErrorBody;
      const msg = err?.message ?? "Could not request email change.";
      if (response.status === 403 && err?.field === "recentCheck") {
        const status = await api.GET("/me/two-factor");
        if (status.response.ok && status.data) {
          setCheckStatus(status.data);
          return;
        }
        setFormError(msg);
      } else if (err?.field === "email") {
        setEmailError(msg);
      } else if (err?.field === "currentPassword") {
        setPasswordError(msg);
      } else {
        setFormError(msg);
      }
      return;
    }

    setNewEmail("");
    setCurrentPassword("");
    await refresh();
    flash.success("Verification email sent. Check your new inbox to confirm.");
  }

  async function handleResend() {
    setBusy(true);
    setFormError(null);
    const { error, response } = await api.POST("/me/email-change/resend");
    setBusy(false);
    if (!response.ok) {
      const err = error as ApiErrorBody;
      setFormError(err?.message ?? "Could not resend verification email.");
      return;
    }
    await refresh();
    flash.success("Verification email resent.");
  }

  async function handleCancel() {
    setBusy(true);
    setFormError(null);
    const { response } = await api.DELETE("/me/email-change");
    setBusy(false);
    if (!response.ok) {
      setFormError("Could not cancel pending email change.");
      return;
    }
    await refresh();
    flash.success("Pending email change cancelled.");
  }

  return (
    <section
      aria-label="Account email"
      className="mt-6 rounded-xl border border-tideline-line bg-tideline-paper p-5"
    >
      <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-tideline-slate">
        Account email
      </h2>
      <p className="mb-4 text-sm text-tideline-slate">
        Current email:{" "}
        <span className="font-medium text-tideline-ink">
          {me?.email ? me.email : "No email on file"}
        </span>
      </p>

      {me?.pendingEmail && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-tideline-line bg-tideline-mist/50 p-3 text-sm">
          <div>
            <p className="font-medium text-tideline-ink">
              Pending change to {me.pendingEmail}
            </p>
            <p className="text-xs text-tideline-slate">
              Your current email stays active until you confirm the link sent to the new address.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void handleResend()}>
              Resend
            </Button>
            <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void handleCancel()}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <TextField
            id="account-new-email"
            label="New email address"
            type="email"
            autoComplete="email"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            error={emailError ?? undefined}
            required
          />
          <TextField
            id="account-current-password"
            label="Current password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            error={passwordError ?? undefined}
            required
          />
        </div>
        {formError && (
          <p role="alert" className="text-sm text-tideline-coral">
            {formError}
          </p>
        )}
        <div>
          <Button type="submit" variant="primary" size="sm" disabled={busy}>
            Change email
          </Button>
        </div>
      </form>
      {checkStatus && (
        <RecentCheck
          status={checkStatus}
          what="change your email"
          onPassed={async () => {
            setCheckStatus(null);
            await submitChange();
          }}
          onCancel={() => setCheckStatus(null)}
        />
      )}
    </section>
  );
}
