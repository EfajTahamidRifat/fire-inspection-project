import { useParams } from "react-router-dom";
import { api } from "../../api";
import { useBranding } from "../../branding";
import { ErrorBox, Spinner, useToast } from "../../components/ui";
import { useAction, useApi } from "../../hooks";
import type { PublicQuote as PQ } from "../../types";
import { QuoteView } from "./QuoteView";

/** The page customers open from the quote email. No login: the signed link is the key. */
export default function PublicQuote() {
  const { token = "" } = useParams();
  const { branding } = useBranding();
  const toast = useToast();
  const q = useApi<PQ>(`/public/quotes/${token}`);
  const { error, run } = useAction();
  const money = (v: string) => new Intl.NumberFormat(undefined, { style: "currency", currency: q.data?.currency ?? branding.currency }).format(Number(v));

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-2xl">
        <div className="mb-6 flex items-center gap-3">
          {branding.logo_url ? (
            <img src={branding.logo_url} alt={branding.company_name} className="h-10 max-w-[160px] object-contain" />
          ) : (
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand font-bold text-white">{branding.company_name.slice(0, 1)}</div>
          )}
          <span className="font-semibold">{branding.company_name}</span>
        </div>
        <ErrorBox error={error ?? q.error} />
        {q.loading && !q.data ? (
          <Spinner />
        ) : q.data ? (
          <>
            <p className="mb-1 text-sm text-gray-500">Prepared for {q.data.customer_name}</p>
            <h1 className="mb-4 text-xl font-semibold">{q.data.site_name}<span className="block text-sm font-normal text-gray-500">{q.data.site_address}</span></h1>
            <QuoteView
              title={`Quote ${q.data.number}${q.data.version > 1 ? ` (revision ${q.data.version})` : ""}`}
              status={q.data.status}
              lines={q.data.lines}
              subtotal={q.data.subtotal}
              tax={q.data.tax}
              total={q.data.total}
              validUntil={q.data.valid_until}
              money={money}
              askName
              note={q.data.newer_version_exists ? "A newer revision of this quote has been sent to you. Please check your email for the latest version." : undefined}
              onPdf={() =>
                run("pdf", async () => {
                  const w = window.open("", "_blank");
                  const { url } = await api<{ url: string }>(`/public/quotes/${token}/pdf`, { auth: false });
                  if (w) w.location.href = url;
                })
              }
              onDecide={async (accept, name, note) => {
                await run("decide", async () => {
                  await api(`/public/quotes/${token}/decision`, { method: "POST", body: { accept, name, note: note || null }, auth: false });
                  toast(accept ? "Thank you — quote approved" : "Quote declined");
                  q.reload();
                });
              }}
            />
            {branding.phone && <p className="mt-4 text-center text-sm text-gray-500">Questions? Call {branding.phone}</p>}
          </>
        ) : null}
      </div>
    </div>
  );
}
