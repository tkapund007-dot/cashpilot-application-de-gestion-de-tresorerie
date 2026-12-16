'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Copy, FileUp, Mic, MicOff, Plus, Save, Sparkles, Trash2, Upload, Wand2, Download, Paperclip } from 'lucide-react';
import OperationForm, { EMPTY_OP, needs, toPayload, useRefs, Refs } from '@/components/OperationForm';
import { api, download, nowInput } from '@/lib/client';
import { Badge, Card, ErrorBox, Field, InfoBox, Loading, Modal, PageHeader, Spinner, Tabs, useApp } from '@/components/ui';
import { OP_BY_CODE, OP_TYPES, opLabel } from '@/lib/optypes';
import { DOC_TYPES_CLIENT } from '@/components/docTypes';

/** Renseigne les caisses par défaut (caisse principale de la devise) pour les saisies rapides. */
function withDefaults(op: Record<string, any>, refs: Refs) {
  const o = { ...EMPTY_OP(), ...op };
  const n = needs(o);
  const def = refs.cash.find((c) => c.currency === o.currency);
  if (def) {
    if ((n.source || n.adjustment) && !n.sourceBankOnly && !n.sourceOptional && !o.source_id) { o.source_kind = 'cash'; o.source_id = def.id; }
    if (n.dest && !o.dest_id && n.effect !== 'transfer') { o.dest_kind = 'cash'; o.dest_id = def.id; }
  }
  return o;
}

function fromTx(t: any): Record<string, any> {
  const o = EMPTY_OP();
  for (const k of Object.keys(o)) if (t[k] !== undefined && t[k] !== null) o[k] = typeof t[k] === 'number' ? String(t[k]) : t[k];
  o.op_date = String(t.op_date).replace(' ', 'T').slice(0, 16);
  o.amount = String(t.amount);
  o.dest_amount = t.dest_amount && t.dest_currency !== t.currency ? String(t.dest_amount) : '';
  o.exchange_rate = t.exchange_rate ? String(t.exchange_rate) : '';
  o.adjustment_sign = t.adjustment_sign ?? 1;
  return o;
}

function NewOperation() {
  const sp = useSearchParams();
  const router = useRouter();
  const { toast, can } = useApp();
  const refs = useRefs();
  const editId = sp.get('edit');
  const dupId = sp.get('duplicate');
  const [tab, setTab] = useState(sp.get('tab') || 'form');
  const [op, setOp] = useState<Record<string, any>>(EMPTY_OP());
  const [orig, setOrig] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [dup, setDup] = useState<{ list: any[]; retry: () => Promise<void> } | null>(null);
  const [reasonOpen, setReasonOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [done, setDone] = useState<{ id: string; number: string; status: string; warnings?: string[] } | null>(null);

  useEffect(() => {
    const id = editId || dupId;
    if (!id) return;
    api(`/api/transactions/${id}`).then((r: any) => {
      const o = fromTx(r.tx);
      if (dupId) { o.op_date = nowInput(); o.reference = ''; o.status = 'valide'; }
      setOp(o);
      setOrig(r.tx);
    }).catch((e) => setErr(e.message));
  }, [editId, dupId]);

  /** Exécute un enregistrement ; en cas de doublon potentiel, demande confirmation. */
  const guarded = async (fn: (force: boolean) => Promise<any>) => {
    setBusy(true); setErr(null);
    try {
      return await fn(false);
    } catch (e: any) {
      if (e.code === 'DUPLICATE') {
        const list = Array.isArray(e.details) ? e.details : e.details?.details ?? [];
        setDup({ list, retry: async () => { setDup(null); setBusy(true); try { await fn(true); } catch (e2: any) { setErr(e2.message); } finally { setBusy(false); } } });
      } else setErr(e.message);
    } finally { setBusy(false); }
  };

  const submit = async () => {
    if (editId) { setReasonOpen(true); return; }
    await guarded(async (force) => {
      const r = await api('/api/transactions', { body: { payload: toPayload(op), force, source_tx_id: dupId || undefined } });
      setDone(r);
      toast(`Opération ${r.number} enregistrée${r.status === 'en_attente' ? ' (en attente de validation)' : ''}`);
      refs.reload();
    });
  };

  const saveEdit = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api(`/api/transactions/${editId}`, { method: 'PUT', body: { payload: toPayload(op), reason } });
      toast(`Opération ${r.number} corrigée (${r.changed?.length ?? 0} champ(s) modifié(s)) — historique conservé`);
      setReasonOpen(false);
      router.push(`/journal?open=${editId}`);
    } catch (e: any) { setErr(e.message); setReasonOpen(false); } finally { setBusy(false); }
  };

  if (!can('write')) return <div><PageHeader title="Nouvelle opération" /><InfoBox tone="warn">Votre profil ne permet pas la saisie d’opérations.</InfoBox></div>;
  if (refs.loading) return <Loading />;

  return (
    <div className="space-y-4">
      <PageHeader title={editId ? `Corriger l’opération ${orig?.number ?? ''}` : dupId ? `Dupliquer l’opération ${orig?.number ?? ''}` : 'Nouvelle opération'}
        subtitle={editId ? 'Toute correction est tracée (ancienne valeur, nouvelle valeur, auteur, motif) et les soldes sont recalculés.' : 'Le numéro d’opération est attribué automatiquement à l’enregistrement.'}
        actions={<Link href="/journal" className="btn-outline btn-sm">Journal</Link>} />

      {!editId && !dupId && (
        <Tabs value={tab} onChange={setTab} tabs={[
          { key: 'form', label: 'Formulaire' },
          { key: 'multi', label: 'Saisie multiple' },
          { key: 'nlp', label: <span className="inline-flex items-center gap-1"><Sparkles className="h-3.5 w-3.5" />Texte libre / voix</span> },
          { key: 'import', label: <span className="inline-flex items-center gap-1"><FileUp className="h-3.5 w-3.5" />Importer Excel/CSV</span> },
        ]} />
      )}

      {tab === 'form' && (
        <Card>
          {done ? (
            <AfterSave done={done} onNew={() => { setDone(null); setOp({ ...EMPTY_OP(), currency: op.currency }); }} onDuplicate={() => { setDone(null); setOp({ ...op, op_date: nowInput(), reference: '' }); }} />
          ) : (
            <div className="space-y-4">
              <OperationForm refs={refs} value={op} onChange={setOp} />
              <ErrorBox>{err}</ErrorBox>
              <div className="flex flex-wrap justify-end gap-2">
                <button className="btn-outline" onClick={() => (editId ? router.back() : setOp(EMPTY_OP()))}>{editId ? 'Abandonner' : 'Effacer'}</button>
                <button className="btn-primary" disabled={busy || !op.amount} onClick={submit}>{busy ? <Spinner /> : <Save className="h-4 w-4" />}{editId ? 'Enregistrer la correction' : 'Enregistrer l’opération'}</button>
              </div>
            </div>
          )}
        </Card>
      )}
      {tab === 'multi' && <MultiEntry refs={refs} guarded={guarded} busy={busy} err={err} />}
      {tab === 'nlp' && <NaturalEntry refs={refs} guarded={guarded} busy={busy} err={err} />}
      {tab === 'import' && <ImportEntry refs={refs} guarded={guarded} busy={busy} err={err} />}

      <Modal open={!!dup} onClose={() => { setDup(null); }} title="Doublon potentiel détecté" footer={<>
        <button className="btn-outline" onClick={() => setDup(null)}>Ne pas enregistrer</button>
        <button className="btn-warn" onClick={() => dup?.retry()}>Enregistrer quand même</button>
      </>}>
        <p className="mb-3 text-sm">Une ou plusieurs opérations identiques (même date, type, montant, devise et bénéficiaire) existent déjà :</p>
        <ul className="space-y-1 text-sm">{dup?.list.map((d: any) => <li key={d.id ?? d.number}><Badge color="orange">{d.number}</Badge> {d.label ?? ''} {d.amount ? `— ${d.amount} ${d.currency ?? ''}` : ''}</li>)}</ul>
        <p className="mt-3 text-xs muted">Confirmez uniquement s’il s’agit bien d’une opération distincte.</p>
      </Modal>
      <Modal open={reasonOpen} onClose={() => setReasonOpen(false)} title="Motif de la correction" footer={<>
        <button className="btn-outline" onClick={() => setReasonOpen(false)}>Fermer</button>
        <button className="btn-primary" disabled={busy || reason.trim().length < 3} onClick={saveEdit}>{busy && <Spinner />}Confirmer la correction</button>
      </>}>
        <Field label="Motif (obligatoire, conservé dans l’historique)"><textarea className="input min-h-[80px]" value={reason} onChange={(e) => setReason(e.target.value)} autoFocus /></Field>
      </Modal>
    </div>
  );
}

function AfterSave({ done, onNew, onDuplicate }: { done: any; onNew: () => void; onDuplicate: () => void }) {
  const { toast } = useApp();
  const [docType, setDocType] = useState('recu');
  const [uploading, setUploading] = useState(false);
  const [recurring, setRecurring] = useState(false);
  const [freq, setFreq] = useState('mensuelle');
  const [next, setNext] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    try {
      const f = new FormData();
      Array.from(files).forEach((x) => f.append('file', x));
      f.set('transaction_id', done.id);
      f.set('doc_type', docType);
      await api('/api/attachments', { form: f });
      toast(`${files.length} justificatif(s) joint(s) à ${done.number}`);
    } catch (e: any) { toast(e.message, 'error'); } finally { setUploading(false); }
  };
  return (
    <div className="space-y-4">
      <InfoBox tone="ok">Opération <b>{done.number}</b> enregistrée {done.status === 'en_attente' ? '— en attente de validation (sans effet sur le solde validé).' : 'et validée.'}</InfoBox>
      {done.warnings?.map((w: string) => <InfoBox key={w} tone="warn">{w}</InfoBox>)}
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Type de justificatif">
          <select className="input" value={docType} onChange={(e) => setDocType(e.target.value)}>{Object.entries(DOC_TYPES_CLIENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        </Field>
        <div className="flex items-end gap-2 sm:col-span-2">
          <input ref={fileRef} type="file" className="hidden" accept="image/*,application/pdf" capture="environment" multiple onChange={(e) => upload(e.target.files)} />
          <button className="btn-outline" onClick={() => fileRef.current?.click()} disabled={uploading}>{uploading ? <Spinner /> : <Paperclip className="h-4 w-4" />}Joindre une photo ou un PDF</button>
        </div>
      </div>
      <div className="rounded-lg border border-slate-200 p-3 dark:border-navy-800">
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} /> Rendre cette opération récurrente</label>
        {recurring && (
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Field label="Fréquence"><select className="input" value={freq} onChange={(e) => setFreq(e.target.value)}><option value="quotidienne">Quotidienne</option><option value="hebdomadaire">Hebdomadaire</option><option value="mensuelle">Mensuelle</option></select></Field>
            <Field label="Prochaine échéance"><input type="date" className="input" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
            <button className="btn-primary" disabled={!next} onClick={async () => {
              try { await api(`/api/transactions/${done.id}/action`, { body: { action: 'recurring', frequency: freq, next_date: next } }); toast('Récurrence créée : les opérations générées resteront en attente de validation'); setRecurring(false); } catch (e: any) { toast(e.message, 'error'); }
            }}>Créer la récurrence</button>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" onClick={onNew}><Plus className="h-4 w-4" />Nouvelle opération</button>
        <button className="btn-outline" onClick={onDuplicate}><Copy className="h-4 w-4" />Dupliquer</button>
        <Link className="btn-outline" href={`/journal?open=${done.id}`}>Voir dans le journal</Link>
      </div>
    </div>
  );
}

type Guard = (fn: (force: boolean) => Promise<any>) => Promise<any>;

function MultiEntry({ refs, guarded, busy, err }: { refs: Refs; guarded: Guard; busy: boolean; err: string | null }) {
  const { toast } = useApp();
  const blank = () => ({ ...EMPTY_OP(), op_date: nowInput() });
  const [rows, setRows] = useState<Record<string, any>[]>([blank(), blank(), blank()]);
  const set = (i: number, p: Record<string, any>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const filled = rows.filter((r) => r.amount);
  const save = () => guarded(async (force) => {
    const items = filled.map((r) => toPayload(withDefaults(r, refs)));
    const r = await api('/api/transactions/batch', { body: { items, force } });
    toast(`${r.created.length} opération(s) enregistrée(s) : ${r.created.map((c: any) => c.number).join(', ')}`);
    setRows([blank(), blank(), blank()]);
    refs.reload();
  });
  return (
    <Card title="Saisie multiple" actions={<button className="btn-outline btn-sm" onClick={() => setRows((r) => [...r, blank()])}><Plus className="h-4 w-4" />Ligne</button>}>
      <p className="mb-3 text-sm muted">Saisie rapide : la caisse principale de la devise est utilisée par défaut. L’enregistrement est atomique (tout ou rien).</p>
      <div className="overflow-x-auto">
        <table className="table min-w-[900px]">
          <thead><tr><th>Date et heure</th><th>Type</th><th>Montant</th><th>Devise</th><th>Bénéficiaire</th><th>Libellé</th><th>Statut</th><th /></tr></thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td><input type="datetime-local" className="input" value={r.op_date} onChange={(e) => set(i, { op_date: e.target.value })} /></td>
                <td><select className="input" value={r.op_type} onChange={(e) => set(i, { op_type: e.target.value })}>{OP_TYPES.filter((t) => t.effect !== 'action' && !['transfer', 'adjustment', 'loan_recovery'].includes(t.effect) && t.code !== 'retrait_bancaire').map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}</select></td>
                <td><input className="input num w-28" inputMode="decimal" value={r.amount} onChange={(e) => set(i, { amount: e.target.value.replace(/\s/g, '').replace(',', '.') })} /></td>
                <td><select className="input" value={r.currency} onChange={(e) => set(i, { currency: e.target.value })}>{['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></td>
                <td><input className="input" list="cp-bens-m" value={r.beneficiary_name} onChange={(e) => set(i, { beneficiary_name: e.target.value })} /></td>
                <td><input className="input" value={r.label} onChange={(e) => set(i, { label: e.target.value })} />{r.op_type === 'depot_bancaire' && <input className="input mt-1" placeholder="Banque du tiers" value={r.third_party_bank} onChange={(e) => set(i, { third_party_bank: e.target.value })} />}</td>
                <td><select className="input" value={r.status} onChange={(e) => set(i, { status: e.target.value })}><option value="valide">Validée</option><option value="en_attente">En attente</option></select></td>
                <td><button className="btn-ghost btn-sm" onClick={() => setRows((x) => x.filter((_, j) => j !== i))} aria-label="Supprimer la ligne"><Trash2 className="h-4 w-4" /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <datalist id="cp-bens-m">{refs.beneficiaries.map((b) => <option key={b.id} value={b.name} />)}</datalist>
      </div>
      <div className="mt-3 space-y-3">
        <ErrorBox>{err}</ErrorBox>
        <div className="flex justify-end"><button className="btn-primary" disabled={busy || !filled.length} onClick={save}>{busy ? <Spinner /> : <Save className="h-4 w-4" />}Enregistrer {filled.length} opération(s)</button></div>
      </div>
    </Card>
  );
}

function PreviewTable({ items, setItems, refs }: { items: Record<string, any>[]; setItems: (x: Record<string, any>[]) => void; refs: Refs }) {
  const set = (i: number, p: Record<string, any>) => setItems(items.map((x, j) => (j === i ? { ...x, ...p } : x)));
  return (
    <div className="overflow-x-auto">
      <table className="table min-w-[900px]">
        <thead><tr><th><input type="checkbox" checked={items.every((x) => x._keep)} onChange={(e) => setItems(items.map((x) => ({ ...x, _keep: e.target.checked })))} /></th><th>Date</th><th>Type</th><th>Montant</th><th>Bénéficiaire</th><th>Libellé</th><th>Contrôles</th></tr></thead>
        <tbody>
          {items.map((r, i) => (
            <tr key={i} className={r._issues?.length ? 'bg-orange-50/60 dark:bg-orange-500/5' : ''}>
              <td><input type="checkbox" checked={!!r._keep} disabled={!r._valid} onChange={(e) => set(i, { _keep: e.target.checked })} /></td>
              <td><input type="datetime-local" className="input" value={String(r.op_date ?? '').slice(0, 16)} onChange={(e) => set(i, { op_date: e.target.value })} /></td>
              <td><select className="input" value={r.op_type ?? ''} onChange={(e) => set(i, { op_type: e.target.value, source_id: '', dest_id: '' })}>{OP_TYPES.filter((t) => t.effect !== 'action').map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}</select></td>
              <td className="whitespace-nowrap"><input className="input num inline w-24" value={r.amount ?? ''} onChange={(e) => set(i, { amount: e.target.value.replace(',', '.') })} /> <select className="input inline w-20" value={r.currency} onChange={(e) => set(i, { currency: e.target.value, source_id: '', dest_id: '' })}>{['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></td>
              <td><input className="input" value={r.beneficiary_name ?? ''} onChange={(e) => set(i, { beneficiary_name: e.target.value })} /></td>
              <td><input className="input" value={r.label ?? ''} onChange={(e) => set(i, { label: e.target.value })} />{r._source && <div className="mt-1 text-xs muted">« {r._source} »</div>}</td>
              <td className="text-xs">{r._issues?.length ? r._issues.map((x: string) => <div key={x} className="warn">⚠ {x}</div>) : <span className="pos">OK</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NaturalEntry({ refs, guarded, busy, err }: { refs: Refs; guarded: Guard; busy: boolean; err: string | null }) {
  const { toast } = useApp();
  const [text, setText] = useState('');
  const [items, setItems] = useState<Record<string, any>[] | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [listening, setListening] = useState(false);
  const [parsing, setParsing] = useState(false);
  const recRef = useRef<any>(null);
  const SR = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;

  const analyse = async () => {
    setParsing(true);
    try {
      const r = await api('/api/nlp', { body: { text } });
      setWarnings(r.warnings ?? []);
      setItems(r.ops.map((o: any) => ({ ...withDefaults({ ...o, op_date: String(o.op_date).slice(0, 16) }, refs), _keep: !o.issues.some((x: string) => x.startsWith('Doublon')), _valid: true, _issues: o.issues, _source: o.source_text })));
    } catch (e: any) { toast(e.message, 'error'); } finally { setParsing(false); }
  };
  const toggleVoice = () => {
    if (listening) { recRef.current?.stop(); return; }
    const rec = new SR();
    rec.lang = 'fr-FR'; rec.continuous = true; rec.interimResults = false;
    rec.onresult = (e: any) => { const s = Array.from(e.results).slice(e.resultIndex).map((r: any) => r[0].transcript).join(' '); setText((t) => (t ? `${t}\n${s}` : s)); };
    rec.onend = () => setListening(false);
    rec.onerror = (e: any) => { toast(`Reconnaissance vocale indisponible : ${e.error}`, 'error'); setListening(false); };
    recRef.current = rec; rec.start(); setListening(true);
  };
  const save = () => guarded(async (force) => {
    const keep = items!.filter((x) => x._keep).map((x) => toPayload(withDefaults(Object.fromEntries(Object.entries(x).filter(([k]) => !k.startsWith('_'))), refs)));
    const r = await api('/api/transactions/batch', { body: { items: keep, force } });
    toast(`${r.created.length} opération(s) enregistrée(s)`);
    setItems(null); setText('');
    refs.reload();
  });
  return (
    <Card title="Saisie en langage naturel">
      <div className="space-y-3">
        <InfoBox>L’analyse est effectuée <b>localement sur votre serveur</b>. Aucune donnée n’est transmise à un service d’intelligence artificielle externe. Vérifiez l’aperçu avant validation.</InfoBox>
        <textarea className="input min-h-[120px]" value={text} onChange={(e) => setText(e.target.value)} placeholder={'Ex. : J’ai payé 500 USD pour les frais médicaux de Monsieur X.\nReçu 2 000 USD de la BGFI.\nPrêté 300 USD à Paul, remboursement le 30/12.'} />
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" disabled={!text.trim() || parsing} onClick={analyse}>{parsing ? <Spinner /> : <Wand2 className="h-4 w-4" />}Analyser</button>
          {SR ? <button className={listening ? 'btn-danger' : 'btn-outline'} onClick={toggleVoice}>{listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}{listening ? 'Arrêter la dictée' : 'Dicter'}</button>
            : <span className="self-center text-xs muted">Dictée vocale non prise en charge par ce navigateur (Chrome ou Edge recommandés).</span>}
        </div>
        {SR && <p className="text-xs muted">La dictée utilise le moteur de reconnaissance vocale du navigateur, qui peut transmettre l’audio à son éditeur (Google, Microsoft…). Ne l’utilisez qu’avec votre accord.</p>}
        {warnings.map((w) => <InfoBox key={w} tone="warn">{w}</InfoBox>)}
        {items && items.length > 0 && (
          <>
            <h3 className="pt-2 text-sm font-semibold">Aperçu — {items.length} opération(s) détectée(s)</h3>
            <PreviewTable items={items} setItems={setItems} refs={refs} />
            <ErrorBox>{err}</ErrorBox>
            <div className="flex justify-end gap-2">
              <button className="btn-outline" onClick={() => setItems(null)}>Annuler</button>
              <button className="btn-primary" disabled={busy || !items.some((x) => x._keep)} onClick={save}>{busy ? <Spinner /> : <Save className="h-4 w-4" />}Valider les {items.filter((x) => x._keep).length} opération(s) cochée(s)</button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

function ImportEntry({ refs, guarded, busy, err }: { refs: Refs; guarded: Guard; busy: boolean; err: string | null }) {
  const { toast } = useApp();
  const [items, setItems] = useState<Record<string, any>[] | null>(null);
  const [loading, setLoading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const load = async (f: File | undefined) => {
    if (!f) return;
    setLoading(true);
    try {
      const form = new FormData(); form.set('file', f);
      const r = await api('/api/import', { form });
      setItems(r.rows.map((x: any) => {
        const p = x.payload ?? { op_type: 'autre_decaissement', currency: 'USD', amount: '', op_date: '' };
        const issues = [...x.errors, ...(x.duplicates.length ? [`Doublon potentiel : ${x.duplicates.join(', ')}`] : [])];
        return { ...EMPTY_OP(), ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v ?? ''])), op_date: String(p.op_date ?? '').replace(' ', 'T').slice(0, 16), _valid: !!x.payload, _keep: !!x.payload && !x.errors.length && !x.duplicates.length, _issues: issues, _source: `ligne ${x.line}` };
      }));
    } catch (e: any) { toast(e.message, 'error'); } finally { setLoading(false); if (fileRef.current) fileRef.current.value = ''; }
  };
  const save = () => guarded(async (force) => {
    const keep = items!.filter((x) => x._keep).map((x) => toPayload(Object.fromEntries(Object.entries(x).filter(([k]) => !k.startsWith('_')))));
    const r = await api('/api/transactions/batch', { body: { items: keep, force } });
    toast(`${r.created.length} opération(s) importée(s)`);
    setItems(null);
    refs.reload();
  });
  return (
    <Card title="Importation depuis Excel ou CSV" actions={<button className="btn-outline btn-sm" onClick={() => download('/api/import/template').catch((e) => toast(e.message, 'error'))}><Download className="h-4 w-4" />Modèle CSV</button>}>
      <div className="space-y-3">
        <p className="text-sm muted">Colonnes reconnues : date, type, montant, devise, bénéficiaire, libellé, catégorie, source, destination, mode de paiement, référence, projet, autorisé par, observations. Les lignes sont contrôlées (format, comptes, doublons dans la base et dans le fichier) avant tout enregistrement.</p>
        <input ref={fileRef} type="file" accept=".csv,.xlsx,text/csv" className="hidden" onChange={(e) => load(e.target.files?.[0])} />
        <button className="btn-primary" onClick={() => fileRef.current?.click()} disabled={loading}>{loading ? <Spinner /> : <Upload className="h-4 w-4" />}Choisir un fichier (.xlsx ou .csv)</button>
        {items && (
          <>
            <div className="flex flex-wrap gap-2 text-sm"><Badge color="green">{items.filter((x) => x._keep).length} prête(s)</Badge><Badge color="orange">{items.filter((x) => x._issues.length).length} avec remarque(s)</Badge><Badge color="red">{items.filter((x) => !x._valid).length} invalide(s)</Badge></div>
            <PreviewTable items={items} setItems={setItems} refs={refs} />
            <ErrorBox>{err}</ErrorBox>
            <div className="flex justify-end gap-2">
              <button className="btn-outline" onClick={() => setItems(null)}>Annuler</button>
              <button className="btn-primary" disabled={busy || !items.some((x) => x._keep)} onClick={save}>{busy ? <Spinner /> : <Save className="h-4 w-4" />}Importer {items.filter((x) => x._keep).length} opération(s)</button>
            </div>
          </>
        )}
      </div>
    </Card>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><NewOperation /></Suspense>;
}
