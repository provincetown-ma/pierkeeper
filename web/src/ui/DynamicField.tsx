import { fieldBorder, FieldError } from "../lib/formErrors";

export type FieldKind = "text" | "number" | "date" | "select" | "boolean";

export type DynField = {
  key: string;
  label: string;
  type: FieldKind;
  required?: boolean;
  options?: string[];
};

/**
 * Shared per-field render switch (text/number/date/select/boolean), extracted from
 * Apply.tsx so the same renderer drives both the apply form and the vessel form.
 * Parameterized on `idPrefix` (the value-map key convention): the element id is
 * `${idPrefix}-${field.key}` (Apply passes `apply-field` + the field UUID; vessels pass
 * `vessel-field` + the field_key). `onChange` receives the raw new value — a string for
 * text/number/date/select, a boolean for the checkbox.
 */
export function DynamicField({
  field,
  value,
  onChange,
  error,
  idPrefix,
}: {
  field: DynField;
  value: unknown;
  onChange: (v: unknown) => void;
  error?: string;
  idPrefix: string;
}) {
  const id = `${idPrefix}-${field.key}`;
  return (
    <label className="block">
      <span className="block text-slate-600 mb-1">
        {field.label}
        {field.required && field.type !== "boolean" && <span className="text-red-500"> *</span>}
      </span>
      {field.type === "select" ? (
        <select
          id={id}
          className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(error)}`}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Select…</option>
          {(field.options ?? []).map((o) => (
            <option key={o} value={o}>{o}</option>
          ))}
        </select>
      ) : field.type === "boolean" ? (
        <span className="flex items-center gap-2">
          <input
            id={id}
            type="checkbox"
            checked={!!value}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span className="text-slate-500">Yes</span>
        </span>
      ) : (
        <input
          id={id}
          className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(error)}`}
          type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
          value={(value as string) ?? ""}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      <FieldError msg={error} />
    </label>
  );
}
