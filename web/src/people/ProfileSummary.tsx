import { DetailRow } from "../ui/DetailRow";
import { formatProfileValue } from "./display";

type Field = { key: string; label: string; type: string };

// ProfileSummary is a person's profile, read-only: every field of the municipality's schema
// with the person's value ("—" when empty).
export function ProfileSummary({ fields, values }: { fields: Field[]; values: Record<string, unknown> }) {
  if (fields.length === 0) return <p className="text-sm text-slate-400">No profile information.</p>;
  return (
    <dl className="space-y-2 text-sm">
      {fields.map((f) => (
        <DetailRow key={f.key} label={f.label} value={formatProfileValue(f.type, values[f.key], f.key)} />
      ))}
    </dl>
  );
}
