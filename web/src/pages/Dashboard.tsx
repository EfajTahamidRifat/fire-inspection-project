import { AlertTriangle, CalendarClock, CheckCircle2, ClipboardList, Hourglass, Sparkles } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth";
import { useMoney } from "../branding";
import { Card, ErrorBox, InspectionBadge, PageHeader, Spinner, fmtDate } from "../components/ui";
import { useApi } from "../hooks";
import type { DashboardSummary, Inspection, Site } from "../types";

function Stat({ label, value, icon: Icon, to, tone = "gray" }: { label: string; value: string | number; icon: typeof Hourglass; to?: string; tone?: "gray" | "amber" | "green" | "red" }) {
  const tones = { gray: "text-gray-500 bg-gray-100", amber: "text-amber-700 bg-amber-100", green: "text-emerald-700 bg-emerald-100", red: "text-red-700 bg-red-100" };
  const body = (
    <Card className="p-4 transition hover:shadow-md">
      <div className="flex items-center gap-3">
        <div className={`rounded-lg p-2 ${tones[tone]}`}>
          <Icon className="h-5 w-5" />
        </div>
        <div className="min-w-0">
          <div className="tabular text-2xl font-semibold">{value}</div>
          <div className="truncate text-sm text-gray-500">{label}</div>
        </div>
      </div>
    </Card>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}

export default function Dashboard() {
  const { user } = useAuth();
  const money = useMoney();
  const { data, error, loading } = useApi<DashboardSummary>("/dashboard/summary");
  const review = useApi<Inspection[]>("/inspections?status=draft_ready");
  const attention = useApi<Inspection[]>("/inspections?status=needs_attention");
  const sites = useApi<Site[]>("/sites");
  const siteName = (id: string) => sites.data?.find((s) => s.id === id)?.name ?? "—";

  if (loading && !data) return <Spinner />;
  const queue = [...(attention.data ?? []), ...(review.data ?? [])];

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title={`Good ${new Date().getHours() < 12 ? "morning" : "afternoon"}, ${user?.name.split(" ")[0]}`} subtitle="Here's where things stand today." />
      <ErrorBox error={error} />
      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Waiting for review" value={data.inspections.waiting_for_review} icon={ClipboardList} tone="amber" to="/inspections?tab=review" />
            <Stat label="AI drafting now" value={data.inspections.processing} icon={Sparkles} />
            <Stat label="In progress on site" value={data.inspections.in_progress} icon={Hourglass} to="/inspections?tab=active" />
            <Stat label="Scheduled" value={data.inspections.scheduled} icon={CalendarClock} to="/inspections?view=calendar" />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Open quotes (value)" value={money(data.quotes.open_value)} icon={Hourglass} to="/quotes" />
            <Stat label="Open quotes over 7 days" value={data.quotes.open_over_7_days} icon={AlertTriangle} tone={data.quotes.open_over_7_days ? "red" : "gray"} to="/quotes" />
            <Stat label="Won this month" value={money(data.quotes.accepted_this_month)} icon={CheckCircle2} tone="green" />
            {data.quotes.gross_margin_this_month !== undefined ? (
              <Stat label="Gross margin this month" value={money(data.quotes.gross_margin_this_month)} icon={CheckCircle2} tone="green" />
            ) : (
              <Stat label="Declined this month" value={money(data.quotes.declined_this_month)} icon={AlertTriangle} />
            )}
          </div>
        </>
      )}

      <h2 className="mt-8 mb-3 text-lg font-semibold">Your review queue</h2>
      {queue.length === 0 ? (
        <Card className="p-6 text-center text-sm text-gray-500">Nothing waiting. New AI drafts appear here as technicians submit.</Card>
      ) : (
        <Card className="divide-y">
          {queue.map((i) => (
            <Link key={i.id} to={`/inspections/${i.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-gray-50">
              <div className="min-w-0">
                <div className="truncate font-medium">{siteName(i.site_id)}</div>
                <div className="text-xs text-gray-500">Submitted {fmtDate(i.submitted_at, true)}</div>
              </div>
              <InspectionBadge status={i.status} />
            </Link>
          ))}
        </Card>
      )}
    </div>
  );
}
