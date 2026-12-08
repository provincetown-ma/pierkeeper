import { useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { clientFor } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { appHost } from "../lib/appBase";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import type { TownSheetTown } from "./TownSheet";
import { suggestTownSlug } from "./townSlug";

type MunicipalityDetail = components["schemas"]["MunicipalityDetail"];

export interface AddTownDialogProps {
  town: TownSheetTown;
  onClose: () => void;
  onCreated: (detail: MunicipalityDetail) => void;
}

/**
 * Quick activation dialog for super users activating an Authority from a map town.
 */
export function AddTownDialog({ town, onClose, onCreated }: AddTownDialogProps) {
  const flash = useFlash();
  const [primaryColor, setPrimaryColor] = useState("#0ea5e9");
  const [busy, setBusy] = useState(false);

  const townTitle = town.state ? `${town.name}, ${town.state}` : town.name;
  const suggestedSlug = suggestTownSlug(town.name, town.state, town.suggestedSlug);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!town.geoid) {
      flash.error("This town has no geoid.");
      return;
    }

    setBusy(true);
    try {
      await apiCall(
        () =>
          clientFor(null).POST("/admin/authorities/activate", {
            body: {
              townGeoid: town.geoid!,
              primaryColor,
            },
          }),
        {
          flash,
          success: "Authority activated.",
          onError: (status, body) => {
            const message =
              serverMessage(body) ??
              (status === 409
                ? "This town already has an active Authority."
                : "Something went wrong. Please try again.");
            flash.error(message);
            if (status === 409) onClose();
            return true;
          },
          onSuccess: (detail) => {
            if (detail) onCreated(detail);
          },
        },
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      name={`Activate ${townTitle}`}
      title={`Activate ${townTitle}`}
      description="Activate this Authority on PierKeeper. You can edit branding, location, and admins next."
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <div>
          <div className="text-sm font-medium text-slate-700">Town</div>
          <p className="mt-1 text-sm text-slate-900">{townTitle}</p>
        </div>
        <div>
          <div className="text-sm font-medium text-slate-700">Address</div>
          <p className="mt-1 font-mono text-xs text-slate-600">
            {appHost()}/{suggestedSlug}
          </p>
        </div>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Brand color</span>
          <input
            type="color"
            aria-label="Brand color"
            className="h-10 w-20 rounded-sm border border-slate-300"
            value={primaryColor}
            onChange={(e) => setPrimaryColor(e.target.value)}
          />
        </label>
        <div className="flex items-center justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "Activating…" : "Activate"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
