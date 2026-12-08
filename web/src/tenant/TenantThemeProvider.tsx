import { createContext, useContext, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import type { Tenant } from "@harbor/core";
import { clientFor } from "../auth/csrf";
import { hasShell, syncCanonicalSlug, useContextSlug } from "./context";
import { NoSuchMunicipality } from "./NoSuchMunicipality";
import { cachedTenant, rememberTenant } from "./townCache";

const TenantCtx = createContext<Tenant | null>(null);

export function useTenant() {
  return useContext(TenantCtx);
}

// TenantThemeProvider loads the town named by the first path segment. At the root there is
// no town and no request. An unknown slug (the server answers 404) shows one page: there is
// no such municipality. `slug` defaults to the page's town; the test harness passes null for
// the root context (renderWithProviders { apex: true }).
// A town read before in this page session (tenant/townCache.ts) draws at once, with no empty
// frame, and is then read again.
export function TenantThemeProvider({ children, slug: slugProp }: { children: ReactNode; slug?: string | null }) {
  const contextSlug = useContextSlug();
  const slug = slugProp === undefined ? contextSlug : slugProp;
  const [tenant, setTenant] = useState<Tenant | null>(() => cachedTenant(slug));
  const [state, setState] = useState<"loading" | "ready" | "missing">(slug && !cachedTenant(slug) ? "loading" : "ready");

  // The brand of a town known already, before the first paint.
  useLayoutEffect(() => {
    const known = cachedTenant(slug);
    if (known) document.documentElement.style.setProperty("--brand", known.theme.primaryColor);
  }, [slug]);

  useEffect(() => {
    if (!slug) {
      document.documentElement.style.removeProperty("--brand"); // the root uses the default brand
      return;
    }
    // The client of this town (auth/csrf.ts): "/<slug>/api/v1".
    clientFor(slug).GET("/tenant").then(({ data, response }) => {
      if (data) {
        rememberTenant(data.slug, data);
        if (data.slug && data.slug !== slug && syncCanonicalSlug(slug, data.slug) && hasShell()) {
          return;
        }
        setTenant(data);
        document.documentElement.style.setProperty("--brand", data.theme.primaryColor);
        setState("ready");
      } else {
        setState(response.status === 404 ? "missing" : "ready");
      }
    // A network failure renders the page with no town, never a blank page.
    }).catch(() => setState("ready"));
  }, [slug]);

  if (state === "loading") return null;
  if (state === "missing") return <NoSuchMunicipality slug={slug ?? ""} />;
  return <TenantCtx value={tenant}>{children}</TenantCtx>;
}
