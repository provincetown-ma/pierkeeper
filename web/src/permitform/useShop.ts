import { useCallback, useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { clampQuantity, typedQuantity } from "../sales/ProductQuantityList";

export type ShopProduct = components["schemas"]["ShopProduct"];
export type PurchaseRequest = components["schemas"]["PurchaseRequest"];
export type PurchaseSettlement = PurchaseRequest["settlement"];
export type ShopLine = ShopProduct & { quantity: number };

// shopLines lists the products with a quantity, in catalog order. Pure.
export function shopLines(products: ShopProduct[], qty: Record<string, number>): ShopLine[] {
  return products.filter((p) => (qty[p.id] ?? 0) > 0).map((p) => ({ ...p, quantity: qty[p.id] }));
}

// shopTotal is what the basket costs, in cents. Pure.
export function shopTotal(products: ShopProduct[], qty: Record<string, number>): number {
  return shopLines(products, qty).reduce((n, l) => n + l.priceCents * l.quantity, 0);
}

// purchaseBody is the request the basket sends: the lines, the settlement, a guest's email. Pure.
export function purchaseBody(products: ShopProduct[], qty: Record<string, number>, settlement: PurchaseSettlement, email: string | undefined): PurchaseRequest {
  const body: PurchaseRequest = { lines: shopLines(products, qty).map((l) => ({ productId: l.id, quantity: l.quantity })), settlement };
  const e = email?.trim();
  if (e) body.email = e;
  return body;
}

// shopGap names the first thing that stops the purchase, in words, or null. Pure.
export function shopGap(lines: ShopLine[], loggedIn: boolean, email: string): string | null {
  if (lines.length === 0) return "Choose at least one product.";
  if (!loggedIn && !email.trim()) return "Enter your email.";
  return null;
}

// useShop is the basket's state: the products sold online (read once), how many of each, and
// whether the basket is open (a product was picked). The apply form owns the rest: who buys,
// how it is settled, and the payment.
export function useShop() {
  const [products, setProducts] = useState<ShopProduct[] | null>(null);
  const [qty, setQty] = useState<Record<string, number>>({});
  const [open, setOpen] = useState(false);

  const reload = useCallback(async () => {
    const { data, response } = await api.GET("/shop/products");
    setProducts(response.ok && data ? data : []);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const list = products ?? [];
  const lines = shopLines(list, qty);
  const totalCents = shopTotal(list, qty);

  // pick opens the basket with one of the product (a tap on its chip).
  function pick(id: string) {
    setOpen(true);
    setQty((q) => ({ ...q, [id]: Math.max(1, q[id] ?? 0) }));
  }
  function change(id: string, by: number) {
    setQty((q) => ({ ...q, [id]: clampQuantity((q[id] ?? 0) + by) }));
  }
  function setQuantity(id: string, text: string) {
    setQty((q) => ({ ...q, [id]: typedQuantity(text) }));
  }
  function clear() {
    setOpen(false);
    setQty({});
  }

  return { products, qty, lines, totalCents, active: open, pick, change, setQuantity, clear, reload };
}

export type ShopState = ReturnType<typeof useShop>;
