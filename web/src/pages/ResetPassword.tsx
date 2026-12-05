import { CheckCircle2, MailCheck } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { useBranding } from "../branding";
import { Button, ErrorBox, Field, Input } from "../components/ui";

function Shell({ title, children }: { title: string; children: ReactNode }) {
  const { branding } = useBranding();
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-gray-50 to-gray-100 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-brand text-xl font-bold text-white shadow-lg">
            {branding.company_name.slice(0, 1)}
          </div>
          <h1 className="mt-3 text-lg font-semibold">{title}</h1>
        </div>
        <div className="space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">{children}</div>
        <p className="mt-4 text-center text-sm">
          <Link to="/login" className="text-gray-500 hover:text-gray-800">Back to log in</Link>
        </p>
      </div>
    </div>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/forgot", { method: "POST", body: { email: email.trim() }, auth: false });
      setSent(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell title="Forgot your password?">
      {sent ? (
        <div className="text-center text-sm text-gray-700">
          <MailCheck className="mx-auto mb-2 h-8 w-8 text-emerald-600" />
          If <strong>{email}</strong> has an account, we've emailed a link to choose a new password. It works for 1 hour.
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-gray-600">Enter your email and we'll send you a link to choose a new password.</p>
          <ErrorBox error={error} />
          <Field label="Email">
            <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Button type="submit" loading={busy} className="w-full" size="lg">Send reset link</Button>
        </form>
      )}
    </Shell>
  );
}

export function ResetPassword() {
  const { token = "" } = useParams();
  const [pw, setPw] = useState("");
  const [repeat, setRepeat] = useState("");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/auth/reset", { method: "POST", body: { token, new_password: pw }, auth: false });
      setDone(true);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Shell title="Choose a new password">
      {done ? (
        <div className="text-center text-sm">
          <CheckCircle2 className="mx-auto mb-2 h-8 w-8 text-emerald-600" />
          <p className="mb-4">Your password has been changed.</p>
          <Link to="/login"><Button className="w-full">Log in</Button></Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <ErrorBox error={error} />
          <Field label="New password" hint="At least 10 characters">
            <Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} minLength={10} required />
          </Field>
          <Field label="Repeat new password" hint={repeat && repeat !== pw ? "Passwords don't match" : undefined}>
            <Input type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required />
          </Field>
          <Button type="submit" loading={busy} className="w-full" size="lg" disabled={pw.length < 10 || pw !== repeat}>
            Save new password
          </Button>
        </form>
      )}
    </Shell>
  );
}
