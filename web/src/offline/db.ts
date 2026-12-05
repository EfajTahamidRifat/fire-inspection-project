// On-device storage (IndexedDB) for technicians. Everything captured on site is written
// here first, so nothing is lost when there's no signal in a basement or plant room.
import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Asset, Finding, Inspection, Site } from "../types";

export interface PullData {
  server_time: string;
  inspections: Inspection[];
  findings: Finding[];
  sites: Site[];
  assets: Asset[];
  price_items: { id: string; code: string; name: string; category: string | null }[];
}

export interface QueuedChange {
  change_id: string;
  entity: "finding" | "inspection_notes";
  op: "upsert" | "delete";
  inspection_id: string;
  data: Record<string, unknown>;
  created_at: number;
  error?: string;
}

export interface QueuedMedia {
  id: string;
  inspection_id: string;
  finding_id: string | null;
  kind: "photo" | "audio";
  content_type: string;
  blob: Blob;
  size: number;
  taken_at: string;
  uploaded: boolean;
  error?: string;
}

interface Schema extends DBSchema {
  cache: { key: string; value: unknown };
  changes: { key: string; value: QueuedChange; indexes: { by_inspection: string } };
  media: { key: string; value: QueuedMedia; indexes: { by_inspection: string; by_finding: string } };
  started: { key: string; value: { inspection_id: string; at: number } };
}

let dbp: Promise<IDBPDatabase<Schema>> | null = null;

export function db() {
  if (!dbp) {
    dbp = openDB<Schema>("fire-inspections", 1, {
      upgrade(d) {
        d.createObjectStore("cache");
        const c = d.createObjectStore("changes", { keyPath: "change_id" });
        c.createIndex("by_inspection", "inspection_id");
        const m = d.createObjectStore("media", { keyPath: "id" });
        m.createIndex("by_inspection", "inspection_id");
        m.createIndex("by_finding", "finding_id");
        d.createObjectStore("started", { keyPath: "inspection_id" });
      },
    });
  }
  return dbp;
}

export async function clearAll() {
  const d = await db();
  await Promise.all([d.clear("cache"), d.clear("changes"), d.clear("media"), d.clear("started")]);
}
