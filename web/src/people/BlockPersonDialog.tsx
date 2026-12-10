import { useEffect, useState } from "react";
import { useAuth } from "../auth/AuthProvider";
import { StateGlyph } from "../tideline/StateGlyph";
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
      <div className="rounded-xl border border-tideline-magenta/30 bg-tideline-paper p-3">
        <StateGlyph state="asked_for" label="Access suspension" size="sm" />
      </div>
      <p className="text-sm text-tideline-abyss">
        {towns === null
          ? "Loading your towns."
          : towns.length === 0
            ? "The block applies in the towns where you are an admin."
            : <>The block applies in {towns.length === 1 ? "this town" : "these towns"}: <strong>{towns.join(", ")}</strong>.</>}
      </p>
      <p className="text-sm text-tideline-slate">
        A blocked person cannot apply, buy or message in these towns. The person can still sign in, and you can unblock at any time.
      </p>
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          className="inline-flex min-h-11 items-center justify-center rounded-lg border border-tideline-line bg-tideline-paper px-3.5 py-2 text-xs font-medium text-tideline-abyss transition-colors hover:bg-tideline-fog focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50 sm:min-h-10 motion-reduce:transition-none"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || towns === null}
          onClick={onConfirm}
          className="inline-flex min-h-11 items-center justify-center rounded-lg bg-tideline-magenta px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta disabled:opacity-50 sm:min-h-10 motion-reduce:transition-none"
        >
          Block
        </button>
      </div>
    </Dialog>
  );
}
