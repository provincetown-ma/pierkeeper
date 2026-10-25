import { useEffect } from "react";
import { useTenant } from "./tenant/TenantThemeProvider";

// usePageTitle sets the browser tab / document title for a page, suffixed with the
// municipality name on a tenant host (else "HarborMaster"). Every page MUST call this
// (see AGENTS.md). The server separately brands link-preview <meta> per host.
export function usePageTitle(title: string) {
  const tenant = useTenant();
  useEffect(() => {
    const brand = tenant?.name ?? "HarborMaster";
    document.title = title ? `${title} · ${brand}` : brand;
  }, [title, tenant]);
}
