import { useEffect, useRef, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { apiFor, resetCsrf } from "./csrf";
import { useAuth } from "./AuthProvider";
import { Notice } from "./ui";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";

type TestUser = components["schemas"]["TestLoginUser"];
const groups = [
  ["person", "People"], ["admin", "Admins"], ["platformAdmin", "Platform admins"],
] as const;

// `town` is the town named in ?next= on the root sign-in page. The picker then lists the
// accounts of that town. Without a town it lists the accounts of the root (platform admins).
// Both lists also hold the people with no town record, which sign-up makes.
export function TestLoginPicker({ initiallyUnlocked, onSignedIn, onBusyChange, town = null }: { initiallyUnlocked: boolean; onSignedIn: () => void; onBusyChange: (busy: boolean) => void; town?: string | null }) {
  const { testLogin } = useAuth();
  const api = apiFor(town);
  const [unlocked, setUnlocked] = useState(initiallyUnlocked);
  const [accessCode, setAccessCode] = useState("");
  const [users, setUsers] = useState<TestUser[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function loadUsers() {
    setError("");
    setUsers(null);
    try {
      const { data, response } = await api.GET("/auth/test-login/users");
      if (response.status === 403) { resetCsrf(); setUnlocked(false); }
      if (!response.ok || !data) throw new Error("Could not load test users. Unlock again or retry.");
      setUsers(data);
    } catch { setError("Could not load test users. Unlock again or retry."); }
  }
  useEffect(() => { if (unlocked) void loadUsers(); }, [unlocked, town]);

  async function unlock(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      const { response } = await api.POST("/auth/test-login/unlock", { body: { accessCode } });
      setAccessCode("");
      if (response.status !== 204) {
        if (response.status === 403) resetCsrf();
        setError(response.status === 429 ? "Too many attempts. Try again in one minute." : "Reviewer access refused. Check your access code and try again.");
        return;
      }
      setUnlocked(true);
    } catch { setError("Could not unlock test sign-in. Try again."); }
    finally { inFlight.current = false; setBusy(false); onBusyChange(false); }
  }

  async function selectUser(identityId: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    onBusyChange(true);
    setError("");
    try {
      const result = await testLogin(identityId, town);
      if (result.ok) onSignedIn();
      else {
        if (result.status === 403) { resetCsrf(); setUnlocked(false); setUsers(null); }
        setError("Could not sign in as this user. Unlock again or choose another user.");
      }
    } catch { setError("Could not sign in as this user. Try again."); }
    finally { inFlight.current = false; setBusy(false); onBusyChange(false); }
  }

  return <section aria-label="Test sign-in">
    <Notice><strong>Test sign-in</strong><br />Choose a user on this test deployment. Normal permissions still apply.</Notice>
    {error && <div role="alert"><Notice kind="error">{error}</Notice></div>}
    {!unlocked ? <form onSubmit={unlock}>
      <TextField label="Reviewer access code" type="password" autoComplete="off" value={accessCode} onChange={(e) => setAccessCode(e.target.value)} minLength={32} maxLength={256} required disabled={busy} />
      <Button type="submit" disabled={busy} className="w-full disabled:opacity-50">{busy ? "Unlocking…" : "Unlock test users"}</Button>
    </form> : <>
      {users === null && !error && <p role="status">Loading test users…</p>}
      {users === null && error && <Button type="button" variant="secondary" onClick={() => void loadUsers()}>Retry loading users</Button>}
      {users?.length === 0 && <p className="text-sm text-slate-700">No eligible test users are available on this site.</p>}
      {groups.map(([group, label]) => {
        const rows = users?.filter((u) => u.group === group) ?? [];
        return rows.length > 0 && <section key={group} aria-label={label} className="mt-4">
          <h2 className="mb-2 text-sm font-semibold text-slate-700">{label}</h2>
          <ul className="space-y-2">{rows.map((u) => <li key={u.identityId}>
            <Button type="button" variant="secondary" aria-label={`Sign in as ${u.displayName || u.email}${u.displayName ? ` (${u.email})` : ""}`} disabled={busy} onClick={() => void selectUser(u.identityId)} className="w-full text-left break-words disabled:opacity-50">
              <span className="block font-medium text-slate-900">{u.displayName || u.email}</span>
              {u.displayName && <span className="block text-sm break-all">{u.email}</span>}
            </Button>
          </li>)}</ul>
        </section>;
      })}
      {busy && <p role="status" className="mt-3 text-sm">Signing in…</p>}
    </>}
  </section>;
}
