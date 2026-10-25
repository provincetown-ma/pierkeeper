import { money } from "../lib/format";

// ProductLike is what the list needs of a product: the counter's Product and the shop's
// ShopProduct both have it.
export type ProductLike = { id: string; name: string; unit: string; priceCents: number };

// ProductQuantityList is the ONE "how many of each" control: a tap on a product adds one,
// − / + step it, and the quantity can be typed (a box of 40 bags). The Sell page and the
// home page's basket both render it. `badIndex` is the line the server refused (0-based,
// over the products with a quantity).
export function ProductQuantityList({
  products,
  qty,
  onChange,
  onSet,
  badField,
}: {
  products: ProductLike[];
  qty: Record<string, number>;
  onChange: (id: string, by: number) => void;
  onSet: (id: string, text: string) => void;
  badField?: string | null;
}) {
  const lines = products.filter((p) => (qty[p.id] ?? 0) > 0);
  return (
    <ul className="grid gap-2 sm:grid-cols-2" aria-label="Products">
      {products.map((p) => {
        const n = qty[p.id] ?? 0;
        const bad = !!badField && badField === `lines[${lines.findIndex((l) => l.id === p.id)}].productId` && n > 0;
        return (
          <li key={p.id} className={`flex items-center justify-between gap-2 rounded-lg border p-2 ${bad ? "border-red-500" : n > 0 ? "border-slate-400" : "border-slate-200"} ${n > 0 ? "bg-slate-50" : ""}`}>
            <button type="button" className="min-w-0 flex-1 text-left text-sm" onClick={() => onChange(p.id, 1)} aria-label={`Add ${p.name}`}>
              <span className="block font-medium text-slate-800">{p.name}</span>
              <span className="block text-slate-500">
                {money(p.priceCents)} / {p.unit}
              </span>
            </button>
            <span className="flex items-center gap-1">
              <button type="button" className="h-8 w-8 rounded-sm border text-lg disabled:opacity-40" disabled={n === 0} onClick={() => onChange(p.id, -1)} aria-label={`One less ${p.name}`}>
                −
              </button>
              {/* The quantity can be typed (a box of 40 bags) as well as stepped. */}
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                className="h-8 w-12 rounded-sm border border-slate-300 text-center tabular-nums"
                value={n === 0 ? "" : String(n)}
                placeholder="0"
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => onSet(p.id, e.target.value)}
                aria-label={`${p.name} quantity`}
              />
              <button type="button" className="h-8 w-8 rounded-sm border text-lg" onClick={() => onChange(p.id, 1)} aria-label={`One more ${p.name}`}>
                +
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// clampQuantity applies the server's limits to a stepped quantity: 0 to 999.
export function clampQuantity(n: number): number {
  return Math.max(0, Math.min(999, n));
}

// typedQuantity reads a typed quantity: digits only, empty = 0, at most 999.
export function typedQuantity(text: string): number {
  const digits = text.replace(/\D/g, "");
  return Math.min(999, digits === "" ? 0 : Number(digits));
}
