import { CalendarDays, ChevronLeft, ChevronRight, List, Plus, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { patch, post } from "../api";
import { useAuth } from "../auth";
import {
  Button,
  Card,
  Empty,
  ErrorBox,
  Field,
  InspectionBadge,
  Input,
  Modal,
  PageHeader,
  Pager,
  Select,
  Spinner,
  cx,
  fmtDate,
  useToast,
} from "../components/ui";
import { useAction, useApi, useDebounced, usePaged } from "../hooks";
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
  { key: "cancelled", label: "Cancelled", statuses: ["cancelled"] },
  { key: "all", label: "All" },
];

/** Local datetime-input value <-> ISO helpers */
export const toLocalInput = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

export default function Inspections() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "review";
  const view = params.get("view") ?? "list";
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const sites = useApi<Site[]>("/sites");
  const customers = useApi<Customer[]>("/customers");
  const staff = useApi<Staff[]>("/users/staff");
  const [scheduling, setScheduling] = useState<{ date?: string } | null>(null);
  const [calendarKey, setCalendarKey] = useState(0);

  const statuses = TABS.find((t) => t.key === tab)?.statuses;
  const path = `/inspections?${new URLSearchParams({ ...(statuses ? { status: statuses.join(",") } : {}), ...(q ? { q } : {}) })}`;
  const list = usePaged<Inspection>(view === "list" ? path : null, 25);

  const siteById = useMemo(() => new Map((sites.data ?? []).map((s) => [s.id, s])), [sites.data]);
  const custById = useMemo(() => new Map((customers.data ?? []).map((c) => [c.id, c])), [customers.data]);
  const staffById = useMemo(() => new Map((staff.data ?? []).map((s) => [s.id, s])), [staff.data]);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    next.set(k, v);
    setParams(next);
  };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Inspections"
        subtitle="Schedule visits, review AI drafts and send reports."
        actions={
          <>
            <div className="flex rounded-lg border bg-white p-0.5">
              <button aria-label="List view" onClick={() => set("view", "list")} className={cx("rounded-md px-2.5 py-1.5", view === "list" ? "bg-gray-100" : "text-gray-500")}>
                <List className="h-4 w-4" />
              </button>
              <button aria-label="Calendar view" onClick={() => set("view", "calendar")} className={cx("rounded-md px-2.5 py-1.5", view === "calendar" ? "bg-gray-100" : "text-gray-500")}>
                <CalendarDays className="h-4 w-4" />
              </button>
            </div>
            {can("inspection.schedule") && (
              <Button onClick={() => setScheduling({})}>
                <Plus className="h-4 w-4" /> Schedule inspection
              </Button>
            )}
          </>
        }
      />

      {view === "calendar" ? (
        <WeekCalendar
          refreshKey={calendarKey}
          siteById={siteById}
          staffById={staffById}
          onAddOnDay={can("inspection.schedule") ? (date) => setScheduling({ date }) : undefined}
        />
      ) : (
        <>
          <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="flex flex-1 gap-1 overflow-x-auto rounded-lg bg-gray-100 p-1">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  onClick={() => set("tab", t.key)}
                  className={cx("whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium", tab === t.key ? "bg-white shadow-sm" : "text-gray-600 hover:text-gray-900")}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div className="relative sm:w-64">
              <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-gray-400" />
              <Input placeholder="Search site or customer" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
            </div>
          </div>
          <ErrorBox error={list.error} />
          {list.loading && !list.items ? (
            <Spinner />
          ) : !list.items?.length ? (
            <Empty title={q ? `Nothing matches “${q}”` : "Nothing here yet"}>
              {tab === "review" && !q ? "Submitted inspections appear here once the AI has drafted them." : ""}
            </Empty>
          ) : (
            <>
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
                    {list.items.map((i) => {
                      const site = siteById.get(i.site_id);
                      return (
                        <tr key={i.id} className="hover:bg-gray-50">
                          <td className="px-4 py-3">
                            <Link to={`/inspections/${i.id}`} className="font-medium text-gray-900 hover:text-brand">{site?.name ?? "—"}</Link>
                            <div className="text-xs text-gray-500">{site ? custById.get(site.customer_id)?.name : ""}</div>
                          </td>
                          <td className="hidden px-4 py-3 md:table-cell">
                            {i.technician_id ? staffById.get(i.technician_id)?.name ?? "—" : <span className="text-gray-400">Unassigned</span>}
                          </td>
                          <td className="hidden px-4 py-3 text-gray-600 sm:table-cell">{fmtDate(i.submitted_at ?? i.scheduled_for, true)}</td>
                          <td className="px-4 py-3"><InspectionBadge status={i.status} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </Card>
              <Pager page={list.page} pages={list.pages} total={list.total} onPage={list.setPage} label="inspections" />
            </>
          )}
        </>
      )}

      <ScheduleModal
        open={!!scheduling}
        defaultDate={scheduling?.date}
        onClose={() => setScheduling(null)}
        sites={sites.data ?? []}
        customers={customers.data ?? []}
        staff={staff.data ?? []}
        onDone={() => {
          setScheduling(null);
          list.reload();
          setCalendarKey((k) => k + 1);
          if (view === "list") set("tab", "active");
        }}
      />
    </div>
  );
}

// ---------- week calendar ----------
const startOfWeek = (d: Date) => {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // Monday
  return x;
};
const addDays = (d: Date, n: number) => {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
};
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function WeekCalendar({
  siteById,
  staffById,
  onAddOnDay,
  refreshKey,
}: {
  refreshKey: number;
  siteById: Map<string, Site>;
  staffById: Map<string, Staff>;
  onAddOnDay?: (date: string) => void;
}) {
  const [start, setStart] = useState(() => startOfWeek(new Date()));
  const [tech, setTech] = useState("");
  const end = addDays(start, 7);
  const qs = new URLSearchParams({ from: start.toISOString(), to: end.toISOString(), ...(tech ? { technician_id: tech } : {}) });
  const jobs = useApi<Inspection[]>(`/inspections?${qs}`);
  const reloadJobs = jobs.reload;
  useEffect(() => {
    if (refreshKey) reloadJobs(); // a job was just scheduled: stay on this week, just refresh
  }, [refreshKey, reloadJobs]);
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i));
  const today = ymd(new Date());
  const byDay = (d: Date) =>
    (jobs.data ?? [])
      .filter((j) => j.scheduled_for && ymd(new Date(j.scheduled_for)) === ymd(d) && j.status !== "cancelled")
      .sort((a, b) => (a.scheduled_for ?? "").localeCompare(b.scheduled_for ?? ""));

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" aria-label="Previous week" onClick={() => setStart(addDays(start, -7))}><ChevronLeft className="h-4 w-4" /></Button>
        <Button size="sm" variant="secondary" onClick={() => setStart(startOfWeek(new Date()))}>This week</Button>
        <Button size="sm" variant="secondary" aria-label="Next week" onClick={() => setStart(addDays(start, 7))}><ChevronRight className="h-4 w-4" /></Button>
        <span className="ml-1 text-sm font-medium">
          {start.toLocaleDateString(undefined, { day: "numeric", month: "short" })} – {addDays(start, 6).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}
        </span>
        <div className="ml-auto w-full sm:w-52">
          <Select value={tech} onChange={(e) => setTech(e.target.value)} aria-label="Filter by technician">
            <option value="">All technicians</option>
            {[...staffById.values()].map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </Select>
        </div>
      </div>
      <ErrorBox error={jobs.error} />
      <div className="grid gap-2 md:grid-cols-7">
        {days.map((d) => {
          const items = byDay(d);
          return (
            <Card key={ymd(d)} className={cx("min-h-28 p-2", ymd(d) === today && "ring-2 ring-brand/40")}>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-xs font-semibold text-gray-600">
                  {d.toLocaleDateString(undefined, { weekday: "short" })} <span className="text-gray-400">{d.getDate()}</span>
                </span>
                {onAddOnDay && (
                  <button aria-label={`Schedule on ${ymd(d)}`} className="rounded p-0.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700" onClick={() => onAddOnDay(ymd(d))}>
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              <div className="space-y-1.5">
                {items.map((j) => (
                  <Link key={j.id} to={`/inspections/${j.id}`} className="block rounded-md border-l-4 border-brand bg-gray-50 px-2 py-1.5 text-xs hover:bg-gray-100">
                    <div className="font-medium text-gray-900">{new Date(j.scheduled_for!).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })} · {siteById.get(j.site_id)?.name}</div>
                    <div className="text-gray-500">{j.technician_id ? staffById.get(j.technician_id)?.name : "Unassigned"}</div>
                  </Link>
                ))}
              </div>
            </Card>
          );
        })}
      </div>
      {jobs.data && jobs.data.filter((j) => j.status !== "cancelled").length === 0 && <p className="mt-3 text-sm text-gray-500">No inspections this week.</p>}
    </div>
  );
}

// ---------- schedule / edit ----------
export function ScheduleModal({
  open,
  onClose,
  sites,
  customers,
  staff,
  onDone,
  defaultDate,
  existing,
}: {
  open: boolean;
  onClose: () => void;
  sites: Site[];
  customers: Customer[];
  staff: Staff[];
  onDone: () => void;
  defaultDate?: string;
  existing?: Inspection;
}) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const initial = () =>
    existing
      ? { site_id: existing.site_id, technician_id: existing.technician_id ?? "", scheduled_for: toLocalInput(existing.scheduled_for), type: existing.type }
      : { site_id: "", technician_id: "", scheduled_for: defaultDate ? `${defaultDate}T09:00` : "", type: "routine" };
  const [form, setForm] = useState(initial);
  const [lastOpen, setLastOpen] = useState(false);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) setForm(initial());
  }
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = () =>
    run("save", async () => {
      const body = {
        technician_id: form.technician_id || null,
        type: form.type,
        scheduled_for: form.scheduled_for ? new Date(form.scheduled_for).toISOString() : null,
      };
      if (existing) await patch(`/inspections/${existing.id}`, body);
      else await post("/inspections", { ...body, site_id: form.site_id });
      toast(existing ? "Job updated. The technician has been emailed." : "Inspection scheduled");
      onDone();
    });

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={existing ? "Reschedule or reassign" : "Schedule inspection"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} loading={busy === "save"} disabled={!form.site_id}>{existing ? "Save" : "Schedule"}</Button>
        </>
      }
    >
      <ErrorBox error={error} />
      <div className="space-y-4">
        <Field label="Site">
          <Select value={form.site_id} onChange={set("site_id")} disabled={!!existing}>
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
        <Field label="Technician" hint="They get an email with the job details.">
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
