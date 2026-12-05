import { Building2, MapPin, Pencil, Plus, Wrench } from "lucide-react";
import { useEffect, useState } from "react";
import { patch, post } from "../api";
import { useAuth } from "../auth";
import { Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, Textarea, cx, fmtDate, useToast } from "../components/ui";
import { useAction, useApi } from "../hooks";
import type { Asset, Customer, Site } from "../types";

const ASSET_TYPES = ["sprinkler system", "fire alarm panel", "extinguisher", "hose reel", "emergency lighting", "exit sign", "kitchen suppression", "fire door", "smoke detector", "hydrant", "other"];

export default function Customers() {
  const { can } = useAuth();
  const manage = can("customer.manage");
  const customers = useApi<Customer[]>("/customers");
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<Customer | "new" | null>(null);
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!selected && customers.data?.length) setSelected(customers.data[0].id);
  }, [customers.data, selected]);

  const list = (customers.data ?? []).filter((c) => c.name.toLowerCase().includes(q.toLowerCase()));
  const current = customers.data?.find((c) => c.id === selected) ?? null;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Customers & sites"
        subtitle="Building owners and managers, their sites, and the fire equipment at each site."
        actions={manage && <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> New customer</Button>}
      />
      <ErrorBox error={customers.error} />
      {customers.loading && !customers.data ? (
        <Spinner />
      ) : !customers.data?.length ? (
        <Empty title="No customers yet">Add your first customer to start scheduling inspections.</Empty>
      ) : (
        <div className="grid gap-5 md:grid-cols-[280px_1fr]">
          <Card className="h-fit overflow-hidden">
            <div className="border-b p-2"><Input placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <div className="max-h-[60vh] divide-y overflow-y-auto">
              {list.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelected(c.id)}
                  className={cx("block w-full px-4 py-3 text-left text-sm", c.id === selected ? "bg-brand/10" : "hover:bg-gray-50")}
                >
                  <div className="font-medium">{c.name}</div>
                  <div className="truncate text-xs text-gray-500">{c.email ?? "No email"}</div>
                </button>
              ))}
            </div>
          </Card>
          {current && <CustomerPanel customer={current} manage={manage} onEdit={() => setEditing(current)} />}
        </div>
      )}
      <CustomerForm
        value={editing}
        onClose={() => setEditing(null)}
        onSaved={(c) => {
          setEditing(null);
          customers.reload();
          setSelected(c.id);
        }}
      />
    </div>
  );
}

function CustomerPanel({ customer, manage, onEdit }: { customer: Customer; manage: boolean; onEdit: () => void }) {
  const sites = useApi<Site[]>(`/sites?customer_id=${customer.id}`);
  const [addingSite, setAddingSite] = useState(false);
  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="flex items-start justify-between gap-3">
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
          {manage && <Button variant="secondary" size="sm" onClick={onEdit}><Pencil className="h-4 w-4" /> Edit</Button>}
        </div>
      </Card>
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Sites</h3>
        {manage && <Button size="sm" variant="secondary" onClick={() => setAddingSite(true)}><Plus className="h-4 w-4" /> Add site</Button>}
      </div>
      {sites.loading && !sites.data ? <Spinner /> : sites.data?.length ? sites.data.map((s) => <SiteCard key={s.id} site={s} manage={manage} />) : <Empty title="No sites yet" />}
      <SiteForm open={addingSite} customerId={customer.id} onClose={() => setAddingSite(false)} onSaved={() => { setAddingSite(false); sites.reload(); }} />
    </div>
  );
}

function SiteCard({ site, manage }: { site: Site; manage: boolean }) {
  const [open, setOpen] = useState(false);
  const assets = useApi<Asset[]>(open ? `/sites/${site.id}/assets` : null);
  const [adding, setAdding] = useState(false);
  return (
    <Card>
      <button className="flex w-full items-start gap-3 p-4 text-left" onClick={() => setOpen((o) => !o)}>
        <MapPin className="mt-0.5 h-4 w-4 text-gray-400" />
        <div className="flex-1">
          <div className="font-medium">{site.name}</div>
          <div className="text-sm text-gray-500">{site.address}</div>
          {site.access_notes && <div className="mt-1 text-xs text-gray-500">Access: {site.access_notes}</div>}
        </div>
        <span className="text-xs text-gray-400">{open ? "Hide" : "Equipment"}</span>
      </button>
      {open && (
        <div className="border-t px-4 py-3">
          {assets.loading && !assets.data ? (
            <Spinner />
          ) : (
            <ul className="space-y-1.5 text-sm">
              {(assets.data ?? []).map((a) => (
                <li key={a.id} className="flex items-center gap-2">
                  <Wrench className="h-3.5 w-3.5 text-gray-400" />
                  <span className="capitalize">{a.type}</span>
                  <span className="text-gray-500">{[a.location, a.make_model].filter(Boolean).join(" · ")}</span>
                  <span className="ml-auto text-xs text-gray-400">Last inspected {fmtDate(a.last_inspected)}</span>
                </li>
              ))}
              {assets.data?.length === 0 && <li className="text-gray-500">No equipment recorded.</li>}
            </ul>
          )}
          {manage && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add equipment</Button>}
          <AssetForm open={adding} siteId={site.id} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); assets.reload(); }} />
        </div>
      )}
    </Card>
  );
}

function CustomerForm({ value, onClose, onSaved }: { value: Customer | "new" | null; onClose: () => void; onSaved: (c: Customer) => void }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const blank = { name: "", contact_name: "", email: "", phone: "", billing_address: "" };
  const [f, setF] = useState(blank);
  useEffect(() => {
    if (value && value !== "new")
      setF({ name: value.name, contact_name: value.contact_name ?? "", email: value.email ?? "", phone: value.phone ?? "", billing_address: value.billing_address ?? "" });
    else setF(blank);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null]));
  const save = () =>
    run("save", async () => {
      const c = value && value !== "new" ? await patch<Customer>(`/customers/${value.id}`, body) : await post<Customer>("/customers", body);
      toast("Customer saved");
      onSaved(c);
    });
  return (
    <Modal open={!!value} onClose={onClose} title={value === "new" ? "New customer" : "Edit customer"} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy === "save"} disabled={!f.name.trim()}>Save</Button></>}>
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

function SiteForm({ open, customerId, onClose, onSaved }: { open: boolean; customerId: string; onClose: () => void; onSaved: () => void }) {
  const { busy, error, run } = useAction();
  const [f, setF] = useState({ name: "", address: "", access_notes: "" });
  const save = () =>
    run("save", async () => {
      await post("/sites", { customer_id: customerId, name: f.name, address: f.address, access_notes: f.access_notes || null });
      setF({ name: "", address: "", access_notes: "" });
      onSaved();
    });
  return (
    <Modal open={open} onClose={onClose} title="Add site" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy === "save"} disabled={!f.name || !f.address}>Add site</Button></>}>
      <ErrorBox error={error} />
      <div className="space-y-3">
        <Field label="Site name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Harbour Tower" /></Field>
        <Field label="Address"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="Access notes" hint="Keys, codes, parking, who to ask for."><Textarea rows={2} value={f.access_notes} onChange={(e) => setF({ ...f, access_notes: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

function AssetForm({ open, siteId, onClose, onSaved }: { open: boolean; siteId: string; onClose: () => void; onSaved: () => void }) {
  const { busy, error, run } = useAction();
  const [f, setF] = useState({ type: ASSET_TYPES[0], location: "", make_model: "", serial: "" });
  const save = () =>
    run("save", async () => {
      await post(`/sites/${siteId}/assets`, { type: f.type, location: f.location || null, make_model: f.make_model || null, serial: f.serial || null });
      setF({ type: ASSET_TYPES[0], location: "", make_model: "", serial: "" });
      onSaved();
    });
  return (
    <Modal open={open} onClose={onClose} title="Add equipment" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy === "save"}>Add</Button></>}>
      <ErrorBox error={error} />
      <div className="space-y-3">
        <Field label="Type">
          <Select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
            {ASSET_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </Select>
        </Field>
        <Field label="Location"><Input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} placeholder="e.g. Ground floor plant room" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Make / model"><Input value={f.make_model} onChange={(e) => setF({ ...f, make_model: e.target.value })} /></Field>
          <Field label="Serial"><Input value={f.serial} onChange={(e) => setF({ ...f, serial: e.target.value })} /></Field>
        </div>
      </div>
    </Modal>
  );
}
