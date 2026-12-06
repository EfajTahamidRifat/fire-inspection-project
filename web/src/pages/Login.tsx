import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { homeFor, useAuth } from "../auth";
import { useBranding } from "../branding";
import { Button, ErrorBox, Field, Input } from "../components/ui";

// Change VITE_SOURCE_URL if you run a modified copy: the AGPL asks you to offer your changes to its users.
const SOURCE_URL = import.meta.env.VITE_SOURCE_URL || "https://github.com/EfajTahamidRifat/fire-inspection-demo";

export default function Login() {
  const { user, login } = useAuth();
  const { branding } = useBranding();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={homeFor(user)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-gray-50 to-gray-100 px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 text-center">
          {branding.logo_url ? (
            <img src={branding.logo_url} alt={branding.company_name} className="mx-auto h-14 object-contain" />
          ) : (
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-brand text-2xl font-bold text-white shadow-lg">
              {branding.company_name.slice(0, 1)}
            </div>
          )}
          <h1 className="mt-4 text-xl font-semibold">{branding.company_name}</h1>
          <p className="text-sm text-gray-500">Inspections & quotes</p>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          <ErrorBox error={error} />
          <Field label="Email">
            <Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password">
            <Input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Button type="submit" loading={busy} className="w-full" size="lg">
            Log in
          </Button>
          <p className="text-center text-sm">
            <Link to="/forgot" className="text-gray-500 hover:text-gray-800">Forgot password?</Link>
          </p>
        </form>
        <p className="mt-6 text-center text-xs text-gray-400">
          Open source under AGPL-3.0 ·{" "}
          <a href={SOURCE_URL} target="_blank" rel="noreferrer" className="underline hover:text-gray-600">Source code</a>
        </p>
      </div>
    </div>
  );
}
