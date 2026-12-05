import { Building2, MapPin, Pencil, Plus, Search, Trash2, Wrench } from "lucide-react";
import { useEffect, useState } from "react";
import { del, patch, post } from "../api";
import { useAuth } from "../auth";
import { Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, cx, fmtDate, useToast } from "../components/ui";
import { useAction, useApi, useDebounced } from "../hooks";
import type { Asset, Customer, Site } from "../types";

const ASSET_TYPES = ["sprinkler system", "fire alarm panel", "extinguisher", "hose reel", "emergency lighting", "exit sign", "kitchen suppression", "fire door", "smoke detector", "hydrant", "other"];

export default function Customers() {
  const { can } = useAuth();
  const manage = can("customer.manage");
  const toast = useToast();
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const customers = useApi<Customer[]>(`/customers${q ? `?q=${encodeURIComponent(q)}` : ""}`);
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<Customer | "new" | null>(null);
  const { error, run } = useAction();

  useEffect(() => {
    if (customers.data?.length && !customers.data.some((c) => c.id === selected)) setSelected(customers.data[0].id);
  }, [customers.data, selected]);

  const current = customers.data?.find((c) => c.id === selected) ?? null;

  const remove = (c: Customer) =>
    confirm(`Archive ${c.name} and all their sites? Past reports and quotes are kept.`) &&
    run("del", async () => {
      await del(`/customers/${c.id}`);
      toast(`${c.name} archived`);
      setSelected(null);
      customers.reload();
    });

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Customers & sites"
        subtitle="Building owners and managers, their sites, and the fire equipment at each site."
        actions={manage && <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> New customer</Button>}
      />
      <ErrorBox error={error ?? customers.error} />
      {customers.loading && !customers.data ? (
        <Spinner />
      ) : !customers.data?.length && !q ? (
        <Empty title="No customers yet">Add your first customer to start scheduling inspections.</Empty>
      ) : (
        <div className="grid gap-5 md:grid-cols-[280px_1fr]">
          <Card className="h-fit overflow-hidden">
            <div className="relative border-b p-2">
              <Search className="pointer-events-none absolute top-4.5 left-5 h-4 w-4 text-gray-400" />
              <Input placeholder="Search customers" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
            </div>
            <div className="max-h-[60vh] divide-y overflow-y-auto">
              {customers.data?.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelected(c.id)}
                  className={cx("block w-full px-4 py-3 text-left text-sm", c.id === selected ? "bg-brand/10" : "hover:bg-gray-50")}
                >
                  <div className="font-medium">{c.name}</div>
                  <div className="truncate text-xs text-gray-500">{c.email ?? "No email"}</div>
                </button>
              ))}
              {customers.data?.length === 0 && <p className="px-4 py-6 text-center text-sm text-gray-500">No matches</p>}
            </div>
          </Card>
          {current && <CustomerPanel key={current.id} customer={current} manage={manage} onEdit={() => setEditing(current)} onDelete={() => remove(current)} />}
        </div>
      )}
      <CustomerForm
        value={editing}
        onClose={() => setEditing(null)}
        onSaved={async (c) => {
          setEditing(null);
          setSearch("");
          await customers.reload(); // select it only once the list includes it
          setSelected(c.id);
        }}
      />
    </div>
  );
}

function CustomerPanel({ customer, manage, onEdit, onDelete }: { customer: Customer; manage: boolean; onEdit: () => void; onDelete: () => void }) {
  const sites = useApi<Site[]>(`/sites?customer_id=${customer.id}`);
  const [siteForm, setSiteForm] = useState<Site | "new" | null>(null);
  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="rounded-lg bg-gray-100 p-2"><Building2 className="h-5 w-5 text-gray-600" /></div>
            <div>
              <h2 className="text-lg font-semibold">{customer.name}</h2>
              <div className="mt-1 space-y-0.5 text-sm text-gray-600">
                {customer.contact_name && <div>{customer.contact_name}</div>}
                <div>{customer.email ?? <span className="text-amber-700">No email: reports and quotes can't be sent</span>}</div>
                {customer.phone && <div>{customer.phone}</div>}
                {customer.billing_address && <div className="text-gray-500">{customer.billing_address}</div>}
              </div>
            </div>
          </div>
          {manage && (
            <div className="flex gap-1">
              <Button variant="secondary" size="sm" onClick={onEdit}><Pencil className="h-4 w-4" /> Edit</Button>
              <Button variant="ghost" size="sm" className="text-red-600" onClick={onDelete} aria-label="Archive customer"><Trash2 className="h-4 w-4" /></Button>
            </div>
          )}
        </div>
      </Card>
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Sites</h3>
        {manage && <Button size="sm" variant="secondary" onClick={() => setSiteForm("new")}><Plus className="h-4 w-4" /> Add site</Button>}
      </div>
      {sites.loading && !sites.data ? (
        <Spinner />
      ) : sites.data?.length ? (
        sites.data.map((s) => <SiteCard key={s.id} site={s} manage={manage} onEdit={() => setSiteForm(s)} onDeleted={sites.reload} />)
      ) : (
        <Empty title="No sites yet" />
      )}
      <SiteForm value={siteForm} customerId={customer.id} onClose={() => setSiteForm(null)} onSaved={() => { setSiteForm(null); sites.reload(); }} />
    </div>
  );
}

function SiteCard({ site, manage, onEdit, onDeleted }: { site: Site; manage: boolean; onEdit: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const assets = useApi<Asset[]>(open ? `/sites/${site.id}/assets` : null);
  const [assetForm, setAssetForm] = useState<Asset | "new" | null>(null);
  const { error, run } = useAction();
  return (
    <Card>
      <div className="flex items-start gap-3 p-4">
        <MapPin className="mt-0.5 h-4 w-4 text-gray-400" />
        <button className="flex-1 text-left" onClick={() => setOpen((o) => !o)}>
          <div className="font-medium">{site.name}</div>
          <div className="text-sm text-gray-500">{site.address}</div>
          {site.access_notes && <div className="mt-1 text-xs text-gray-500">Access: {site.access_notes}</div>}
          <span className="mt-1 inline-block text-xs text-brand">{open ? "Hide equipment" : "Show equipment"}</span>
        </button>
        {manage && (
          <div className="flex gap-1">
            <Button size="sm" variant="ghost" onClick={onEdit} aria-label={`Edit ${site.name}`}><Pencil className="h-4 w-4" /></Button>
            <Button
              size="sm"
              variant="ghost"
              className="text-red-600"
              aria-label={`Remove ${site.name}`}
              onClick={() =>
                confirm(`Remove ${site.name}? Past reports are kept.`) &&
                run("del", async () => {
                  await del(`/sites/${site.id}`);
                  toast("Site removed");
                  onDeleted();
                })
              }
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        )}
      </div>
      {error ? <div className="px-4"><ErrorBox error={error} /></div> : null}
      {open && (
        <div className="border-t px-4 py-3">
          {assets.loading && !assets.data ? (
            <Spinner />
          ) : (
            <ul className="divide-y text-sm">
              {(assets.data ?? []).map((a) => (
                <li key={a.id} className="flex items-center gap-2 py-1.5">
                  <Wrench className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                  <span className="capitalize">{a.type}</span>
                  <span className="truncate text-gray-500">{[a.location, a.make_model].filter(Boolean).join(" · ")}</span>
                  <span className="ml-auto hidden text-xs text-gray-400 sm:inline">Last inspected {fmtDate(a.last_inspected)}</span>
                  {manage && (
                    <>
                      <button className="rounded p-1 text-gray-400 hover:bg-gray-100" aria-label={`Edit ${a.type}`} onClick={() => setAssetForm(a)}><Pencil className="h-3.5 w-3.5" /></button>
                      <button
                        className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
                        aria-label={`Remove ${a.type}`}
                        onClick={() => confirm("Remove this equipment?") && run("adel", async () => { await del(`/sites/${site.id}/assets/${a.id}`); assets.reload(); })}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </li>
              ))}
              {assets.data?.length === 0 && <li className="py-1.5 text-gray-500">No equipment recorded.</li>}
            </ul>
          )}
          {manage && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAssetForm("new")}><Plus className="h-4 w-4" /> Add equipment</Button>}
          <AssetForm value={assetForm} siteId={site.id} onClose={() => setAssetForm(null)} onSaved={() => { setAssetForm(null); assets.reload(); }} />
        </div>
      )}
    </Card>
  );
}

function useFormState<T extends Record<string, string>>(blank: T, from: () => T, key: unknown) {
  const [f, setF] = useState<T>(blank);
  const [last, setLast] = useState<unknown>(undefined);
  if (key !== last) {
    setLast(key);
    setF(key ? from() : blank);
  }
  const set = (k: keyof T) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  return [f, set, setF] as const;
}

function CustomerForm({ value, onClose, onSaved }: { value: Customer | "new" | null; onClose: () => void; onSaved: (c: Customer) => void }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const existing = value && value !== "new" ? value : null;
  const [f, set] = useFormState(
    { name: "", contact_name: "", email: "", phone: "", billing_address: "" },
    () => ({
      name: existing?.name ?? "",
      contact_name: existing?.contact_name ?? "",
      email: existing?.email ?? "",
      phone: existing?.phone ?? "",
      billing_address: existing?.billing_address ?? "",
    }),
    value,
  );
  const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null]));
  const save = () =>
    run("save", async () => {
      const c = existing ? await patch<Customer>(`/customers/${existing.id}`, body) : await post<Customer>("/customers", body);
      toast("Customer saved");
      onSaved(c);
    });
  return (
    <Modal open={!!value} onClose={onClose} title={existing ? "Edit customer" : "New customer"} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy === "save"} disabled={!f.name.trim()}>Save</Button></>}>
      <ErrorBox error={error} />
      <div className="space-y-3">
        <Field label="Company name"><Input value={f.name} onChange={set("name")} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Contact person"><Input value={f.contact_name} onChange={set("contact_name")} /></Field>
          <Field label="Phone"><Input value={f.phone} onChange={set("phone")} /></Field>
        </div>
        <Field label="Email" hint="Reports and quotes are sent here."><Input type="email" value={f.email} onChange={set("email")} /></Field>
        <Field label="Billing address"><Textarea rows={2} value={f.billing_address} onChange={set("billing_address")} /></Field>
      </div>
    </Modal>
  );
}

function SiteForm({ value, customerId, onClose, onSaved }: { value: Site | "new" | null; customerId: string; onClose: () => void; onSaved: () => void }) {
  const { busy, error, run } = useAction();
  const existing = value && value !== "new" ? value : null;
  const [f, set] = useFormState(
    { name: "", address: "", access_notes: "" },
    () => ({ name: existing?.name ?? "", address: existing?.address ?? "", access_notes: existing?.access_notes ?? "" }),
    value,
  );
  const save = () =>
    run("save", async () => {
      const body = { name: f.name, address: f.address, access_notes: f.access_notes || null };
      if (existing) await patch(`/sites/${existing.id}`, body);
      else await post("/sites", { ...body, customer_id: customerId });
      onSaved();
    });
  return (
    <Modal open={!!value} onClose={onClose} title={existing ? "Edit site" : "Add site"} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy === "save"} disabled={!f.name || !f.address}>{existing ? "Save" : "Add site"}</Button></>}>
      <ErrorBox error={error} />
      <div className="space-y-3">
        <Field label="Site name"><Input value={f.name} onChange={set("name")} placeholder="e.g. Harbour Tower" /></Field>
        <Field label="Address"><Input value={f.address} onChange={set("address")} /></Field>
        <Field label="Access notes" hint="Keys, codes, parking, who to ask for."><Textarea rows={2} value={f.access_notes} onChange={set("access_notes")} /></Field>
      </div>
    </Modal>
  );
}

function AssetForm({ value, siteId, onClose, onSaved }: { value: Asset | "new" | null; siteId: string; onClose: () => void; onSaved: () => void }) {
  const { busy, error, run } = useAction();
  const existing = value && value !== "new" ? value : null;
  const [f, set] = useFormState(
    { type: ASSET_TYPES[0], location: "", make_model: "", serial: "" },
    () => ({ type: existing?.type ?? ASSET_TYPES[0], location: existing?.location ?? "", make_model: existing?.make_model ?? "", serial: existing?.serial ?? "" }),
    value,
  );
  const save = () =>
    run("save", async () => {
      const body = { type: f.type, location: f.location || null, make_model: f.make_model || null, serial: f.serial || null };
      if (existing) await patch(`/sites/${siteId}/assets/${existing.id}`, body);
      else await post(`/sites/${siteId}/assets`, body);
      onSaved();
    });
  return (
    <Modal open={!!value} onClose={onClose} title={existing ? "Edit equipment" : "Add equipment"} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy === "save"}>{existing ? "Save" : "Add"}</Button></>}>
      <ErrorBox error={error} />
      <div className="space-y-3">
        <Field label="Type">
          <Select value={f.type} onChange={set("type")}>
            {[...new Set([...ASSET_TYPES, f.type])].map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
        </Field>
        <Field label="Location"><Input value={f.location} onChange={set("location")} placeholder="e.g. Ground floor plant room" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Make / model"><Input value={f.make_model} onChange={set("make_model")} /></Field>
          <Field label="Serial"><Input value={f.serial} onChange={set("serial")} /></Field>
        </div>
      </div>
    </Modal>
  );
}
