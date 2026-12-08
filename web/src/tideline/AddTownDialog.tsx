import { useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { clientFor } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { appHost } from "../lib/appBase";
import { bboxOf } from "../lib/geoBounds";
import { useFormErrors } from "../lib/formErrors";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { TextField } from "../ui/TextField";
import type { TownSheetTown } from "./TownSheet";
import { suggestTownSlug } from "./townSlug";

type MunicipalityDetail = components["schemas"]["MunicipalityDetail"];

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface AddTownDialogProps {
  feature: GeoJSON.Feature;
  town: TownSheetTown;
  onClose: () => void;
  onCreated: (detail: MunicipalityDetail) => void;
}

/**
 * Quick creation dialog for super users adding a map town to PierKeeper.
 */
export function AddTownDialog({ feature, town, onClose, onCreated }: AddTownDialogProps) {
  const flash = useFlash();
  const fe = useFormErrors();
  const [name, setName] = useState(town.name);
  const [slug, setSlug] = useState(() => suggestTownSlug(town.name, town.state, town.suggestedSlug));
  const [primaryColor, setPrimaryColor] = useState("#0369a1");
  const [busy, setBusy] = useState(false);

  const townTitle = town.state ? `${town.name}, ${town.state}` : town.name;

  async function submit(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();

    const trimmedName = name.trim();
    const trimmedSlug = slug.trim().toLowerCase();
    const errs: Record<string, string> = {};
    if (!trimmedName) errs.name = "Name is required.";
    if (!trimmedSlug) errs.slug = "Slug is required.";
    else if (!SLUG_RE.test(trimmedSlug)) errs.slug = "Use lowercase letters, numbers, and hyphens.";

    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      return;
    }

    const box = bboxOf(feature.geometry);
    const location = box
      ? {
          centerLng: (box[0] + box[2]) / 2,
          centerLat: (box[1] + box[3]) / 2,
          zoom: 12,
        }
      : undefined;

    setBusy(true);
    try {
      await apiCall(
        () =>
          clientFor(null).POST("/admin/tenants", {
            body: {
              name: trimmedName,
              slug: trimmedSlug,
              primaryColor,
              townGeoid: town.geoid ?? null,
              location,
            },
          }),
        {
          flash,
          success: "Municipality created.",
          onError: (status, body) => {
            const field = serverField(body);
            const message = serverMessage(body);
            if (status === 409 && field === "slug") {
              const suggested = town.suggestedSlug?.trim();
              const stateHint = town.state ? `-${town.state.toLowerCase()}` : "";
              let suffixTip = "";
              if (suggested && suggested !== trimmedSlug) {
                suffixTip = ` Try ${suggested}.`;
              } else if (stateHint && !trimmedSlug.endsWith(stateHint)) {
                suffixTip = ` Try ${trimmedSlug}${stateHint}.`;
              }
              fe.setFieldError("slug", `${message ?? "That slug is already in use."}${suffixTip}`);
              return true;
            }
            if (status === 409 && field === "townGeoid") {
              flash.error(message ?? "Another municipality is linked to that town.");
              onClose();
              return true;
            }
            if (status === 400 && (field === "name" || field === "slug") && message) {
              fe.setFieldError(field, message);
              return true;
            }
            return false;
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
      name={`Add ${townTitle} to Pierkeeper`}
      title={`Add ${townTitle} to Pierkeeper`}
      description="Create this municipality and link it to the town on the map. You can edit branding, location, and admins next."
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        <TextField
          label="Name"
          id="add-town-name"
          required
          value={name}
          onChange={(e) => {
            fe.clearField("name");
            setName(e.target.value);
          }}
          error={fe.errors.name}
        />
        <div>
          <TextField
            label="Slug (immutable)"
            id="add-town-slug"
            required
            maxLength={80}
            value={slug}
            onChange={(e) => {
              fe.clearField("slug");
              setSlug(e.target.value);
            }}
            error={fe.errors.slug}
          />
          <p className="mt-1 text-xs text-slate-500">
            Address: {appHost()}/{slug.trim().toLowerCase() || "…"}
          </p>
        </div>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-slate-700">Brand color</span>
          <input
            type="color"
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
            {busy ? "Adding…" : "Add to Pierkeeper"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
