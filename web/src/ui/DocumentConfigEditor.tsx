import type { DocumentConfig } from "./DocumentField";

const TYPE_CHOICES: [string, string][] = [
  ["pdf", "PDF"],
  ["jpg", "JPG"],
  ["png", "PNG"],
];

// DocumentConfigEditor lets the HM configure a `document` field's options — accepted file types,
// whether an expiry date is collected, whether multiple files are allowed, and help text. Shown in
// the three HM builders (permit/profile/vessel) when a field's type is "document". The value is the
// field's `config` map; onChange emits the merged config.
export function DocumentConfigEditor({
  config,
  onChange,
  onTextChange,
  onBlur,
}: {
  config?: DocumentConfig;
  onChange: (c: DocumentConfig) => void;
  onTextChange?: (c: DocumentConfig) => void;
  onBlur?: () => void;
}) {
  const c = config ?? {};
  const set = (patch: Partial<DocumentConfig>) => onChange({ ...c, ...patch });
  const setText = (patch: Partial<DocumentConfig>) => (onTextChange ?? onChange)({ ...c, ...patch });
  const accepted = c.acceptedTypes ?? [];
  const toggleType = (t: string) =>
    set({ acceptedTypes: accepted.includes(t) ? accepted.filter((x) => x !== t) : [...accepted, t] });

  return (
    <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs text-slate-600 space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-slate-500">Accepted types:</span>
        {TYPE_CHOICES.map(([v, l]) => (
          <label key={v} className="flex items-center gap-1">
            <input type="checkbox" checked={accepted.includes(v)} onChange={() => toggleType(v)} /> {l}
          </label>
        ))}
        <span className="text-slate-400">(none = any)</span>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={!!c.expires} onChange={(e) => set({ expires: e.target.checked })} /> Collect expiry date
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={!!c.multiple} onChange={(e) => set({ multiple: e.target.checked })} /> Allow multiple files
        </label>
      </div>
      <input
        className="w-full rounded-sm border border-slate-300 px-2 py-1"
        placeholder="Instructions / help text (optional)"
        value={c.instructions ?? ""}
        onChange={(e) => setText({ instructions: e.target.value })}
        onBlur={onBlur}
      />
    </div>
  );
}
