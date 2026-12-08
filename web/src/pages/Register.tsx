import { useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, AUTH_LINK_CLASS, AUTH_PRIMARY_BUTTON_CLASS, Notice } from "../auth/ui";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { useFlash } from "../flash/FlashProvider";
import { goNext, safeNext } from "../auth/safeNext";
import { landingFor } from "../auth/landing";

export default function Register() {
  usePageTitle("Create account");
  const { register, fetchMemberships } = useAuth();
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

  // A link that names a page (?next=) goes there. Without one, the person lands by role, as at
  // sign-in. A new account has no town, so the landing is "/".
  async function afterSignUp() {
    if (params.get("next") !== null) {
      goNext(nav, next);
      return;
    }
    let to = "/";
    try {
      const ml = await fetchMemberships();
      if (ml) to = landingFor(ml);
    } catch {
      // The list is not available: "/" is a safe place.
    }
    goNext(nav, to);
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setExists(false);
    const { ok, status } = await register(email, password, displayName || undefined);
    if (ok) {
      await afterSignUp();
      setBusy(false);
      return;
    }
    setBusy(false);
    if (status === 409) setExists(true);
    else flash.error("Could not create account. Check your details and try again.");
  }

  const signInHref = next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;

  return (
    <AuthShell title="Create account">
      {exists && (
        <Notice kind="info">
          An account with that email already exists.{" "}
          <Link to={signInHref} className="font-medium text-tideline-abyss underline">Sign in instead</Link>. If you never set a
          password, use "Forgot / set password" on the sign-in page.
        </Notice>
      )}
      <form onSubmit={onSubmit}>
        <TextField label="Name" value={displayName} onChange={(e) => setName(e.target.value)} />
        <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <TextField label="Password" type="password" minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} required />
        <Button type="submit" className={`w-full ${AUTH_PRIMARY_BUTTON_CLASS}`} disabled={busy}>{busy ? "Creating…" : "Create account"}</Button>
      </form>
      <div className="mt-4 text-sm text-tideline-slate">
        Already have an account?{" "}
        <Link to={signInHref} className={AUTH_LINK_CLASS}>Sign in</Link>
      </div>
    </AuthShell>
  );
}
