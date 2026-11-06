import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Tenant } from "@harbor/core";
import { clientFor } from "../auth/csrf";
import { useContextSlug } from "./context";
import { NoSuchMunicipality } from "./NoSuchMunicipality";

const TenantCtx = createContext<Tenant | null>(null);

export function useTenant() {
  return useContext(TenantCtx);
}

// TenantThemeProvider loads the town named by the first path segment. At the root there is
// no town and no request. An unknown slug (the server answers 404) shows one page: there is
// no such municipality. `slug` defaults to the page's town; the test harness passes null for
// the root context (renderWithProviders { apex: true }).
export function TenantThemeProvider({ children, slug: slugProp }: { children: ReactNode; slug?: string | null }) {
  const contextSlug = useContextSlug();
  const slug = slugProp === undefined ? contextSlug : slugProp;
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing">(slug ? "loading" : "ready");

  useEffect(() => {
    if (!slug) {
      document.documentElement.style.removeProperty("--brand"); // the root uses the default brand
      return;
    }
    // The client of this town (auth/csrf.ts): "/<slug>/api/v1".
    clientFor(slug).GET("/tenant").then(({ data, response }) => {
      if (data) {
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
