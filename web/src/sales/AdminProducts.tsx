import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { serverField, serverMessage } from "../lib/apiCall";
import { centsToDollars, dollarsToCents, formatMoment, money } from "../lib/format";
import { glCodeUsable } from "../lib/glCode";
import { useAutosave } from "../lib/useAutosave";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { RestoreConflictDialog, type RestoreConflict } from "../ui/RestoreConflictDialog";
import { SaveStatus } from "../ui/SaveStatus";
import { Tabs } from "../ui/Tabs";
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
  const brand = useBrand();
  const flash = useFlash();
  const [products, setProducts] = useState<Product[] | null>(null);
  const [view, setView] = useState<"active" | "archived">("active");
  const [archived, setArchived] = useState<Product[] | null>(null);
  const [restoreConflict, setRestoreConflict] = useState<RestoreConflict | null>(null);
  const [codes, setCodes] = useState<GLCode[]>([]);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/products");
    setProducts(data ?? []);
  }, []);
  const loadArchived = useCallback(async () => {
    const { data, response } = await api.GET("/admin/products", { params: { query: { archived: true } } });
    if (!response.ok) {
      flash.error("Couldn't load archived products.");
      setArchived([]);
      return;
    }
    setArchived(data ?? []);
  }, [flash]);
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
    if (view === "archived") void loadArchived();
  }

  async function restoreProduct(p: Product) {
    const { data, error, response } = await api.POST("/admin/products/{id}/restore", { params: { path: { id: p.id } } });
    if (response.ok && data) {
      flash.success(`${data.name} restored.`);
      await Promise.all([load(), loadArchived()]);
      return;
    }
    const msg = serverMessage(error) ?? "Couldn't restore the product.";
    if (response.status === 400 && serverField(error) === "name") {
      setRestoreConflict({ id: p.id, currentValue: p.name, message: msg });
      return;
    }
    flash.error(msg);
  }

  async function restoreProductWithRename(id: string, newName: string): Promise<{ ok: true } | { ok: false; message: string }> {
    const { data, error, response } = await api.POST("/admin/products/{id}/restore", {
      params: { path: { id } },
      body: { name: newName },
    });
    if (response.ok && data) {
      flash.success(`${data.name} restored.`);
      await Promise.all([load(), loadArchived()]);
      return { ok: true };
    }
    return { ok: false, message: serverMessage(error) ?? "Couldn't restore the product." };
  }

  return (
    <PageShell title="Products" subtitle="What staff sell at the counter, by the unit. Each product books to a GL code." maxWidth="max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Tabs
          label="Product view"
          brand={brand}
          value={view}
          onChange={(k) => {
            setView(k);
            if (k === "archived") void loadArchived();
          }}
          tabs={[
            { key: "active", label: "Active" },
            { key: "archived", label: "Archived" },
          ]}
        />
        {view === "active" && !adding && (
          <Button type="button" onClick={() => setAdding(true)}>
            New product
          </Button>
        )}
      </div>
      {view === "archived" ? (
        archived === null ? (
          <p className="text-slate-400">Loading…</p>
        ) : archived.length === 0 ? (
          <p className="rounded-xl border bg-white p-4 text-sm text-slate-500">No archived products.</p>
        ) : (
          <ul className="divide-y rounded-xl border bg-white" aria-label="Archived products">
            {archived.map((p) => (
              <li key={p.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-slate-800">{p.name}</div>
                  <div className="text-sm text-slate-500">
                    {money(p.priceCents)} / {p.unit} · GL {p.glCode}
                  </div>
                  <div className="text-xs text-slate-400">Removed {formatMoment(p.removedAt)}</div>
                </div>
                <Button type="button" variant="secondary" size="sm" onClick={() => void restoreProduct(p)}>
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        )
      ) : (
        <>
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
                        onDone={() => setEditing(null)}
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
        </>
      )}
      {restoreConflict && (
        <RestoreConflictDialog
          itemType="product"
          fieldLabel="Name"
          conflict={restoreConflict}
          maxLength={100}
          onRestore={restoreProductWithRename}
          onClose={() => setRestoreConflict(null)}
        />
      )}
    </PageShell>
  );
}

// ProductForm creates a product (explicit Add product button) or edits one in place.
// Edits autosave and Done flushes pending changes before closing the panel.
function ProductForm({
  product,
  codes,
  onCreateCode,
  onSaved,
  onDone,
  onCancel,
}: {
  product?: Product;
  codes: GLCode[];
  onCreateCode: (code: string) => Promise<GLCode | null>;
  onSaved: (p: Product) => void;
  onDone?: () => void;
  onCancel?: () => void;
}) {
  const flash = useFlash();
  const initialDraft = product ? draftOf(product) : EMPTY;
  const [, setSaved] = useState<Draft>(initialDraft);
  const savedRef = useRef<Draft>(initialDraft);
  const [d, setD] = useState<Draft>(initialDraft);
  const draftRef = useRef<Draft>(initialDraft);
  const [activeTouched, setActiveTouched] = useState(!!product);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ field?: string; message: string } | null>(null);
  const idp = product ? `p-${product.id}` : "p-new";

  const glOk = glCodeUsable(codes.find((c) => c.id === d.glCodeId));
  const set = (patch: Partial<Draft>) => {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setD(next);
    return next;
  };

  const validateDraft = useCallback((): boolean => {
    const cur = draftRef.current;
    const cents = dollarsToCents(cur.price.trim() || "0");
    if (!cur.name.trim()) {
      setErr({ field: "name", message: "Enter a name." });
      return false;
    }
    if (Number.isNaN(cents) || cents < 0) {
      setErr({ field: "priceCents", message: "Enter a price of $0.00 or more." });
      return false;
    }
    if (!cur.glCodeId) {
      setErr({ field: "glCodeId", message: "Choose a GL code." });
      return false;
    }
    return true;
  }, []);

  const saveEdit = useCallback(async () => {
    if (!product) return { ok: true };
    const cur = draftRef.current;
    if (JSON.stringify(cur) === JSON.stringify(savedRef.current)) return { ok: true };
    const cents = dollarsToCents(cur.price.trim() || "0");
    const body = {
      name: cur.name.trim(),
      unit: cur.unit.trim() || "each",
      priceCents: cents,
      glCodeId: cur.glCodeId!,
      active: cur.active,
      onlineSale: cur.onlineSale,
    };
    const res = await api.PUT("/admin/products/{id}", { params: { path: { id: product.id } }, body });
    if (!res.response.ok || !res.data) {
      const message = serverMessage(res.error) ?? "Couldn't save the product.";
      const field = serverField(res.error);
      if (field && INLINE_FIELDS.has(field)) {
        setErr({ field, message });
        return { ok: false, error: "Could not save the product." };
      }
      setErr(null);
      return { ok: false, error: message };
    }
    const next = draftOf(res.data);
    savedRef.current = next;
    setSaved(next);
    if (JSON.stringify(draftRef.current) === JSON.stringify(cur)) {
      draftRef.current = next;
      setD(next);
      setErr(null);
    }
    onSaved(res.data);
    return { ok: true };
  }, [onSaved, product]);

  const autosave = useAutosave({
    save: saveEdit,
    validate: validateDraft,
    enabled: !!product,
  });
  const { reset: resetAutosave } = autosave;

  const prevProductId = useRef(product?.id);
  useEffect(() => {
    if (prevProductId.current === product?.id) return;
    prevProductId.current = product?.id;
    const next = product ? draftOf(product) : EMPTY;
    savedRef.current = next;
    setSaved(next);
    draftRef.current = next;
    setD(next);
    setActiveTouched(!!product);
    setErr(null);
    resetAutosave();
  }, [product, resetAutosave]);

  async function submitCreate(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    const cur = draftRef.current;
    const cents = dollarsToCents(cur.price.trim() || "0");
    if (!cur.name.trim()) return setErr({ field: "name", message: "Enter a name." });
    if (Number.isNaN(cents) || cents < 0) return setErr({ field: "priceCents", message: "Enter a price of $0.00 or more." });
    if (!cur.glCodeId) return setErr({ field: "glCodeId", message: "Choose a GL code." });
    const body = {
      name: cur.name.trim(),
      unit: cur.unit.trim() || "each",
      priceCents: cents,
      glCodeId: cur.glCodeId,
      active: cur.active,
      onlineSale: cur.onlineSale,
    };
    setBusy(true);
    const res = await api.POST("/admin/products", { body });
    setBusy(false);
    if (!res.response.ok || !res.data) {
      const message = serverMessage(res.error) ?? "Couldn't save the product.";
      const field = serverField(res.error);
      setErr({ field, message });
      // A field with no input of its own here (position, or none) still says what was wrong.
      if (!field || !INLINE_FIELDS.has(field)) flash.error(message);
      return;
    }
    flash.success(`${res.data.name} added.`);
    const next = draftOf(res.data);
    savedRef.current = next;
    setSaved(next);
    draftRef.current = next;
    setD(next);
    onSaved(res.data);
  }

  async function handleDone() {
    if (await autosave.flush()) {
      onDone?.();
    }
  }

  const msg = (f: string) => (err?.field === f ? <p className="mt-1 text-xs text-red-600">{err.message}</p> : null);
  const border = (f: string) => (err?.field === f ? "border-red-500" : "border-slate-300");

  return (
    <form
      onSubmit={(e) => {
        if (product) {
          e.preventDefault();
          void autosave.flush();
          return;
        }
        void submitCreate(e);
      }}
      className="space-y-3 rounded-lg border bg-slate-50 p-4"
      aria-label={product ? `Edit ${product.name}` : "New product"}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-sm sm:col-span-2">
          <span className="mb-1 block text-slate-600">Name</span>
          <input
            className={`w-full rounded-lg border px-3 py-2 ${border("name")}`}
            value={d.name}
            onChange={(e) => {
              const val = e.target.value;
              set({ name: val });
              if (!product) return;
              if (!val.trim()) {
                setErr({ field: "name", message: "Enter a name." });
                return;
              }
              if (err?.field === "name") setErr(null);
              autosave.schedule();
            }}
            onBlur={() => {
              if (product) void autosave.flush();
            }}
            aria-label="Name"
            maxLength={100}
          />
          {msg("name")}
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">Unit</span>
          <input
            className={`w-full rounded-lg border px-3 py-2 ${border("unit")}`}
            value={d.unit}
            onChange={(e) => {
              set({ unit: e.target.value });
              if (!product) return;
              if (err?.field === "unit") setErr(null);
              autosave.schedule();
            }}
            onBlur={() => {
              if (product) void autosave.flush();
            }}
            aria-label="Unit"
            placeholder="each, bag, hour"
            maxLength={30}
          />
          {msg("unit")}
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-slate-600">Price (USD per unit)</span>
          <input
            className={`w-full rounded-lg border px-3 py-2 ${border("priceCents")}`}
            inputMode="decimal"
            value={d.price}
            onChange={(e) => {
              const val = e.target.value;
              set({ price: val });
              if (!product) return;
              const cents = dollarsToCents(val.trim() || "0");
              if (Number.isNaN(cents) || cents < 0) {
                setErr({ field: "priceCents", message: "Enter a price of $0.00 or more." });
                return;
              }
              if (err?.field === "priceCents") setErr(null);
              autosave.schedule();
            }}
            onBlur={() => {
              if (product) void autosave.flush();
            }}
            aria-label="Price"
            placeholder="5.00"
          />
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
              const next = {
                ...draftRef.current,
                glCodeId: id,
                active: !activeTouched && usable ? true : draftRef.current.active,
              };
              draftRef.current = next;
              setD(next);
              if (!product) return;
              if (!id) {
                setErr({ field: "glCodeId", message: "Choose a GL code." });
                return;
              }
              if (err?.field === "glCodeId") setErr(null);
              void autosave.saveNow();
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
          onChange={(e) => {
            set({ onlineSale: e.target.value as OnlineSale });
            if (!product) return;
            if (err?.field === "onlineSale") setErr(null);
            void autosave.saveNow();
          }}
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
              if (product) void autosave.saveNow();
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
      <div className="flex flex-wrap items-center gap-3">
        {product ? (
          <>
            <Button type="button" size="sm" onClick={() => void handleDone()}>
              Done
            </Button>
            <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
          </>
        ) : (
          <>
            <Button type="submit" disabled={busy}>
              {busy ? "Adding…" : "Add product"}
            </Button>
            {onCancel && (
              <button type="button" className="text-sm underline text-slate-500" onClick={onCancel}>
                Cancel
              </button>
            )}
          </>
        )}
      </div>
    </form>
  );
}
