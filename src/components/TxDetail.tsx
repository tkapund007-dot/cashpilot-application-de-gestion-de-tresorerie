'use client';
/** Fiche détaillée d'une opération : écritures, justificatifs, historique, actions. */
import { useRef, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, Copy, Eye, Paperclip, Pencil, Repeat, XCircle, Download, Landmark } from 'lucide-react';
import { api, download, useApi } from '@/lib/client';
import { opLabel, JUSTIF_LABELS } from '@/lib/optypes';
import { Amount, Badge, ErrorBox, Field, JustifBadge, Loading, Modal, ReasonModal, Spinner, StatusBadge, useApp } from '@/components/ui';
import { DOC_TYPES_CLIENT } from '@/components/docTypes';

const KIND_LABELS: Record<string, string> = { cash: 'Caisse', bank: 'Banque', third_party_bank: 'Banque (tiers)', external: 'Extérieur (provenance)', expense: 'Charge / dépense', receivable: 'Créance', gap: 'Écart de caisse', fx: 'Change' };
const FIELD_LABELS: Record<string, string> = { op_date: 'Date', op_type: 'Type', amount: 'Montant', currency: 'Devise', label: 'Libellé', beneficiary_name: 'Bénéficiaire', category_id: 'Catégorie', subcategory_id: 'Sous-catégorie', source_id: 'Source', dest_id: 'Destination', status: 'Statut', justification_status: 'Justification', reference: 'Référence', project: 'Projet', observations: 'Observations', payment_method: 'Mode de paiement', authorized_by: 'Autorisé par', dest_amount: 'Montant reçu', exchange_rate: 'Taux' };
const ACTION_LABELS: Record<string, string> = { creation: 'Création', modification: 'Modification', annulation: 'Annulation', validation: 'Validation', justification: 'Justification', confirmation_depot: 'Confirmation du dépôt', consultation: 'Consultation' };

export function fmtDateTime(s?: string | null) {
  if (!s) return '—';
  const t = String(s).replace(' ', 'T');
  const [d, h] = t.split('T');
  return `${d.split('-').reverse().join('/')}${h ? ` ${h.slice(0, 5)}` : ''}`;
}

function val(v: any) {
  if (v === null || v === undefined || v === '') return '∅';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export default function TxDetail({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const { can, toast } = useApp();
  const { data, error, reload } = useApi<any>(id ? `/api/transactions/${id}` : null, [id]);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [recurOpen, setRecurOpen] = useState(false);
  const [freq, setFreq] = useState('mensuelle');
  const [next, setNext] = useState('');
  const [docType, setDocType] = useState('recu');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const t = data?.tx;
  const changed = () => { reload(); onChanged(); };
  const act = async (body: any, msg: string) => {
    setBusy(true);
    try { await api(`/api/transactions/${id}/action`, { body }); toast(msg); changed(); } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setBusy(true);
    try {
      const f = new FormData(); Array.from(files).forEach((x) => f.append('file', x)); f.set('transaction_id', id!); f.set('doc_type', docType);
      await api('/api/attachments', { form: f }); toast('Justificatif joint'); changed();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
  };

  return (
    <Modal open={!!id} onClose={onClose} wide title={t ? <span className="flex items-center gap-2">{t.number} <StatusBadge status={t.status} /></span> : 'Opération'}>
      {error && <ErrorBox>{error}</ErrorBox>}
      {!t ? <Loading /> : (
        <div className="space-y-4 text-sm">
          <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            <Info k="Type" v={opLabel(t.op_type)} />
            <Info k="Date et heure" v={fmtDateTime(t.op_date)} />
            <Info k="Montant" v={<Amount v={t.amount} cur={t.currency} className="font-semibold" />} />
            {t.dest_currency && t.dest_currency !== t.currency && <Info k="Montant reçu" v={<><Amount v={t.dest_amount} cur={t.dest_currency} /> (taux {t.exchange_rate})</>} />}
            <Info k="Bénéficiaire" v={t.beneficiary_name} />
            <Info k="Libellé" v={t.label} />
            <Info k="Mode de paiement" v={t.payment_method} />
            <Info k="Référence" v={t.reference} />
            <Info k="Projet" v={t.project} />
            <Info k="Autorisé par" v={t.authorized_by} />
            {t.third_party_bank && <Info k="Banque du tiers" v={t.third_party_bank} />}
            {t.op_type === 'depot_bancaire' && <Info k="Dépôt confirmé" v={t.deposit_confirmed ? <Badge color="green">Confirmé</Badge> : <Badge color="orange">Non confirmé</Badge>} />}
            <Info k="Justification" v={<JustifBadge status={t.justification_status} />} />
            <Info k="Saisi par" v={`${t.created_by_name ?? '—'} le ${fmtDateTime(t.created_at)}`} />
            {t.validated_by_name && <Info k="Validé par" v={`${t.validated_by_name} le ${fmtDateTime(t.validated_at)}`} />}
            {t.observations && <Info k="Observations" v={t.observations} wide />}
            {t.cancel_reason && <Info k="Motif d’annulation" v={<span className="neg">{t.cancel_reason}</span>} wide />}
          </div>

          <div>
            <h4 className="mb-1 font-semibold">Écritures (partie double)</h4>
            <table className="table">
              <thead><tr><th>Compte</th><th>Nature</th><th className="text-right">Montant</th></tr></thead>
              <tbody>{data.entries.map((e: any, i: number) => <tr key={i}><td>{e.account_name ?? '—'}</td><td>{KIND_LABELS[e.account_kind] ?? e.account_kind}</td><td className="num"><Amount v={e.amount} cur={e.currency} colored sign /></td></tr>)}</tbody>
            </table>
            {t.status !== 'valide' && <p className="mt-1 text-xs warn">Ces écritures n’ont aucun effet sur les soldes tant que l’opération n’est pas validée.</p>}
          </div>

          <div>
            <h4 className="mb-1 font-semibold">Justificatifs ({data.attachments.length})</h4>
            {data.attachments.length === 0 ? <p className="muted">Aucun justificatif joint.</p> : (
              <ul className="space-y-1">{data.attachments.map((a: any) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2">
                  <Badge color="blue">{DOC_TYPES_CLIENT[a.doc_type] ?? a.doc_type}</Badge><span>{a.filename}</span><span className="text-xs muted">{Math.round(a.size_bytes / 1024)} Ko</span>
                  <button className="btn-ghost btn-sm" onClick={() => download(`/api/attachments/${a.id}`, undefined, true).catch((e) => toast(e.message, 'error'))}><Eye className="h-4 w-4" />Voir</button>
                  <button className="btn-ghost btn-sm" onClick={() => download(`/api/attachments/${a.id}?download=1`).catch((e) => toast(e.message, 'error'))}><Download className="h-4 w-4" /></button>
                </li>))}
              </ul>
            )}
            {can('write') && t.status !== 'annulee' && (
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <select className="input w-auto" value={docType} onChange={(e) => setDocType(e.target.value)}>{Object.entries(DOC_TYPES_CLIENT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
                <input ref={fileRef} type="file" className="hidden" multiple accept="image/*,application/pdf" capture="environment" onChange={(e) => upload(e.target.files)} />
                <button className="btn-outline btn-sm" disabled={busy} onClick={() => fileRef.current?.click()}><Paperclip className="h-4 w-4" />Joindre</button>
                <select className="input w-auto" value={t.justification_status} onChange={(e) => act({ action: 'justification', status: e.target.value }, 'Statut de justification mis à jour')}>
                  {Object.entries(JUSTIF_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </div>
            )}
          </div>

          <div>
            <h4 className="mb-1 font-semibold">Historique des modifications</h4>
            <ul className="space-y-2">{data.history.map((h: any) => (
              <li key={h.id} className="rounded-lg border border-slate-200 p-2 dark:border-navy-800">
                <div className="flex flex-wrap justify-between gap-2 text-xs"><b>{ACTION_LABELS[h.action] ?? h.action}</b><span className="muted">{h.user_name} — {fmtDateTime(h.created_at)}</span></div>
                {h.reason && <div className="text-xs">Motif : {h.reason}</div>}
                {h.action === 'modification' && h.old_value && h.new_value && (
                  <table className="mt-1 w-full text-xs"><tbody>{Object.keys(h.new_value).map((k) => <tr key={k}><td className="pr-2 muted">{FIELD_LABELS[k] ?? k}</td><td className="neg line-through">{val(h.old_value[k])}</td><td className="pl-2 pos">{val(h.new_value[k])}</td></tr>)}</tbody></table>
                )}
              </li>))}
            </ul>
          </div>

          <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3 dark:border-navy-800">
            {can('validate') && t.status === 'en_attente' && <button className="btn-success btn-sm" disabled={busy} onClick={() => act({ action: 'validate' }, 'Opération validée')}><CheckCircle2 className="h-4 w-4" />Valider</button>}
            {can('write') && t.status !== 'annulee' && <Link className="btn-outline btn-sm" href={`/nouvelle-operation?edit=${t.id}`}><Pencil className="h-4 w-4" />Corriger</Link>}
            {can('write') && <Link className="btn-outline btn-sm" href={`/nouvelle-operation?duplicate=${t.id}`}><Copy className="h-4 w-4" />Dupliquer</Link>}
            {can('write') && t.status !== 'annulee' && <button className="btn-outline btn-sm" onClick={() => setRecurOpen(true)}><Repeat className="h-4 w-4" />Rendre récurrente</button>}
            {t.op_type === 'depot_bancaire' && can('close') && t.status === 'valide' && <button className="btn-outline btn-sm" disabled={busy} onClick={() => act({ action: 'confirm_deposit', confirmed: !t.deposit_confirmed }, t.deposit_confirmed ? 'Confirmation retirée' : 'Dépôt confirmé par la banque')}><Landmark className="h-4 w-4" />{t.deposit_confirmed ? 'Retirer la confirmation' : 'Confirmer le dépôt'}</button>}
            {can('write') && t.status !== 'annulee' && <button className="btn-outline btn-sm text-red-600" onClick={() => setCancelOpen(true)}><XCircle className="h-4 w-4" />Annuler l’opération</button>}
          </div>
        </div>
      )}
      <ReasonModal open={cancelOpen} title={`Annuler ${t?.number ?? ''}`} label="Motif de l’annulation" confirmLabel="Annuler l’opération" danger onClose={() => setCancelOpen(false)}
        onConfirm={async (reason) => { await api(`/api/transactions/${id}/action`, { body: { action: 'cancel', reason } }); toast('Opération annulée : elle reste consultable dans les archives'); changed(); }}>
        <p className="text-sm">L’opération ne sera pas supprimée : elle sera marquée « Annulée », exclue des soldes, et conservée dans l’historique avec votre motif.</p>
      </ReasonModal>
      <Modal open={recurOpen} onClose={() => setRecurOpen(false)} title="Opération récurrente" footer={<>
        <button className="btn-outline" onClick={() => setRecurOpen(false)}>Fermer</button>
        <button className="btn-primary" disabled={!next || busy} onClick={async () => { await act({ action: 'recurring', frequency: freq, next_date: next }, 'Récurrence créée (les opérations générées seront en attente de validation)'); setRecurOpen(false); }}>{busy && <Spinner />}Créer</button>
      </>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Fréquence"><select className="input" value={freq} onChange={(e) => setFreq(e.target.value)}><option value="quotidienne">Quotidienne</option><option value="hebdomadaire">Hebdomadaire</option><option value="mensuelle">Mensuelle</option></select></Field>
          <Field label="Prochaine échéance"><input type="date" className="input" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        </div>
      </Modal>
    </Modal>
  );
}

function Info({ k, v, wide }: { k: string; v: any; wide?: boolean }) {
  return <div className={wide ? 'sm:col-span-2' : ''}><div className="text-xs muted">{k}</div><div>{v || v === 0 ? v : '—'}</div></div>;
}
