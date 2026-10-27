import type { ReactNode, Ref } from "react";
import type { components } from "@harbor/core";
import { Button } from "../ui/Button";
import { formatValue, humanizeKey } from "../people/display";

type Vessel = components["schemas"]["Vessel"];
type VesselType = components["schemas"]["VesselType"];

export function vesselFieldLabel(type: VesselType | undefined, key: string): string {
  return type?.fields.find((field) => field.key === key)?.label || humanizeKey(key);
}

// Both areas use the same header. Later summaries and the location preview fit these slots.
export function VesselHeader({ vessel, type, photo, owner, summaries, locationPreview, onAddPhotos, addPhotosRef }: {
  vessel: Vessel;
  type?: VesselType;
  photo: ReactNode;
  owner?: ReactNode;
  summaries?: ReactNode;
  locationPreview?: ReactNode;
  onAddPhotos: () => void;
  addPhotosRef?: Ref<HTMLButtonElement>;
}) {
  const values = vessel.fieldValues;
  const description = [values.make, values.model, values.year]
    .filter((value) => value != null && value !== "")
    .map(formatValue).join(" · ");
  const identifiers = ["registration_number", "hull_id"].filter((key) => values[key] != null && values[key] !== "");

  return (
    <header aria-label="Vessel overview" className="grid min-w-0 gap-5 rounded-xl border bg-white p-5 xl:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 flex-col gap-5 sm:flex-row">
        <div className="shrink-0 space-y-2">
          {photo}
          <Button ref={addPhotosRef} variant="secondary" size="sm" onClick={onAddPhotos}>Add photos</Button>
        </div>
        <div className="min-w-0 space-y-3 wrap-anywhere">
          {description && <p className="font-medium text-slate-900">{description}</p>}
          <p className="text-sm text-slate-700">
            {vessel.typeName} · {vessel.lengthFt} ft
            {vessel.commercial && <span className="ml-2 inline-flex rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Commercial</span>}
          </p>
          {identifiers.length > 0 && (
            <dl className="space-y-1 text-sm">
              {identifiers.map((key) => (
                <div key={key}>
                  <dt className="inline text-slate-500">{vesselFieldLabel(type, key)}: </dt>
                  <dd className="inline font-medium text-slate-900">{formatValue(values[key])}</dd>
                </div>
              ))}
            </dl>
          )}
          {owner}
          {summaries}
        </div>
      </div>
      {locationPreview}
    </header>
  );
}
