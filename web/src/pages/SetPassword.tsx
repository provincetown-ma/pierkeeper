import { useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, Field, PrimaryButton, Notice } from "../auth/ui";

export default function SetPassword() {
  usePageTitle("Set your password");
  const { setPassword } = useAuth();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const nav = useNavigate();
  const [password, setPw] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const { ok } = await setPassword(token, password);
    setBusy(false);
    if (ok) nav("/login?set=1");
    else setError("This link is invalid or has expired. Request a new one.");
  }

  if (!token) {
    return (
      <AuthShell title="Set password">
        <Notice kind="error">Missing token. Use the link from your email.</Notice>
        <Link to="/reset" className="text-sm hover:underline">Request a new link</Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Set your password">
      {error && <Notice kind="error">{error}</Notice>}
      <form onSubmit={onSubmit}>
        <Field label="New password" type="password" minLength={10} value={password} onChange={(e) => setPw(e.target.value)} required />
        <PrimaryButton disabled={busy}>{busy ? "Saving…" : "Set password"}</PrimaryButton>
      </form>
    </AuthShell>
  );
}
