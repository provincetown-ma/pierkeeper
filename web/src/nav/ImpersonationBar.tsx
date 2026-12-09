import { useState } from "react";
import { useNavigate } from "react-router";
import { useAuth } from "../auth/AuthProvider";
import { goNext } from "../auth/safeNext";
import { useFlash } from "../flash/FlashProvider";
import { Button } from "../ui/Button";

/**
 * ImpersonationBar shows on every page while a Superuser is signed in as another person.
 */
export function ImpersonationBar() {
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
      role="region"
      aria-label="Impersonation status"
      className="relative z-40 flex flex-wrap items-center justify-between gap-2 bg-amber-900 px-4 py-2 text-sm text-amber-50 print:hidden"
    >
      <span className="font-medium">You are signed in as {targetName}</span>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={busy}
        onClick={() => void handleReturn()}
      >
        {busy ? "Returning…" : "Return to my account"}
      </Button>
    </div>
  );
}
