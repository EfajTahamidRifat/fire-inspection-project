import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api } from "./api";
import type { Branding } from "./types";

const fallback: Branding = {
  company_name: "Fire Inspections",
  primary_color: "#C8102E",
  secondary_color: "#1F2937",
  logo_url: null,
  phone: null,
  currency: "USD",
};

const BrandingContext = createContext<{ branding: Branding; reload: () => void }>({ branding: fallback, reload: () => {} });

export function BrandingProvider({ children }: { children: ReactNode }) {
  const [branding, setBranding] = useState<Branding>(() => {
    try {
      return { ...fallback, ...JSON.parse(localStorage.getItem("fis.branding") ?? "{}"), logo_url: null };
    } catch {
      return fallback;
    }
  });

  const reload = useCallback(() => {
    api<Branding>("/public/branding", { auth: false })
      .then((b) => {
        setBranding(b);
        try {
          localStorage.setItem("fis.branding", JSON.stringify({ ...b, logo_url: null })); // logo links expire
        } catch {
          /* ignore */
        }
      })
      .catch(() => {
        /* offline: keep the remembered branding */
      });
  }, []);

  useEffect(reload, [reload]);

  useEffect(() => {
    // Each client's colours, applied to every brand-coloured button and badge.
    document.documentElement.style.setProperty("--color-brand", branding.primary_color);
    document.documentElement.style.setProperty("--color-brand-dark", branding.secondary_color);
    document.title = branding.company_name;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", branding.primary_color);
  }, [branding]);

  return <BrandingContext.Provider value={{ branding, reload }}>{children}</BrandingContext.Provider>;
}

export const useBranding = () => useContext(BrandingContext);

export function useMoney() {
  const { branding } = useBranding();
  const fmt = new Intl.NumberFormat(undefined, { style: "currency", currency: branding.currency || "USD" });
  return (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? "—" : fmt.format(Number(v)));
}
