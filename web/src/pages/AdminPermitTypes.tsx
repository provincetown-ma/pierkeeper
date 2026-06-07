import { useCallback, useEffect, useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { useFormErrors, fieldBorder, FieldError } from "../lib/formErrors";
import { slugify } from "../lib/slugify";
import { PermitMapEditor, type EditorSpot } from "../map/PermitMapEditor";

type Geom = Record<string, unknown>;
type FieldType = "text" | "number" | "date" | "select" | "boolean";
type Field = { id?: string; label: string; type: FieldType; required: boolean; options: string[] };
type SpatialMode = "none" | "area" | "spots";
type WaitlistMode = "none" | "always" | "when_full";
type CapacityMode = "unlimited" | "fixed" | "inventory";

type PermitType = {
  id: string;
  name: string;
  slug: string;
  description?: string;
  priceCents: number;
  waitlistFeeCents: number;
  glCode: string;
  active: boolean;
  billingPeriod: string;
  spatialMode: SpatialMode;
  areaGeom?: Geom | null;
  waitlistMode: WaitlistMode;
  capacityMode: CapacityMode;
  capacity: number;
  waitlistAutoOffer: boolean;
  sold: number;
  capacityTotal?: number | null;
  waitlistCount: number;
  fields: Field[];
  spots: { id?: string; label: string; geom: Geom }[];
};

type Draft = {
  id: string | null;
  name: string;
  slug: string;
  slugTouched: boolean;
  description: string;
  priceDollars: string;
  waitlistFeeDollars: string;
  glCode: string;
  active: boolean;
  billingPeriod: string;
  spatialMode: SpatialMode;
  areaGeom: Geom | null;
  capacityMode: CapacityMode;
  capacity: string;
  waitlistEnabled: boolean;
  waitlistMode: WaitlistMode;
  waitlistAutoOffer: boolean;
  fields: Field[];
  spots: EditorSpot[];
};

const PERIODS: [string, string][] = [
  ["one_time", "One-time"],
  ["daily", "Daily"],
  ["weekly", "Weekly"],
  ["monthly", "Monthly"],
  ["seasonal", "Seasonal"],
  ["annual", "Annual"],
];
const FIELD_TYPES: FieldType[] = ["text", "number", "date", "select", "boolean"];
const money = (c: number) => `$${(c / 100).toFixed(2)}`;
const periodLabel = (p: string) => PERIODS.find(([v]) => v === p)?.[1] ?? p;
const waitlistLabel = (m: WaitlistMode) =>
  m === "always" ? "waitlist: always" : m === "when_full" ? "waitlist: when full" : "no waitlist";

function blankDraft(): Draft {
  return {
    id: null, name: "", slug: "", slugTouched: false, description: "", priceDollars: "", waitlistFeeDollars: "", glCode: "", active: true,
    billingPeriod: "one_time", spatialMode: "none", areaGeom: null,
    capacityMode: "unlimited", capacity: "1", waitlistEnabled: false, waitlistMode: "always", waitlistAutoOffer: false,
    fields: [], spots: [],
  };
}

function toDraft(p: PermitType): Draft {
  return {
    id: p.id, name: p.name, slug: p.slug, slugTouched: true, description: p.description ?? "", priceDollars: (p.priceCents / 100).toString(),
    waitlistFeeDollars: (p.waitlistFeeCents / 100).toString(),
    glCode: p.glCode, active: p.active, billingPeriod: p.billingPeriod, spatialMode: p.spatialMode,
    areaGeom: p.areaGeom ?? null,
    capacityMode: p.capacityMode,
    capacity: (p.capacity > 0 ? p.capacity : 1).toString(),
    waitlistEnabled: p.waitlistMode !== "none",
    waitlistMode: p.waitlistMode === "none" ? "always" : p.waitlistMode,
    waitlistAutoOffer: p.waitlistAutoOffer,
    fields: p.fields.map((f) => ({ id: f.id, label: f.label, type: f.type, required: !!f.required, options: f.options ?? [] })),
    spots: p.spots.map((s) => ({ label: s.label, geom: s.geom })),
  };
}

export default function AdminPermitTypes() {
  const brand = useBrand();
  const { slug: routeSlug } = useParams();
  const nav = useNavigate();
  const [list, setList] = useState<PermitType[]>([]);
  const [listLoaded, setListLoaded] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [center, setCenter] = useState({ lng: -70.5, lat: 42.3, zoom: 13 });
  const flash = useFlash();
  const fe = useFormErrors();
  usePageTitle(draft?.name || "Permit types");

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/permit-types");
    setList((data as PermitType[]) ?? []);
    setListLoaded(true);
  }, []);
  useEffect(() => {
    void load();
    void api.GET("/map").then(({ data }) => {
      const s = (data as { settings?: { centerLng?: number; centerLat?: number; defaultZoom?: number } })?.settings;
      if (s?.centerLng != null && s?.centerLat != null) setCenter({ lng: s.centerLng, lat: s.centerLat, zoom: s.defaultZoom ?? 13 });
    });
  }, [load]);

  // URL-driven selection: open the type named in /admin/permit-types/:slug.
  // No slug → the builder stays closed unless the user clicks "New".
  useEffect(() => {
    if (!routeSlug) {
      setDraft(null);
      return;
    }
    // Already showing the requested type — don't clobber in-progress edits.
    if (draft?.slug === routeSlug && draft.id) return;
    if (!listLoaded) return;
    const found = list.find((p) => p.slug === routeSlug);
    if (found) {
      fe.clearField("slug");
      setDraft(toDraft(found));
      return;
    }
    // Not in the loaded list — fetch by slug (covers stale lists / direct links).
    void api.GET("/admin/permit-types/by-slug/{slug}", { params: { path: { slug: routeSlug } } }).then(({ data, response }) => {
      if (response.status === 200 && data) {
        fe.clearField("slug");
        setDraft(toDraft(data as PermitType));
      } else {
        flash.error("That permit type wasn't found.");
        setDraft(null);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeSlug, listLoaded, list]);

  const up = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  // Editing the name auto-fills the slug for a NEW, untouched draft; an existing
  // type's slug is stable (slugTouched starts true via toDraft).
  function setName(name: string) {
    setDraft((d) => {
      if (!d) return d;
      const next = { ...d, name };
      if (!d.id && !d.slugTouched) next.slug = slugify(name);
      return next;
    });
  }
  function setSlug(slug: string) {
    fe.clearField("slug");
    up({ slug, slugTouched: true });
  }

  function addField() {
    if (!draft) return;
    fe.clearPrefix("field.");
    up({ fields: [...draft.fields, { label: "", type: "text", required: false, options: [] }] });
  }
  function updField(i: number, patch: Partial<Field>) {
    if (!draft) return;
    up({ fields: draft.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  }
  function removeField(i: number) {
    if (!draft) return;
    fe.clearPrefix("field.");
    up({ fields: draft.fields.filter((_, j) => j !== i) });
  }
  function moveField(i: number, dir: -1 | 1) {
    if (!draft) return;
    const j = i + dir;
    if (j < 0 || j >= draft.fields.length) return;
    fe.clearPrefix("field.");
    const f = [...draft.fields];
    [f[i], f[j]] = [f[j], f[i]];
    up({ fields: f });
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    fe.clearAll();

    // Compute per-field errors into a local object (React state is async — we can't
    // read fe.errors right after setting it). We mirror these into fe at the end.
    const errs: Record<string, string> = {};
    const priceCents = Math.round(Number(draft.priceDollars) * 100);
    if (!draft.name.trim()) errs.name = "Name is required.";
    if (!draft.glCode.trim()) errs.glCode = "GL code is required.";
    if (Number.isNaN(priceCents) || priceCents < 0) errs.priceDollars = "Enter a valid price (0 or more).";

    const waitlistFeeCents = Math.round(Number(draft.waitlistFeeDollars || "0") * 100);
    if (draft.waitlistEnabled && (Number.isNaN(waitlistFeeCents) || waitlistFeeCents < 0)) {
      errs.waitlistFeeDollars = "Enter a valid fee (0 or more).";
    }

    // capacity & waitlist (mirror the server)
    const capacityMode: CapacityMode = draft.capacityMode === "inventory" && draft.spatialMode !== "spots" ? "unlimited" : draft.capacityMode;
    const capacityNum = Math.round(Number(draft.capacity));
    if (capacityMode === "fixed" && (Number.isNaN(capacityNum) || capacityNum < 1)) {
      errs.capacity = "Enter a number of 1 or more.";
    }

    draft.fields.forEach((f, i) => {
      if (!f.label.trim()) errs[`field.${i}.label`] = "Label is required.";
      if (f.type === "select" && f.options.filter((o) => o.trim()).length === 0) {
        errs[`field.${i}.options`] = "Add at least one option.";
      }
    });

    const trimmedSlug = draft.slug.trim();
    if (trimmedSlug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmedSlug)) {
      errs.slug = "Use lowercase letters, numbers, and hyphens.";
    }

    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      // Scroll/focus the first errored input, in form order.
      const order = ["name", "slug", "glCode", "priceDollars", "waitlistFeeDollars", "capacity"];
      draft.fields.forEach((_, i) => order.push(`field.${i}.label`, `field.${i}.options`));
      const firstKey = order.find((k) => k in errs);
      const idFor = (k: string) =>
        k.startsWith("field.") ? `pt-${k.replace(/\./g, "-")}` : `pt-${k}`;
      if (firstKey) {
        const el = document.getElementById(idFor(firstKey));
        el?.scrollIntoView({ block: "center" });
        el?.focus();
      }
      return;
    }

    // Non-field validations (no single input to highlight) stay as flash errors.
    if (draft.spatialMode === "area" && !draft.areaGeom) {
      flash.error("Area mode needs a marker or zone on the map.");
      return;
    }
    const waitlistMode: WaitlistMode = draft.waitlistEnabled ? draft.waitlistMode : "none";
    if (waitlistMode === "when_full" && capacityMode === "unlimited") {
      flash.error("Choose a capacity (fixed number or spots) to use 'only when full'.");
      return;
    }
    const body = {
      name: draft.name.trim(),
      slug: trimmedSlug || undefined, // blank → server derives from name
      description: draft.description.trim(),
      priceCents,
      waitlistFeeCents,
      glCode: draft.glCode.trim(),
      active: draft.active,
      billingPeriod: draft.billingPeriod,
      spatialMode: draft.spatialMode,
      areaGeom: draft.spatialMode === "area" ? draft.areaGeom : undefined,
      capacityMode,
      capacity: capacityMode === "fixed" ? capacityNum : 0,
      waitlistMode,
      waitlistAutoOffer: waitlistMode !== "none" ? draft.waitlistAutoOffer : false,
      fields: draft.fields.map((f) => ({
        label: f.label.trim(),
        type: f.type,
        required: f.required,
        options: f.type === "select" ? f.options.map((o) => o.trim()).filter(Boolean) : undefined,
      })),
      spots: draft.spatialMode === "spots" ? draft.spots.map((s) => ({ label: s.label, geom: s.geom })) : undefined,
    };
    const r = draft.id
      ? await api.PUT("/admin/permit-types/{id}", { params: { path: { id: draft.id } }, body: body as never })
      : await api.POST("/admin/permit-types", { body: body as never });
    if (r.response.status === 409) {
      fe.setFieldError("slug", "That link is already taken — pick another.");
      const el = document.getElementById("pt-slug");
      el?.scrollIntoView({ block: "center" });
      el?.focus();
      return;
    }
    if (r.response.status === 200 || r.response.status === 204) {
      const returnedSlug = (r.data as PermitType | undefined)?.slug;
      flash.success("Permit type saved.");
      await load();
      // Reflect the saved type in the URL (its slug may differ if the server
      // derived/normalized it); the URL effect then re-opens it from the list.
      if (returnedSlug) nav(`/admin/permit-types/${returnedSlug}`);
      else nav("/admin/permit-types");
    } else {
      flash.error("Couldn't save the permit type.");
    }
  }

  async function del(id: string) {
    await api.DELETE("/admin/permit-types/{id}", { params: { path: { id } } });
    await load();
    if (draft?.id === id) nav("/admin/permit-types");
  }

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-3xl mx-auto">
        <Link to="/" className="text-sm text-slate-400 hover:text-slate-600">← Back to map</Link>
        <h1 className="text-2xl font-bold mt-2 mb-1" style={{ color: brand }}>Permit types</h1>
        <p className="text-sm text-slate-500 mb-6">Define what your municipality issues and charges for — moorings, kayak racks, dock slips, fees — with pricing, frequency, custom fields, and an optional spot on the map.</p>

        {!draft && (
          <>
            <button onClick={() => setDraft(blankDraft())} className="mb-4 rounded-lg px-4 py-2 text-white font-medium" style={{ background: brand }}>
              New permit type
            </button>
            <ul className="divide-y rounded-xl border bg-white">
              {list.map((p) => (
                <li key={p.id} className="flex items-center justify-between px-4 py-3">
                  <div>
                    <div className="font-medium text-slate-800">
                      {p.name} <span className="text-slate-500">· {money(p.priceCents)} / {periodLabel(p.billingPeriod)}</span>
                      {!p.active && <span className="ml-2 rounded bg-slate-200 px-2 py-0.5 text-xs text-slate-500">inactive</span>}
                    </div>
                    <div className="text-xs text-slate-400">
                      GL {p.glCode} · {p.fields.length} field{p.fields.length === 1 ? "" : "s"}
                      {p.spatialMode === "spots" ? ` · ${p.spots.length} spot${p.spots.length === 1 ? "" : "s"}` : p.spatialMode === "area" ? " · mapped area" : ""}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">
                      <span className="font-medium text-slate-600">
                        {p.capacityTotal == null ? `${p.sold} sold` : `${p.sold} of ${p.capacityTotal} sold`}
                      </span>
                      {p.waitlistCount > 0 && <span className="font-medium text-slate-600"> · {p.waitlistCount} waiting</span>}
                      <span className="text-slate-400"> · {waitlistLabel(p.waitlistMode)}</span>
                    </div>
                  </div>
                  <div className="flex gap-3 text-sm">
                    <button onClick={() => nav(`/admin/permit-types/${p.slug}`)} className="hover:underline" style={{ color: brand }}>edit</button>
                    <button onClick={() => void del(p.id)} className="text-red-600 hover:underline">delete</button>
                  </div>
                </li>
              ))}
              {list.length === 0 && <li className="px-4 py-3 text-slate-400 text-sm">No permit types yet. Create one above.</li>}
            </ul>
          </>
        )}

        {draft && (
          <form onSubmit={save} className="rounded-xl border bg-white p-5 space-y-5">
            <div className="text-sm mb-3">
              <Link to="/admin/permit-types" className="hover:underline" style={{ color: brand }}>Permit types</Link>
              <span className="text-slate-400"> / </span>
              <span className="text-slate-500">{draft.name || "New permit type"}</span>
            </div>
            <h2 className="font-semibold text-slate-700">{draft.id ? "Edit permit type" : "New permit type"}</h2>

            {/* identity + money */}
            <div className="grid grid-cols-2 gap-4">
              <label className="block col-span-2">
                <span className="block text-sm text-slate-600 mb-1">Name</span>
                <input id="pt-name" required className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.name)}`} value={draft.name} onChange={(e) => { fe.clearField("name"); setName(e.target.value); }} placeholder="Kayak rack" />
                <FieldError msg={fe.errors.name} />
              </label>
              <label className="block col-span-2">
                <span className="block text-sm text-slate-600 mb-1">Link / slug</span>
                <input
                  id="pt-slug"
                  className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.slug)}`}
                  value={draft.slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="kayak-rack"
                />
                {fe.errors.slug ? (
                  <FieldError msg={fe.errors.slug} />
                ) : (
                  <span className="block text-xs text-slate-400 mt-1">
                    Shareable apply link: <code>/apply/{draft.slug.trim() || "…"}</code>
                  </span>
                )}
              </label>
              <label className="block">
                <span className="block text-sm text-slate-600 mb-1">Price (USD)</span>
                <input id="pt-priceDollars" required type="number" min="0" step="0.01" className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.priceDollars)}`} value={draft.priceDollars} onChange={(e) => { fe.clearField("priceDollars"); up({ priceDollars: e.target.value }); }} placeholder="120.00" />
                <FieldError msg={fe.errors.priceDollars} />
              </label>
              <label className="block">
                <span className="block text-sm text-slate-600 mb-1">Billing frequency</span>
                <select className="w-full rounded-lg border border-slate-300 px-3 py-2" value={draft.billingPeriod} onChange={(e) => up({ billingPeriod: e.target.value })}>
                  {PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="block text-sm text-slate-600 mb-1">GL code</span>
                <input id="pt-glCode" required className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.glCode)}`} value={draft.glCode} onChange={(e) => { fe.clearField("glCode"); up({ glCode: e.target.value }); }} placeholder="4200-KAYAK" />
                <FieldError msg={fe.errors.glCode} />
              </label>
              <label className="flex items-end gap-2 text-sm text-slate-600 pb-2">
                <input type="checkbox" checked={draft.active} onChange={(e) => up({ active: e.target.checked })} /> Active
              </label>
              <label className="block col-span-2">
                <span className="block text-sm text-slate-600 mb-1">Description (optional)</span>
                <input className="w-full rounded-lg border border-slate-300 px-3 py-2" value={draft.description} onChange={(e) => up({ description: e.target.value })} />
              </label>
            </div>

            {/* custom fields */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="font-medium text-slate-700">Information to collect</span>
                <button type="button" onClick={addField} className="text-sm hover:underline" style={{ color: brand }}>+ add field</button>
              </div>
              <div className="space-y-2">
                {draft.fields.map((f, i) => (
                  <div key={i} className="rounded-lg border border-slate-200 p-2 space-y-2">
                    <div className="flex gap-2 items-center">
                      <input id={`pt-field-${i}-label`} className={`flex-1 min-w-0 rounded border px-2 py-1 text-sm ${fieldBorder(fe.errors[`field.${i}.label`])}`} placeholder="Field label (e.g. Slip number)" value={f.label} onChange={(e) => { fe.clearField(`field.${i}.label`); updField(i, { label: e.target.value }); }} />
                      <select className="rounded border border-slate-300 px-2 py-1 text-sm" value={f.type} onChange={(e) => updField(i, { type: e.target.value as FieldType })}>
                        {FIELD_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                      </select>
                      <label className="flex items-center gap-1 text-xs text-slate-600"><input type="checkbox" checked={f.required} onChange={(e) => updField(i, { required: e.target.checked })} /> req</label>
                      <button type="button" onClick={() => moveField(i, -1)} className="text-slate-400 hover:text-slate-600 px-1">↑</button>
                      <button type="button" onClick={() => moveField(i, 1)} className="text-slate-400 hover:text-slate-600 px-1">↓</button>
                      <button type="button" onClick={() => removeField(i)} className="text-red-600 text-xs hover:underline">remove</button>
                    </div>
                    <FieldError msg={fe.errors[`field.${i}.label`]} />
                    {f.type === "select" && (
                      <>
                        <input id={`pt-field-${i}-options`} className={`w-full rounded border px-2 py-1 text-sm ${fieldBorder(fe.errors[`field.${i}.options`])}`} placeholder="Options, comma-separated (e.g. Small, Medium, Large)" value={f.options.join(", ")} onChange={(e) => { fe.clearField(`field.${i}.options`); updField(i, { options: e.target.value.split(",").map((o) => o.replace(/^\s+/, "")) }); }} />
                        <FieldError msg={fe.errors[`field.${i}.options`]} />
                      </>
                    )}
                  </div>
                ))}
                {draft.fields.length === 0 && <p className="text-xs text-slate-400">No custom fields. Add one to capture info like a slip number or vessel details.</p>}
              </div>
            </div>

            {/* capacity & waitlist */}
            <div className="border-t pt-4">
              <span className="font-medium text-slate-700 block mb-2">Capacity &amp; waitlist</span>

              <span className="block text-sm text-slate-600 mb-1">Capacity</span>
              <div className="flex flex-col gap-1.5 text-sm mb-2">
                <label className="flex items-center gap-2">
                  <input type="radio" name="capacityMode" checked={draft.capacityMode === "unlimited"} onChange={() => up({ capacityMode: "unlimited" })} />
                  Unlimited
                </label>
                <label className="flex items-center gap-2">
                  <input type="radio" name="capacityMode" checked={draft.capacityMode === "fixed"} onChange={() => up({ capacityMode: "fixed" })} />
                  Fixed number
                  {draft.capacityMode === "fixed" && (
                    <input id="pt-capacity" type="number" min="1" step="1" className={`w-24 rounded-lg border px-2 py-1 ${fieldBorder(fe.errors.capacity)}`} value={draft.capacity} onChange={(e) => { fe.clearField("capacity"); up({ capacity: e.target.value }); }} />
                  )}
                </label>
                <FieldError msg={fe.errors.capacity} />
                {draft.spatialMode === "spots" && (
                  <label className="flex items-center gap-2">
                    <input type="radio" name="capacityMode" checked={draft.capacityMode === "inventory"} onChange={() => up({ capacityMode: "inventory" })} />
                    Limited to spots created
                  </label>
                )}
              </div>

              <label className="flex items-center gap-2 text-sm text-slate-600 mb-2">
                <input type="checkbox" checked={draft.waitlistEnabled} onChange={(e) => up({ waitlistEnabled: e.target.checked })} />
                Allow a waitlist for this permit type
              </label>

              {draft.waitlistEnabled && (
                <div className="rounded-lg border border-slate-200 p-3 space-y-3">
                  <div>
                    <span className="block text-sm text-slate-600 mb-1">Start the waitlist</span>
                    <div className="flex gap-4 text-sm">
                      <label className="flex items-center gap-1.5">
                        <input type="radio" name="waitlistMode" checked={draft.waitlistMode === "always"} onChange={() => up({ waitlistMode: "always" })} />
                        Immediately
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input type="radio" name="waitlistMode" checked={draft.waitlistMode === "when_full"} onChange={() => up({ waitlistMode: "when_full" })} />
                        Only when full
                      </label>
                    </div>
                    {draft.waitlistMode === "when_full" && draft.capacityMode === "unlimited" && (
                      <span className="block text-xs text-amber-700 mt-1">Choose a capacity (fixed number or spots) to use "only when full".</span>
                    )}
                  </div>

                  <label className="block">
                    <span className="block text-sm text-slate-600 mb-1">Waitlist fee (USD)</span>
                    <input id="pt-waitlistFeeDollars" type="number" min="0" step="0.01" className={`w-full rounded-lg border px-3 py-2 ${fieldBorder(fe.errors.waitlistFeeDollars)}`} value={draft.waitlistFeeDollars} onChange={(e) => { fe.clearField("waitlistFeeDollars"); up({ waitlistFeeDollars: e.target.value }); }} placeholder="0.00" />
                    <FieldError msg={fe.errors.waitlistFeeDollars} />
                    <span className="block text-xs text-slate-400 mt-1">Charged when someone joins this type's waitlist (0 = none).</span>
                  </label>

                  <div>
                    <span className="block text-sm text-slate-600 mb-1">When a spot frees up</span>
                    <div className="flex gap-4 text-sm">
                      <label className="flex items-center gap-1.5">
                        <input type="radio" name="waitlistAutoOffer" checked={!draft.waitlistAutoOffer} onChange={() => up({ waitlistAutoOffer: false })} />
                        I'll offer it manually
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input type="radio" name="waitlistAutoOffer" checked={draft.waitlistAutoOffer} onChange={() => up({ waitlistAutoOffer: true })} />
                        Offer automatically
                      </label>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* spatial */}
            <div className="border-t pt-4">
              <span className="font-medium text-slate-700 block mb-2">Location on the map</span>
              <div className="flex gap-4 text-sm mb-3">
                {(["none", "area", "spots"] as SpatialMode[]).map((m) => (
                  <label key={m} className="flex items-center gap-1">
                    <input type="radio" name="spatialMode" checked={draft.spatialMode === m} onChange={() => up({ spatialMode: m, areaGeom: null, spots: [], capacityMode: m !== "spots" && draft.capacityMode === "inventory" ? "unlimited" : draft.capacityMode })} />
                    {m === "none" ? "Anywhere in town" : m === "area" ? "One designated area" : "Individual spots"}
                  </label>
                ))}
              </div>
              {draft.spatialMode !== "none" && (
                <PermitMapEditor
                  key={`${draft.spatialMode}:${draft.id ?? "new"}`}
                  mode={draft.spatialMode}
                  center={center}
                  brand={brand}
                  initialArea={draft.areaGeom}
                  initialSpots={draft.spots}
                  onAreaChange={(geom) => up({ areaGeom: geom })}
                  onSpotsChange={(spots) => up({ spots })}
                />
              )}
            </div>

            <div className="flex gap-2 pt-2 border-t">
              <button className="rounded-lg px-4 py-2 text-white font-medium" style={{ background: brand }}>{draft.id ? "Save changes" : "Create permit type"}</button>
              <button type="button" onClick={() => nav("/admin/permit-types")} className="rounded-lg border px-4 py-2 text-slate-500">Cancel</button>
            </div>
          </form>
        )}
      </div>
    </main>
  );
}
