import { fieldBorder, FieldError } from "../lib/formErrors";
import type { CapacityValue } from "./admin";

// CapacityField asks how many permits a place holds: one (a rack slot), a number (a dinghy
// dock that takes 12 boats), or no limit (a beach where the town sells any number of storage
// permits). The quantity of a permit is set here, on the place, and nowhere else.
export function CapacityField({
  id,
  value,
  onChange,
  onBlur,
  error,
  label = "Permits it holds",
  plural = false,
}: {
  id: string;
  value: CapacityValue;
  onChange: (v: CapacityValue) => void;
  onBlur?: () => void;
  error?: string;
  label?: string;
  // true when the field sets the quantity of several places at once.
  plural?: boolean;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id} className="text-slate-600">
          {label}
        </label>
        <select
          id={id}
          className="h-8 rounded-sm border border-slate-300 px-1.5"
          value={value.mode}
          onChange={(e) => onChange({ ...value, mode: e.target.value as CapacityValue["mode"] })}
        >
          <option value="one">{plural ? "1 permit each" : "1 permit"}</option>
          <option value="number">{plural ? "A number each" : "A number"}</option>
          <option value="unlimited">No limit</option>
        </select>
        {value.mode === "number" && (
          <input
            id={`${id}-count`}
            aria-label="Number of permits"
            type="number"
            min="1"
            step="1"
            className={`h-8 w-24 rounded-sm border px-2 ${fieldBorder(error)}`}
            value={value.count}
            onChange={(e) => onChange({ ...value, count: e.target.value })}
            onBlur={onBlur}
          />
        )}
      </div>
      {value.mode === "unlimited" && (
        <p className="mt-1 text-xs text-slate-500">The town can sell any number of permits for {plural ? "each spot" : "it"}.</p>
      )}
      <FieldError msg={error} />
    </div>
  );
}
