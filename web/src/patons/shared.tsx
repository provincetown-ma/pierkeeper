import type { components } from "@harbor/core";
import {
  PATON_STATUS_MARKERS,
  PATON_STRUCTURE_TYPES,
  patonIsAlertStatus,
  patonStatusLabel,
  patonStatusValue,
} from "../map/featureStyles";
import { metersToUnit, type DepthUnit } from "../lib/depthUnits";
import { FieldError, fieldBorder } from "../lib/formErrors";

export type Paton = components["schemas"]["Paton"];
export type PatonInput = components["schemas"]["PatonInput"];
export type PatonCheck = components["schemas"]["PatonCheck"];
export type PatonCheckPhoto = components["schemas"]["PatonCheckPhoto"];
export type PatonDetail = components["schemas"]["PatonDetail"];
export type PatonCg2554Report = components["schemas"]["PatonCg2554Report"];

export type PatonFormValues = {
  aidName: string;
  llnrOrLocalId: string;
  waterway: string;
  structureType: string;
  colorAndDaymark: string;
  characteristicOrSignal: string;
  seasonalDates: string;
  ownerContact: string;
};

export const EMPTY_PATON_FORM: PatonFormValues = {
  aidName: "",
  llnrOrLocalId: "",
  waterway: "",
  structureType: "",
  colorAndDaymark: "",
  characteristicOrSignal: "",
  seasonalDates: "",
  ownerContact: "",
};

export function patonToFormValues(p: Paton): PatonFormValues {
  return {
    aidName: p.aidName,
    llnrOrLocalId: p.llnrOrLocalId,
    waterway: p.waterway,
    structureType: p.structureType,
    colorAndDaymark: p.colorAndDaymark,
    characteristicOrSignal: p.characteristicOrSignal,
    seasonalDates: p.seasonalDates,
    ownerContact: p.ownerContact,
  };
}

export function PatonStatusBadge({ status }: { status: unknown }) {
  const s = patonStatusValue(status);
  const marker = PATON_STATUS_MARKERS[s];
  const alert = patonIsAlertStatus(s);
  const cls = alert
    ? "bg-[#C8197C] text-[#FBFCFB] border-[#C8197C]"
    : s === "on_station"
      ? "bg-[#0D1B1E] text-[#FBFCFB] border-[#0D1B1E]"
      : "bg-[#FBFCFB] text-[#3F5157] border-[#D9E0E0]";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${cls}`}>
      <span aria-hidden="true">{marker.glyph}</span>
      <span>{patonStatusLabel(s)}</span>
    </span>
  );
}

export function formatPatonDistance(distanceM: number, unit: DepthUnit): string {
  if (!Number.isFinite(distanceM)) return "—";
  if (unit === "ft") {
    const ft = metersToUnit(distanceM, "ft");
    return `${ft.toFixed(1)} ft (${distanceM.toFixed(1)} m)`;
  }
  return `${distanceM.toFixed(1)} m`;
}

export function formatDMS(lat: number, lng: number): string {
  const fmt = (deg: number, pos: string, neg: string, width: number) => {
    const hemi = deg < 0 ? neg : pos;
    const abs = Math.abs(deg);
    const totalSec = Math.round(abs * 36000) / 10;
    const d = Math.floor(totalSec / 3600);
    const rem = totalSec - d * 3600;
    const m = Math.floor(rem / 60);
    const s = rem - m * 60;
    return `${String(d).padStart(width, "0")}°${String(m).padStart(2, "0")}'${s.toFixed(1).padStart(4, "0")}"${hemi}`;
  };
  return `${fmt(lat, "N", "S", 2)}, ${fmt(lng, "E", "W", 3)}`;
}

export function PatonFieldsGrid({
  values,
  onChange,
  onBlur,
  errors,
  compact = false,
  idPrefix = "paton",
}: {
  values: PatonFormValues;
  onChange: (next: PatonFormValues) => void;
  onBlur?: () => void;
  errors: Record<string, string>;
  compact?: boolean;
  idPrefix?: string;
}) {
  const set = (key: keyof PatonFormValues, val: string) => onChange({ ...values, [key]: val });
  const inputCls = (field: string) =>
    `w-full rounded-lg border ${fieldBorder(errors[field])} bg-[#FBFCFB] px-3 py-2 text-sm text-[#0D1B1E] focus:outline-none focus:ring-2 focus:ring-[#3F5157]`;
  const gridCls = compact ? "space-y-2.5" : "grid grid-cols-1 gap-3 sm:grid-cols-2";

  return (
    <div className={gridCls}>
      <div>
        <label className="block text-xs font-medium text-[#3F5157]" htmlFor={`${idPrefix}-aidName`}>
          Aid name
          <input
            id={`${idPrefix}-aidName`}
            type="text"
            placeholder="West End Channel Buoy 1"
            className={`${inputCls("aidName")} mt-1`}
            value={values.aidName}
            onChange={(e) => set("aidName", e.target.value)}
            onBlur={onBlur}
          />
        </label>
        <FieldError msg={errors.aidName} />
      </div>

      <div>
        <label className="block text-xs font-medium text-[#3F5157]" htmlFor={`${idPrefix}-llnrOrLocalId`}>
          LLNR or local ID
          <input
            id={`${idPrefix}-llnrOrLocalId`}
            type="text"
            placeholder="LLNR-13245"
            className={`${inputCls("llnrOrLocalId")} mt-1 tideline-mono`}
            value={values.llnrOrLocalId}
            onChange={(e) => set("llnrOrLocalId", e.target.value)}
            onBlur={onBlur}
          />
        </label>
        <FieldError msg={errors.llnrOrLocalId} />
      </div>

      <div>
        <label className="block text-xs font-medium text-[#3F5157]" htmlFor={`${idPrefix}-waterway`}>
          Waterway
          <input
            id={`${idPrefix}-waterway`}
            type="text"
            placeholder="Provincetown Harbor"
            className={`${inputCls("waterway")} mt-1`}
            value={values.waterway}
            onChange={(e) => set("waterway", e.target.value)}
            onBlur={onBlur}
          />
        </label>
        <FieldError msg={errors.waterway} />
      </div>

      <div>
        <label className="block text-xs font-medium text-[#3F5157]" htmlFor={`${idPrefix}-structureType`}>
          Structure type
          <input
            id={`${idPrefix}-structureType`}
            type="text"
            list={`${idPrefix}-structure-types`}
            placeholder="Can, Nun, Pillar, Daybeacon"
            className={`${inputCls("structureType")} mt-1`}
            value={values.structureType}
            onChange={(e) => set("structureType", e.target.value)}
            onBlur={onBlur}
          />
        </label>
        <datalist id={`${idPrefix}-structure-types`}>
          {PATON_STRUCTURE_TYPES.map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
        <FieldError msg={errors.structureType} />
      </div>

      <div>
        <label className="block text-xs font-medium text-[#3F5157]" htmlFor={`${idPrefix}-colorAndDaymark`}>
          Color and daymark
          <input
            id={`${idPrefix}-colorAndDaymark`}
            type="text"
            placeholder="Green with SG daymark"
            className={`${inputCls("colorAndDaymark")} mt-1`}
            value={values.colorAndDaymark}
            onChange={(e) => set("colorAndDaymark", e.target.value)}
            onBlur={onBlur}
          />
        </label>
        <FieldError msg={errors.colorAndDaymark} />
      </div>

      <div>
        <label className="block text-xs font-medium text-[#3F5157]" htmlFor={`${idPrefix}-characteristicOrSignal`}>
          Characteristic or signal
          <input
            id={`${idPrefix}-characteristicOrSignal`}
            type="text"
            placeholder="Fl G 4s"
            className={`${inputCls("characteristicOrSignal")} mt-1`}
            value={values.characteristicOrSignal}
            onChange={(e) => set("characteristicOrSignal", e.target.value)}
            onBlur={onBlur}
          />
        </label>
        <FieldError msg={errors.characteristicOrSignal} />
      </div>

      <div>
        <label className="block text-xs font-medium text-[#3F5157]" htmlFor={`${idPrefix}-seasonalDates`}>
          Seasonal dates
          <input
            id={`${idPrefix}-seasonalDates`}
            type="text"
            placeholder="May 1 – Oct 31"
            className={`${inputCls("seasonalDates")} mt-1`}
            value={values.seasonalDates}
            onChange={(e) => set("seasonalDates", e.target.value)}
            onBlur={onBlur}
          />
        </label>
        <FieldError msg={errors.seasonalDates} />
      </div>

      <div>
        <label className="block text-xs font-medium text-[#3F5157]" htmlFor={`${idPrefix}-ownerContact`}>
          Owner contact
          <input
            id={`${idPrefix}-ownerContact`}
            type="text"
            placeholder="Harbormaster Office (508-555-0140)"
            className={`${inputCls("ownerContact")} mt-1`}
            value={values.ownerContact}
            onChange={(e) => set("ownerContact", e.target.value)}
            onBlur={onBlur}
          />
        </label>
        <FieldError msg={errors.ownerContact} />
      </div>
    </div>
  );
}
