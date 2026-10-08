import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "../auth/csrf";
import { ACTION_ITEMS_CHANGED } from "./useActionItems";

export type MyBalance = { dueCents: number; openInvoiceCount: number; unbilledCents: number };

const ZERO: MyBalance = { dueCents: 0, openInvoiceCount: 0, unbilledCents: 0 };

// useMyBalance reads what the signed-in person owes here (GET /me/account) for the balance
// button in the resident bar. Like the bell, it reads again on each navigation, when the window
// regains focus, and after a payment (ACTION_ITEMS_CHANGED). Off (zero, no request) when
// `enabled` is false.
export function useMyBalance(enabled: boolean): MyBalance {
  const { pathname } = useLocation();
  const [balance, setBalance] = useState<MyBalance>(ZERO);

  const load = useCallback(async () => {
    if (!enabled) {
      setBalance(ZERO);
      return;
    }
    try {
      const { data } = await api.GET("/me/account");
      if (data) setBalance({ dueCents: data.dueCents, openInvoiceCount: data.openInvoiceCount, unbilledCents: data.unbilledCents });
    } catch {
      /* best-effort: a failed read keeps the last balance */
    }
  }, [enabled]);

  useEffect(() => {
    void load();
  }, [load, pathname]);

  useEffect(() => {
    const reload = () => void load();
    window.addEventListener(ACTION_ITEMS_CHANGED, reload);
    window.addEventListener("focus", reload);
    return () => {
      window.removeEventListener(ACTION_ITEMS_CHANGED, reload);
      window.removeEventListener("focus", reload);
    };
  }, [load]);

  return balance;
}
