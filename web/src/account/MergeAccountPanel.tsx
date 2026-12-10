import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { AUTH_PRIMARY_BUTTON_CLASS, AUTH_SECONDARY_BUTTON_CLASS } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { FieldError, useFormErrors } from "../lib/formErrors";
import { Button } from "../ui/Button";
import { TextField } from "../ui/TextField";

type IdentityEmail = components["schemas"]["IdentityEmail"];
type MergeStartResponse = components["schemas"]["MergeStartResponse"];
type MergeVerifyResponse = components["schemas"]["MergeVerifyResponse"];
type MergeChoice = components["schemas"]["MergeChoice"];

type MergeStep = "start" | "verify" | "confirm";

export function MergeAccountPanel({ onMerged }: { onMerged?: () => Promise<void> | void }) {
  const { me } = useAuth();
  const flash = useFlash();
  const fe = useFormErrors();

  const [emails, setEmails] = useState<IdentityEmail[] | null>(null);
  const [loadError, setLoadError] = useState(false);

  const [expanded, setExpanded] = useState(false);
  const [step, setStep] = useState<MergeStep>("start");
  const [busy, setBusy] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const [identifier, setIdentifier] = useState("");
  const [startResult, setStartResult] = useState<MergeStartResponse | null>(null);
  const [code, setCode] = useState("");
  const [verifyResult, setVerifyResult] = useState<MergeVerifyResponse | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, MergeChoice>>({});

  const loadEmails = useCallback(async () => {
    setLoadError(false);
    const { data, response } = await api.GET("/auth/emails");
    if (!response.ok || !data) {
      setLoadError(true);
      return;
    }
    setEmails(data.emails ?? []);
  }, []);

  useEffect(() => {
    void loadEmails();
  }, [loadEmails]);

  const resetMergeState = useCallback(() => {
    setExpanded(false);
    setStep("start");
    setIdentifier("");
    setStartResult(null);
    setCode("");
    setVerifyResult(null);
    setResolutions({});
    setInlineError(null);
    fe.clearAll();
  }, [fe]);

  function openPanel() {
    setExpanded(true);
    setStep("start");
    setInlineError(null);
    fe.clearAll();
  }

  function handleBack() {
    setStep("start");
    setCode("");
    setStartResult(null);
    setVerifyResult(null);
    setResolutions({});
    setInlineError(null);
    fe.clearAll();
  }

  async function onStart(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();
    setInlineError(null);

    const trimmed = identifier.trim();
    if (!trimmed) {
      fe.setFieldError(
        "identifier",
        me?.mfaSmsAvailable ? "Enter an email address or phone number." : "Enter an email address.",
      );
      return;
    }

    setBusy(true);
    try {
      const { data, error, response } = await api.POST("/auth/merge/start", {
        body: { identifier: trimmed },
      });

      if (!response.ok || !data) {
        const msg = serverMessage(error) ?? "Could not start account merge.";
        const field = serverField(error);
        if (response.status !== 409 && field === "identifier") {
          fe.setFieldError("identifier", msg);
        } else {
          setInlineError(msg);
        }
        return;
      }

      setStartResult(data);
      setCode("");
      setStep("verify");
    } catch {
      setInlineError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function onVerify(e: FormEvent) {
    e.preventDefault();
    if (!startResult) return;
    fe.clearAll();
    setInlineError(null);

    const trimmedCode = code.trim();
    if (!trimmedCode) {
      fe.setFieldError("code", "Enter the verification code.");
      return;
    }

    setBusy(true);
    try {
      const { data, error, response } = await api.POST("/auth/merge/verify", {
        body: {
          challengeToken: startResult.challengeToken,
          code: trimmedCode,
        },
      });

      if (!response.ok || !data) {
        const msg = serverMessage(error) ?? "Invalid or expired verification code.";
        const field = serverField(error);
        if (response.status !== 409 && field === "code") {
          fe.setFieldError("code", msg);
        } else {
          setInlineError(msg);
        }
        return;
      }

      const defaults: Record<string, MergeChoice> = {};
      for (const conflict of data.conflicts ?? []) {
        defaults[conflict.key] = "primary";
      }
      setResolutions(defaults);
      setVerifyResult(data);
      setStep("confirm");
    } catch {
      setInlineError("Could not reach the server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function onExecute(e: FormEvent) {
    e.preventDefault();
    if (!verifyResult) return;
    fe.clearAll();
    setInlineError(null);

    const conflicts = verifyResult.conflicts ?? [];
    for (const conflict of conflicts) {
      const choice = resolutions[conflict.key];
      if (choice !== "primary" && choice !== "secondary") {
        fe.setFieldError(`resolutions.${conflict.key}`, `Choose which value to keep for ${conflict.label}.`);
        return;
      }
    }

    setBusy(true);
    let mergedData: components["schemas"]["MergeExecuteResponse"] | undefined;
    try {
      const { data, error, response } = await api.POST("/auth/merge/execute", {
        body: {
          mergeToken: verifyResult.mergeToken,
          resolutions: conflicts.length > 0 ? resolutions : undefined,
        },
      });

      if (!response.ok || !data) {
        const msg = serverMessage(error) ?? "Could not merge accounts.";
        const field = serverField(error);
        if (response.status !== 409 && field && field.startsWith("resolutions.")) {
          fe.setFieldError(field, msg);
        } else {
          setInlineError(msg);
        }
        return;
      }

      mergedData = data;
    } catch {
      setInlineError("Could not reach the server. Try again.");
      return;
    } finally {
      setBusy(false);
    }

    setEmails(mergedData.emails ?? []);
    resetMergeState();
    flash.success("Accounts merged.");
    await Promise.allSettled([loadEmails(), Promise.resolve(onMerged?.())]);
  }

  const identifierLabel = me?.mfaSmsAvailable ? "Other account email or phone" : "Other account email";

  return (
    <section
      className="mt-6 rounded-xl border border-tideline-line bg-tideline-paper p-5"
      aria-labelledby="merge-heading"
    >
      <div>
        <h2 id="merge-heading" className="text-sm font-semibold uppercase tracking-wide text-tideline-slate">
          Merge another account
        </h2>
        <p className="mt-1 text-sm text-tideline-slate">
          Combine another PierKeeper account into this one. Your permits, vessels, applications, invoices, and email
          addresses move here.
        </p>
      </div>

      <div className="mt-4">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-tideline-slate">Email addresses</h3>
        {loadError ? (
          <p className="mt-2 text-sm text-tideline-slate">
            Couldn&apos;t load your email addresses.{" "}
            <button type="button" onClick={() => void loadEmails()} className="underline">
              Retry
            </button>
          </p>
        ) : emails === null ? (
          <p className="mt-2 text-sm text-tideline-muted">Loading…</p>
        ) : emails.length === 0 ? (
          <p className="mt-2 text-sm text-tideline-slate">No email address on this account yet.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {emails.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-tideline-line bg-tideline-fog/60 px-3 py-2 text-sm text-tideline-abyss"
              >
                <span className="font-medium">{item.email}</span>
                <span
                  className={
                    item.isPrimary
                      ? "rounded-full border border-tideline-line bg-tideline-paper px-2.5 py-0.5 text-xs font-medium text-tideline-abyss"
                      : "rounded-full border border-tideline-line bg-tideline-fog px-2.5 py-0.5 text-xs font-medium text-tideline-slate"
                  }
                >
                  {item.isPrimary ? "Primary" : "Verified alias"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {inlineError && (
        <p
          role="alert"
          className="mt-4 rounded-lg border border-tideline-magenta/30 bg-tideline-magenta/5 p-3 text-sm text-tideline-magenta"
        >
          {inlineError}
        </p>
      )}

      {!expanded ? (
        <div className="mt-4">
          <Button type="button" variant="secondary" className={AUTH_SECONDARY_BUTTON_CLASS} onClick={openPanel}>
            Merge another account
          </Button>
        </div>
      ) : step === "start" ? (
        <form
          onSubmit={onStart}
          noValidate
          className="tideline-surface mt-4 space-y-4 rounded-lg border border-tideline-line p-4"
        >
          <p className="text-sm text-tideline-slate">
            Enter the email address{me?.mfaSmsAvailable ? " or phone number" : ""} for the other account. We will send a
            6-digit verification code to confirm you own it.
          </p>
          <TextField
            label={identifierLabel}
            value={identifier}
            onChange={(e) => {
              setIdentifier(e.target.value);
              fe.clearField("identifier");
              setInlineError(null);
            }}
            error={fe.errors.identifier}
            autoComplete="off"
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className={AUTH_PRIMARY_BUTTON_CLASS} disabled={busy}>
              {busy ? "Sending…" : "Send verification code"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              className={AUTH_SECONDARY_BUTTON_CLASS}
              disabled={busy}
              onClick={resetMergeState}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : step === "verify" && startResult ? (
        <form
          onSubmit={onVerify}
          noValidate
          className="tideline-surface mt-4 space-y-4 rounded-lg border border-tideline-line p-4"
        >
          <p className="text-sm font-medium text-tideline-abyss">
            Enter the 6-digit verification code sent to {startResult.maskedDestination}.
          </p>
          <TextField
            label="Verification code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={12}
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              fe.clearField("code");
              setInlineError(null);
            }}
            error={fe.errors.code}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className={AUTH_PRIMARY_BUTTON_CLASS} disabled={busy}>
              {busy ? "Verifying…" : "Verify code"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              className={AUTH_SECONDARY_BUTTON_CLASS}
              disabled={busy}
              onClick={handleBack}
            >
              Back
            </Button>
            <Button
              type="button"
              variant="secondary"
              className={AUTH_SECONDARY_BUTTON_CLASS}
              disabled={busy}
              onClick={resetMergeState}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : step === "confirm" && verifyResult ? (
        <form
          onSubmit={onExecute}
          noValidate
          className="tideline-surface mt-4 space-y-4 rounded-lg border border-tideline-line p-4"
        >
          <div className="space-y-3 rounded-lg border border-tideline-line bg-tideline-paper p-3 text-sm">
            <h3 className="font-semibold text-tideline-abyss">Review the other account</h3>

            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-tideline-slate">
                Emails moving as verified aliases
              </div>
              {verifyResult.secondary.emails.length === 0 ? (
                <p className="mt-1 text-tideline-slate">No email addresses on the other account.</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {verifyResult.secondary.emails.map((email) => (
                    <li key={email} className="text-tideline-abyss">
                      {email}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-tideline-slate">Towns</div>
              {verifyResult.secondary.towns.length === 0 ? (
                <p className="mt-1 text-tideline-slate">No town records on the other account.</p>
              ) : (
                <ul className="mt-1 space-y-1">
                  {verifyResult.secondary.towns.map((town) => (
                    <li key={town.tenantId} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-tideline-abyss">{town.name}</span>
                      <span className="rounded-full border border-tideline-line bg-tideline-fog px-2.5 py-0.5 text-xs font-medium text-tideline-slate">
                        {town.overlap ? "Overlap" : "New town"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <dl className="tideline-tabular grid grid-cols-3 gap-2 border-t border-tideline-line pt-2 text-xs text-tideline-slate">
              <div>
                <dt>Vessels</dt>
                <dd className="text-sm font-semibold text-tideline-abyss">{verifyResult.secondary.vesselCount}</dd>
              </div>
              <div>
                <dt>Applications</dt>
                <dd className="text-sm font-semibold text-tideline-abyss">{verifyResult.secondary.applicationCount}</dd>
              </div>
              <div>
                <dt>Permits</dt>
                <dd className="text-sm font-semibold text-tideline-abyss">{verifyResult.secondary.permitCount}</dd>
              </div>
            </dl>
          </div>

          {verifyResult.conflicts.length > 0 && (
            <div className="space-y-3">
              <p className="text-sm font-medium text-tideline-abyss">
                Choose which value to keep for conflicting fields.
              </p>
              {verifyResult.conflicts.map((conflict) => (
                <fieldset
                  key={conflict.key}
                  className="rounded-lg border border-tideline-line bg-tideline-paper p-3"
                >
                  <legend className="px-1 text-sm font-medium text-tideline-abyss">
                    {conflict.label}
                    {conflict.townNames.length > 0 ? ` (${conflict.townNames.join(", ")})` : ""}
                  </legend>
                  <div className="mt-2 space-y-2">
                    <label className="flex items-start gap-2 text-sm text-tideline-abyss">
                      <input
                        type="radio"
                        name={`conflict-${conflict.key}`}
                        value="primary"
                        checked={(resolutions[conflict.key] ?? "primary") === "primary"}
                        onChange={() => {
                          setResolutions((prev) => ({ ...prev, [conflict.key]: "primary" }));
                          fe.clearField(`resolutions.${conflict.key}`);
                        }}
                        className="mt-1 accent-tideline-magenta"
                      />
                      <span>Keep current: {conflict.primaryDisplay}</span>
                    </label>
                    <label className="flex items-start gap-2 text-sm text-tideline-abyss">
                      <input
                        type="radio"
                        name={`conflict-${conflict.key}`}
                        value="secondary"
                        checked={resolutions[conflict.key] === "secondary"}
                        onChange={() => {
                          setResolutions((prev) => ({ ...prev, [conflict.key]: "secondary" }));
                          fe.clearField(`resolutions.${conflict.key}`);
                        }}
                        className="mt-1 accent-tideline-magenta"
                      />
                      <span>Use from other account: {conflict.secondaryDisplay}</span>
                    </label>
                  </div>
                  <FieldError msg={fe.errors[`resolutions.${conflict.key}`]} />
                </fieldset>
              ))}
            </div>
          )}

          <p className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            Merging cannot be undone. The other account closes after its records move here.
          </p>

          <div className="flex flex-wrap gap-2">
            <Button type="submit" className={AUTH_PRIMARY_BUTTON_CLASS} disabled={busy}>
              {busy ? "Merging…" : "Merge accounts"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              className={AUTH_SECONDARY_BUTTON_CLASS}
              disabled={busy}
              onClick={resetMergeState}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
