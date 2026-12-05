import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, onSessionEnded, refreshSessionDetailed, setAccessToken } from "./api";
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

// Who was last logged in on this device (name, role, permissions — no tokens).
// Lets a technician reopen the app with no signal and get back to their saved work;
// the server re-checks the session as soon as the phone is online again.
const CACHE_KEY = "fis.session";
type Cached = { user: User; permissions: string[] };
const readCache = (): Cached | null => {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null");
  } catch {
    return null;
  }
};
const writeCache = (c: Cached | null) => {
  try {
    if (c) localStorage.setItem(CACHE_KEY, JSON.stringify(c));
    else localStorage.removeItem(CACHE_KEY);
  } catch {
    /* storage unavailable: offline reopen just won't work */
  }
};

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
    writeCache(null);
  }, []);

  const apply = useCallback((u: User, perms: string[]) => {
    setUser(u);
    setPermissions(new Set(perms));
    writeCache({ user: u, permissions: perms });
  }, []);

  useEffect(() => {
    onSessionEnded(clear);
    (async () => {
      // Restore the session from the refresh cookie on page load.
      const r = await refreshSessionDetailed();
      if (r === "ok") {
        try {
          const me = await api<{ user: User; permissions: string[] }>("/auth/me");
          apply(me.user, me.permissions);
        } catch {
          const cached = readCache();
          if (cached && !navigator.onLine) apply(cached.user, cached.permissions);
          else clear();
        }
      } else if (r === "offline") {
        const cached = readCache();
        if (cached) apply(cached.user, cached.permissions);
      } else {
        clear();
      }
      setReady(true);
    })();
  }, [clear, apply]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api<LoginResponse>("/auth/login", {
      method: "POST",
      body: { email, password, device: navigator.userAgent.slice(0, 200) },
      auth: false,
    });
    setAccessToken(r.access_token);
    apply(r.user, r.permissions);
  }, [apply]);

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
