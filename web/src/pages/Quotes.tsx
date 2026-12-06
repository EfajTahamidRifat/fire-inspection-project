import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMoney } from "../branding";
import { Card, Empty, ErrorBox, Input, PageHeader, Pager, QuoteBadge, Spinner, cx, fmtDate } from "../components/ui";
import { useApi, useDebounced, usePaged } from "../hooks";
import type { Customer, Quote, QuoteStatus } from "../types";

const FILTERS: { key: string; label: string; statuses?: QuoteStatus[] }[] = [
  { key: "open", label: "Waiting on customer", statuses: ["sent", "viewed"] },
  { key: "draft", label: "Drafts", statuses: ["draft", "approved"] },
  { key: "won", label: "Accepted", statuses: ["accepted"] },
  { key: "lost", label: "Declined & expired", statuses: ["declined", "expired"] },
  { key: "all", label: "All" },
];

export default function Quotes() {
  const money = useMoney();
  const [filter, setFilter] = useState("open");
  const [search, setSearch] = useState("");
  const q = useDebounced(search.trim());
  const statuses = FILTERS.find((f) => f.key === filter)?.statuses;
  const quotes = usePaged<Quote>(`/quotes?${new URLSearchParams({ ...(statuses ? { status: statuses.join(",") } : {}), ...(q ? { q } : {}) })}`, 25);
  const customers = useApi<Customer[]>("/customers");
  const cust = useMemo(() => new Map((customers.data ?? []).map((c) => [c.id, c.name])), [customers.data]);
  const rows = quotes.items ?? [];
  const stale = (q: Quote) => q.sent_at && (q.status === "sent" || q.status === "viewed") && Date.now() - new Date(q.sent_at).getTime() > 7 * 864e5;

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Quotes" subtitle="Repair quotes built from inspection findings." />
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center">
      <div className="flex flex-1 gap-1 overflow-x-auto rounded-lg bg-gray-100 p-1">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            onClick={() => setFilter(f.key)}
            className={cx("whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium", filter === f.key ? "bg-white shadow-sm" : "text-gray-600")}
          >
            {f.label}
          </button>
        ))}
      </div>
      <div className="relative sm:w-64">
        <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-gray-400" />
        <Input placeholder="Search number or customer" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-9" />
      </div>
      </div>
      <ErrorBox error={quotes.error} />
      {quotes.loading && !quotes.items ? (
        <Spinner />
      ) : rows.length === 0 ? (
        <Empty title="No quotes here" />
      ) : (
        <Card className="overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="px-4 py-3">Quote</th>
                <th className="hidden px-4 py-3 sm:table-cell">Customer</th>
                <th className="hidden px-4 py-3 md:table-cell">Sent</th>
                <th className="px-4 py-3 text-right">Total</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((q) => (
                <tr key={q.id} className="hover:bg-gray-50">
                  <td className="px-4 py-3">
                    <Link to={`/quotes/${q.id}`} className="font-medium hover:text-brand">
                      {q.number}
                    </Link>
                    {q.version > 1 && <span className="ml-1 text-xs text-gray-400">v{q.version}</span>}
                  </td>
                  <td className="hidden px-4 py-3 sm:table-cell">{cust.get(q.customer_id) ?? "—"}</td>
                  <td className="hidden px-4 py-3 text-gray-600 md:table-cell">
                    {fmtDate(q.sent_at)} {stale(q) && <span className="ml-1 rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-700">7+ days</span>}
                  </td>
                  <td className="tabular px-4 py-3 text-right font-medium">{money(q.total, q.currency)}</td>
                  <td className="px-4 py-3"><QuoteBadge status={q.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <Pager page={quotes.page} pages={quotes.pages} total={quotes.total} onPage={quotes.setPage} label="quotes" />
    </div>
  );
}
