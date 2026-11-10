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
import { useContextSlug } from "../tenant/context";
import { cachedViewer, rememberViewer } from "../tenant/townCache";

export type Me = Omit<components["schemas"]["Me"], "features"> & {
  features?: components["schemas"]["MeFeatures"];
};

export type Membership = components["schemas"]["Membership"];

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
};

const Ctx = createContext<AuthState | null>(null);

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be used within <AuthProvider>");
  return v;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // The viewer last read in this town (tenant/townCache.ts) draws the first frame after a change
  // of town; /auth/me is then read again.
  const slug = useContextSlug();
  const [me, setMe] = useState<Me | null>(() => cachedViewer(slug) ?? null);
  const [loading, setLoading] = useState(() => cachedViewer(slug) === undefined);
  useEffect(() => {
    if (!loading) rememberViewer(slug, me);
  }, [slug, me, loading]);
  // Closing onboarding must preserve Stripe authentication. Keep instances until
  // the app session in this town ends, so sign-out also clears components that already
  // unmounted.
  const connectInstances = useRef(new Set<StripeConnectInstance>());
  const identityId = useRef<string | null>(me?.id ?? null);
  const retainConnectInstance = useCallback((instance: StripeConnectInstance) => {
    connectInstances.current.add(instance);
  }, []);
  const clearConnectSessions = useCallback(() => {
    for (const instance of connectInstances.current) void instance.logout().catch(() => {});
    connectInstances.current.clear();
  }, []);

  // A change of town unmounts this provider (tenant/ContextShell.tsx). The embedded Stripe
  // sessions belong to the connected account of the old town, so end them.
  useEffect(() => () => clearConnectSessions(), [clearConnectSessions]);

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

  // A 401 from a request can mean that the server session is gone. Then forget the signed-in
  // state, so every guard redirects to /login at once (see csrf.ts, onUnauthorized). But a 401 can
  // also come from a page of a town where the person is signed in and has no membership (one
  // session for every town). So ask /auth/me first, and forget the state only when it also
  // answers 401. One check runs at a time.
  const signedIn = useRef(false);
  signedIn.current = me !== null;
  const checking = useRef(false);
  useEffect(
    () =>
      onUnauthorized(() => {
        if (!signedIn.current || checking.current) return;
        checking.current = true;
        void (async () => {
          try {
            const { response } = await api.GET("/auth/me");
            if (response.status !== 401) return;
          } catch {
            return; // The network failed: that does not prove that the session is gone.
          } finally {
            checking.current = false;
          }
          clearConnectSessions();
          identityId.current = null;
          resetCsrf();
          setMe(null);
        })();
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

  // register creates an account. It posts to the root: an account belongs to no town, and the
  // server makes no town record.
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
      }}
    >
      {children}
    </Ctx>
  );
}
