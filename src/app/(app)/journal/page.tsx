'use client';
import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Filter, Paperclip, Plus, Search, X } from 'lucide-react';
import { qs, useApi } from '@/lib/client';
import { fromCents, toCents } from '@/lib/money';
import { OP_TYPES, opLabel } from '@/lib/optypes';
import { Amount, Badge, Card, Empty, ErrorBox, Field, JustifBadge, Loading, PageHeader, StatusBadge, useApp } from '@/components/ui';
import TxDetail, { fmtDateTime } from '@/components/TxDetail';

const BUCKETS: Record<string, string> = {
  tous: 'Toutes les opérations de la période', entrees: 'Entrées', depenses_effectives: 'Dépenses effectives', depots_bancaires: 'Dépôts bancaires',
  transferts: 'Transferts', prets_accordes: 'Prêts accordés', recouvrements: 'Remboursements de prêts', manquants: 'Manquants', excedents: 'Excédents',
  autres_decaissements: 'Autres décaissements', anomalies: 'Écarts et régularisations', sans_justificatif: 'Sorties sans justificatif complet',
  entrees_externes: 'Entrées externes', retraits_bancaires: 'Retraits bancaires', transferts_entrants: 'Transferts entrants', transferts_sortants: 'Transferts sortants', regularisations: 'Régularisations',
};
const PAGE = 100;

function Journal() {
  const sp = useSearchParams();
  const router = useRouter();
  const { can } = useApp();
  const [f, setF] = useState({
    from: sp.get('from') ?? '', to: sp.get('to') ?? '', currency: sp.get('currency') ?? '', status: sp.get('status') ?? 'all', op_type: sp.get('op_type') ?? '',
    q: sp.get('q') ?? '', beneficiary: sp.get('beneficiary') ?? '', project: sp.get('project') ?? '', justification: sp.get('justification') ?? '', category_id: sp.get('category_id') ?? '', account_id: sp.get('account_id') ?? '',
  });
  const [bucket, setBucket] = useState(sp.get('bucket') ?? '');
  const [categoryName, setCategoryName] = useState(sp.get('category_name') ?? '');
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(sp.get('open'));
  const [showF, setShowF] = useState(false);
  const accounts = useApi<any>('/api/accounts');
  const cats = useApi<any>('/api/categories');
  // Le filtre « rubrique » exige une devise ; à défaut on prend USD.
  const query = qs({ ...f, currency: f.currency || (bucket ? 'USD' : ''), bucket, category_name: categoryName, limit: PAGE, offset: page * PAGE });
  const { data, error, loading, reload } = useApi<any>(`/api/transactions${query}`, [query]);
  const set = (p: Partial<typeof f>) => { setF({ ...f, ...p }); setPage(0); };
  const totals = useMemo(() => {
    const m = new Map<string, bigint>();
    for (const r of data?.rows ?? []) if (r.status === 'valide' && r.cash_delta) m.set(r.currency, (m.get(r.currency) ?? 0n) + toCents(r.cash_delta));
    return [...m.entries()];
  }, [data]);
  const allAccounts = [...(accounts.data?.cash ?? []), ...(accounts.data?.banks ?? [])];

  return (
    <div className="space-y-4">
      <PageHeader title="Journal des transactions" subtitle={data ? `${data.total} opération(s)` : ' '}
        actions={<>
          <button className="btn-outline btn-sm" onClick={() => setShowF(!showF)}><Filter className="h-4 w-4" />Filtres</button>
          {can('write') && <Link className="btn-primary btn-sm" href="/nouvelle-operation"><Plus className="h-4 w-4" />Nouvelle opération</Link>}
        </>} />

      {(bucket || categoryName) && (
        <div className="flex flex-wrap items-center gap-2">
          {bucket && <Badge color="gold">Rubrique : {bucket.split(',').map((b) => BUCKETS[b] ?? b).join(', ')} ({f.currency || 'USD'})</Badge>}
          {categoryName && <Badge color="gold">Catégorie : {categoryName}</Badge>}
          <button className="btn-ghost btn-sm" onClick={() => { setBucket(''); setCategoryName(''); router.replace('/journal'); }}><X className="h-3.5 w-3.5" />Retirer</button>
        </div>
      )}

      <Card>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="relative lg:col-span-2">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input className="input pl-9" placeholder="Rechercher (n°, libellé, bénéficiaire, référence…)" value={f.q} onChange={(e) => set({ q: e.target.value })} />
          </div>
          <input type="date" className="input" value={f.from} onChange={(e) => set({ from: e.target.value })} title="Du" />
          <input type="date" className="input" value={f.to} onChange={(e) => set({ to: e.target.value })} title="Au" />
          <select className="input" value={f.currency} onChange={(e) => set({ currency: e.target.value })}><option value="">Toutes devises</option>{['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select>
          <select className="input" value={f.status} onChange={(e) => set({ status: e.target.value })}><option value="all">Tous statuts</option><option value="valide">Validées</option><option value="en_attente">En attente</option><option value="annulee">Annulées</option></select>
        </div>
        {showF && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <Field label="Type"><select className="input" value={f.op_type} onChange={(e) => set({ op_type: e.target.value })}><option value="">Tous</option>{OP_TYPES.filter((t) => t.effect !== 'action').map((t) => <option key={t.code} value={t.code}>{t.label}</option>)}</select></Field>
            <Field label="Catégorie"><select className="input" value={f.category_id} onChange={(e) => set({ category_id: e.target.value })}><option value="">Toutes</option>{(cats.data?.categories ?? []).filter((c: any) => !c.parent_id).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
            <Field label="Caisse / compte"><select className="input" value={f.account_id} onChange={(e) => set({ account_id: e.target.value })}><option value="">Tous</option>{allAccounts.map((a: any) => <option key={a.id} value={a.id}>{a.name ?? `${a.bank_name} — ${a.account_label}`}</option>)}</select></Field>
            <Field label="Bénéficiaire"><input className="input" value={f.beneficiary} onChange={(e) => set({ beneficiary: e.target.value })} /></Field>
            <Field label="Projet"><input className="input" value={f.project} onChange={(e) => set({ project: e.target.value })} /></Field>
            <Field label="Justification"><select className="input" value={f.justification} onChange={(e) => set({ justification: e.target.value })}><option value="">Toutes</option><option value="justifie">Justifiées</option><option value="partiel">Partielles</option><option value="non_justifie">Non justifiées</option><option value="en_attente">À valider</option></select></Field>
          </div>
        )}
      </Card>

      <ErrorBox>{error}</ErrorBox>
      {loading && !data ? <Loading /> : !data?.rows.length ? <Empty>Aucune opération ne correspond à ces critères.</Empty> : (
        <Card className="overflow-hidden">
          <div className="-m-4 overflow-x-auto">
            <table className="table min-w-[980px]">
              <thead><tr><th>N°</th><th>Date</th><th>Type</th><th>Libellé / bénéficiaire</th><th>Catégorie</th><th className="text-right">Montant</th><th className="text-right">Effet caisse</th><th>Statut</th><th>Justif.</th></tr></thead>
              <tbody>
                {data.rows.map((r: any) => (
                  <tr key={r.id} className={`cursor-pointer ${r.status === 'annulee' ? 'opacity-50' : ''}`} onClick={() => setOpen(r.id)}>
                    <td className="whitespace-nowrap font-mono text-xs">{r.number}</td>
                    <td className="whitespace-nowrap">{fmtDateTime(r.op_date)}</td>
                    <td>{opLabel(r.op_type)}{r.op_type === 'depot_bancaire' && !r.deposit_confirmed && r.status === 'valide' && <Badge color="orange" className="ml-1">non confirmé</Badge>}</td>
                    <td><div className={r.status === 'annulee' ? 'line-through' : ''}>{r.label || '—'}</div><div className="text-xs muted">{r.beneficiary_name}{r.project ? ` · ${r.project}` : ''}</div></td>
                    <td className="text-xs">{r.category ?? '—'}{r.subcategory ? ` › ${r.subcategory}` : ''}</td>
                    <td className="num"><Amount v={r.amount} cur={r.currency} />{r.dest_currency && r.dest_currency !== r.currency && <div className="text-xs muted">→ <Amount v={r.dest_amount} cur={r.dest_currency} /></div>}</td>
                    <td className="num">{r.cash_delta && r.status === 'valide' ? <Amount v={r.cash_delta} cur={r.currency} colored sign /> : <span className="muted">—</span>}</td>
                    <td><StatusBadge status={r.status} /></td>
                    <td className="whitespace-nowrap"><JustifBadge status={r.justification_status} />{r.attachments > 0 && <span className="ml-1 inline-flex items-center text-xs muted"><Paperclip className="h-3 w-3" />{r.attachments}</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm">
            <div className="flex flex-wrap gap-3">{totals.map(([c, v]) => <span key={c}>Effet net sur les caisses (page, validées) : <Amount v={fromCents(v)} cur={c} colored sign /></span>)}</div>
            <div className="flex items-center gap-2">
              <button className="btn-outline btn-sm" disabled={page === 0} onClick={() => setPage(page - 1)}>Précédent</button>
              <span className="muted">{page * PAGE + 1}–{Math.min((page + 1) * PAGE, data.total)} sur {data.total}</span>
              <button className="btn-outline btn-sm" disabled={(page + 1) * PAGE >= data.total} onClick={() => setPage(page + 1)}>Suivant</button>
            </div>
          </div>
        </Card>
      )}
      <TxDetail id={open} onClose={() => setOpen(null)} onChanged={reload} />
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Journal /></Suspense>;
}
