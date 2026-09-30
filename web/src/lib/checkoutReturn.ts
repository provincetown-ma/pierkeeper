import { safeNext } from "../auth/safeNext";

// Stripe can take the payer away from the app (bank sign-in, 3D Secure) and send them back
// to /checkout/return. Before a payment is confirmed, the invoice page saves where the payer
// came from, so the return page can send them back there.
const KEY = "harbor.checkoutReturnTo";

export function saveCheckoutReturn(path: string): void {
  try {
    sessionStorage.setItem(KEY, path);
  } catch {
    // Storage can be blocked. The return page then falls back to the invoice.
  }
}

export function readCheckoutReturn(): string | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw && safeNext(raw) === raw ? raw : null;
  } catch {
    return null;
  }
}

export function clearCheckoutReturn(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to do.
  }
}

// fromState reads a safe return path from router location state ({ from: "/permits/…" }).
export function fromState(state: unknown): string | null {
  const from = (state as { from?: unknown } | null)?.from;
  return typeof from === "string" && safeNext(from) === from ? from : null;
}

// backLabel names the page a "from" path leads back to.
export function backLabel(path: string): string {
  if (path.startsWith("/permits/")) return "Back to your permit";
  if (path.startsWith("/applications")) return "Back to my permits & applications";
  return "Back";
}
