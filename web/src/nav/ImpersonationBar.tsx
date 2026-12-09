import { useState, type Ref } from "react";
import { useNavigate } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { goNext } from "../auth/safeNext";
import { useFlash } from "../flash/FlashProvider";

/**
 * ImpersonationBar shows on every page while a Superuser is signed in as another person.
 */
export function ImpersonationBar({ barRef }: { barRef?: Ref<HTMLDivElement> }) {
  const { me, stopImpersonation } = useAuth();
  const flash = useFlash();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);

  const imp = me?.impersonation;
  if (!imp) return null;

  const targetName = imp.targetName || me.displayName || me.email || "this person";

  async function handleReturn() {
    setBusy(true);
    const res = await stopImpersonation();
    setBusy(false);
    if (!res.ok) {
      flash.error(res.message ?? "Could not return to your account. Please try again.");
      return;
    }
    flash.success("Returned to your super user account.");
    goNext(nav, "/console/platform/people");
  }

  return (
    <div
      ref={barRef}
      role="region"
      aria-label="Impersonation status"
      className="relative z-40 flex items-center justify-between gap-2 bg-amber-900 px-3 py-2 text-sm text-amber-50 sm:px-4 print:hidden"
    >
      <span className="min-w-0 truncate font-medium">You are signed in as {targetName}</span>
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleReturn()}
        className="shrink-0 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-950 hover:bg-amber-100 disabled:opacity-60 sm:text-sm"
      >
        {busy ? "Returning…" : "Return to my account"}
      </button>
    </div>
  );
}
