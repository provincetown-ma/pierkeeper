import { useCallback, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "../auth/csrf";
import { ACTION_ITEMS_CHANGED } from "./useActionItems";

// useInboxCount reads the number of unread conversations for the Messages menu item:
// "personal" (/me/inbox/count) or "admin" (/admin/inbox/count). Like the bell, it reads again on
// each navigation, when the window regains focus, and on ACTION_ITEMS_CHANGED (a page marked a
// thread read). Off (0, no request) when `enabled` is false.
export function useInboxCount(area: "personal" | "admin", enabled: boolean): number {
  const { pathname } = useLocation();
  const [count, setCount] = useState(0);

  const load = useCallback(async () => {
    if (!enabled) {
      setCount(0);
      return;
    }
    try {
      const { data } = area === "admin" ? await api.GET("/admin/inbox/count") : await api.GET("/me/inbox/count");
      // A capped count (over 1000) reads as more than the cap, so the badge shows "999+".
      if (data) setCount(data.capped ? data.unread + 1 : data.unread);
    } catch {
      /* best-effort: a failed read keeps the last count */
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

  return count;
}
