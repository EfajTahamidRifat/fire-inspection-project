import { openSignedUrl, post } from "../../api";
import { useMoney } from "../../branding";
import { Empty, ErrorBox, PageHeader, Spinner, useToast } from "../../components/ui";
import { useAction, useApi } from "../../hooks";
import type { Quote } from "../../types";
import { QuoteView } from "./QuoteView";

export default function MyQuotes() {
  const money = useMoney();
  const toast = useToast();
  const quotes = useApi<Quote[]>("/quotes");
  const { error, run } = useAction();

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Your quotes" subtitle="Review and approve repair quotes for your buildings." />
      <ErrorBox error={error ?? quotes.error} />
      {quotes.loading && !quotes.data ? (
        <Spinner />
      ) : !quotes.data?.length ? (
        <Empty title="No quotes yet" />
      ) : (
        <div className="space-y-4">
          {quotes.data.map((q) => (
            <QuoteView
              key={q.id}
              title={`Quote ${q.number}${q.version > 1 ? ` (revision ${q.version})` : ""}`}
              status={q.status}
              lines={q.lines}
              subtotal={q.subtotal}
              tax={q.tax}
              total={q.total}
              validUntil={q.valid_until}
              money={(v) => money(v, q.currency)}
              onPdf={() => run("pdf", () => openSignedUrl(`/quotes/${q.id}/pdf`))}
              onDecide={async (accept) => {
                await run("decide", async () => {
                  await post(`/quotes/${q.id}/decision`, { accept });
                  toast(accept ? "Quote approved" : "Quote declined");
                  quotes.reload();
                });
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
