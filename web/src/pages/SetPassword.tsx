import { useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate, useSearchParams } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { AuthShell, AUTH_LINK_CLASS, AUTH_PRIMARY_BUTTON_CLASS, Notice } from "../auth/ui";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { useFlash } from "../flash/FlashProvider";
import { goNext, safeNext } from "../auth/safeNext";

export default function SetPassword() {
  usePageTitle("Set your password");
  const { setPassword, login } = useAuth();
  const flash = useFlash();
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  // A welcome link also carries the email and the page to open next (their invoice or permit),
  // so the person is signed in and taken there at once — e.g. to pay on their phone at the counter.
  const email = params.get("email") ?? "";
  const next = params.get("next");
  const nav = useNavigate();
  const [password, setPw] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    const { ok } = await setPassword(token, password);
    if (!ok) {
      setBusy(false);
      flash.error("This link is invalid or has expired. Request a new one.");
      return;
    }
    if (email) {
      const signedIn = await login(email, password);
      setBusy(false);
      if (signedIn.ok) {
        goNext(nav, safeNext(next), { replace: true });
        return;
      }
    }
    setBusy(false);
    nav(next ? `/login?set=1&next=${encodeURIComponent(safeNext(next))}` : "/login?set=1");
  }

  if (!token) {
    return (
      <AuthShell title="Set password">
        <Notice kind="error">Missing token. Use the link from your email.</Notice>
        <Link to="/reset" className={`text-sm ${AUTH_LINK_CLASS}`}>Request a new link</Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Set your password">
      <form onSubmit={onSubmit}>
        <TextField label="New password" type="password" minLength={10} value={password} onChange={(e) => setPw(e.target.value)} required />
        <Button type="submit" className={`w-full ${AUTH_PRIMARY_BUTTON_CLASS}`} disabled={busy}>{busy ? "Saving…" : "Set password"}</Button>
      </form>
    </AuthShell>
  );
}
