import { useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, Notice } from "../auth/ui";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { useFlash } from "../flash/FlashProvider";
import { goNext, safeNext } from "../auth/safeNext";

export default function Register() {
  usePageTitle("Create account");
  const { register } = useAuth();
  const flash = useFlash();
  const nav = useNavigate();
  // A guard-driven detour (e.g. RequireAuth → /login?next=/invoices/x → "create account")
  // must land back where the boater was headed, not on the map.
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const [email, setEmail] = useState("");
  const [displayName, setName] = useState("");
  const [password, setPassword] = useState("");
  const [exists, setExists] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setExists(false);
    const { ok, status } = await register(email, password, displayName || undefined);
    setBusy(false);
    if (ok) goNext(nav, next);
    else if (status === 409) setExists(true);
    else flash.error("Could not create account. Check your details and try again.");
  }

  return (
    <AuthShell title="Create account">
      {exists && (
        <Notice kind="info">
          An account with that email already exists here.{" "}
          <Link to={next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`} className="underline font-medium">Sign in instead</Link>.
        </Notice>
      )}
      <form onSubmit={onSubmit}>
        <TextField label="Name" value={displayName} onChange={(e) => setName(e.target.value)} />
        <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <TextField label="Password" type="password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} required />
        <Button type="submit" className="w-full disabled:opacity-60" disabled={busy}>{busy ? "Creating…" : "Create account"}</Button>
      </form>
      <div className="mt-4 text-sm text-slate-500">
        Already have an account?{" "}
        <Link to={next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`} className="hover:underline">Sign in</Link>
      </div>
    </AuthShell>
  );
}
