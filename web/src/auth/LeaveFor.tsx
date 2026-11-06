import { useEffect } from "react";
import { switchContext } from "../tenant/context";
import { Loading } from "./Loading";

// LeaveFor moves to `href`, a page outside the base path of this router (the root sign-in, or
// /towns from a town). It moves with switchContext and replaces the history entry, so Back does
// not return to a page that only redirects (plan 2026-11-06, decision D4). It shows "Loading…"
// for the one render before the move.
export function LeaveFor({ href }: { href: string }) {
  useEffect(() => {
    switchContext(href, { replace: true });
  }, [href]);
  return <Loading />;
}
