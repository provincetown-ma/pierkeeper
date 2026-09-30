// Tabs is a row of tabs, each with its count. The caller keeps the selected key. It renders the
// tablist only; the caller renders the selected panel.
export function Tabs<K extends string>({
  label,
  tabs,
  value,
  onChange,
  brand,
}: {
  label: string;
  tabs: { key: K; label: string; count?: number }[];
  value: K;
  onChange: (k: K) => void;
  brand: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex gap-1 border-b border-slate-200">
      {tabs.map((t) => {
        const active = t.key === value;
        return (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.key)}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${
              active ? "" : "border-transparent text-slate-500 hover:text-slate-700"
            }`}
            style={active ? { color: brand, borderColor: brand } : undefined}
          >
            {t.label}
            {t.count != null && (
              <span className="ml-1.5 rounded-full bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{t.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
