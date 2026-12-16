'use client';
import { useState } from 'react';
import { Search } from 'lucide-react';
import { qs, useApi } from '@/lib/client';
import { opLabel } from '@/lib/optypes';
import { Amount, Badge, Card, Empty, ErrorBox, Loading, PageHeader, Tabs } from '@/components/ui';
import TxDetail, { fmtDateTime } from '@/components/TxDetail';

const ENTITIES: Record<string, string> = { transaction: 'Opération', cloture: 'Clôture', pret: 'Prêt', justificatif: 'Justificatif', compte_bancaire: 'Compte bancaire', caisse: 'Caisse', categorie: 'Catégorie', parametres: 'Paramètres', utilisateur: 'Utilisateur', rapport: 'Rapport', sauvegarde: 'Sauvegarde', espace: 'Espace', recurrence: 'Récurrence', taux: 'Taux de change', securite: 'Sécurité' };
const REPORT_TYPES: Record<string, string> = { synthetique: 'Synthétique', detaille: 'Détaillé', hierarchie: 'Note à la hiérarchie', whatsapp: 'WhatsApp', periodique: 'Périodique' };

function short(v: any) {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s.length > 220 ? `${s.slice(0, 220)}…` : s;
}

export default function Historique() {
  const [tab, setTab] = useState('audit');
  const [entity, setEntity] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const url = tab === 'audit' ? `/api/audit${qs({ entity, q })}` : `/api/audit?kind=${tab}`;
  const { data, error, reload } = useApi<any>(url, [url]);

  return (
    <div className="space-y-4">
      <PageHeader title="Historique et archives" subtitle="Journal d’audit en ajout seul : aucune entrée ne peut être modifiée ni supprimée." />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'audit', label: 'Journal d’audit' }, { key: 'archives', label: 'Opérations annulées' }, { key: 'logins', label: 'Connexions' }, { key: 'reports', label: 'Rapports générés' }]} />
      {tab === 'audit' && (
        <div className="flex flex-wrap gap-2">
          <select className="input w-auto" value={entity} onChange={(e) => setEntity(e.target.value)}><option value="">Tous les objets</option>{Object.entries(ENTITIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <div className="relative min-w-[240px] flex-1"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" /><input className="input pl-9" placeholder="Utilisateur, motif, valeur…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>
      )}
      <ErrorBox>{error}</ErrorBox>
      {!data ? <Loading /> : tab === 'audit' ? (
        !data.logs?.length ? <Empty>Aucune entrée.</Empty> : (
          <Card><div className="-m-4 overflow-x-auto"><table className="table min-w-[960px]">
            <thead><tr><th>Date</th><th>Utilisateur</th><th>Objet</th><th>Action</th><th>Ancienne valeur</th><th>Nouvelle valeur</th><th>Motif</th></tr></thead>
            <tbody>{data.logs.map((l: any) => (
              <tr key={l.id}>
                <td className="whitespace-nowrap text-xs">{fmtDateTime(l.created_at)}</td>
                <td className="text-xs">{l.user_name ?? '—'}{l.ip && <div className="muted">{l.ip}</div>}</td>
                <td><Badge color="blue">{ENTITIES[l.entity] ?? l.entity}</Badge>{l.entity === 'transaction' && l.entity_id && <button className="ml-1 text-xs underline" onClick={() => setOpen(l.entity_id)}>voir</button>}</td>
                <td className="text-xs">{String(l.action).replace(/_/g, ' ')}</td>
                <td className="max-w-[260px] break-words font-mono text-[11px] neg">{short(l.old_value)}</td>
                <td className="max-w-[260px] break-words font-mono text-[11px] pos">{short(l.new_value)}</td>
                <td className="text-xs">{l.reason ?? ''}</td>
              </tr>))}
            </tbody></table></div></Card>
        )
      ) : tab === 'archives' ? (
        !data.cancelled?.length ? <Empty>Aucune opération annulée.</Empty> : (
          <Card><div className="-m-4 overflow-x-auto"><table className="table min-w-[860px]">
            <thead><tr><th>N°</th><th>Date</th><th>Type</th><th>Libellé</th><th className="text-right">Montant</th><th>Motif d’annulation</th><th>Annulée le</th></tr></thead>
            <tbody>{data.cancelled.map((t: any) => (
              <tr key={t.id} className="cursor-pointer" onClick={() => setOpen(t.id)}>
                <td className="font-mono text-xs">{t.number}</td><td>{fmtDateTime(t.op_date)}</td><td>{opLabel(t.op_type)}</td><td>{t.label}<div className="text-xs muted">{t.beneficiary_name}</div></td>
                <td className="num"><Amount v={t.amount} cur={t.currency} /></td><td className="text-xs">{t.cancel_reason}</td><td className="text-xs">{fmtDateTime(t.updated_at)}</td>
              </tr>))}
            </tbody></table></div></Card>
        )
      ) : tab === 'logins' ? (
        !data.logins?.length ? <Empty>Aucune connexion enregistrée.</Empty> : (
          <Card><div className="-m-4 overflow-x-auto"><table className="table">
            <thead><tr><th>Date</th><th>Compte</th><th>Résultat</th><th>Adresse IP</th><th>Navigateur</th></tr></thead>
            <tbody>{data.logins.map((l: any) => (
              <tr key={l.id}><td className="whitespace-nowrap text-xs">{fmtDateTime(l.created_at)}</td><td className="text-xs">{l.email}</td>
                <td>{l.success ? <Badge color="green">{l.reason || 'Réussie'}</Badge> : <Badge color="red">{l.reason || 'Échec'}</Badge>}</td>
                <td className="text-xs">{l.ip}</td><td className="max-w-[320px] truncate text-xs muted">{l.user_agent}</td></tr>))}
            </tbody></table></div></Card>
        )
      ) : (
        !data.reports?.length ? <Empty>Aucun rapport généré.</Empty> : (
          <Card><div className="-m-4 overflow-x-auto"><table className="table">
            <thead><tr><th>Date</th><th>Rapport</th><th>Format</th><th>Période</th><th>Devise</th><th>Par</th><th>Empreinte SHA-256</th></tr></thead>
            <tbody>{data.reports.map((r: any) => (
              <tr key={r.id}><td className="whitespace-nowrap text-xs">{fmtDateTime(r.generated_at)}</td><td>{REPORT_TYPES[r.report_type] ?? r.report_type}</td><td><Badge>{String(r.format).toUpperCase()}</Badge></td>
                <td className="text-xs">{String(r.period_start).slice(0, 10).split('-').reverse().join('/')} → {String(r.period_end).slice(0, 10).split('-').reverse().join('/')}</td><td>{r.currency}</td><td className="text-xs">{r.full_name}</td><td className="font-mono text-[10px] muted">{String(r.sha256 ?? '').slice(0, 16)}…</td></tr>))}
            </tbody></table></div></Card>
        )
      )}
      <TxDetail id={open} onClose={() => setOpen(null)} onChanged={reload} />
    </div>
  );
}
