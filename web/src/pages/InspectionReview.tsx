import { AlertTriangle, ArrowLeft, CalendarClock, Check, FileDown, Mic, Plus, RefreshCw, Send, Sparkles, Trash2, Unlock, XCircle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { del, get, openSignedUrl, patch, post } from "../api";
import { useAuth } from "../auth";
import { useMoney } from "../branding";
import {
  Button,
  Card,
  ErrorBox,
  Field,
  InspectionBadge,
  Input,
  PageHeader,
  QuoteBadge,
  Select,
  SeverityBadge,
  Spinner,
  Textarea,
  cx,
  fmtDate,
  useToast,
} from "../components/ui";
import { useAction, useApi } from "../hooks";
import type { Customer, Finding, InspectionDetail, Media, PriceItem, Quote, Site } from "../types";
import { ScheduleModal, type Staff } from "./Inspections";

const EDITABLE = new Set(["draft_ready", "in_review", "needs_attention", "submitted"]);

export default function InspectionReview() {
  const { id } = useParams();
  const { can } = useAuth();
  const toast = useToast();
  const money = useMoney();
  const insp = useApi<InspectionDetail>(`/inspections/${id}`);
  const media = useApi<Media[]>(`/media/inspection/${id}`);
  const prices = useApi<PriceItem[]>(can("price.view") ? "/price-items" : null);
  const quotes = useApi<Quote[]>(`/quotes?inspection_id=${id}`);
  const sites = useApi<Site[]>("/sites");
  const customers = useApi<Customer[]>("/customers");
  const staff = useApi<Staff[]>("/users/staff");
  const { busy, error, run } = useAction();
  const [summary, setSummary] = useState("");
  const [rescheduling, setRescheduling] = useState(false);

  const d = insp.data;
  useEffect(() => setSummary(d?.summary ?? ""), [d?.summary]);

  // Poll while the AI is working.
  useEffect(() => {
    if (d?.status !== "processing" && d?.status !== "submitted") return;
    const t = setInterval(() => {
      insp.reload();
      quotes.reload();
    }, 3000);
    return () => clearInterval(t);
  }, [d?.status, insp.reload, quotes.reload]);

  const site = sites.data?.find((s) => s.id === d?.site_id);
  const customer = customers.data?.find((c) => c.id === site?.customer_id);
  const tech = staff.data?.find((s) => s.id === d?.technician_id);
  const myQuotes = (quotes.data ?? []).filter((q) => q.inspection_id === id).sort((a, b) => b.version - a.version);
  const draftQuote = myQuotes.find((q) => q.status === "draft");
  const flagged = d?.findings.filter((f) => f.needs_review).length ?? 0;
  const editable = !!d && EDITABLE.has(d.status) && can("inspection.review");

  if (insp.loading && !d) return <Spinner />;
  if (!d) return <ErrorBox error={insp.error ?? "Inspection not found"} />;

  const action = (key: string, path: string, msg: string) =>
    run(key, async () => {
      await post(`/inspections/${id}/${path}`);
      toast(msg);
      await Promise.all([insp.reload(), quotes.reload()]);
    });

  return (
    <div className="mx-auto max-w-5xl">
      <Link to="/inspections" className="mb-3 inline-flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800">
        <ArrowLeft className="h-4 w-4" /> Inspections
      </Link>
      <PageHeader
        title={site?.name ?? "Inspection"}
        subtitle={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <InspectionBadge status={d.status} />
            <span>{customer?.name}</span>
            <span>Technician: {tech?.name ?? "—"}</span>
            {d.submitted_at ? <span>Submitted {fmtDate(d.submitted_at, true)}</span> : <span>Scheduled {fmtDate(d.scheduled_for, true)}</span>}
          </span>
        }
        actions={
          <>
            {(d.status === "scheduled" || d.status === "in_progress") && can("inspection.schedule") && (
              <>
                <Button variant="secondary" onClick={() => setRescheduling(true)}>
                  <CalendarClock className="h-4 w-4" /> Reschedule / reassign
                </Button>
                <Button
                  variant="ghost"
                  className="text-red-600"
                  loading={busy === "cancel"}
                  onClick={() => confirm("Cancel this inspection? The technician will be emailed.") && action("cancel", "cancel", "Inspection cancelled")}
                >
                  <XCircle className="h-4 w-4" /> Cancel job
                </Button>
              </>
            )}
            {!["scheduled", "in_progress", "cancelled"].includes(d.status) && (
            <Button variant="secondary" onClick={() => run("pdf", () => openSignedUrl(`/inspections/${id}/report-pdf`))} loading={busy === "pdf"}>
              <FileDown className="h-4 w-4" /> {d.status === "approved" || d.status === "sent" ? "Report PDF" : "Preview PDF"}
            </Button>
            )}
            {(d.status === "draft_ready" || d.status === "needs_attention") && can("inspection.review") && (
              <Button onClick={() => action("review", "review", "Review started")} loading={busy === "review"}>Start review</Button>
            )}
            {d.status === "in_review" && can("inspection.approve") && (
              <Button onClick={() => action("approve", "approve", "Report approved")} loading={busy === "approve"} disabled={flagged > 0}>
                <Check className="h-4 w-4" /> Approve report
              </Button>
            )}
            {d.status === "approved" && can("inspection.send") && (
              <>
                <Button variant="secondary" onClick={() => action("reopen", "reopen", "Reopened for editing")} loading={busy === "reopen"}>
                  <Unlock className="h-4 w-4" /> Reopen
                </Button>
                <Button onClick={() => action("send", "send", `Report emailed to ${customer?.email ?? "customer"}`)} loading={busy === "send"}>
                  <Send className="h-4 w-4" /> Send report
                </Button>
              </>
            )}
          </>
        }
      />
      <ErrorBox error={error} />
      <ScheduleModal
        open={rescheduling}
        existing={d}
        onClose={() => setRescheduling(false)}
        sites={sites.data ?? []}
        customers={customers.data ?? []}
        staff={staff.data ?? []}
        onDone={() => {
          setRescheduling(false);
          insp.reload();
        }}
      />
      {d.status === "cancelled" && (
        <Card className="mb-4 p-4 text-sm text-gray-600">This inspection was cancelled.</Card>
      )}
      {(d.status === "scheduled" || d.status === "in_progress") && (
        <Card className="mb-4 p-4 text-sm text-gray-600">
          {d.status === "scheduled" ? "Waiting for the technician to start this job." : "The technician is on site. Findings appear here when they submit."}
        </Card>
      )}

      {d.status === "processing" || d.status === "submitted" ? (
        <Card className="mb-4 flex items-center gap-3 p-4 text-sm">
          <Sparkles className="h-5 w-5 animate-pulse text-brand" />
          The AI is drafting this report from the technician's photos and notes. This page updates by itself.
        </Card>
      ) : null}
      {d.status === "needs_attention" && (
        <Card className="mb-4 border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <strong>The AI step failed.</strong> Nothing was lost. You can retry, or review and complete it by hand.
              {d.error && <div className="mt-1 font-mono text-xs opacity-80">{d.error}</div>}
              <Button size="sm" variant="secondary" className="mt-2" onClick={() => action("ai", "reprocess", "Retrying AI")} loading={busy === "ai"}>
                <RefreshCw className="h-4 w-4" /> Retry AI
              </Button>
            </div>
          </div>
        </Card>
      )}
      {flagged > 0 && d.status !== "processing" && (
        <div className="mb-4 flex items-center gap-2 rounded-lg bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4" />
          {flagged} finding{flagged > 1 ? "s need" : " needs"} a human check (low AI confidence, critical, or no price match). Approval unlocks once they're reviewed.
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <div className="space-y-5">
          <Card className="p-4">
            <h2 className="mb-2 font-semibold">Summary</h2>
            {editable ? (
              <>
                <Textarea rows={4} value={summary} onChange={(e) => setSummary(e.target.value)} />
                <div className="mt-2 flex justify-end">
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={summary === (d.summary ?? "")}
                    loading={busy === "summary"}
                    onClick={() => run("summary", async () => { await patch(`/inspections/${id}`, { summary }); toast("Summary saved"); insp.reload(); })}
                  >
                    Save summary
                  </Button>
                </div>
              </>
            ) : (
              <p className="whitespace-pre-line text-sm text-gray-700">{d.summary || "—"}</p>
            )}
            {d.technician_notes && (
              <p className="mt-3 rounded-lg bg-gray-50 p-3 text-xs text-gray-600"><strong>Technician's general notes:</strong> {d.technician_notes}</p>
            )}
          </Card>

          <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold">Findings ({d.findings.length})</h2>
            {editable && (
              <Button size="sm" variant="secondary" loading={busy === "add"} onClick={() => run("add", async () => { await post(`/inspections/${id}/findings`, { severity: "minor", description: "", quantity: "1" }); insp.reload(); })}>
                <Plus className="h-4 w-4" /> Add finding
              </Button>
            )}
          </div>
          {d.findings.length === 0 && <Card className="p-6 text-center text-sm text-gray-500">No findings recorded.</Card>}
          {d.findings.map((f) => (
            <FindingCard
              key={f.id}
              finding={f}
              inspectionId={d.id}
              media={(media.data ?? []).filter((m) => m.finding_id === f.id)}
              prices={prices.data ?? []}
              editable={editable}
              onChanged={() => insp.reload()}
            />
          ))}
          {(media.data ?? []).some((m) => !m.finding_id) && (
            <Card className="p-4">
              <h3 className="mb-2 text-sm font-semibold">Other photos & notes</h3>
              <MediaStrip media={(media.data ?? []).filter((m) => !m.finding_id)} />
            </Card>
          )}
        </div>

        <aside className="space-y-4">
          <Card className="p-4">
            <h2 className="mb-3 font-semibold">Quote</h2>
            {myQuotes.length === 0 ? (
              <p className="text-sm text-gray-500">No quote yet. It's built from priced findings after the AI runs.</p>
            ) : (
              <div className="space-y-2">
                {myQuotes.map((q) => (
                  <Link key={q.id} to={`/quotes/${q.id}`} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm hover:bg-gray-50">
                    <span>
                      {q.number} <span className="text-gray-400">v{q.version}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="tabular font-medium">{money(q.total, q.currency)}</span>
                      <QuoteBadge status={q.status} />
                    </span>
                  </Link>
                ))}
              </div>
            )}
            {can("quote.edit") && (draftQuote || myQuotes.length === 0) && d.status !== "processing" && (
              <Button
                size="sm"
                variant="secondary"
                className="mt-3 w-full"
                loading={busy === "rebuild"}
                onClick={() => run("rebuild", async () => { await post(`/inspections/${id}/build-quote`); toast("Quote updated from findings"); quotes.reload(); })}
              >
                <RefreshCw className="h-4 w-4" /> Update quote from findings
              </Button>
            )}
          </Card>
          {editable && (
            <Card className="p-4 text-sm">
              <h2 className="mb-2 font-semibold">AI</h2>
              <p className="mb-3 text-gray-500">Re-run the AI after adding notes or photos. Your manual edits to findings may be overwritten.</p>
              <Button size="sm" variant="secondary" className="w-full" onClick={() => action("ai", "reprocess", "AI re-running")} loading={busy === "ai"}>
                <Sparkles className="h-4 w-4" /> Re-run AI
              </Button>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}

function FindingCard({
  finding,
  inspectionId,
  media,
  prices,
  editable,
  onChanged,
}: {
  finding: Finding;
  inspectionId: string;
  media: Media[];
  prices: PriceItem[];
  editable: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const money = useMoney();
  const { busy, error, run } = useAction();
  const [f, setF] = useState(finding);
  useEffect(() => setF(finding), [finding]);
  const dirty = JSON.stringify(f) !== JSON.stringify(finding);
  const item = prices.find((p) => p.id === f.price_item_id);
  const set = <K extends keyof Finding>(k: K, v: Finding[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = (markReviewed: boolean) =>
    run("save", async () => {
      await patch(`/inspections/${inspectionId}/findings/${f.id}`, {
        location_text: f.location_text,
        category: f.category,
        description: f.description,
        severity: f.severity,
        recommended_action: f.recommended_action,
        price_item_id: f.price_item_id,
        quantity: f.quantity,
        needs_review: markReviewed ? false : f.needs_review,
      });
      toast(markReviewed ? "Finding checked" : "Saved");
      onChanged();
    });

  return (
    <Card className={cx("p-4", finding.needs_review && "ring-2 ring-amber-300")}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SeverityBadge severity={f.severity} />
        <span className="font-medium capitalize">{f.category || "Finding"}</span>
        {f.location_text && <span className="text-sm text-gray-500">· {f.location_text}</span>}
        <span className="ml-auto flex items-center gap-2 text-xs text-gray-500">
          {finding.source === "ai" && (
            <span className="inline-flex items-center gap-1 rounded bg-brand/10 px-1.5 py-0.5 text-brand">
              <Sparkles className="h-3 w-3" /> AI {finding.ai_confidence !== null && `${Math.round(finding.ai_confidence * 100)}%`}
            </span>
          )}
          {finding.needs_review && <span className="rounded bg-amber-100 px-1.5 py-0.5 text-amber-800">Needs check</span>}
        </span>
      </div>
      <ErrorBox error={error} />
      {media.length > 0 && <MediaStrip media={media} />}
      {finding.technician_notes && (
        <p className="mb-3 rounded-lg bg-gray-50 p-2.5 text-xs text-gray-600"><strong>Technician:</strong> {finding.technician_notes}</p>
      )}
      {editable ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Location"><Input value={f.location_text ?? ""} onChange={(e) => set("location_text", e.target.value)} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Category"><Input value={f.category ?? ""} onChange={(e) => set("category", e.target.value)} /></Field>
            <Field label="Severity">
              <Select value={f.severity ?? ""} onChange={(e) => set("severity", (e.target.value || null) as Finding["severity"])}>
                <option value="">—</option>
                <option value="critical">Critical</option>
                <option value="major">Major</option>
                <option value="minor">Minor</option>
              </Select>
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Description"><Textarea value={f.description ?? ""} onChange={(e) => set("description", e.target.value)} /></Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Recommended action"><Textarea rows={2} value={f.recommended_action ?? ""} onChange={(e) => set("recommended_action", e.target.value)} /></Field>
          </div>
          <Field label="Price list item" hint={item ? `${money(item.unit_price)} per ${item.unit}` : "No price yet — pick one so it goes on the quote"}>
            <Select value={f.price_item_id ?? ""} onChange={(e) => set("price_item_id", e.target.value || null)}>
              <option value="">No charge / not quoted</option>
              {prices.map((p) => (
                <option key={p.id} value={p.id}>{p.code} — {p.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Quantity"><Input type="number" min="0.01" step="any" value={f.quantity} onChange={(e) => set("quantity", e.target.value)} /></Field>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
            <Button
              size="sm"
              variant="ghost"
              className="text-red-600"
              loading={busy === "del"}
              onClick={() => confirm("Remove this finding?") && run("del", async () => { await del(`/inspections/${inspectionId}/findings/${f.id}`); onChanged(); })}
            >
              <Trash2 className="h-4 w-4" /> Remove
            </Button>
            <div className="ml-auto flex gap-2">
              {dirty && <Button size="sm" variant="secondary" loading={busy === "save"} onClick={() => save(false)}>Save</Button>}
              {(finding.needs_review || dirty) && (
                <Button size="sm" loading={busy === "save"} onClick={() => save(true)}>
                  <Check className="h-4 w-4" /> {dirty ? "Save & mark checked" : "Mark checked"}
                </Button>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-1 text-sm">
          <p>{f.description}</p>
          {f.recommended_action && <p className="text-gray-600"><strong>Action:</strong> {f.recommended_action}</p>}
          {item && <p className="text-gray-600">{item.name} × {f.quantity}</p>}
        </div>
      )}
    </Card>
  );
}

function MediaStrip({ media }: { media: Media[] }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const photos = useMemo(() => media.filter((m) => m.kind === "photo" && m.uploaded), [media]);
  useEffect(() => {
    let alive = true;
    Promise.all(photos.map((m) => get<{ url: string }>(`/media/${m.id}/url`).then((r) => [m.id, r.url] as const).catch(() => null))).then(
      (pairs) => alive && setUrls(Object.fromEntries(pairs.filter(Boolean) as [string, string][])),
    );
    return () => {
      alive = false;
    };
  }, [photos]);
  const audio = media.filter((m) => m.kind === "audio");
  return (
    <div className="mb-3 space-y-2">
      {photos.length > 0 && (
        <div className="flex gap-2 overflow-x-auto">
          {photos.map((m) =>
            urls[m.id] ? (
              <a key={m.id} href={urls[m.id]} target="_blank" rel="noreferrer">
                <img src={urls[m.id]} alt="Inspection photo" className="h-28 w-36 shrink-0 rounded-lg object-cover" />
              </a>
            ) : (
              <div key={m.id} className="h-28 w-36 shrink-0 animate-pulse rounded-lg bg-gray-100" />
            ),
          )}
        </div>
      )}
      {audio.map((m) => (
        <p key={m.id} className="flex items-start gap-2 rounded-lg bg-gray-50 p-2.5 text-xs text-gray-600">
          <Mic className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {m.transcript ?? (m.uploaded ? "Transcribing…" : "Uploading…")}
        </p>
      ))}
    </div>
  );
}
