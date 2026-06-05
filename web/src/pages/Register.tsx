import { useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, Field, PrimaryButton, Notice } from "../auth/ui";

export default function Register() {
  usePageTitle("Create account");
  const { register } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [displayName, setName] = useState("");
  const [password, setPassword] = useState("");
  const [exists, setExists] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setExists(false);
    const { ok, status } = await register(email, password, displayName || undefined);
    setBusy(false);
    if (ok) nav("/");
    else if (status === 409) setExists(true);
    else setError("Could not create account. Check your details and try again.");
  }

  return (
    <AuthShell title="Create account">
      {exists && (
        <Notice kind="info">
          An account with that email already exists here.{" "}
          <Link to="/login" className="underline font-medium">Sign in instead</Link>.
        </Notice>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      <form onSubmit={onSubmit}>
        <Field label="Name" value={displayName} onChange={(e) => setName(e.target.value)} />
        <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <Field label="Password" type="password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} required />
        <PrimaryButton disabled={busy}>{busy ? "Creating…" : "Create account"}</PrimaryButton>
      </form>
      <div className="mt-4 text-sm text-slate-500">
        Already have an account? <Link to="/login" className="hover:underline">Sign in</Link>
      </div>
    </AuthShell>
  );
}
