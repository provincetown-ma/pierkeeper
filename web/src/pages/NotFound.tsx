import { Link, useLocation } from "react-router";
import { usePageTitle } from "../usePageTitle";
import { PageShell } from "../ui/PageShell";

// The page for an address that no route matches (the "*" route in App.tsx). It keeps the
// navigation of its area, so the person can go on from here. "/" is the home page of the
// area: the town's harbor in a town, the platform at the root.
export default function NotFound() {
  usePageTitle("Page not found");
  const { pathname } = useLocation();
  const inConsole = pathname === "/console" || pathname.startsWith("/console/");
  return (
    <PageShell title="Page not found">
      <p className="text-slate-500">
        We did not find a page at this address. The address can be wrong, or the page moved.
      </p>
      <p className="mt-4 flex flex-wrap gap-4 text-sm">
        {inConsole && <Link className="underline" to="/console">Go to the console</Link>}
        <Link className="underline" to="/">Go to the home page</Link>
      </p>
    </PageShell>
  );
}
