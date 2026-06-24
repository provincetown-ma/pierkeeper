import { useEffect, useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell } from "../auth/ui";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { useFlash } from "../flash/FlashProvider";

export default function Login() {
  usePageTitle("Sign in");
  const { login } = useAuth();
  const flash = useFlash();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  // A failed cross-host handoff (/auth/accept) redirects here with ?handoff=invalid.
  useEffect(() => {
    if (params.get("handoff") === "invalid") {
      flash.error("That sign-in link expired — please sign in again.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Where to land after sign-in: the ?next= the guard set (e.g. from an email link), defaulting
  // to home. Only same-app relative paths are honored (no open redirect / protocol-relative).
  const next = safeNext(params.get("next"));

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { ok } = await login(email, password);
    setBusy(false);
    if (ok) nav(next);
    else flash.error("Invalid email or password.");
  }

  return (
    <AuthShell title="Sign in">
      <form onSubmit={onSubmit}>
        <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <TextField label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        <Button type="submit" className="w-full disabled:opacity-60" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
      </form>
      <div className="mt-4 text-sm text-slate-500 flex justify-between">
        <Link to={next !== "/" ? `/register?next=${encodeURIComponent(next)}` : "/register"} className="hover:underline">Create account</Link>
        <Link to="/reset" className="hover:underline">Forgot / set password</Link>
      </div>
      <p className="mt-3 text-center text-xs text-slate-400">
        Need help? <a href="mailto:support@harbormaster.boats" className="hover:underline">support@harbormaster.boats</a>
      </p>
    </AuthShell>
  );
}

// safeNext accepts only a same-app relative path (starts with a single "/"), guarding against
// open redirects and protocol-relative ("//evil.com") targets; anything else → home.
function safeNext(raw: string | null): string {
  return raw && raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
}
