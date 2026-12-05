import { ArrowLeft, Camera, CheckCircle2, CloudOff, KeyRound, Loader2, MapPin, Mic, Play, Plus, Square, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Button, Card, ErrorBox, Field, InspectionBadge, Input, Modal, Select, Spinner, Textarea, cx, useToast } from "../../components/ui";
import { useOnline } from "../../hooks";
import { compressPhoto, startRecording, type Recording } from "../../offline/capture";
import type { PullData, QueuedMedia } from "../../offline/db";
import {
  addMedia,
  deleteFinding,
  getPulled,
  isStartedLocally,
  localFindings,
  localMedia,
  localNotes,
  pendingCount,
  saveFinding,
  saveNotes,
  startOnServer,
  submitInspection,
  subscribe,
} from "../../offline/sync";
import type { Finding } from "../../types";

function useObjectUrls(media: QueuedMedia[]) {
  const urls = useMemo(() => new Map(media.map((m) => [m.id, URL.createObjectURL(m.blob)])), [media]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  return urls;
}

export default function Capture() {
  const { id = "" } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const online = useOnline();
  const [data, setData] = useState<PullData | null>(null);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [media, setMedia] = useState<QueuedMedia[]>([]);
  const [notes, setNotes] = useState("");
  const [started, setStarted] = useState(false);
  const [pending, setPending] = useState({ changes: 0, media: 0, errors: [] as string[] });
  const [editing, setEditing] = useState<Finding | "new" | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);
  const notesLoaded = useRef(false);

  const load = useCallback(async () => {
    setData(await getPulled());
    setFindings(await localFindings(id));
    setMedia(await localMedia(id));
    setStarted(await isStartedLocally(id));
    setPending(await pendingCount(id));
    if (!notesLoaded.current) {
      setNotes((await localNotes(id)) ?? "");
      notesLoaded.current = true;
    }
  }, [id]);

  useEffect(() => {
    load();
    return subscribe(load);
  }, [load]);

  const urls = useObjectUrls(media);
  const insp = data?.inspections.find((i) => i.id === id);
  const site = data?.sites.find((s) => s.id === insp?.site_id);
  const assets = data?.assets.filter((a) => a.site_id === site?.id) ?? [];

  if (!data) return <Spinner />;
  if (!insp) return <ErrorBox error="This job isn't on your phone. Go back and sync while online." />;

  const capturing = insp.status === "in_progress" || (insp.status === "scheduled" && started);
  const locked = !["scheduled", "in_progress"].includes(insp.status);
  const waiting = pending.changes + pending.media;

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await submitInspection(id, insp.status);
      toast("Submitted. The office will review the AI draft.");
      nav("/jobs");
    } catch (e) {
      setError(e);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl pb-28">
      <Link to="/jobs" className="mb-3 inline-flex items-center gap-1 text-sm text-gray-500"><ArrowLeft className="h-4 w-4" /> My jobs</Link>
      <Card className="mb-4 p-4">
        <div className="flex items-start justify-between gap-2">
          <h1 className="text-xl font-semibold">{site?.name}</h1>
          <InspectionBadge status={insp.status} />
        </div>
        <p className="mt-1 flex items-center gap-1 text-sm text-gray-600"><MapPin className="h-4 w-4" /> {site?.address}</p>
        {site?.access_notes && <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-gray-50 p-2 text-sm text-gray-700"><KeyRound className="mt-0.5 h-4 w-4 shrink-0" /> {site.access_notes}</p>}
        {assets.length > 0 && <p className="mt-2 text-xs text-gray-500">{assets.length} {assets.length === 1 ? "piece" : "pieces"} of equipment on record</p>}
      </Card>

      {waiting > 0 && (
        <div className="mb-3 flex items-center gap-2 rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-900">
          {online ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudOff className="h-4 w-4" />}
          {waiting} item{waiting > 1 ? "s" : ""} {online ? "uploading…" : "saved on this phone"}
        </div>
      )}
      {pending.errors.length > 0 && <ErrorBox error={`Some items need attention: ${pending.errors[0]}`} />}
      <ErrorBox error={error} />

      {locked ? (
        <Card className="p-6 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
          <p className="mt-2 font-medium">Submitted</p>
          <p className="text-sm text-gray-500">This inspection is with the office now.</p>
        </Card>
      ) : !capturing ? (
        <Button size="lg" className="w-full" onClick={async () => { await startOnServer(id); load(); }}>
          <Play className="h-5 w-5" /> Start inspection
        </Button>
      ) : (
        <>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">Findings ({findings.length})</h2>
            <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" /> Add finding</Button>
          </div>
          {findings.length === 0 && (
            <Card className="mb-4 p-5 text-center text-sm text-gray-500">
              For each problem: take photos, record a quick voice note, and say where it is. The AI writes it up.
            </Card>
          )}
          <div className="space-y-3">
            {findings.map((f) => {
              const fm = media.filter((m) => m.finding_id === f.id);
              return (
                <Card key={f.id} className="p-3" >
                  <button className="block w-full text-left" onClick={() => setEditing(f)}>
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{f.location_text || "No location"}</span>
                      <span className="text-xs text-gray-400">{fm.filter((m) => m.kind === "photo").length} photos · {fm.filter((m) => m.kind === "audio").length} voice</span>
                    </div>
                    {f.technician_notes && <p className="mt-1 line-clamp-2 text-sm text-gray-600">{f.technician_notes}</p>}
                    {fm.some((m) => m.kind === "photo") && (
                      <div className="mt-2 flex gap-1.5 overflow-x-auto">
                        {fm.filter((m) => m.kind === "photo").map((m) => (
                          <img key={m.id} src={urls.get(m.id)} alt="" className={cx("h-16 w-16 shrink-0 rounded-md object-cover", !m.uploaded && "opacity-70")} />
                        ))}
                      </div>
                    )}
                  </button>
                </Card>
              );
            })}
          </div>

          <Card className="mt-5 p-4">
            <Field label="General notes for this visit" hint="Anything not tied to one finding. Saved on your phone as you type.">
              <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} onBlur={() => saveNotes(id, notes)} />
            </Field>
          </Card>

          <div className="fixed inset-x-0 bottom-16 z-20 border-t bg-white/95 p-3 backdrop-blur md:bottom-0 md:left-60">
            <div className="mx-auto max-w-2xl">
              <Button size="lg" className="w-full" onClick={submit} loading={submitting} disabled={!online || findings.length + (notes ? 1 : 0) === 0}>
                {online ? "Submit inspection" : "Connect to the internet to submit"}
              </Button>
            </div>
          </div>
        </>
      )}

      <FindingSheet
        key={editing === "new" ? "new" : editing?.id ?? "none"}
        open={!!editing}
        inspectionId={id}
        finding={editing === "new" ? null : editing}
        allMedia={media}
        urls={urls}
        assets={assets.map((a) => ({ id: a.id, label: `${a.type}${a.location ? ` — ${a.location}` : ""}` }))}
        onClose={() => setEditing(null)}
      />
    </div>
  );
}

function FindingSheet({
  open,
  inspectionId,
  finding,
  allMedia,
  urls,
  assets,
  onClose,
}: {
  open: boolean;
  inspectionId: string;
  finding: Finding | null;
  allMedia: QueuedMedia[];
  urls: Map<string, string>;
  assets: { id: string; label: string }[];
  onClose: () => void;
}) {
  const [findingId, setFindingId] = useState<string | null>(finding?.id ?? null);
  const [location, setLocation] = useState(finding?.location_text ?? "");
  const [assetId, setAssetId] = useState(finding?.asset_id ?? "");
  const [notesText, setNotesText] = useState(finding?.technician_notes ?? "");
  const [rec, setRec] = useState<Recording | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const photoRef = useRef<HTMLInputElement>(null);
  // media of this finding, including items added a moment ago (the parent re-reads storage on every change)
  const localMediaList = findingId ? allMedia.filter((m) => m.finding_id === findingId) : [];

  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [rec]);

  /** Make sure the finding exists locally before attaching media to it. */
  const ensureFinding = async () => {
    if (findingId) return findingId;
    const fid = await saveFinding(inspectionId, { location_text: location || null, asset_id: assetId || null, technician_notes: notesText || null });
    setFindingId(fid);
    return fid;
  };

  const addPhotos = async (files: FileList) => {
    setBusy(true);
    try {
      const fid = await ensureFinding();
      for (const f of Array.from(files)) await addMedia(inspectionId, fid, "photo", await compressPhoto(f));
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const toggleRecording = async () => {
    setErr(null);
    if (rec) {
      const blob = await rec.stop();
      setRec(null);
      const fid = await ensureFinding();
      await addMedia(inspectionId, fid, "audio", blob);
      return;
    }
    try {
      setSeconds(0);
      setRec(await startRecording());
    } catch {
      setErr("Microphone not available. Allow microphone access in your browser settings, or type notes instead.");
    }
  };

  const save = async () => {
    if (rec) await toggleRecording();
    await saveFinding(inspectionId, { id: findingId ?? undefined, location_text: location || null, asset_id: assetId || null, technician_notes: notesText || null });
    onClose();
  };

  const remove = async () => {
    if (findingId && confirm("Delete this finding and its photos?")) {
      await deleteFinding(inspectionId, findingId);
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => { rec?.cancel(); setRec(null); onClose(); }}
      title={finding ? "Edit finding" : "New finding"}
      footer={
        <>
          {findingId && <Button variant="ghost" className="mr-auto text-red-600" onClick={remove}><Trash2 className="h-4 w-4" /> Delete</Button>}
          <Button onClick={save} disabled={busy}>Save</Button>
        </>
      }
    >
      <ErrorBox error={err} />
      <div className="space-y-4">
        <Field label="Where is it?"><Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="e.g. Level 3 corridor near lift" /></Field>
        {assets.length > 0 && (
          <Field label="Equipment (optional)">
            <Select value={assetId} onChange={(e) => setAssetId(e.target.value)}>
              <option value="">—</option>
              {assets.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </Select>
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <input ref={photoRef} type="file" accept="image/*" capture="environment" multiple className="hidden" onChange={(e) => e.target.files && addPhotos(e.target.files)} />
          <Button variant="secondary" size="lg" onClick={() => photoRef.current?.click()} loading={busy}>
            <Camera className="h-5 w-5" /> Photo
          </Button>
          <Button variant={rec ? "danger" : "secondary"} size="lg" onClick={toggleRecording}>
            {rec ? <><Square className="h-5 w-5" /> Stop {seconds}s</> : <><Mic className="h-5 w-5" /> Voice note</>}
          </Button>
        </div>
        {localMediaList.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {localMediaList.map((m) =>
              m.kind === "photo" ? (
                <img key={m.id} src={urls.get(m.id)} alt="" className="h-20 w-20 rounded-md object-cover" />
              ) : (
                <audio key={m.id} controls src={urls.get(m.id)} className="h-10 w-full" />
              ),
            )}
          </div>
        )}
        <Field label="Notes" hint="Type, or just record a voice note — the AI writes the description.">
          <Textarea rows={3} value={notesText} onChange={(e) => setNotesText(e.target.value)} placeholder="e.g. sprinkler head corroded, painted over" />
        </Field>
        {!finding && !findingId && (
          <p className="flex items-center gap-1 text-xs text-gray-500"><X className="h-3 w-3" /> Nothing is saved until you add a photo, voice note or press Save.</p>
        )}
      </div>
    </Modal>
  );
}
