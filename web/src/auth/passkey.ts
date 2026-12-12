import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from "@simplewebauthn/browser";
import { api } from "./csrf";

// Passkeys (#633). The server makes the options of each ceremony and checks the answer. The
// browser only runs navigator.credentials (through @simplewebauthn/browser).

type ApiError = { message?: string; field?: string } | undefined;

export type PasskeyResult<T = unknown> = { ok: boolean; status: number; message?: string; field?: string; data?: T };

// passkeysSupported is false when the browser has no WebAuthn. Then the pages hide every
// passkey control.
export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";
}

// browserMessage is the text for an error of the browser step (the person cancelled, the time
// ran out, or the device has no passkey for this site).
function browserMessage(err: unknown): string {
  const name = (err as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "AbortError") return "The passkey step was cancelled or timed out. Try again.";
  if (name === "InvalidStateError") return "This device already has a passkey for your account.";
  if (name === "SecurityError") return "This page cannot use passkeys. Check the address of the site.";
  return "Your browser could not use a passkey. Try again, or use another method.";
}

type Options = { options: Record<string, unknown> };

// runGet asks the server for the options of a sign-in or a check, runs the browser step, and
// sends the answer to finish.
async function runGet<T>(
  begin: () => Promise<{ data?: Options; error?: unknown; response: Response }>,
  finish: (credential: Record<string, unknown>) => Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<PasskeyResult<T>> {
  const b = await begin();
  if (!b.response.ok || !b.data) {
    const e = b.error as ApiError;
    return { ok: false, status: b.response.status, message: e?.message, field: e?.field };
  }
  let credential: Record<string, unknown>;
  try {
    credential = (await startAuthentication({
      optionsJSON: b.data.options as unknown as PublicKeyCredentialRequestOptionsJSON,
    })) as unknown as Record<string, unknown>;
  } catch (err) {
    return { ok: false, status: 0, message: browserMessage(err), field: "passkey" };
  }
  const f = await finish(credential);
  const e = f.error as ApiError;
  return { ok: f.response.ok, status: f.response.status, message: e?.message, field: e?.field, data: f.data };
}

// signInWithPasskey signs in with only a passkey.
export function signInWithPasskey() {
  return runGet(
    () => api.POST("/auth/passkey/options"),
    (credential) => api.POST("/auth/passkey", { body: { credential } }),
  );
}

// secondStepWithPasskey passes the second step of a pending sign-in with a passkey.
export function secondStepWithPasskey() {
  return runGet(
    () => api.POST("/auth/two-factor/passkey/options"),
    (credential) => api.POST("/auth/two-factor/passkey", { body: { credential } }),
  );
}

// checkWithPasskey passes a recent check in a signed-in session with a passkey.
export function checkWithPasskey() {
  return runGet(
    () => api.POST("/me/two-factor/passkey/check/options"),
    (credential) => api.POST("/me/two-factor/passkey/check", { body: { credential } }),
  );
}

// beginPasskeySetup asks the server for the options of a new passkey. A 403 with field
// recentCheck means that the person must confirm it is them first.
export async function beginPasskeySetup(): Promise<PasskeyResult<Options>> {
  const r = await api.POST("/me/two-factor/passkey/setup");
  const e = r.error as ApiError;
  return { ok: r.response.ok, status: r.response.status, message: e?.message, field: e?.field, data: r.data };
}

// createPasskey runs the browser step for the options of beginPasskeySetup and saves the new
// passkey with its label.
export async function createPasskey(options: Options["options"], label: string) {
  let credential: Record<string, unknown>;
  try {
    credential = (await startRegistration({
      optionsJSON: options as unknown as PublicKeyCredentialCreationOptionsJSON,
    })) as unknown as Record<string, unknown>;
  } catch (err) {
    return { ok: false, status: 0, message: browserMessage(err), field: "passkey" } as PasskeyResult<never>;
  }
  const r = await api.POST("/me/two-factor/passkey", { body: { credential, label: label.trim() || undefined } });
  const e = r.error as ApiError;
  return { ok: r.response.ok, status: r.response.status, message: e?.message, field: e?.field, data: r.data };
}
