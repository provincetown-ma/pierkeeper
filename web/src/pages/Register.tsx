import { useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, Notice, useBrand } from "../auth/ui";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { useFlash } from "../flash/FlashProvider";
import { goNext, safeNext } from "../auth/safeNext";
import { tenantSlugFromPath } from "../tenant/base";

export default function Register() {
  usePageTitle("Create account");
  const { register } = useAuth();
  const brand = useBrand();
  const flash = useFlash();
  const nav = useNavigate();
  // A guard-driven detour (e.g. RequireAuth → /login?next=/invoices/x → "create account")
  // must land back where the boater was headed, not on the map.
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  // The sign-in pages are only at the root. An account belongs to a town, so the form posts to
  // the town named in `next` (a town's /register sends ?next=/<slug>/...).
  const town = tenantSlugFromPath(next);
  const [email, setEmail] = useState("");
  const [displayName, setName] = useState("");
  const [password, setPassword] = useState("");
  const [exists, setExists] = useState(false);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setExists(false);
    const { ok, status } = await register(email, password, displayName || undefined, town);
    setBusy(false);
    if (ok) goNext(nav, next);
    else if (status === 409) setExists(true);
    else flash.error("Could not create account. Check your details and try again.");
  }

  const signInHref = next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;

  if (!town) {
    return (
      <AuthShell title="Create account">
        <Notice kind="info">
          An account belongs to a municipality. Choose your municipality, then create your account
          on its page.
        </Notice>
        <Link
          to="/"
          className="block w-full rounded-lg px-4 py-2 text-center text-white font-medium"
          style={{ background: brand }}
        >
          Choose your municipality
        </Link>
        <div className="mt-4 text-sm text-slate-500">
          Already have an account?{" "}
          <Link to={signInHref} className="hover:underline">Sign in</Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Create account">
      {exists && (
        <Notice kind="info">
          An account with that email already exists.{" "}
          <Link to={signInHref} className="underline font-medium">Sign in instead</Link>. If you never set a
          password, use "Forgot / set password" on the sign-in page.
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
        <Link to={signInHref} className="hover:underline">Sign in</Link>
      </div>
    </AuthShell>
  );
}
