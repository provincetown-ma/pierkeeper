import { useEffect } from "react";
import { Loading } from "./Loading";

// LeaveFor makes a document load to `href`: a page outside the base path of this router.
// It shows "Loading…" until the browser leaves.
export function LeaveFor({ href }: { href: string }) {
  useEffect(() => {
    window.location.assign(href);
  }, [href]);
  return <Loading />;
}
