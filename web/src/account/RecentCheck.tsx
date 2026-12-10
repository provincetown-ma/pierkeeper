import { useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { Button } from "../ui/Button";
import { TextField } from "../ui/TextField";
import { TwoFactorCodeForm, type TwoFactorMethod } from "../auth/TwoFactorCodeForm";
import { checkWithPasskey } from "../auth/passkey";

type Status = components["schemas"]["TwoFactorStatus"];
type ApiError = { message?: string; field?: string } | undefined;

// RecentCheck asks the person to confirm it is them: a second factor, or the password when the
// person has no factor yet.
export function RecentCheck({
  status,
  what,
  onPassed,
  onCancel,
}: {
  status: Status;
  what: string;
  onPassed: (s: Status) => Promise<void>;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const methods = status.checkMethods as TwoFactorMethod[];

  async function onPassword(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(undefined);
    const { data, error: err, response } = await api.POST("/me/two-factor/password-check", { body: { password } });
    setBusy(false);
    if (response.ok && data) await onPassed(data);
    else setError((err as ApiError)?.message ?? "That password is not correct.");
  }

  return (
    <div className="tideline-surface mt-4 space-y-3 rounded-lg border border-tideline-line p-4">
      <p className="text-sm font-medium text-tideline-abyss">Confirm it is you to {what}.</p>
      {methods.length === 0 ? (
        <form onSubmit={onPassword} aria-label="Confirm your password">
          <TextField label="Password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} error={error} required />
          <div className="flex gap-3">
            <Button type="submit" disabled={busy || password === ""}>
              {busy ? "Checking…" : "Confirm"}
            </Button>
            <Button type="button" variant="secondary" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <TwoFactorCodeForm
          methods={methods}
          submitLabel="Confirm"
          onCancel={onCancel}
          submit={async (method, code) => {
            const { data, error: err, response } = await api.POST("/me/two-factor/check", { body: { method, code } });
            if (response.ok && data) {
              await onPassed(data);
              return { ok: true };
            }
            return { ok: false, message: (err as ApiError)?.message };
          }}
          passkey={async () => {
            const r = await checkWithPasskey();
            if (r.ok && r.data) {
              await onPassed(r.data);
              return { ok: true };
            }
            return { ok: false, message: r.message };
          }}
          sendEmail={async () => {
            const { data, error: err, response } = await api.POST("/auth/two-factor/email-code");
            return { ok: response.ok, maskedEmail: data?.maskedEmail, message: (err as ApiError)?.message };
          }}
        />
      )}
    </div>
  );
}
