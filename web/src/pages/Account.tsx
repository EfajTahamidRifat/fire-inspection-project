import { useState, type FormEvent } from "react";
import { post } from "../api";
import { useAuth } from "../auth";
import { Button, Card, ErrorBox, Field, Input, PageHeader, fmtDate, useToast } from "../components/ui";

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner",
  office: "Office manager",
  technician: "Technician",
  viewer: "Viewer",
  customer: "Customer portal",
  platform_admin: "Support",
};

export default function Account() {
  const { user, logout } = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  if (!user) return null;

  const mismatch = repeat.length > 0 && next !== repeat;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await post("/auth/password", { current_password: current, new_password: next });
      toast("Password changed. Please log in again.");
      // all sessions were ended on the server, including this one
      setTimeout(() => logout(), 1200);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-xl space-y-5">
      <PageHeader title="My account" />
      <Card className="p-5 text-sm">
        <div className="grid grid-cols-[110px_1fr] gap-y-2">
          <span className="text-gray-500">Name</span>
          <span className="font-medium">{user.name}</span>
          <span className="text-gray-500">Email</span>
          <span>{user.email}</span>
          <span className="text-gray-500">Role</span>
          <span>{ROLE_LABEL[user.role]}</span>
          <span className="text-gray-500">Last login</span>
          <span>{fmtDate(user.last_login, true)}</span>
        </div>
        <p className="mt-3 text-xs text-gray-500">To change your name or role, ask the company owner.</p>
      </Card>
      <Card className="p-5">
        <h2 className="mb-3 font-semibold">Change password</h2>
        <ErrorBox error={error} />
        <form onSubmit={submit} className="space-y-3">
          <Field label="Current password">
            <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
          </Field>
          <Field label="New password" hint="At least 10 characters. A short sentence is easy to remember and hard to guess.">
            <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} minLength={10} required />
          </Field>
          <Field label="Repeat new password" hint={mismatch ? "Passwords don't match" : undefined}>
            <Input type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required />
          </Field>
          <Button type="submit" loading={busy} disabled={!current || next.length < 10 || next !== repeat}>
            Change password
          </Button>
          <p className="text-xs text-gray-500">You'll be logged out on all your devices after changing it.</p>
        </form>
      </Card>
    </div>
  );
}
