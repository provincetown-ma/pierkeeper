import { money } from "../lib/format";
import { ProductQuantityList } from "../sales/ProductQuantityList";
import type { ShopState } from "./useShop";

// The shop's parts of the apply form. ProductsRow sits under the permit chips in "What and
// where"; Basket replaces the permit's fields once a product is picked; PurchaseDone is the
// confirmation of an account purchase (a paid one shows the pay panel's result).

export function ProductsRow({ shop, loggedIn, brand, onPick }: { shop: ShopState; loggedIn: boolean; brand: string; onPick: (id: string) => void }) {
  const products = shop.products ?? [];
  if (products.length === 0) return null;
  return (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Products</p>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Products">
        {products.map((p) => {
          const membersOnly = p.buyers === "members" && !loggedIn;
          const chosen = shop.active && (shop.qty[p.id] ?? 0) > 0;
          const label = `${p.name} · ${money(p.priceCents)} / ${p.unit}${membersOnly ? " · Sign in to buy" : ""}`;
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={chosen}
              aria-label={label}
              disabled={membersOnly}
              onClick={() => onPick(p.id)}
              className={`rounded-lg border px-3 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50 ${chosen ? "text-white" : "text-slate-700 hover:bg-slate-50"}`}
              style={chosen ? { background: brand, borderColor: brand } : undefined}
            >
              {p.name}
              <span className={`ml-1.5 text-xs ${chosen ? "text-white/80" : "text-slate-400"}`}>
                · {money(p.priceCents)} / {p.unit}
                {membersOnly && " · Sign in to buy"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Basket({ shop, loggedIn, errorField, errorMessage }: { shop: ShopState; loggedIn: boolean; errorField?: string | null; errorMessage?: string | null }) {
  // A visitor sees only what they may buy; a member sees everything online.
  const products = (shop.products ?? []).filter((p) => loggedIn || p.buyers === "anyone");
  return (
    <div className="space-y-2">
      <span className="block text-sm text-slate-600">How many</span>
      <ProductQuantityList products={products} qty={shop.qty} onChange={shop.change} onSet={shop.setQuantity} badField={errorField} />
      {errorField?.startsWith("lines") && errorMessage && (
        <p role="alert" className="text-xs text-red-600">
          {errorMessage}
        </p>
      )}
      <p className="text-right text-sm text-slate-700">
        Total <span className="text-lg font-semibold text-slate-900" aria-label="Total">{money(shop.totalCents)}</span>
      </p>
    </div>
  );
}

export function PurchaseDone({ totalCents, onAgain }: { totalCents: number; onAgain: () => void }) {
  return (
    <div role="status" aria-label="Purchase recorded" className="space-y-2 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
      <p className="font-medium">Added to your account — {money(totalCents)}.</p>
      <p>Show this to the harbormaster's staff. The office bills your account later.</p>
      <button type="button" className="underline" onClick={onAgain}>
        Buy something else
      </button>
    </div>
  );
}
