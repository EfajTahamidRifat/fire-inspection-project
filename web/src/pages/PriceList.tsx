import { Plus, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { patch, post, upload } from "../api";
import { useAuth } from "../auth";
import { useMoney } from "../branding";
import { Button, Card, Empty, ErrorBox, Field, Input, Modal, PageHeader, Spinner, useToast } from "../components/ui";
import { useAction, useApi } from "../hooks";
import type { PriceItem } from "../types";

export default function PriceList() {
  const { can } = useAuth();
  const manage = can("price.manage");
  const showCost = can("margin.view");
  const money = useMoney();
  const toast = useToast();
  const items = useApi<PriceItem[]>("/price-items?include_inactive=true");
  const { busy, error, run } = useAction();
  const [editing, setEditing] = useState<PriceItem | "new" | null>(null);
  const [q, setQ] = useState("");
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);

  const doImport = (file: File) =>
    run("import", async () => {
      const form = new FormData();
      form.append("file", file);
      const r = await upload<{ created: number; updated: number; errors: string[] }>("/price-items/import", form);
      toast(`Imported: ${r.created} new, ${r.updated} updated${r.errors.length ? `, ${r.errors.length} skipped` : ""}`);
      setImportErrors(r.errors);
      items.reload();
    });

  const rows = (items.data ?? []).filter((i) => `${i.code} ${i.name} ${i.category ?? ""}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Price list"
        subtitle="Every quote price comes from here. The AI only picks items from this list; it never sets a price."
        actions={
          manage && (
            <>
              <input ref={fileRef} type="file" accept=".csv,.xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])} />
              <Button variant="secondary" onClick={() => fileRef.current?.click()} loading={busy === "import"}>
                <Upload className="h-4 w-4" /> Import Excel / CSV
              </Button>
              <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add item</Button>
            </>
          )
        }
      />
      <ErrorBox error={error} />
      {importErrors.length > 0 && (
        <div className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
          <strong>Skipped rows:</strong>
          <ul className="mt-1 list-disc pl-5">{importErrors.slice(0, 10).map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}
      {manage && (
        <p className="mb-3 text-xs text-gray-500">
          Import columns: <code>code, name, unit_price</code> (required) and <code>category, unit, unit_cost, labour_hours</code> (optional). Existing codes are updated.
        </p>
      )}
      <Input placeholder="Search code, name or category…" value={q} onChange={(e) => setQ(e.target.value)} className="mb-3 max-w-sm" />
      {items.loading && !items.data ? (
        <Spinner />
      ) : !rows.length ? (
        <Empty title="No price items">Import your existing price list from Excel to get started.</Empty>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Item</th>
                <th className="hidden px-4 py-3 md:table-cell">Category</th>
                <th className="px-4 py-3 text-right">Price</th>
                {showCost && <th className="px-4 py-3 text-right">Cost</th>}
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((i) => (
                <tr key={i.id} className={i.active ? "" : "text-gray-400"}>
                  <td className="px-4 py-2.5 font-mono text-xs">{i.code}</td>
                  <td className="px-4 py-2.5">{i.name} <span className="text-xs text-gray-400">/ {i.unit}</span>{!i.active && " (inactive)"}</td>
                  <td className="hidden px-4 py-2.5 md:table-cell">{i.category}</td>
                  <td className="tabular px-4 py-2.5 text-right">{money(i.unit_price)}</td>
                  {showCost && <td className="tabular px-4 py-2.5 text-right text-gray-500">{money(i.unit_cost)}</td>}
                  <td className="px-4 py-2.5 text-right">{manage && <Button size="sm" variant="ghost" onClick={() => setEditing(i)}>Edit</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <ItemForm value={editing} showCost={showCost} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); items.reload(); }} />
    </div>
  );
}

function ItemForm({ value, showCost, onClose, onSaved }: { value: PriceItem | "new" | null; showCost: boolean; onClose: () => void; onSaved: () => void }) {
  const { busy, error, run } = useAction();
  const existing = value && value !== "new" ? value : null;
  const [f, setF] = useState<Record<string, string>>({});
  const v = (k: keyof PriceItem) => f[k] ?? (existing ? String(existing[k] ?? "") : k === "unit" ? "each" : "");
  const set = (k: string) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const [active, setActive] = useState<boolean | null>(null);
  const save = () =>
    run("save", async () => {
      const body = {
        code: v("code"),
        name: v("name"),
        category: v("category") || null,
        unit: v("unit") || "each",
        unit_price: v("unit_price"),
        ...(showCost ? { unit_cost: v("unit_cost") || null } : {}),
        labour_hours: v("labour_hours") || null,
        active: active ?? existing?.active ?? true,
      };
      if (existing) await patch(`/price-items/${existing.id}`, body);
      else await post("/price-items", body);
      setF({});
      setActive(null);
      onSaved();
    });
  return (
    <Modal
      open={!!value}
      onClose={() => { setF({}); setActive(null); onClose(); }}
      title={existing ? `Edit ${existing.code}` : "Add price item"}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy === "save"} disabled={!v("code") || !v("name") || !v("unit_price")}>Save</Button></>}
    >
      <ErrorBox error={error} />
      <div className="space-y-3">
        <div className="grid grid-cols-3 gap-3">
          <Field label="Code"><Input value={v("code")} onChange={set("code")} /></Field>
          <div className="col-span-2"><Field label="Name"><Input value={v("name")} onChange={set("name")} /></Field></div>
        </div>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Category"><Input value={v("category")} onChange={set("category")} /></Field>
          <Field label="Unit"><Input value={v("unit")} onChange={set("unit")} /></Field>
          <Field label="Labour hours"><Input type="number" step="0.25" value={v("labour_hours")} onChange={set("labour_hours")} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Price (to customer)"><Input type="number" step="0.01" min="0" value={v("unit_price")} onChange={set("unit_price")} /></Field>
          {showCost && <Field label="Cost (internal)"><Input type="number" step="0.01" min="0" value={v("unit_cost")} onChange={set("unit_cost")} /></Field>}
        </div>
        {existing && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={active ?? existing.active} onChange={(e) => setActive(e.target.checked)} /> Active (inactive items can't be added to new quotes)
          </label>
        )}
      </div>
    </Modal>
  );
}
