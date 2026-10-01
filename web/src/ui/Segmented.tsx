// Segmented is a row of mutually exclusive choices that reads as one control (a radio group).
export function Segmented<V extends string>({
  label,
  value,
  onChange,
  options,
  brand,
}: {
  label: string;
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: string }[];
  brand: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex overflow-hidden rounded-lg border">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          onClick={() => onChange(o.value)}
          className={`px-3 py-2 text-sm font-medium ${o.value === value ? "text-white" : "bg-white text-slate-600 hover:bg-slate-50"}`}
          style={o.value === value ? { background: brand } : undefined}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
