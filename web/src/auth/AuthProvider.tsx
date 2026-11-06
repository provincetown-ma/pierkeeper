import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import type { components } from "@harbor/core";
import type { StripeConnectInstance } from "@stripe/connect-js/pure";
import { api, apiFor, onUnauthorized, resetCsrf } from "./csrf";

export type Me = Omit<components["schemas"]["Me"], "features"> & {
  features?: components["schemas"]["MeFeatures"];
};

export type Membership = {
  tenantId: string;
  slug: string;
  name: string;
  role: string;
  host: string;
};

export type MembershipList = {
  identity: { displayName: string; email: string };
  municipalities: Membership[];
  isPlatformAdmin: boolean;
};

type AuthState = {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<{ ok: boolean; status: number }>;
  testLogin: (identityId: string, town?: string | null) => Promise<{ ok: boolean; status: number }>;
  register: (
    email: string,
    password: string,
    displayName?: string,
  ) => Promise<{ ok: boolean; status: number }>;
  logout: () => Promise<void>;
  retainConnectInstance: (instance: StripeConnectInstance) => void;
  requestReset: (email: string) => Promise<void>;
  setPassword: (token: string, password: string) => Promise<{ ok: boolean }>;
  verifyEmail: (token: string) => Promise<{ ok: boolean }>;
  // Unified-identity cross-municipality navigation (apex chooser):
  fetchMemberships: () => Promise<MembershipList | null>;
  handoff: (tenantId: string) => Promise<{ ok: boolean }>;
};

const Ctx = createContext<AuthState | null>(null);

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be used within <AuthProvider>");
  return v;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  // Closing onboarding must preserve Stripe authentication. Keep instances until
  // the app session ends so sign-out also clears components that already unmounted.
  const connectInstances = useRef(new Set<StripeConnectInstance>());
  const identityId = useRef<string | null>(null);
  const retainConnectInstance = useCallback((instance: StripeConnectInstance) => {
    connectInstances.current.add(instance);
  }, []);
  const clearConnectSessions = useCallback(() => {
    for (const instance of connectInstances.current) void instance.logout().catch(() => {});
    connectInstances.current.clear();
  }, []);

  const refresh = useCallback(async () => {
    const { data, response } = await api.GET("/auth/me");
    const next = response.status === 200 && data ? (data as Me) : null;
    if (identityId.current !== next?.id) clearConnectSessions();
    identityId.current = next?.id ?? null;
    setMe(next);
    setLoading(false);
  }, [clearConnectSessions]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // A 401 from any request means the server session is gone: forget the signed-in state so
  // every guard redirects to /login at once (see csrf.ts, onUnauthorized).
  const signedIn = useRef(false);
  signedIn.current = me !== null;
  useEffect(
    () =>
      onUnauthorized(() => {
        if (!signedIn.current) return;
        clearConnectSessions();
        identityId.current = null;
        resetCsrf();
        setMe(null);
      }),
    [clearConnectSessions],
  );

  const login: AuthState["login"] = async (email, password) => {
    const { response } = await api.POST("/auth/login", { body: { email, password } });
    if (response.status === 200) await refresh();
    return { ok: response.status === 200, status: response.status };
  };

  // testLogin selects a test account. On the root sign-in page `town` is the town named in
  // ?next=, so the server selects and audits the account against that town.
  const testLogin: AuthState["testLogin"] = async (identityId, town) => {
    const { response } = await apiFor(town ?? null).POST("/auth/test-login/select", { body: { identityId } });
    if (response.status === 200) await refresh();
    return { ok: response.status === 200, status: response.status };
  };

  const register: AuthState["register"] = async (email, password, displayName) => {
    const { response } = await api.POST("/auth/register", {
      body: { email, password, displayName },
    });
    if (response.status === 200) await refresh();
    return { ok: response.status === 200, status: response.status };
  };

  const logout = async () => {
    await api.POST("/auth/logout");
    clearConnectSessions();
    identityId.current = null;
    resetCsrf();
    setMe(null);
  };

  const requestReset = async (email: string) => {
    await api.POST("/auth/request-password-reset", { body: { email } });
  };

  const setPassword: AuthState["setPassword"] = async (token, password) => {
    const { response } = await api.POST("/auth/set-password", { body: { token, password } });
    return { ok: response.status === 204 };
  };

  const verifyEmail: AuthState["verifyEmail"] = async (token) => {
    const { response } = await api.POST("/auth/verify-email", { body: { token } });
    return { ok: response.status === 204 };
  };

  const fetchMemberships: AuthState["fetchMemberships"] = async () => {
    const { data, response } = await api.GET("/auth/memberships");
    return response.status === 200 && data ? (data as MembershipList) : null;
  };

  // handoff mints a one-time cross-host token then navigates the browser to the target host's
  // /auth/accept, which consumes it and mints a fresh host-scoped session (cookies are
  // host-scoped). The current port is preserved so it works on dev *.localhost:5173 hosts too.
  const handoff: AuthState["handoff"] = async (tenantId) => {
    const { data, response } = await api.POST("/auth/handoff", { body: { tenantId } });
    if (response.status !== 200 || !data) return { ok: false };
    const { host, token } = data as { host: string; token: string };
    const port = window.location.port ? `:${window.location.port}` : "";
    window.location.assign(
      `${window.location.protocol}//${host}${port}/api/v1/auth/accept?token=${encodeURIComponent(token)}`,
    );
    return { ok: true };
  };

  return (
    <Ctx
      value={{
        me,
        loading,
        refresh,
        login,
        testLogin,
        register,
        logout,
        retainConnectInstance,
        requestReset,
        setPassword,
        verifyEmail,
        fetchMemberships,
        handoff,
      }}
    >
      {children}
    </Ctx>
  );
}
