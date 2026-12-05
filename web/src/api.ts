// Small API client. The access token lives in memory only; the refresh token is an
// httpOnly cookie the browser sends to /api/v1/auth/refresh. On a 401 we refresh once
// and retry, so sessions survive the 15-minute access-token lifetime.

const BASE = "/api/v1";
let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onLoggedOut: (() => void) | null = null;

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function onSessionEnded(fn: () => void) {
  onLoggedOut = fn;
}

export type RefreshResult = "ok" | "unauthorized" | "offline";
let refreshingDetailed: Promise<RefreshResult> | null = null;

/** Like refreshSession, but tells "not logged in" apart from "can't reach the server". */
export function refreshSessionDetailed(): Promise<RefreshResult> {
  if (!refreshingDetailed) {
    refreshingDetailed = (async (): Promise<RefreshResult> => {
      try {
        const r = await fetch(`${BASE}/auth/refresh`, { method: "POST", credentials: "same-origin" });
        if (r.status === 401 || r.status === 403) return "unauthorized";
        if (!r.ok) return "offline";
        const body = await r.json();
        accessToken = body.access_token;
        return "ok";
      } catch {
        return "offline";
      } finally {
        setTimeout(() => (refreshingDetailed = null), 0);
      }
    })();
  }
  return refreshingDetailed;
}

export async function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    refreshing = refreshSessionDetailed().then((r) => r === "ok");
    refreshing.finally(() => setTimeout(() => (refreshing = null), 0));
  }
  return refreshing;
}

function errorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object" && "detail" in body) {
    const d = (body as { detail: unknown }).detail;
    if (typeof d === "string") return d;
    if (Array.isArray(d) && d.length) {
      const first = d[0] as { msg?: string; loc?: unknown[] };
      const field = first.loc?.slice(-1)[0];
      return `${field ? `${String(field)}: ` : ""}${first.msg ?? "Invalid input"}`;
    }
  }
  return status >= 500 ? "Something went wrong on the server. Please try again." : `Request failed (${status})`;
}

export async function api<T = unknown>(
  path: string,
  options: { method?: string; body?: unknown; form?: FormData; auth?: boolean } = {},
  retried = false,
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.auth !== false && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let body: BodyInit | undefined;
  if (options.form) body = options.form;
  else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }
  const res = await fetch(`${BASE}${path}`, {
    method: options.method ?? (body ? "POST" : "GET"),
    headers,
    body,
    credentials: "same-origin",
  });
  if (res.status === 401 && options.auth !== false && !retried && !path.startsWith("/auth/")) {
    const r = await refreshSessionDetailed();
    if (r === "ok") return api<T>(path, options, true);
    if (r === "unauthorized") onLoggedOut?.();
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, errorMessage(data, res.status));
  return data as T;
}

export const get = <T>(path: string) => api<T>(path);

/** GET a list plus the total match count (X-Total-Count header) for paging. */
export async function getPage<T>(path: string): Promise<{ items: T[]; total: number }> {
  const doFetch = () =>
    fetch(`${BASE}${path}`, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      credentials: "same-origin",
    });
  let res = await doFetch();
  if (res.status === 401) {
    const r = await refreshSessionDetailed();
    if (r === "ok") res = await doFetch();
    else if (r === "unauthorized") onLoggedOut?.();
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, errorMessage(data, res.status));
  return { items: data as T[], total: Number(res.headers.get("X-Total-Count") ?? (data as T[]).length) };
}
export const post = <T>(path: string, body?: unknown) => api<T>(path, { method: "POST", body: body ?? {} });
export const patch = <T>(path: string, body: unknown) => api<T>(path, { method: "PATCH", body });
export const del = <T>(path: string) => api<T>(path, { method: "DELETE" });
export const upload = <T>(path: string, form: FormData) => api<T>(path, { method: "POST", form });

/** Opens a signed file link (PDF) returned by the API in a new tab. */
export async function openSignedUrl(path: string) {
  const w = window.open("", "_blank");
  try {
    const { url } = await get<{ url: string }>(path);
    if (w) w.location.href = url;
    else window.location.href = url;
  } catch (e) {
    w?.close();
    throw e;
  }
}
