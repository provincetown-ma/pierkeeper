import { useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, AUTH_LINK_CLASS, AUTH_PRIMARY_BUTTON_CLASS, Notice } from "../auth/ui";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";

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
          <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <Button type="submit" className={`w-full ${AUTH_PRIMARY_BUTTON_CLASS}`} disabled={busy}>{busy ? "Sending…" : "Email me a link"}</Button>
        </form>
      )}
      <div className="mt-4 text-sm text-tideline-slate">
        <Link to="/login" className={AUTH_LINK_CLASS}>Back to sign in</Link>
      </div>
    </AuthShell>
  );
}
