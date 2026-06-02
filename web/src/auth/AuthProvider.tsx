import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import { api, resetCsrf } from "./csrf";

export type Me = {
  id: string;
  email: string;
  role: string; // admin | user | super_admin
  realm: string; // tenant | platform
  displayName?: string | null;
  emailVerified: boolean;
};

type AuthState = {
  me: Me | null;
  loading: boolean;
  refresh: () => Promise<void>;
  login: (email: string, password: string) => Promise<{ ok: boolean; status: number }>;
  register: (
    email: string,
    password: string,
    displayName?: string,
  ) => Promise<{ ok: boolean; status: number }>;
  logout: () => Promise<void>;
  requestReset: (email: string) => Promise<void>;
  setPassword: (token: string, password: string) => Promise<{ ok: boolean }>;
  verifyEmail: (token: string) => Promise<{ ok: boolean }>;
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

  const refresh = useCallback(async () => {
    const { data, response } = await api.GET("/auth/me");
    setMe(response.status === 200 && data ? (data as Me) : null);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const login: AuthState["login"] = async (email, password) => {
    const { response } = await api.POST("/auth/login", { body: { email, password } });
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

  return (
    <Ctx.Provider
      value={{ me, loading, refresh, login, register, logout, requestReset, setPassword, verifyEmail }}
    >
      {children}
    </Ctx.Provider>
  );
}
