import { useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { Button } from "../ui/Button";
import { TextField } from "../ui/TextField";
import { passkeysSupported } from "./passkey";

export type TwoFactorMethod = components["schemas"]["TwoFactorMethod"];

export type CodeResult = { ok: boolean; message?: string };
export type SendResult = { ok: boolean; message?: string; maskedEmail?: string };

const METHOD_LABEL: Record<TwoFactorMethod, string> = {
  passkey: "Passkey",
  totp: "Authenticator app",
  email: "Email code",
  recovery: "Recovery code",
};

const METHOD_HINT: Record<TwoFactorMethod, string> = {
  passkey: "Use the passkey on this device, on your phone, or on a security key.",
  totp: "Enter the 6-digit code from your authenticator app.",
  email: "Send a code to your email address, then enter it here.",
  recovery: "Enter one of your recovery codes. Each code works one time.",
};

// TwoFactorCodeForm asks for one check with one of the person's methods: a code, or a passkey
// (#633). The sign-in page and the "confirm it is you" step of My profile use it (#632). The
// passkey method shows only when the page gives `passkey` and the browser supports passkeys.
export function TwoFactorCodeForm({
  methods: offered,
  submit,
  sendEmail,
  passkey,
  submitLabel,
  onCancel,
  cancelLabel = "Cancel",
}: {
  methods: TwoFactorMethod[];
  submit: (method: TwoFactorMethod, code: string) => Promise<CodeResult>;
  sendEmail: () => Promise<SendResult>;
  passkey?: () => Promise<CodeResult>;
  submitLabel: string;
  onCancel?: () => void;
  cancelLabel?: string;
}) {
  const methods = offered.filter((m) => m !== "passkey" || (!!passkey && passkeysSupported()));
  const [method, setMethod] = useState<TwoFactorMethod>(methods[0] ?? "totp");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null); // sending failed
  const [codeError, setCodeError] = useState<string | undefined>(undefined);
  const [sentTo, setSentTo] = useState<string | null>(null);

  function choose(m: TwoFactorMethod) {
    setMethod(m);
    setCode("");
    setError(null);
    setCodeError(undefined);
  }

  async function onSend() {
    setBusy(true);
    setError(null);
    const r = await sendEmail();
    setBusy(false);
    if (r.ok) setSentTo(r.maskedEmail ?? "your email address");
    else setError(r.message ?? "We could not send a code. Try again.");
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setCodeError(undefined);
    if (method === "passkey" && passkey) {
      const r = await passkey();
      setBusy(false);
      if (!r.ok) setError(r.message ?? "The passkey did not work. Try again.");
      return;
    }
    const r = await submit(method, code);
    setBusy(false);
    if (!r.ok) setCodeError(r.message ?? "That code did not work.");
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3" aria-label="Second factor">
      {methods.length > 1 && (
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-tideline-abyss">Use</legend>
          <div className="flex flex-wrap gap-3">
            {methods.map((m) => (
              <label key={m} className="flex items-center gap-2 text-sm text-tideline-slate">
                <input type="radio" name="two-factor-method" value={m} checked={method === m} onChange={() => choose(m)} />
                {METHOD_LABEL[m]}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <p className="text-sm text-tideline-slate">{METHOD_HINT[method]}</p>
      {method === "email" && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void onSend()}>
            {sentTo ? "Send a new code" : "Send a code"}
          </Button>
          {sentTo && <span role="status" className="text-sm text-tideline-slate">We sent a code to {sentTo}.</span>}
        </div>
      )}
      {method !== "passkey" && (
        <TextField
          label={method === "recovery" ? "Recovery code" : "Code"}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="one-time-code"
          inputMode={method === "recovery" ? "text" : "numeric"}
          maxLength={32}
          error={codeError}
          required
        />
      )}
      {error && (
        <p role="alert" className="text-sm text-red-700">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy || (method !== "passkey" && code.trim() === "")}>
          {busy ? "Checking…" : method === "passkey" ? "Use a passkey" : submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </Button>
        )}
      </div>
    </form>
  );
}
