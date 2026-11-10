import { useMemo, useState } from "react";
import type { components } from "@harbor/core";
import { normalizePhone } from "../lib/phone";
import { personLabel, personSubline } from "./display";

type AdminUser = components["schemas"]["AdminUser"];

// The counter's customer picker, shared by Issue a permit and Sell (convention #15).
// CustomerSearch finds an existing customer by name, email or phone. Enter picks the only match.
// With `onNew`, it also offers "+ New customer" and starts one from a typed email or phone.
export function CustomerSearch({
  users,
  onPick,
  onNew,
  brand,
  autoFocus = true,
}: {
  users: AdminUser[];
  onPick: (u: AdminUser) => void;
  onNew?: (seed: { email?: string; phone?: string }) => void;
  brand: string;
  autoFocus?: boolean;
}) {
  const [search, setSearch] = useState("");
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    // Text made only of phone characters with 3 or more digits also matches a phone by its digits.
    const digits = q.replace(/\D/g, "");
    const byPhone = /^[\d\s().+-]+$/.test(q) && digits.length >= 3;
    return users
      .filter(
        (u) =>
          `${u.displayName ?? ""} ${u.email}`.toLowerCase().includes(q) ||
          (byPhone && (u.phone ?? "").replace(/\D/g, "").includes(digits)),
      )
      .slice(0, 6);
  }, [search, users]);
  const looksLikeEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(search.trim());
  const looksLikePhone = !looksLikeEmail && normalizePhone(search) !== null;
  const seed = looksLikeEmail ? { email: search.trim() } : looksLikePhone ? { phone: search.trim() } : {};

  function pick(u: AdminUser) {
    onPick(u);
    setSearch("");
  }
  function startNew() {
    onNew?.(seed);
    setSearch("");
  }

  return (
    <div className="relative">
      <input
        autoFocus={autoFocus}
        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
        placeholder="Search by name, email or phone"
        aria-label="Search customers"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          // Enter picks the only match, or starts a new customer from a typed email.
          if (e.key !== "Enter") return;
          e.preventDefault();
          if (matches.length === 1) pick(matches[0]);
          else if (matches.length === 0 && (looksLikeEmail || looksLikePhone) && onNew) startNew();
        }}
      />
      {(matches.length > 0 || (search.trim() && onNew)) && (
        <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border bg-white shadow-lg" role="listbox" aria-label="Customers">
          {matches.map((u) => (
            <li key={u.id}>
              <button
                type="button"
                role="option"
                aria-selected={false}
                className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                onClick={() => pick(u)}
              >
                <span className="font-medium text-slate-800">{personLabel(u)}</span>
                {personSubline(u) && <span className="ml-2 text-slate-500">{personSubline(u)}</span>}
              </button>
            </li>
          ))}
          {onNew && (
            <li>
              <button type="button" className="block w-full border-t px-3 py-2 text-left text-sm font-medium hover:bg-slate-50" style={{ color: brand }} onClick={startNew}>
                + New customer{looksLikeEmail || looksLikePhone ? `: ${search.trim()}` : ""}
              </button>
            </li>
          )}
        </ul>
      )}
      {search.trim() && matches.length === 0 && !onNew && <p className="mt-2 text-sm text-slate-500">No customer matches.</p>}
      {onNew && (
        <button type="button" className="mt-2 text-sm underline text-slate-500" onClick={startNew}>
          New customer
        </button>
      )}
    </div>
  );
}

// ChosenCustomer shows the customer who is chosen, with a Change link.
export function ChosenCustomer({ customer, onChange }: { customer: AdminUser; onChange: () => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border bg-slate-50 px-3 py-2">
      <div className="min-w-0 text-sm">
        <div className="font-medium text-slate-800">{personLabel(customer)}</div>
        <div className="text-slate-500">{personSubline(customer)}</div>
      </div>
      <button type="button" className="text-sm underline text-slate-500" onClick={onChange}>
        Change
      </button>
    </div>
  );
}
