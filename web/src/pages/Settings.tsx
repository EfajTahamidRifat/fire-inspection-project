import { COMMON_CURRENCIES, CURRENCIES, currencyLabel } from "../currencies";
import { Upload } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { patch, upload } from "../api";
import { useBranding } from "../branding";
import { Button, Card, ErrorBox, Field, Input, PageHeader, Select, Spinner, Textarea, useToast } from "../components/ui";
import { useAction, useApi } from "../hooks";
import type { CompanySettings } from "../types";

function Section({ title, desc, children }: { title: string; desc: string; children: ReactNode }) {
  return (
    <Card className="grid gap-4 p-5 md:grid-cols-[220px_1fr]">
      <div>
        <h2 className="font-semibold">{title}</h2>
        <p className="mt-1 text-sm text-gray-500">{desc}</p>
      </div>
      <div className="space-y-3">{children}</div>
    </Card>
  );
}

function Toggle({ checked, onChange, label, help }: { checked: boolean; onChange: (v: boolean) => void; label: string; help: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--color-brand)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="block text-sm font-medium">{label}</span>
        <span className="block text-xs text-gray-500">{help}</span>
      </span>
    </label>
  );
}

export default function SettingsPage() {
  const toast = useToast();
  const { branding, reload: reloadBranding } = useBranding();
  const s = useApi<CompanySettings>("/settings");
  const { busy, error, run } = useAction();
  const [f, setF] = useState<CompanySettings | null>(null);
  const logoRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (s.data && !f) setF(s.data);
  }, [s.data, f]);

  if (!f) return <Spinner />;
  const set = <K extends keyof CompanySettings>(k: K, v: CompanySettings[K]) => setF((x) => (x ? { ...x, [k]: v } : x));
  const dirty = JSON.stringify(f) !== JSON.stringify(s.data);

  const save = () =>
    run("save", async () => {
      const { logo_key: _ignored, ...body } = f;
      void _ignored;
      const r = await patch<CompanySettings>("/settings", {
        ...body,
        sender_email: body.sender_email || null,
        tax_rate: String(Number(body.tax_rate) || 0),
      });
      s.setData(r);
      setF(r);
      reloadBranding();
      toast("Settings saved");
    });

  const uploadLogo = (file: File) =>
    run("logo", async () => {
      const form = new FormData();
      form.append("file", file);
      const r = await upload<CompanySettings>("/settings/logo", form);
      // keep any unsaved edits in the form; only the logo changed on the server
      s.setData((prev) => (prev ? { ...prev, logo_key: r.logo_key } : r));
      setF((prev) => (prev ? { ...prev, logo_key: r.logo_key } : r));
      reloadBranding();
      toast("Logo updated");
    });

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-20">
      <PageHeader title="Settings" subtitle="Your company's branding and how the system behaves." />
      <ErrorBox error={error} />

      <Section title="Branding" desc="Shown in the app, on every report and quote PDF, and in emails to customers.">
        <div className="flex items-center gap-4">
          <div className="flex h-16 w-40 items-center justify-center rounded-lg border bg-gray-50">
            {branding.logo_url ? <img src={branding.logo_url} alt="Logo" className="max-h-14 max-w-36 object-contain" /> : <span className="text-xs text-gray-400">No logo</span>}
          </div>
          <input ref={logoRef} type="file" accept="image/png,image/jpeg,image/svg+xml,image/webp" className="hidden" onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])} />
          <Button variant="secondary" size="sm" onClick={() => logoRef.current?.click()} loading={busy === "logo"}><Upload className="h-4 w-4" /> Upload logo</Button>
        </div>
        <Field label="Company name"><Input value={f.company_name} onChange={(e) => set("company_name", e.target.value)} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Main colour">
            <div className="flex gap-2"><input type="color" value={f.primary_color} onChange={(e) => set("primary_color", e.target.value.toUpperCase())} className="h-10 w-12 rounded border" /><Input value={f.primary_color} onChange={(e) => set("primary_color", e.target.value)} /></div>
          </Field>
          <Field label="Dark colour">
            <div className="flex gap-2"><input type="color" value={f.secondary_color} onChange={(e) => set("secondary_color", e.target.value.toUpperCase())} className="h-10 w-12 rounded border" /><Input value={f.secondary_color} onChange={(e) => set("secondary_color", e.target.value)} /></div>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Phone"><Input value={f.phone ?? ""} onChange={(e) => set("phone", e.target.value)} /></Field>
          <Field label="Licence number"><Input value={f.licence_number ?? ""} onChange={(e) => set("licence_number", e.target.value)} /></Field>
        </div>
        <Field label="Address"><Textarea rows={2} value={f.address ?? ""} onChange={(e) => set("address", e.target.value)} /></Field>
      </Section>

      <Section title="Quotes" desc="Defaults for every repair quote.">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="col-span-2">
          <Field label="Currency" hint="For new quotes and the price list. Quotes already made keep their currency.">
            <Select value={f.currency} onChange={(e) => set("currency", e.target.value)}>
              <optgroup label="Common">
                {COMMON_CURRENCIES.map((c) => <option key={c} value={c}>{currencyLabel(c)}</option>)}
              </optgroup>
              <optgroup label="All currencies">
                {CURRENCIES.filter((c) => !COMMON_CURRENCIES.includes(c)).map((c) => <option key={c} value={c}>{currencyLabel(c)}</option>)}
              </optgroup>
            </Select>
          </Field>
          </div>
          <Field label="Tax rate (%)"><Input type="number" step="0.01" min="0" max="100" value={Math.round(Number(f.tax_rate) * 10000) / 100} onChange={(e) => set("tax_rate", String(Number(e.target.value) / 100))} /></Field>
          <Field label="Valid for (days)"><Input type="number" min="1" max="365" value={f.quote_valid_days} onChange={(e) => set("quote_valid_days", Number(e.target.value))} /></Field>
        </div>
        <Field label="Reply-to email" hint="Customer replies to report and quote emails go here."><Input type="email" value={f.sender_email ?? ""} onChange={(e) => set("sender_email", e.target.value)} /></Field>
        <Field label="Terms printed on quotes"><Textarea rows={4} value={f.quote_terms ?? ""} onChange={(e) => set("quote_terms", e.target.value)} /></Field>
      </Section>

      <Section title="AI" desc="How the AI writes report text. It never sets prices.">
        <Field label="Writing tone" hint='e.g. "clear, professional, plain English" or "formal, Australian English"'><Input value={f.ai_tone} onChange={(e) => set("ai_tone", e.target.value)} /></Field>
      </Section>

      <Section title="Access" desc="Fine-tune what some roles can see.">
        <Toggle checked={f.technicians_see_prices} onChange={(v) => set("technicians_see_prices", v)} label="Technicians can see prices" help="Lets technicians view the price list on their phones." />
        <Toggle checked={f.office_sees_margins} onChange={(v) => set("office_sees_margins", v)} label="Office can see costs and margins" help="Shows internal costs and margins to office managers." />
        <Toggle checked={f.platform_admin_allowed} onChange={(v) => set("platform_admin_allowed", v)} label="Allow support access" help="Lets your software provider log in to help fix problems. Every action they take is in the audit log." />
      </Section>

      {dirty && (
        <div className="fixed inset-x-0 bottom-16 z-40 flex justify-center px-4 md:bottom-6 md:left-60">
          <Card className="flex items-center gap-3 px-4 py-3 shadow-lg">
            <span className="text-sm">You have unsaved changes</span>
            <Button variant="secondary" size="sm" onClick={() => setF(s.data)}>Discard</Button>
            <Button size="sm" onClick={save} loading={busy === "save"}>Save changes</Button>
          </Card>
        </div>
      )}
    </div>
  );
}
