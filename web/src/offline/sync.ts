// Sync engine: queues findings/notes/photos/voice notes on the device and sends them
// when online. Pushes are idempotent (each change has its own id), so retrying is safe.
import { ApiError, api, get, post } from "../api";
import type { Finding } from "../types";
import { db, type PullData, type QueuedChange, type QueuedMedia } from "./db";

type Listener = () => void;
const listeners = new Set<Listener>();
export const subscribe = (fn: Listener) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const emit = () => listeners.forEach((l) => l());

const uuid = () => crypto.randomUUID();
let syncing = false;
let syncAgain = false; // something changed while a sync was running

// ---------- reading local state ----------
export async function getPulled(): Promise<PullData | null> {
  return ((await (await db()).get("cache", "pull")) as PullData | undefined) ?? null;
}

/** Findings for an inspection: server copy with local unsynced edits applied on top. */
export async function localFindings(inspectionId: string): Promise<Finding[]> {
  const d = await db();
  const pulled = await getPulled();
  const map = new Map<string, Finding>();
  for (const f of pulled?.findings ?? []) if (f.inspection_id === inspectionId) map.set(f.id, f);
  const changes = (await d.getAllFromIndex("changes", "by_inspection", inspectionId))
    .filter((c) => c.entity === "finding")
    .sort((a, b) => a.created_at - b.created_at);
  for (const c of changes) {
    const id = c.data.id as string;
    if (c.op === "delete") map.delete(id);
    else map.set(id, { ...(map.get(id) ?? emptyFinding(id, inspectionId)), ...(c.data as Partial<Finding>) } as Finding);
  }
  return [...map.values()];
}

function emptyFinding(id: string, inspection_id: string): Finding {
  return {
    id,
    inspection_id,
    asset_id: null,
    location_text: null,
    category: null,
    description: null,
    severity: null,
    recommended_action: null,
    price_item_id: null,
    quantity: "1",
    technician_notes: null,
    source: "human",
    ai_confidence: null,
    needs_review: false,
  };
}

export async function localMedia(inspectionId: string): Promise<QueuedMedia[]> {
  return (await db()).getAllFromIndex("media", "by_inspection", inspectionId);
}

export async function localNotes(inspectionId: string): Promise<string | null> {
  const d = await db();
  const changes = (await d.getAllFromIndex("changes", "by_inspection", inspectionId)).filter((c) => c.entity === "inspection_notes");
  if (changes.length) return changes.sort((a, b) => b.created_at - a.created_at)[0].data.technician_notes as string;
  return (await getPulled())?.inspections.find((i) => i.id === inspectionId)?.technician_notes ?? null;
}

export async function pendingCount(inspectionId?: string): Promise<{ changes: number; media: number; errors: string[] }> {
  const d = await db();
  const changes = inspectionId ? await d.getAllFromIndex("changes", "by_inspection", inspectionId) : await d.getAll("changes");
  const media = (inspectionId ? await d.getAllFromIndex("media", "by_inspection", inspectionId) : await d.getAll("media")).filter((m) => !m.uploaded);
  const errors = [...changes, ...media].map((x) => x.error).filter(Boolean) as string[];
  return { changes: changes.length, media: media.length, errors };
}

export async function isStartedLocally(inspectionId: string) {
  return !!(await (await db()).get("started", inspectionId));
}

// ---------- writing locally ----------
export async function saveFinding(inspectionId: string, data: Partial<Finding> & { id?: string }) {
  const id = data.id ?? uuid();
  const change: QueuedChange = {
    change_id: uuid(),
    entity: "finding",
    op: "upsert",
    inspection_id: inspectionId,
    data: { ...data, id },
    created_at: Date.now(),
  };
  await (await db()).put("changes", change);
  emit();
  void syncNow();
  return id;
}

export async function deleteFinding(inspectionId: string, findingId: string) {
  const d = await db();
  await d.put("changes", { change_id: uuid(), entity: "finding", op: "delete", inspection_id: inspectionId, data: { id: findingId }, created_at: Date.now() });
  for (const m of await d.getAllFromIndex("media", "by_finding", findingId)) await d.delete("media", m.id);
  emit();
  void syncNow();
}

export async function saveNotes(inspectionId: string, notes: string) {
  await (await db()).put("changes", {
    change_id: uuid(),
    entity: "inspection_notes",
    op: "upsert",
    inspection_id: inspectionId,
    data: { technician_notes: notes },
    created_at: Date.now(),
  });
  emit();
  void syncNow();
}

export async function addMedia(inspectionId: string, findingId: string | null, kind: "photo" | "audio", blob: Blob) {
  const item: QueuedMedia = {
    id: uuid(),
    inspection_id: inspectionId,
    finding_id: findingId,
    kind,
    content_type: blob.type.split(";")[0] || (kind === "photo" ? "image/jpeg" : "audio/webm"),
    blob,
    size: blob.size,
    taken_at: new Date().toISOString(),
    uploaded: false,
  };
  await (await db()).put("media", item);
  emit();
  void syncNow();
  return item.id;
}

export async function markStarted(inspectionId: string) {
  await (await db()).put("started", { inspection_id: inspectionId, at: Date.now() });
  emit();
}

// ---------- talking to the server ----------
export async function pull() {
  const data = await get<PullData>("/sync/pull");
  await (await db()).put("cache", data, "pull");
  emit();
  return data;
}

async function pushChanges() {
  const d = await db();
  const all = (await d.getAll("changes")).sort((a, b) => a.created_at - b.created_at);
  for (let i = 0; i < all.length; i += 100) {
    const batch = all.slice(i, i + 100);
    const r = await post<{ applied: number; duplicates: number; rejected: { change_id: string; reason: string }[] }>("/sync/push", {
      changes: batch.map(({ change_id, entity, op, inspection_id, data }) => ({ change_id, entity, op, inspection_id, data })),
    });
    const rejected = new Map(r.rejected.map((x) => [x.change_id, x.reason]));
    for (const c of batch) {
      if (rejected.has(c.change_id)) {
        // Locked inspections can't take more edits: drop the change but keep a visible error.
        await d.put("changes", { ...c, error: rejected.get(c.change_id) });
        if (/locked/i.test(rejected.get(c.change_id) ?? "")) await d.delete("changes", c.change_id);
      } else {
        await d.delete("changes", c.change_id);
      }
    }
  }
}

async function sha256(blob: Blob) {
  const buf = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function uploadMedia() {
  const d = await db();
  const pending = (await d.getAll("media")).filter((m) => !m.uploaded);
  for (const m of pending) {
    try {
      const up = await post<{ media_id: string; upload_url: string; headers: Record<string, string> }>("/media/upload-url", {
        id: m.id,
        inspection_id: m.inspection_id,
        finding_id: m.finding_id,
        kind: m.kind,
        content_type: m.content_type,
        size_bytes: m.size,
        checksum_sha256: await sha256(m.blob),
        taken_at: m.taken_at,
      });
      const put = await fetch(up.upload_url, { method: "PUT", headers: up.headers, body: m.blob });
      if (!put.ok) throw new Error(`Upload failed (${put.status})`);
      await post(`/media/${m.id}/complete`);
      // Keep the blob for local thumbnails until the next pull; mark it done.
      await d.put("media", { ...m, uploaded: true, error: undefined });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await d.put("media", { ...m, error: msg });
      if (e instanceof ApiError && e.status === 403) continue;
      if (!navigator.onLine) break;
    }
    emit();
  }
}

/** Push queued work, upload files, then refresh the local copy. Safe to call any time. */
export async function syncNow(): Promise<boolean> {
  if (!navigator.onLine) return false;
  if (syncing) {
    syncAgain = true; // run once more as soon as the current sync finishes
    return false;
  }
  syncing = true;
  let ok = true;
  try {
    do {
      syncAgain = false;
      await pushChanges();
      await uploadMedia();
      await pull();
    } while (syncAgain && navigator.onLine);
  } catch {
    ok = false;
  } finally {
    syncing = false;
    emit();
  }
  return ok;
}

/** Submit needs a connection: everything must be on the server first. */
export async function submitInspection(inspectionId: string, status: string) {
  await syncNow();
  const p = await pendingCount(inspectionId);
  if (p.changes || p.media) throw new Error("Some items haven't uploaded yet. Stay online for a moment and try again.");
  if (status === "scheduled") await post(`/inspections/${inspectionId}/start`);
  await post(`/inspections/${inspectionId}/submit`);
  const d = await db();
  for (const m of await d.getAllFromIndex("media", "by_inspection", inspectionId)) await d.delete("media", m.id);
  await d.delete("started", inspectionId);
  await pull();
}

export async function startOnServer(inspectionId: string) {
  await markStarted(inspectionId);
  if (navigator.onLine) {
    try {
      await api(`/inspections/${inspectionId}/start`, { method: "POST", body: {} });
      await pull();
    } catch {
      /* started locally; the server is updated on submit */
    }
  }
}

let timer: number | undefined;
export function startBackgroundSync() {
  window.addEventListener("online", () => void syncNow());
  if (timer === undefined) {
    timer = window.setInterval(async () => {
      const p = await pendingCount();
      if (p.changes || p.media) void syncNow();
    }, 30_000);
  }
}
