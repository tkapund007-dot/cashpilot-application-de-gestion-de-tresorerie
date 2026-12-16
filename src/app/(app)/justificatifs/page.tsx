'use client';
import { useRef, useState } from 'react';
import { Archive, Camera, Download, Eye, FolderDown, Paperclip, Upload } from 'lucide-react';
import { api, download, qs, useApi } from '@/lib/client';
import { opLabel } from '@/lib/optypes';
import { Amount, Badge, Card, Empty, ErrorBox, Field, InfoBox, JustifBadge, Loading, PageHeader, ReasonModal, Spinner, Tabs, useApp } from '@/components/ui';
import { DOC_TYPES_CLIENT } from '@/components/docTypes';
import TxDetail, { fmtDateTime } from '@/components/TxDetail';

export default function Justificatifs() {
  const { can, toast } = useApp();
  const [tab, setTab] = useState('a_justifier');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const query = qs({ from, to, archived: tab === 'archives' ? '1' : undefined });
  const { data, error, reload } = useApi<any>(`/api/attachments${query}`, [query]);
  const [open, setOpen] = useState<string | null>(null);
  const [target, setTarget] = useState<any | null>(null);
  const [docType, setDocType] = useState('recu');
  const [busy, setBusy] = useState(false);
  const [archive, setArchive] = useState<any | null>(null);
  const [exporting, setExporting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const camRef = useRef<HTMLInputElement>(null);

  const upload = async (files: FileList | null) => {
    if (!files?.length || !target) return;
    setBusy(true);
    try {
      const f = new FormData(); Array.from(files).forEach((x) => f.append('file', x)); f.set('transaction_id', target.id); f.set('doc_type', docType);
      await api('/api/attachments', { form: f });
      toast(`Justificatif joint à ${target.number}`); setTarget(null); reload();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; if (camRef.current) camRef.current.value = ''; }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Justificatifs" subtitle="Fichiers chiffrés sur le serveur ; chaque consultation est enregistrée dans l’historique."
        actions={can('export') && <button className="btn-outline btn-sm" disabled={exporting} onClick={async () => { setExporting(true); try { await download(`/api/attachments/export${qs({ from, to })}`); toast('Dossier exporté (classement par mois et catégorie, avec index)'); } catch (e: any) { toast(e.message, 'error'); } finally { setExporting(false); } }}>{exporting ? <Spinner /> : <FolderDown className="h-4 w-4" />}Exporter le dossier (.zip)</button>} />
      <div className="flex flex-wrap items-end gap-3">
        <Tabs value={tab} onChange={setTab} tabs={[{ key: 'a_justifier', label: `À justifier${data ? ` (${data.unjustified.length})` : ''}` }, { key: 'pieces', label: 'Pièces jointes' }, { key: 'archives', label: 'Archivées' }]} />
        <Field label="Du"><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Au"><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <ErrorBox>{error}</ErrorBox>

      {target && (
        <Card title={<span>Joindre un justificatif à {target.number} — {target.label}</span>}>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Type"><select className="input" value={docType} onChange={(e) => setDocType(e.target.value)}>{Object.entries(DOC_TYPES_CLIENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <input ref={fileRef} type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={(e) => upload(e.target.files)} />
            <input ref={camRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => upload(e.target.files)} />
            <button className="btn-primary" disabled={busy} onClick={() => fileRef.current?.click()}>{busy ? <Spinner /> : <Upload className="h-4 w-4" />}Choisir un fichier</button>
            <button className="btn-outline" disabled={busy} onClick={() => camRef.current?.click()}><Camera className="h-4 w-4" />Photographier</button>
            <button className="btn-ghost" onClick={() => setTarget(null)}>Annuler</button>
          </div>
          <p className="mt-2 text-xs muted">Images (JPEG, PNG, WebP, HEIC) ou PDF, 15 Mo maximum. Sur mobile, « Photographier » ouvre l’appareil photo.</p>
        </Card>
      )}

      {!data ? <Loading /> : tab === 'a_justifier' ? (
        !data.unjustified.length ? <Empty>Toutes les sorties validées de la période sont justifiées.</Empty> : (
          <Card><div className="-m-4 overflow-x-auto"><table className="table min-w-[760px]">
            <thead><tr><th>N°</th><th>Date</th><th>Type</th><th>Libellé</th><th className="text-right">Montant</th><th>Statut</th><th /></tr></thead>
            <tbody>{data.unjustified.map((t: any) => (
              <tr key={t.id}>
                <td className="font-mono text-xs"><button className="underline" onClick={() => setOpen(t.id)}>{t.number}</button></td>
                <td>{fmtDateTime(t.op_date)}</td><td>{opLabel(t.op_type)}</td><td>{t.label}</td>
                <td className="num"><Amount v={t.amount} cur={t.currency} /></td><td><JustifBadge status={t.justification_status} /></td>
                <td>{can('write') && <button className="btn-outline btn-sm" onClick={() => setTarget(t)}><Paperclip className="h-4 w-4" />Joindre</button>}</td>
              </tr>))}
            </tbody></table></div></Card>
        )
      ) : !data.attachments.length ? <Empty>Aucun fichier.</Empty> : (
        <Card><div className="-m-4 overflow-x-auto"><table className="table min-w-[860px]">
          <thead><tr><th>Fichier</th><th>Type</th><th>Opération</th><th>Catégorie</th><th className="text-right">Montant</th><th>Ajouté</th><th /></tr></thead>
          <tbody>{data.attachments.map((a: any) => (
            <tr key={a.id}>
              <td>{a.filename}<div className="text-xs muted">{Math.round(a.size_bytes / 1024)} Ko</div></td>
              <td><Badge color="blue">{DOC_TYPES_CLIENT[a.doc_type] ?? a.doc_type}</Badge></td>
              <td>{a.transaction_id ? <button className="text-left underline" onClick={() => setOpen(a.transaction_id)}>{a.number}</button> : a.debtor_name ? `Prêt — ${a.debtor_name}` : '—'}<div className="text-xs muted">{a.label}</div></td>
              <td className="text-xs">{a.category ?? '—'}</td>
              <td className="num">{a.amount ? <Amount v={a.amount} cur={a.currency} /> : '—'}</td>
              <td className="text-xs">{fmtDateTime(a.created_at)}<div className="muted">{a.uploaded_by_name}</div></td>
              <td className="whitespace-nowrap">
                <button className="btn-ghost btn-sm" title="Consulter" onClick={() => download(`/api/attachments/${a.id}`, undefined, true).catch((e) => toast(e.message, 'error'))}><Eye className="h-4 w-4" /></button>
                <button className="btn-ghost btn-sm" title="Télécharger" onClick={() => download(`/api/attachments/${a.id}?download=1`).catch((e) => toast(e.message, 'error'))}><Download className="h-4 w-4" /></button>
                {tab === 'pieces' && can('write') && <button className="btn-ghost btn-sm" title="Archiver" onClick={() => setArchive(a)}><Archive className="h-4 w-4" /></button>}
              </td>
            </tr>))}
          </tbody></table></div></Card>
      )}
      <InfoBox>Les justificatifs ne sont jamais supprimés : l’archivage les retire de la fiche de l’opération mais les conserve, consultables ici.</InfoBox>
      <ReasonModal open={!!archive} title={`Archiver ${archive?.filename ?? ''}`} confirmLabel="Archiver" onClose={() => setArchive(null)}
        onConfirm={async (reason) => { await api(`/api/attachments/${archive.id}`, { body: { reason } }); toast('Justificatif archivé'); reload(); }} />
      <TxDetail id={open} onClose={() => setOpen(null)} onChanged={reload} />
    </div>
  );
}
