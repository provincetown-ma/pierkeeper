import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { centsToDollars, dollarsToCents, money } from "../lib/format";
import { glCodeUsable } from "../lib/glCode";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { SaveButton } from "../ui/SaveButton";
import { GLCodeSelect } from "../ui/GLCodeSelect";

type Product = components["schemas"]["Product"];
type GLCode = components["schemas"]["GLCode"];

type OnlineSale = Product["onlineSale"];
type Draft = { name: string; unit: string; price: string; glCodeId: string | null; active: boolean; onlineSale: OnlineSale };

// The Sell online choices, in the admin's words.
export const ONLINE_SALE_LABELS: Record<OnlineSale, string> = {
  off: "Not online",
  members: "Signed-in customers",
  anyone: "Anyone with an email",
};

// The refusals the form can show under an input; any other field is flashed.
const INLINE_FIELDS = new Set(["name", "unit", "priceCents", "glCodeId", "onlineSale"]);

const EMPTY: Draft = { name: "", unit: "each", price: "", glCodeId: null, active: false, onlineSale: "off" };

function draftOf(p: Product): Draft {
  return { name: p.name, unit: p.unit, price: centsToDollars(p.priceCents), glCodeId: p.glCodeId, active: p.active, onlineSale: p.onlineSale };
}

// AdminProducts is the counter-sale catalog: ice, bait, a pump-out, shower tokens. Each product
// has a price per unit and a GL code. An active product needs a usable GL code (the server
// checks it too). A product that was sold cannot be deleted; make it inactive instead.
export default function AdminProducts() {
  usePageTitle("Products");
  const flash = useFlash();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [codes, setCodes] = useState<GLCode[]>([]);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/products");
    setProducts(data ?? []);
  }, []);
  useEffect(() => {
    void load();
    void api.GET("/admin/gl-codes").then(({ data }) => setCodes(data ?? []));
  }, [load]);

  const createGLCode = useCallback(
    async (code: string): Promise<GLCode | null> => {
      const { data, error, response } = await api.POST("/admin/gl-codes", { body: { code } });
      if (!response.ok || !data) {
        flash.error(serverMessage(error) ?? "Couldn't create that GL code.");
        return null;
      }
      setCodes((prev) => (prev.some((c) => c.id === data.id) ? prev.map((c) => (c.id === data.id ? data : c)) : [...prev, data]));
      return data;
    },
    [flash],
  );

  async function remove(p: Product) {
    if (!window.confirm(`Delete ${p.name}?`)) return;
    const { error, response } = await api.DELETE("/admin/products/{id}", { params: { path: { id: p.id } } });
    if (!response.ok) {
      flash.error(serverMessage(error) ?? "Couldn't delete the product.");
      return;
    }
    flash.success(`${p.name} deleted.`);
    void load();
  }

  return (
    <PageShell title="Products" subtitle="What staff sell at the counter, by the unit. Each product books to a GL code." maxWidth="max-w-3xl">
      <div className="mb-4 flex justify-end">
        {!adding && (
          <Button type="button" onClick={() => setAdding(true)}>
            New product
          </Button>
        )}
      </div>
      {adding && (
        <ProductForm
          codes={codes}
          onCreateCode={createGLCode}
          onCancel={() => setAdding(false)}
          onSaved={() => {
            // Convention #18: a create collapses the form and shows the new item in the list.
            setAdding(false);
            void load();
          }}
        />
      )}
      {products === null ? (
        <p className="text-slate-400">Loading…</p>
      ) : products.length === 0 ? (
        <p className="rounded-xl border bg-white p-4 text-sm text-slate-500">No products yet. Add the first one.</p>
      ) : (
        <ul className="divide-y rounded-xl border bg-white" aria-label="Products">
          {products.map((p) => (
            <li key={p.id} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-slate-800">
                    {p.name}
                    {!p.active && <span className="ml-2 rounded-sm bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">Inactive</span>}
                    {p.onlineSale !== "off" && <span className="ml-2 rounded-sm bg-emerald-100 px-1.5 py-0.5 text-xs text-emerald-800">Online</span>}
                    {p.active && !p.glCodeUsable && <span className="ml-2 rounded-sm bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">Needs a GL code</span>}
                  </div>
                  <div className="text-sm text-slate-500">
                    {money(p.priceCents)} / {p.unit} · GL {p.glCode}
                    {p.saleCount > 0 && ` · sold ${p.saleCount} ${p.saleCount === 1 ? "time" : "times"}`}
                  </div>
                </div>
                <div className="flex items-center gap-3 text-sm">
                  <button type="button" className="underline text-slate-600" aria-expanded={editing === p.id} onClick={() => setEditing(editing === p.id ? null : p.id)}>
                    {editing === p.id ? "Close" : `Edit ${p.name}`}
                  </button>
                  {p.saleCount === 0 && (
                    <button type="button" className="underline text-red-600" onClick={() => void remove(p)}>
                      Delete
                    </button>
                  )}
                </div>
              </div>
              {editing === p.id && (
                <div className="mt-3">
                  <ProductForm
                    product={p}
                    codes={codes}
                    onCreateCode={createGLCode}
                    onSaved={(saved) => {
                      setProducts((prev) => (prev ?? []).map((x) => (x.id === saved.id ? saved : x)));
                    }}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </PageShell>
  );
}

// ProductForm creates a product (no `product`) or edits one in place. An edit keeps the form
// open and its SaveButton shows that the change was kept (convention #18).
function ProductForm({
  product,
  codes,
  onCreateCode,
  onSaved,
  onCancel,
}: {
  product?: Product;
  codes: GLCode[];
  onCreateCode: (code: string) => Promise<GLCode | null>;
  onSaved: (p: Product) => void;
  onCancel?: () => void;
}) {
  const flash = useFlash();
  const [saved, setSaved] = useState<Draft>(product ? draftOf(product) : EMPTY);
  const [d, setD] = useState<Draft>(saved);
  const [activeTouched, setActiveTouched] = useState(!!product);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null);
  const idp = product ? `p-${product.id}` : "p-new";

  const dirty = JSON.stringify(d) !== JSON.stringify(saved);
  const glOk = glCodeUsable(codes.find((c) => c.id === d.glCodeId));
  const set = (patch: Partial<Draft>) => setD((prev) => ({ ...prev, ...patch }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    const cents = dollarsToCents(d.price || "0");
    if (!d.name.trim()) return setErr({ field: "name", message: "Enter a name." });
    if (Number.isNaN(cents) || cents < 0) return setErr({ field: "priceCents", message: "Enter a price of $0.00 or more." });
    if (!d.glCodeId) return setErr({ field: "glCodeId", message: "Choose a GL code." });
    const body = { name: d.name.trim(), unit: d.unit.trim() || "each", priceCents: cents, glCodeId: d.glCodeId, active: d.active, onlineSale: d.onlineSale };
    setBusy(true);
    const res = product
      ? await api.PUT("/admin/products/{id}", { params: { path: { id: product.id } }, body })
      : await api.POST("/admin/products", { body });
    setBusy(false);
    if (!res.response.ok || !res.data) {
      const message = serverMessage(res.error) ?? "Couldn't save the product.";
      const field = serverField(res.error);
      setErr({ field, message });
      // A field with no input of its own here (position, or none) still says what was wrong.
      if (!field || !INLINE_FIELDS.has(field)) flash.error(message);
      return;
    }
    flash.success(product ? "Product saved." : `${res.data.name} added.`);
    const next = draftOf(res.data);
    setSaved(next);
    setD(next);
    onSaved(res.data);
  }

  const msg = (f: string) => (err?.field === f ? <p className="mt-1 text-xs text-red-600">{err.message}</p> : null);
  const border = (f: string) => (err?.field === f ? "border-red-500" : "border-slate-300");

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-lg border bg-slate-50 p-4" aria-label={product ? `Edit ${product.name}` : "New product"}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm sm:col-span-2">
          <span className="mb-1 block text-slate-600">Name</span>
          <input className={`w-full rounded-lg border px-3 py-2 ${border("name")}`} value={d.name} onChange={(e) => set({ name: e.target.value })} aria-label="Name" maxLength={100} />
          {msg("name")}
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">Unit</span>
          <input className={`w-full rounded-lg border px-3 py-2 ${border("unit")}`} value={d.unit} onChange={(e) => set({ unit: e.target.value })} aria-label="Unit" placeholder="each, bag, hour" maxLength={30} />
          {msg("unit")}
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">Price (USD per unit)</span>
          <input className={`w-full rounded-lg border px-3 py-2 ${border("priceCents")}`} inputMode="decimal" value={d.price} onChange={(e) => set({ price: e.target.value })} aria-label="Price" placeholder="5.00" />
          {msg("priceCents")}
        </label>
        <div className="text-sm sm:col-span-2">
          <label htmlFor={`${idp}-gl`} className="mb-1 block text-slate-600">GL code</label>
          <GLCodeSelect
            id={`${idp}-gl`}
            codes={codes}
            value={d.glCodeId}
            error={err?.field === "glCodeId" ? err.message : undefined}
            onCreate={onCreateCode}
            onChange={(id, code) => {
              const entry = codes.find((c) => c.id === id) ?? (id ? { code, active: true } : null);
              // A new product turns Active on by itself when a usable code is chosen, until set by hand.
              const usable = glCodeUsable(entry);
              setD((prev) => ({ ...prev, glCodeId: id, active: !activeTouched && usable ? true : prev.active }));
            }}
          />
          {msg("glCodeId")}
        </div>
      </div>
      <div className="text-sm sm:max-w-sm">
        <label htmlFor={`${idp}-online`} className="mb-1 block text-slate-600">Sell online</label>
        <select
          id={`${idp}-online`}
          className={`w-full rounded-lg border px-3 py-2 ${border("onlineSale")}`}
          value={d.onlineSale}
          onChange={(e) => set({ onlineSale: e.target.value as OnlineSale })}
        >
          {(Object.keys(ONLINE_SALE_LABELS) as OnlineSale[]).map((v) => (
            <option key={v} value={v}>{ONLINE_SALE_LABELS[v]}</option>
          ))}
        </select>
        <p className="mt-1 text-xs text-slate-500">Shows on the harbor's home page and Apply page. It needs Active and a GL code.</p>
        {msg("onlineSale")}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          {/* Active can always be turned off; it can be turned on only with a usable GL code. */}
          <input
            type="checkbox"
            checked={d.active}
            disabled={!d.active && !glOk}
            aria-describedby={!glOk ? `${idp}-active-hint` : undefined}
            onChange={(e) => {
              setActiveTouched(true);
              set({ active: e.target.checked });
            }}
          />
          Active (on sale)
        </label>
        {!glOk && (
          <span id={`${idp}-active-hint`} className="text-xs text-slate-500">
            Choose a GL code first.
          </span>
        )}
      </div>
      {err && !err.field && (
        <p role="alert" className="text-sm text-red-600">
          {err.message}
        </p>
      )}
      <div className="flex items-center gap-3">
        {product ? (
          <SaveButton dirty={dirty} busy={busy} />
        ) : (
          <Button type="submit" disabled={busy}>
            {busy ? "Adding…" : "Add product"}
          </Button>
        )}
        {onCancel && (
          <button type="button" className="text-sm underline text-slate-500" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
