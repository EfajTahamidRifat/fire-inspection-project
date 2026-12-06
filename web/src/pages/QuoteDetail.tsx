import { ArrowLeft, Check, CopyPlus, FileDown, Plus, Send, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { del, openSignedUrl, post } from "../api";
import { useAuth } from "../auth";
import { useMoney } from "../branding";
import { Button, Card, ErrorBox, Field, Input, Modal, PageHeader, QuoteBadge, Select, Spinner, fmtDate, useToast } from "../components/ui";
import { useAction, useApi } from "../hooks";
import type { Customer, Inspection, PriceItem, Quote } from "../types";

export default function QuoteDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const { can } = useAuth();
  const toast = useToast();
  const money = useMoney();
  const q = useApi<Quote>(`/quotes/${id}`);
  const customers = useApi<Customer[]>("/customers");
  const insp = useApi<Inspection>(q.data ? `/inspections/${q.data.inspection_id}` : null);
  const { busy, error, run } = useAction();
  const [adding, setAdding] = useState(false);

  if (q.loading && !q.data) return <Spinner />;
  const quote = q.data;
  if (!quote) return <ErrorBox error={q.error ?? "Quote not found"} />;
  const customer = customers.data?.find((c) => c.id === quote.customer_id);
  const isDraft = quote.status === "draft";
  const reportApproved = insp.data && ["approved", "sent"].includes(insp.data.status);

  const act = (key: string, path: string, msg: string) =>
    run(key, async () => {
      const r = await post<Quote>(`/quotes/${id}/${path}`);
      toast(msg);
      if (r.id !== id) nav(`/quotes/${r.id}`);
      else q.setData(r);
    });

  return (
    <div className="mx-auto max-w-4xl">
      <Link to={`/inspections/${quote.inspection_id}`} className="mb-3 inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
        <ArrowLeft className="h-4 w-4" /> Back to inspection
      </Link>
      <PageHeader
        title={`Quote ${quote.number}${quote.version > 1 ? ` · v${quote.version}` : ""}`}
        subtitle={
          <span className="flex flex-wrap items-center gap-3">
            <QuoteBadge status={quote.status} />
            <span>{customer?.name}</span>
            <span>Valid until {fmtDate(quote.valid_until)}</span>
            {quote.sent_at && <span>Sent {fmtDate(quote.sent_at, true)}</span>}
          </span>
        }
        actions={
          <>
            <Button variant="secondary" onClick={() => run("pdf", () => openSignedUrl(`/quotes/${id}/pdf`))} loading={busy === "pdf"}>
              <FileDown className="h-4 w-4" /> PDF
            </Button>
            {isDraft && can("quote.approve") && (
              <Button onClick={() => act("approve", "approve", "Quote approved")} loading={busy === "approve"} disabled={!quote.lines.length}>
                <Check className="h-4 w-4" /> Approve
              </Button>
            )}
            {quote.status === "approved" && can("quote.send") && (
              <Button
                onClick={() => act("send", "send", `Quote emailed to ${customer?.email ?? "customer"}`)}
                loading={busy === "send"}
                disabled={!reportApproved}
                title={reportApproved ? "" : "Approve the inspection report first"}
              >
                <Send className="h-4 w-4" /> Send to customer
              </Button>
            )}
            {!isDraft && can("quote.edit") && !["accepted", "declined"].includes(quote.status) && (
              <Button variant="secondary" onClick={() => act("ver", "new-version", "New draft version created")} loading={busy === "ver"}>
                <CopyPlus className="h-4 w-4" /> Revise
              </Button>
            )}
          </>
        }
      />
      <ErrorBox error={error} />
      {quote.status === "approved" && !reportApproved && (
        <div className="mb-4 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">Approve the inspection report before sending this quote.</div>
      )}
      <Card className="overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-3">Description</th>
              <th className="px-4 py-3 text-right">Qty</th>
              <th className="hidden px-4 py-3 text-right sm:table-cell">Unit</th>
              <th className="px-4 py-3 text-right">Amount</th>
              {isDraft && can("quote.edit") && <th className="w-10" />}
            </tr>
          </thead>
          <tbody className="divide-y">
            {quote.lines.map((l) => (
              <tr key={l.id}>
                <td className="px-4 py-3">{l.description}</td>
                <td className="tabular px-4 py-3 text-right">{Number(l.quantity)}</td>
                <td className="tabular hidden px-4 py-3 text-right sm:table-cell">{money(l.unit_price, quote.currency)}</td>
                <td className="tabular px-4 py-3 text-right font-medium">{money(l.line_total, quote.currency)}</td>
                {isDraft && can("quote.edit") && (
                  <td className="pr-2 text-right">
                    <button
                      className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600"
                      aria-label="Remove line"
                      onClick={() => run("del", async () => q.setData(await del<Quote>(`/quotes/${id}/lines/${l.id}`)))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {quote.lines.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-gray-500">No lines yet.</td>
              </tr>
            )}
          </tbody>
        </table>
        <div className="flex flex-col items-end gap-1 border-t bg-gray-50 px-4 py-3 text-sm">
          <div className="flex w-56 justify-between"><span className="text-gray-500">Subtotal</span><span className="tabular">{money(quote.subtotal, quote.currency)}</span></div>
          <div className="flex w-56 justify-between"><span className="text-gray-500">Tax</span><span className="tabular">{money(quote.tax, quote.currency)}</span></div>
          <div className="flex w-56 justify-between text-base font-semibold"><span>Total</span><span className="tabular">{money(quote.total, quote.currency)}</span></div>
          {quote.cost_total && (
            <div className="flex w-56 justify-between text-xs text-emerald-700">
              <span>Margin</span>
              <span className="tabular">{money(Number(quote.subtotal) - Number(quote.cost_total), quote.currency)}</span>
            </div>
          )}
        </div>
      </Card>
      {isDraft && can("quote.edit") && (
        <Button variant="secondary" className="mt-3" onClick={() => setAdding(true)}>
          <Plus className="h-4 w-4" /> Add line
        </Button>
      )}
      <AddLine open={adding} onClose={() => setAdding(false)} quoteId={quote.id} onAdded={(r) => { q.setData(r); setAdding(false); }} />
    </div>
  );
}

function AddLine({ open, onClose, quoteId, onAdded }: { open: boolean; onClose: () => void; quoteId: string; onAdded: (q: Quote) => void }) {
  const prices = useApi<PriceItem[]>(open ? "/price-items" : null);
  const money = useMoney();
  const { busy, error, run } = useAction();
  const [mode, setMode] = useState<"list" | "custom">("list");
  const [itemId, setItemId] = useState("");
  const [qty, setQty] = useState("1");
  const [desc, setDesc] = useState("");
  const [price, setPrice] = useState("");

  const save = () =>
    run("add", async () =>
      onAdded(
        await post<Quote>(
          `/quotes/${quoteId}/lines`,
          mode === "list" ? { price_item_id: itemId, quantity: qty } : { description: desc, unit_price: price, quantity: qty },
        ),
      ),
    );

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add line"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={busy === "add"} disabled={mode === "list" ? !itemId : !desc || !price}>Add</Button>
        </>
      }
    >
      <ErrorBox error={error} />
      <div className="mb-4 flex gap-2 text-sm">
        <Button size="sm" variant={mode === "list" ? "primary" : "secondary"} onClick={() => setMode("list")}>From price list</Button>
        <Button size="sm" variant={mode === "custom" ? "primary" : "secondary"} onClick={() => setMode("custom")}>Custom line</Button>
      </div>
      <div className="space-y-4">
        {mode === "list" ? (
          <Field label="Item">
            <Select value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">Choose…</option>
              {(prices.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>{p.code} — {p.name} ({money(p.unit_price)})</option>
              ))}
            </Select>
          </Field>
        ) : (
          <>
            <Field label="Description"><Input value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="e.g. After-hours call-out" /></Field>
            <Field label="Unit price"><Input type="number" min="0" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
          </>
        )}
        <Field label="Quantity"><Input type="number" min="0.01" step="any" value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
