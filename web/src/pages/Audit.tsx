import { useState } from "react";
import { Button, Card, ErrorBox, Input, PageHeader, Spinner, fmtDate } from "../components/ui";
import { useApi } from "../hooks";
import type { AuditEntry } from "../types";

const LABELS: Record<string, string> = {
  "auth.login": "Logged in",
  "auth.locked": "Account locked after failed logins",
  "auth.refresh_reuse_detected": "Possible stolen session — all devices logged out",
  "inspection.scheduled": "Scheduled an inspection",
  "inspection.started": "Started an inspection",
  "inspection.submitted": "Submitted an inspection",
  "inspection.approved": "Approved a report",
  "inspection.sent": "Sent a report",
  "quote.approved": "Approved a quote",
  "quote.sent": "Sent a quote",
  "quote.viewed": "Customer viewed a quote",
  "quote.accepted": "Quote accepted",
  "quote.declined": "Quote declined",
  "price.updated": "Changed a price",
  "price.imported": "Imported the price list",
  "user.created": "Added a user",
  "user.updated": "Changed a user",
  "settings.updated": "Changed settings",
  "settings.logo_updated": "Changed the logo",
  "media.uploaded": "Uploaded a photo or voice note",
  "sync.pushed": "Synced work from a phone",
  "finding.created": "Added a finding",
  "finding.updated": "Edited a finding",
  "finding.deleted": "Removed a finding",
  "quote.rebuilt": "Updated a quote from findings",
  "quote.new_version": "Created a new quote version",
  "quote.expired": "Quote expired",
  "email.report_sent": "Report emailed to customer",
  "email.quote_sent": "Quote emailed to customer",
  "email.follow_up_sent": "Follow-up reminder emailed",
  "customer.created": "Added a customer",
  "site.created": "Added a site",
  "inspection.review_started": "Started reviewing a draft",
  "inspection.reopened": "Reopened a report",
  "inspection.reprocess": "Re-ran the AI",
  "auth.password_changed": "Changed password",
  "auth.reset_requested": "Asked for a password reset",
  "auth.password_reset": "Reset password from email link",
  "inspection.updated": "Rescheduled or reassigned a job",
  "inspection.cancelled": "Cancelled an inspection",
  "customer.updated": "Edited a customer",
  "customer.deleted": "Archived a customer",
  "site.updated": "Edited a site",
  "site.deleted": "Removed a site",
  "asset.created": "Added equipment",
  "asset.updated": "Edited equipment",
  "asset.deleted": "Removed equipment",
};

function describe(e: AuditEntry) {
  const details = e.after ? Object.entries(e.after).filter(([, v]) => v !== null && v !== "").map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`).join(" · ") : "";
  return details.length > 160 ? details.slice(0, 160) + "…" : details;
}

export default function Audit() {
  const [filter, setFilter] = useState("");
  const [before, setBefore] = useState<number | null>(null);
  const log = useApi<AuditEntry[]>(`/audit?limit=100${filter ? `&action=${encodeURIComponent(filter)}` : ""}${before ? `&before_id=${before}` : ""}`);
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Audit log" subtitle="Every login, change, approval and email. Entries can't be edited or deleted." />
      <div className="mb-3 flex gap-2">
        <Input placeholder="Filter by action, e.g. quote or price" value={filter} onChange={(e) => { setBefore(null); setFilter(e.target.value.trim()); }} className="max-w-xs" />
      </div>
      <ErrorBox error={log.error} />
      {log.loading && !log.data ? (
        <Spinner />
      ) : (
        <Card className="divide-y text-sm">
          {(log.data ?? []).map((e) => (
            <div key={e.id} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[170px_1fr]">
              <div className="text-xs text-gray-500">{fmtDate(e.at, true)}</div>
              <div>
                <span className="font-medium">{LABELS[e.action] ?? e.action}</span>
                <span className="ml-2 text-xs text-gray-500">{e.user_role ?? "customer link / system"}</span>
                {describe(e) && <div className="mt-0.5 break-words text-xs text-gray-500">{describe(e)}</div>}
              </div>
            </div>
          ))}
          {log.data?.length === 0 && <div className="px-4 py-6 text-center text-gray-500">No entries.</div>}
        </Card>
      )}
      {log.data && log.data.length === 100 && (
        <Button variant="secondary" className="mt-3" onClick={() => setBefore(log.data![log.data!.length - 1].id)}>Older entries</Button>
      )}
    </div>
  );
}
