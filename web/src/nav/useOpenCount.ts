import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import { api } from "../auth/csrf";

// useOpenCount reads the number of applications awaiting the harbormaster, for the nav
// badges. It reads again on each navigation, so the count follows the admin's own
// decisions. Off (0, no request) when `enabled` is false.
export function useOpenCount(enabled: boolean): number {
  const { pathname } = useLocation();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) {
      setCount(0);
      return;
    }
    let active = true;
    void api
      .GET("/admin/applications/open-count")
      .then(({ data }) => {
        if (active) setCount(data?.count ?? 0);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [enabled, pathname]);
  return count;
}
