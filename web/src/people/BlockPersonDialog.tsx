import { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthProvider";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";

/**
 * The confirmation before "Block in my towns". It names the towns where the block applies:
 * the towns where the signed-in admin is an admin (GET /auth/memberships, role admin).
 */
export function BlockPersonDialog({ name, busy = false, onConfirm, onClose }: {
  name: string;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { fetchMemberships } = useAuth();
  const [towns, setTowns] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    void fetchMemberships().then((ml) => {
      if (live) setTowns((ml?.municipalities ?? []).filter((m) => m.role === "admin").map((m) => m.name));
    });
    return () => { live = false; };
    // fetchMemberships is recreated on each provider render; load once per open dialog.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <Dialog name="Block in my towns" title={`Block ${name}?`} busy={busy} onClose={onClose}>
      <p className="text-sm text-slate-700">
        {towns === null
          ? "Loading your towns."
          : towns.length === 0
            ? "The block applies in the towns where you are an admin."
            : <>The block applies in {towns.length === 1 ? "this town" : "these towns"}: <strong>{towns.join(", ")}</strong>.</>}
      </p>
      <p className="text-sm text-slate-600">
        A blocked person cannot apply, buy or message in these towns. The person can still sign in, and you can unblock at any time.
      </p>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="button" disabled={busy || towns === null} onClick={onConfirm}>Block</Button>
      </div>
    </Dialog>
  );
}
