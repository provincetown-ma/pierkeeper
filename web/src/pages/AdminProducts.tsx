import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";

type Product = {
  id: string;
  name: string;
  description?: string;
  priceCents: number;
  glCode: string;
  active: boolean;
};

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export default function AdminProducts() {
  const brand = useBrand();
  const [products, setProducts] = useState<Product[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [glCode, setGlCode] = useState("");
  const [description, setDescription] = useState("");
  const [active, setActive] = useState(true);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/products");
    setProducts((data as Product[]) ?? []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  function reset() {
    setEditing(null);
    setName("");
    setPrice("");
    setGlCode("");
    setDescription("");
    setActive(true);
  }

  function startEdit(p: Product) {
    setEditing(p.id);
    setName(p.name);
    setPrice((p.priceCents / 100).toString());
    setGlCode(p.glCode);
    setDescription(p.description ?? "");
    setActive(p.active);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg("");
    const priceCents = Math.round(Number(price) * 100);
    if (!name.trim() || !glCode.trim() || Number.isNaN(priceCents) || priceCents < 0) {
      setMsg("Name, GL code, and a valid price are required.");
      return;
    }
    const body = { name: name.trim(), priceCents, glCode: glCode.trim(), description: description.trim(), active };
    const r = editing
      ? await api.PUT("/admin/products/{id}", { params: { path: { id: editing } }, body })
      : await api.POST("/admin/products", { body });
    if (r.response.status === 200 || r.response.status === 204) {
      setMsg(editing ? "Product updated." : "Product added.");
      reset();
      await load();
    } else {
      setMsg("Could not save the product.");
    }
  }

  async function del(id: string) {
    await api.DELETE("/admin/products/{id}", { params: { path: { id } } });
    if (editing === id) reset();
    await load();
  }

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-2xl mx-auto">
        <Link to="/" className="text-sm text-slate-400 hover:text-slate-600">← Back to map</Link>
        <h1 className="text-2xl font-bold mt-2 mb-1" style={{ color: brand }}>Product &amp; service catalog</h1>
        <p className="text-sm text-slate-500 mb-6">What your municipality charges for — mooring permits, racks, fees. Each carries a price and a GL accounting code.</p>

        {msg && <div className="rounded-lg bg-slate-100 text-slate-700 px-3 py-2 text-sm mb-4">{msg}</div>}

        <form onSubmit={submit} className="mb-8 rounded-xl border bg-white p-5 grid grid-cols-2 gap-4">
          <h2 className="col-span-2 font-semibold text-slate-700">{editing ? "Edit product" : "New product"}</h2>
          <label className="block col-span-2">
            <span className="block text-sm text-slate-600 mb-1">Name</span>
            <input required className="w-full rounded-lg border border-slate-300 px-3 py-2" value={name} onChange={(e) => setName(e.target.value)} placeholder="Seasonal mooring permit" />
          </label>
          <label className="block">
            <span className="block text-sm text-slate-600 mb-1">Price (USD)</span>
            <input required type="number" min="0" step="0.01" className="w-full rounded-lg border border-slate-300 px-3 py-2" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="350.00" />
          </label>
          <label className="block">
            <span className="block text-sm text-slate-600 mb-1">GL code</span>
            <input required className="w-full rounded-lg border border-slate-300 px-3 py-2" value={glCode} onChange={(e) => setGlCode(e.target.value)} placeholder="4100-MOORINGS" />
          </label>
          <label className="block col-span-2">
            <span className="block text-sm text-slate-600 mb-1">Description (optional)</span>
            <input className="w-full rounded-lg border border-slate-300 px-3 py-2" value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label className="col-span-2 flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Active (available to sell)
          </label>
          <div className="col-span-2 flex gap-2">
            <button className="rounded-lg px-4 py-2 text-white font-medium" style={{ background: brand }}>{editing ? "Save changes" : "Add product"}</button>
            {editing && <button type="button" onClick={reset} className="rounded-lg border px-4 py-2 text-slate-500">Cancel</button>}
          </div>
        </form>

        <ul className="divide-y rounded-xl border bg-white">
          {products.map((p) => (
            <li key={p.id} className="flex items-center justify-between px-4 py-3">
              <div>
                <div className="font-medium text-slate-800">
                  {p.name} <span className="text-slate-500">· {money(p.priceCents)}</span>
                  {!p.active && <span className="ml-2 rounded bg-slate-200 px-2 py-0.5 text-xs text-slate-500">inactive</span>}
                </div>
                <div className="text-xs text-slate-400">GL {p.glCode}{p.description ? ` · ${p.description}` : ""}</div>
              </div>
              <div className="flex gap-3 text-sm">
                <button onClick={() => startEdit(p)} className="hover:underline" style={{ color: brand }}>edit</button>
                <button onClick={() => void del(p.id)} className="text-red-600 hover:underline">delete</button>
              </div>
            </li>
          ))}
          {products.length === 0 && <li className="px-4 py-3 text-slate-400 text-sm">No products yet. Add one above.</li>}
        </ul>
      </div>
    </main>
  );
}
