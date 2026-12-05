import { Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { post } from "../api";
import { useAuth } from "../auth";
import { Button, Card, Empty, ErrorBox, Field, InspectionBadge, Input, Modal, PageHeader, Select, Spinner, cx, fmtDate, useToast } from "../components/ui";
import { useAction, useApi } from "../hooks";
import type { Customer, Inspection, InspectionStatus, Site } from "../types";

export interface Staff {
  id: string;
  name: string;
  role: string;
}

const TABS: { key: string; label: string; statuses?: InspectionStatus[] }[] = [
  { key: "review", label: "To review", statuses: ["draft_ready", "in_review", "needs_attention"] },
  { key: "active", label: "Scheduled & on site", statuses: ["scheduled", "in_progress", "submitted", "processing"] },
  { key: "done", label: "Approved & sent", statuses: ["approved", "sent"] },
  { key: "all", label: "All" },
];

export default function Inspections() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? (params.get("status") === "draft_ready" ? "review" : "review");
  const list = useApi<Inspection[]>("/inspections");
  const sites = useApi<Site[]>("/sites");
  const customers = useApi<Customer[]>("/customers");
  const staff = useApi<Staff[]>("/users/staff");
  const [scheduling, setScheduling] = useState(false);

  const siteById = useMemo(() => new Map((sites.data ?? []).map((s) => [s.id, s])), [sites.data]);
  const custById = useMemo(() => new Map((customers.data ?? []).map((c) => [c.id, c])), [customers.data]);
  const staffById = useMemo(() => new Map((staff.data ?? []).map((s) => [s.id, s])), [staff.data]);
  const statuses = TABS.find((t) => t.key === tab)?.statuses;
  const rows = (list.data ?? []).filter((i) => !statuses || statuses.includes(i.status));

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Inspections"
        subtitle="Schedule visits, review AI drafts and send reports."
        actions={
          can("inspection.schedule") && (
            <Button onClick={() => setScheduling(true)}>
              <Plus className="h-4 w-4" /> Schedule inspection
            </Button>
          )
        }
      />
      <div className="mb-4 flex gap-1 overflow-x-auto rounded-lg bg-gray-100 p-1">
        {TABS.map((t) => {
          const count = t.statuses ? (list.data ?? []).filter((i) => t.statuses!.includes(i.status)).length : list.data?.length;
          return (
            <button
              key={t.key}
              onClick={() => setParams({ tab: t.key })}
              className={cx(
                "whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium",
                tab === t.key ? "bg-white shadow-sm" : "text-gray-600 hover:text-gray-900",
              )}
            >
              {t.label} {count !== undefined && <span className="ml-1 text-xs text-gray-500">{count}</span>}
            </button>
          );
        })}
      </div>
      <ErrorBox error={list.error} />
      {list.loading && !list.data ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty title="Nothing here yet">{tab === "review" ? "Submitted inspections appear here once the AI has drafted them." : ""}</Empty>
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-3">Site</th>
                <th className="hidden px-4 py-3 md:table-cell">Technician</th>
                <th className="hidden px-4 py-3 sm:table-cell">Date</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((i) => {
                const site = siteById.get(i.site_id);
                return (
                  <tr key={i.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <Link to={`/inspections/${i.id}`} className="font-medium text-gray-900 hover:text-brand">
                        {site?.name ?? "—"}
                      </Link>
                      <div className="text-xs text-gray-500">{site ? custById.get(site.customer_id)?.name : ""}</div>
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">{i.technician_id ? staffById.get(i.technician_id)?.name ?? "—" : <span className="text-gray-400">Unassigned</span>}</td>
                    <td className="hidden px-4 py-3 text-gray-600 sm:table-cell">{fmtDate(i.submitted_at ?? i.scheduled_for, true)}</td>
                    <td className="px-4 py-3">
                      <InspectionBadge status={i.status} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      <ScheduleModal
        open={scheduling}
        onClose={() => setScheduling(false)}
        sites={sites.data ?? []}
        customers={customers.data ?? []}
        staff={(staff.data ?? []).filter((s) => s.role === "technician" || s.role === "office" || s.role === "owner")}
        onDone={() => {
          setScheduling(false);
          list.reload();
          setParams({ tab: "active" });
        }}
      />
    </div>
  );
}

function ScheduleModal({
  open,
  onClose,
  sites,
  customers,
  staff,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  sites: Site[];
  customers: Customer[];
  staff: Staff[];
  onDone: () => void;
}) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const [form, setForm] = useState({ site_id: "", technician_id: "", scheduled_for: "", type: "routine" });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = () =>
    run("save", async () => {
      await post("/inspections", {
        site_id: form.site_id,
        technician_id: form.technician_id || null,
        type: form.type,
        scheduled_for: form.scheduled_for ? new Date(form.scheduled_for).toISOString() : null,
      });
      toast("Inspection scheduled");
      setForm({ site_id: "", technician_id: "", scheduled_for: "", type: "routine" });
      onDone();
    });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Schedule inspection"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={busy === "save"} disabled={!form.site_id}>Schedule</Button>
        </>
      }
    >
      <ErrorBox error={error} />
      <div className="space-y-4">
        <Field label="Site">
          <Select value={form.site_id} onChange={set("site_id")}>
            <option value="">Choose a site…</option>
            {customers.map((c) => (
              <optgroup key={c.id} label={c.name}>
                {sites.filter((s) => s.customer_id === c.id).map((s) => (
                  <option key={s.id} value={s.id}>{s.name} — {s.address}</option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        <Field label="Technician">
          <Select value={form.technician_id} onChange={set("technician_id")}>
            <option value="">Assign later</option>
            {staff.map((s) => (
              <option key={s.id} value={s.id}>{s.name}{s.role !== "technician" ? ` (${s.role})` : ""}</option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date & time">
            <Input type="datetime-local" value={form.scheduled_for} onChange={set("scheduled_for")} />
          </Field>
          <Field label="Type">
            <Select value={form.type} onChange={set("type")}>
              <option value="routine">Routine</option>
              <option value="annual">Annual</option>
              <option value="six-monthly">Six-monthly</option>
              <option value="follow-up">Follow-up</option>
              <option value="callout">Call-out</option>
            </Select>
          </Field>
        </div>
      </div>
    </Modal>
  );
}
