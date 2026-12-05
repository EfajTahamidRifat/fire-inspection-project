import { Plus } from "lucide-react";
import { useState } from "react";
import { api, patch, post } from "../api";
import { useAuth } from "../auth";
import { Button, Card, ErrorBox, Field, Input, Modal, PageHeader, Select, Spinner, cx, fmtDate, useToast } from "../components/ui";
import { useAction, useApi } from "../hooks";
import type { Customer, Role, User } from "../types";

const ROLES: { value: Role; label: string; help: string }[] = [
  { value: "owner", label: "Owner", help: "Everything, including users, branding and the audit log." },
  { value: "office", label: "Office manager", help: "Customers, scheduling, reviewing, approving and sending." },
  { value: "technician", label: "Technician", help: "Only their own assigned inspections, on their phone." },
  { value: "viewer", label: "Viewer", help: "Read-only: reports, quotes and numbers." },
  { value: "customer", label: "Customer portal", help: "Sees and accepts their own company's quotes." },
];

export default function UsersPage() {
  const { user: me } = useAuth();
  const toast = useToast();
  const users = useApi<User[]>("/users");
  const customers = useApi<Customer[]>("/customers");
  const { busy, error, run } = useAction();
  const [adding, setAdding] = useState(false);

  const update = (u: User, body: Partial<User>, msg: string) =>
    run(u.id, async () => {
      await patch(`/users/${u.id}`, body);
      toast(msg);
      users.reload();
    });

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Team" subtitle="Who can log in, and what each person can do." actions={<Button onClick={() => setAdding(true)}><Plus className="h-4 w-4" /> Add person</Button>} />
      <ErrorBox error={error ?? users.error} />
      {users.loading && !users.data ? (
        <Spinner />
      ) : (
        <Card className="divide-y">
          {(users.data ?? []).map((u) => (
            <div key={u.id} className={cx("flex flex-wrap items-center gap-3 px-4 py-3", !u.active && "opacity-60")}>
              <div className="flex h-9 w-9 items-center justify-center rounded-full bg-gray-100 text-sm font-semibold text-gray-600">{u.name.slice(0, 1)}</div>
              <div className="min-w-0 flex-1">
                <div className="font-medium">{u.name} {u.id === me?.id && <span className="text-xs text-gray-400">(you)</span>}</div>
                <div className="truncate text-xs text-gray-500">
                  {u.email}
                  {u.role === "customer" && customers.data && ` · ${customers.data.find((c) => c.id === u.customer_id)?.name ?? ""}`} · last login {fmtDate(u.last_login, true)}
                </div>
              </div>
              {u.role === "customer" ? (
                <span className="text-sm text-gray-600">Customer portal</span>
              ) : (
                <div className="w-44">
                <Select
                  value={u.role}
                  disabled={busy === u.id}
                  onChange={(e) => update(u, { role: e.target.value as Role }, "Role changed. They'll need to log in again.")}
                >
                  {ROLES.filter((r) => r.value !== "customer").map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </Select>
                </div>
              )}
              {u.active && u.id !== me?.id && (
                <Button
                  size="sm"
                  variant="ghost"
                  loading={busy === `reset-${u.id}`}
                  onClick={() =>
                    run(`reset-${u.id}`, async () => {
                      await api("/auth/forgot", { method: "POST", body: { email: u.email }, auth: false });
                      toast(`Password reset link emailed to ${u.email}`);
                    })
                  }
                >
                  Send reset link
                </Button>
              )}
              <Button
                size="sm"
                variant={u.active ? "ghost" : "secondary"}
                disabled={u.id === me?.id}
                loading={busy === u.id}
                onClick={() => update(u, { active: !u.active }, u.active ? "Access removed" : "Access restored")}
              >
                {u.active ? "Disable" : "Enable"}
              </Button>
            </div>
          ))}
        </Card>
      )}
      <AddUser open={adding} customers={customers.data ?? []} onClose={() => setAdding(false)} onSaved={() => { setAdding(false); users.reload(); }} />
    </div>
  );
}

function AddUser({ open, customers, onClose, onSaved }: { open: boolean; customers: Customer[]; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { busy, error, run } = useAction();
  const blank = { name: "", email: "", password: "", role: "technician" as Role, phone: "", customer_id: "" };
  const [f, setF] = useState(blank);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const role = ROLES.find((r) => r.value === f.role);
  const save = () =>
    run("save", async () => {
      await post("/users", { ...f, phone: f.phone || null, customer_id: f.role === "customer" ? f.customer_id : null });
      toast(`${f.name} added. Share their password with them securely.`);
      setF(blank);
      onSaved();
    });
  return (
    <Modal open={open} onClose={onClose} title="Add person" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy === "save"} disabled={!f.name || !f.email || f.password.length < 10 || (f.role === "customer" && !f.customer_id)}>Add</Button></>}>
      <ErrorBox error={error} />
      <div className="space-y-3">
        <Field label="Role" hint={role?.help}>
          <Select value={f.role} onChange={set("role")}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>
        </Field>
        {f.role === "customer" && (
          <Field label="Customer company">
            <Select value={f.customer_id} onChange={set("customer_id")}>
              <option value="">Choose…</option>
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Field>
        )}
        <Field label="Full name"><Input value={f.name} onChange={set("name")} /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={set("email")} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Temporary password" hint="At least 10 characters"><Input type="text" autoComplete="new-password" value={f.password} onChange={set("password")} /></Field>
          <Field label="Phone"><Input value={f.phone} onChange={set("phone")} /></Field>
        </div>
      </div>
    </Modal>
  );
}
