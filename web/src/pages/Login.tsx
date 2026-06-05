import { useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, Field, PrimaryButton, Notice } from "../auth/ui";

export default function Login() {
  usePageTitle("Sign in");
  const { login } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { ok } = await login(email, password);
    setBusy(false);
    if (ok) nav("/");
    else setError("Invalid email or password.");
  }

  return (
    <AuthShell title="Sign in">
      {error && <Notice kind="error">{error}</Notice>}
      <form onSubmit={onSubmit}>
        <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <Field label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <PrimaryButton disabled={busy}>{busy ? "Signing in…" : "Sign in"}</PrimaryButton>
      </form>
      <div className="mt-4 text-sm text-slate-500 flex justify-between">
        <Link to="/register" className="hover:underline">Create account</Link>
        <Link to="/reset" className="hover:underline">Forgot / set password</Link>
      </div>
    </AuthShell>
  );
}
