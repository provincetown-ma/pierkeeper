import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";

type ActionItem = components["schemas"]["ActionItem"];

// ACTION_ITEMS_CHANGED is the event a page sends after it did something that clears an item
// (it marked a record read, a payment went through), so the bell updates at once.
export const ACTION_ITEMS_CHANGED = "harbor:action-items-changed";

export function actionItemsChanged() {
  window.dispatchEvent(new Event(ACTION_ITEMS_CHANGED));
}

// useActionItems reads one bell's items: "personal" (/me/action-items) or "admin"
// (/admin/action-items). It reads again on each navigation, when the window regains focus,
// and on ACTION_ITEMS_CHANGED. Off (empty, no request) when `enabled` is false.
export function useActionItems(area: "personal" | "admin", enabled: boolean) {
  const { pathname } = useLocation();
  const [items, setItems] = useState<ActionItem[]>([]);
  const [count, setCount] = useState(0);

  const load = useCallback(async () => {
    if (!enabled) {
      setItems([]);
      setCount(0);
      return;
    }
    try {
      const { data } = area === "admin" ? await api.GET("/admin/action-items") : await api.GET("/me/action-items");
      setItems(data?.items ?? []);
      setCount(data?.count ?? 0);
    } catch {
      /* the bell is best-effort: a failed read keeps the last list */
    }
  }, [area, enabled]);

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

  return { items, count };
}
