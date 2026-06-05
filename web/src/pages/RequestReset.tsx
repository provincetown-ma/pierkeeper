import { useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, Field, PrimaryButton, Notice } from "../auth/ui";

export default function RequestReset() {
  usePageTitle("Reset password");
  const { requestReset } = useAuth();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    await requestReset(email);
    setBusy(false);
    setSent(true);
  }

  return (
    <AuthShell title="Set / reset password">
      {sent ? (
        <Notice kind="success">
          If an account exists for that email, we've sent a link to set your password.
        </Notice>
      ) : (
        <form onSubmit={onSubmit}>
          <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <PrimaryButton disabled={busy}>{busy ? "Sending…" : "Email me a link"}</PrimaryButton>
        </form>
      )}
      <div className="mt-4 text-sm text-slate-500">
        <Link to="/login" className="hover:underline">Back to sign in</Link>
      </div>
    </AuthShell>
  );
}
