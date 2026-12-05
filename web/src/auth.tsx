import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, onSessionEnded, refreshSession, setAccessToken } from "./api";
import type { User } from "./types";

interface AuthState {
  user: User | null;
  permissions: Set<string>;
  ready: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (perm: string) => boolean;
}

const AuthContext = createContext<AuthState | null>(null);

interface LoginResponse {
  access_token: string;
  user: User;
  permissions: string[];
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [permissions, setPermissions] = useState<Set<string>>(new Set());
  const [ready, setReady] = useState(false);

  const clear = useCallback(() => {
    setAccessToken(null);
    setUser(null);
    setPermissions(new Set());
  }, []);

  useEffect(() => {
    onSessionEnded(clear);
    (async () => {
      // Restore the session from the refresh cookie on page load.
      if (await refreshSession()) {
        try {
          const me = await api<{ user: User; permissions: string[] }>("/auth/me");
          setUser(me.user);
          setPermissions(new Set(me.permissions));
        } catch {
          clear();
        }
      }
      setReady(true);
    })();
  }, [clear]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<LoginResponse>("/auth/login", {
      method: "POST",
      body: { email, password, device: navigator.userAgent.slice(0, 200) },
      auth: false,
    });
    setAccessToken(r.access_token);
    setUser(r.user);
    setPermissions(new Set(r.permissions));
  }, []);

  const logout = useCallback(async () => {
    try {
      await api("/auth/logout", { method: "POST", auth: false });
    } finally {
      clear();
    }
  }, [clear]);

  const can = useCallback((perm: string) => permissions.has(perm), [permissions]);

  return (
    <AuthContext.Provider value={{ user, permissions, ready, login, logout, can }}>{children}</AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside AuthProvider");
  return ctx;
}

export function homeFor(user: User): string {
  if (user.role === "technician") return "/jobs";
  if (user.role === "customer") return "/portal";
  return "/dashboard";
}
