import { ChevronRight, CloudOff, MapPin, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Card, Empty, InspectionBadge, PageHeader, Spinner, fmtDate } from "../../components/ui";
import { useOnline } from "../../hooks";
import type { PullData } from "../../offline/db";
import { getPulled, pendingCount, pull, subscribe, syncNow } from "../../offline/sync";

export default function MyJobs() {
  const online = useOnline();
  const [data, setData] = useState<PullData | null>(null);
  const [pending, setPending] = useState({ changes: 0, media: 0, errors: [] as string[] });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setData(await getPulled());
    setPending(await pendingCount());
    setLoading(false);
  }, []);

  useEffect(() => {
    load();
    if (navigator.onLine) pull().catch(() => {}).finally(load);
    return subscribe(load);
  }, [load]);

  if (loading) return <Spinner />;
  const site = (id: string) => data?.sites.find((s) => s.id === id);
  const all = [...(data?.inspections ?? [])].sort((a, b) => (a.scheduled_for ?? "").localeCompare(b.scheduled_for ?? ""));
  const todo = all.filter((i) => i.status === "scheduled" || i.status === "in_progress");
  const done = all.filter((i) => !["scheduled", "in_progress", "cancelled"].includes(i.status)).slice(-10).reverse();
  const waiting = pending.changes + pending.media;

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="My jobs"
        subtitle={data ? `Updated ${fmtDate(data.server_time, true)}` : "Connect once to download your jobs."}
        actions={
          <Button variant="secondary" size="sm" disabled={!online} loading={refreshing} onClick={async () => { setRefreshing(true); await syncNow(); await load(); setRefreshing(false); }}>
            <RefreshCw className="h-4 w-4" /> Sync
          </Button>
        }
      />
      {waiting > 0 && (
        <div className="mb-4 flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">
          <CloudOff className="h-4 w-4" /> {waiting} item{waiting > 1 ? "s" : ""} saved on this phone, waiting to upload.
        </div>
      )}
      {todo.length === 0 ? (
        <Empty title="No jobs assigned right now">New jobs appear here when the office schedules them.</Empty>
      ) : (
        <div className="space-y-3">
          {todo.map((i) => {
            const s = site(i.site_id);
            return (
              <Link key={i.id} to={`/jobs/${i.id}`}>
                <Card className="flex items-center gap-3 p-4 transition active:scale-[.99]">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-semibold">{s?.name ?? "Site"}</span>
                      <InspectionBadge status={i.status} />
                    </div>
                    <div className="mt-0.5 flex items-center gap-1 truncate text-sm text-gray-500"><MapPin className="h-3.5 w-3.5 shrink-0" /> {s?.address}</div>
                    <div className="mt-1 text-xs text-gray-500">{fmtDate(i.scheduled_for, true)} · {i.type}</div>
                  </div>
                  <ChevronRight className="h-5 w-5 text-gray-400" />
                </Card>
              </Link>
            );
          })}
        </div>
      )}
      {done.length > 0 && (
        <>
          <h2 className="mt-8 mb-2 text-sm font-semibold text-gray-500">Recently submitted</h2>
          <Card className="divide-y">
            {done.map((i) => (
              <div key={i.id} className="flex items-center justify-between px-4 py-3 text-sm">
                <span className="truncate">{site(i.site_id)?.name}</span>
                <InspectionBadge status={i.status} />
              </div>
            ))}
          </Card>
        </>
      )}
    </div>
  );
}
