import { DetailRow } from "../ui/DetailRow";
import { formatProfileValue } from "./display";

type Field = { key: string; label: string; type: string };

// ProfileSummary is a person's profile, read-only: every field of the municipality's schema
// with the person's value ("—" when empty).
export function ProfileSummary({ fields, values }: { fields: Field[]; values: Record<string, unknown> }) {
  if (fields.length === 0) return <p className="text-sm text-tideline-muted">No profile information.</p>;
  return (
    <dl className="space-y-2 text-sm [&_dd]:font-medium [&_dd]:text-tideline-abyss [&_dt]:text-tideline-muted">
      {fields.map((f) => {
        const formatted = formatProfileValue(f.type, values[f.key], f.key);
        const tabular = f.key === "phone" || f.type === "number" || f.type === "date";
        return (
          <DetailRow
            key={f.key}
            label={f.label}
            value={tabular ? <span className="tideline-tabular">{formatted}</span> : formatted}
          />
        );
      })}
    </dl>
  );
}
