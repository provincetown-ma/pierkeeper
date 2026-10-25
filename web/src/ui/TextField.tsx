import type { InputHTMLAttributes } from "react";
import { fieldBorder, FieldError } from "../lib/formErrors";

export function TextField({ label, error, ...props }: {
  label: string;
  error?: string;
} & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="block mb-4">
      <span className="block text-sm font-medium text-slate-700 mb-1">{label}</span>
      <input
        {...props}
        className={`w-full rounded-lg border px-3 py-2 outline-hidden focus:ring-2 focus:ring-slate-400 ${fieldBorder(error)}`}
      />
      <FieldError msg={error} />
    </label>
  );
}
