import { CheckCircle2, FileDown, XCircle } from "lucide-react";
import { useState } from "react";
import { Button, Card, Field, Input, QuoteBadge, Textarea, fmtDate } from "../../components/ui";
import type { QuoteLine, QuoteStatus } from "../../types";

/** Shared by the logged-in customer portal and the public email link. */
export function QuoteView({
  title,
  status,
  lines,
  subtotal,
  tax,
  total,
  validUntil,
  money,
  onPdf,
  onDecide,
  askName,
  note,
}: {
  title: string;
  status: QuoteStatus;
  lines: QuoteLine[];
  subtotal: string;
  tax: string;
  total: string;
  validUntil: string | null;
  money: (v: string) => string;
  onPdf: () => void;
  onDecide?: (accept: boolean, name: string, note: string) => Promise<void>;
  askName?: boolean;
  note?: string;
}) {
  const [name, setName] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState<"yes" | "no" | null>(null);
  const open = status === "sent" || status === "viewed";

  const decide = async (accept: boolean) => {
    if (!onDecide) return;
    if (!accept && !confirm("Decline this quote?")) return;
    setBusy(accept ? "yes" : "no");
    try {
      await onDecide(accept, name.trim(), comment.trim());
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-5 py-4">
        <div>
          <h2 className="font-semibold">{title}</h2>
          <p className="text-xs text-gray-500">Valid until {fmtDate(validUntil)}</p>
        </div>
        <div className="flex items-center gap-2">
          <QuoteBadge status={status} />
          <Button variant="secondary" size="sm" onClick={onPdf}><FileDown className="h-4 w-4" /> PDF</Button>
        </div>
      </div>
      <table className="w-full text-sm">
        <tbody className="divide-y">
          {lines.map((l) => (
            <tr key={l.id}>
              <td className="px-5 py-3">{l.description}{Number(l.quantity) !== 1 && <span className="text-gray-500"> × {Number(l.quantity)}</span>}</td>
              <td className="tabular px-5 py-3 text-right">{money(l.line_total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="space-y-1 border-t bg-gray-50 px-5 py-3 text-sm">
        <div className="flex justify-between"><span className="text-gray-500">Subtotal</span><span className="tabular">{money(subtotal)}</span></div>
        <div className="flex justify-between"><span className="text-gray-500">Tax</span><span className="tabular">{money(tax)}</span></div>
        <div className="flex justify-between text-lg font-semibold"><span>Total</span><span className="tabular">{money(total)}</span></div>
      </div>
      {note && <div className="border-t bg-amber-50 px-5 py-3 text-sm text-amber-900">{note}</div>}
      {open && onDecide ? (
        <div className="space-y-3 border-t px-5 py-4">
          {askName && <Field label="Your name" hint="Recorded as the person who approved or declined."><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>}
          <Field label="Comment (optional)"><Textarea rows={2} value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
          <div className="flex flex-col gap-2 sm:flex-row-reverse">
            <Button size="lg" onClick={() => decide(true)} loading={busy === "yes"} disabled={askName && name.trim().length < 2} className="sm:flex-1">
              <CheckCircle2 className="h-5 w-5" /> Approve quote
            </Button>
            <Button size="lg" variant="secondary" onClick={() => decide(false)} loading={busy === "no"} disabled={askName && name.trim().length < 2}>
              <XCircle className="h-5 w-5" /> Decline
            </Button>
          </div>
        </div>
      ) : status === "accepted" ? (
        <div className="flex items-center gap-2 border-t bg-emerald-50 px-5 py-4 text-sm text-emerald-900"><CheckCircle2 className="h-5 w-5" /> Approved — thank you. We'll be in touch to schedule the work.</div>
      ) : status === "declined" ? (
        <div className="border-t px-5 py-4 text-sm text-gray-600">This quote was declined.</div>
      ) : status === "expired" ? (
        <div className="border-t px-5 py-4 text-sm text-gray-600">This quote has expired. Contact us for an updated quote.</div>
      ) : null}
    </Card>
  );
}
