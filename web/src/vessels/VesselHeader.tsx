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
  onAddPhotos: (invoker: HTMLButtonElement) => void;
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
        <div className="flex w-40 shrink-0 flex-col items-stretch gap-3">
          {photo}
          <Button ref={addPhotosRef} type="button" variant="secondary" aria-haspopup="dialog"
            className="inline-flex min-h-10 items-center justify-center gap-2 whitespace-nowrap text-sm font-medium hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2"
            onClick={(event) => onAddPhotos(event.currentTarget)}>
            <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            Add photos
          </Button>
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
