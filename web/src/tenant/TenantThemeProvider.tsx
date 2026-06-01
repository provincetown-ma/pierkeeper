import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { createApiClient, type Tenant } from "@harbor/core";

// Relative base path; the Vite dev proxy forwards /api to the backend, preserving
// the Host header so the server resolves the correct tenant.
const api = createApiClient("/api/v1");

const TenantCtx = createContext<Tenant | null>(null);

export function useTenant() {
  return useContext(TenantCtx);
}

export function TenantThemeProvider({ children }: { children: ReactNode }) {
  const [tenant, setTenant] = useState<Tenant | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api.GET("/tenant").then(({ data }) => {
      if (data) {
        setTenant(data);
        document.documentElement.style.setProperty(
          "--brand",
          data.theme.primaryColor,
        );
      }
      setLoaded(true);
    });
  }, []);

  if (!loaded) return null;
  return <TenantCtx.Provider value={tenant}>{children}</TenantCtx.Provider>;
}
