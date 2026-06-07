import { useState } from "react";

/** A reusable field-error map for forms: keys are field names (or composite keys like
 *  `field.0.label`), values are the error message to show under that input. */
export function useFormErrors() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  return {
    errors,
    setErrors,
    setFieldError: (name: string, msg: string) => setErrors((e) => ({ ...e, [name]: msg })),
    clearField: (name: string) =>
      setErrors((e) => {
        const c = { ...e };
        delete c[name];
        return c;
      }),
    /** Drop every error whose key starts with `prefix` (e.g. "field." when an array reorders). */
    clearPrefix: (prefix: string) =>
      setErrors((e) =>
        Object.fromEntries(Object.entries(e).filter(([k]) => !k.startsWith(prefix))),
      ),
    clearAll: () => setErrors({}),
  };
}

/** Input border class: red when the field has an error, else the default slate border. */
export const fieldBorder = (err?: string) => (err ? "border-red-400" : "border-slate-300");

/** Small inline error message rendered under an input. */
export function FieldError({ msg }: { msg?: string }) {
  return msg ? <span className="block text-xs text-red-600 mt-1">{msg}</span> : null;
}
