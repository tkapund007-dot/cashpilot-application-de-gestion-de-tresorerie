'use client';
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, ArrowDownRight, ArrowUpRight, Bell, Info, RefreshCcw, Wallet, Landmark, HandCoins, Scale, CheckCircle2, Filter } from 'lucide-react';
import { api, qs, useApi } from '@/lib/client';
import { Amount, Badge, ErrorBox, Loading, PageHeader, useApp } from '@/components/ui';
import Charts from '@/components/Charts';
import { Suspense } from 'react';

const PERIODS = [['today', "Aujourd'hui"], ['yesterday', 'Hier'], ['week', 'Cette semaine'], ['month', 'Ce mois'], ['quarter', 'Ce trimestre'], ['year', 'Cette année'], ['custom', 'Personnalisée']];

function Dashboard() {
  const sp = useSearchParams();
  const router = useRouter();
  const { me, toast, can } = useApp();
  const [period, setPeriod] = useState(sp.get('period') || (me?.workspace.is_demo ? 'custom' : 'today'));
  const [from, setFrom] = useState(sp.get('from') || (me?.workspace.is_demo ? '2026-12-15' : ''));
  const [to, setTo] = useState(sp.get('to') || (me?.workspace.is_demo ? '2026-12-16' : ''));
  const [currency, setCurrency] = useState(sp.get('currency') || 'USD');
  const [cashId, setCashId] = useState('');
  const [beneficiary, setBeneficiary] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [project, setProject] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [showAlerts, setShowAlerts] = useState(!!sp.get('alerts'));
  const cats = useApi<any>('/api/categories');
  const accounts = useApi<any>('/api/accounts');
  const bens = useApi<any>('/api/beneficiaries');
  const query = qs({ period, from: period === 'custom' ? from : undefined, to: period === 'custom' ? to : undefined, currency, cash_id: cashId, beneficiary, category_id: categoryId, project });
  const { data, error, loading, reload } = useApi<any>(period === 'custom' && !from ? null : `/api/dashboard${query}`, [query]);

  useEffect(() => {
    // Génère les opérations récurrentes échues (en attente de validation)
    if (can('write')) api('/api/dashboard', { method: 'POST' }).then((r: any) => r.created?.length && toast(`${r.created.length} opération(s) récurrente(s) générée(s) en attente de validation`, 'info')).catch(() => {});
  }, [can, toast]);

  const k = data?.kpis;
  const link = useMemo(() => (data ? `from=${data.range.from}&to=${data.range.to}&currency=${currency}` : ''), [data, currency]);
  const go = (q: string) => router.push(`/journal?${link}&${q}`);

  const kpiCards = k ? [
    { label: "Solde d'ouverture", v: k.opening, icon: Wallet, tone: 'navy', onClick: () => router.push('/caisses'), hint: 'Solde théorique au début de la période (jamais compté comme une entrée)' },
    { label: 'Total des entrées', v: k.total_entrees, icon: ArrowDownRight, tone: 'green', onClick: () => go('bucket=entrees') },
    { label: 'Total des fonds à gérer', v: k.fonds_a_gerer, icon: Wallet, tone: 'gold', onClick: () => go('bucket=tous'), hint: "Solde d'ouverture + entrées de la période" },
    { label: 'Dépenses effectives', v: k.depenses_effectives, icon: ArrowUpRight, tone: 'red', onClick: () => go('bucket=depenses_effectives') },
    { label: 'Dépôts bancaires', v: k.depots_bancaires, icon: Landmark, tone: 'navy', onClick: () => go('bucket=depots_bancaires') },
    { label: 'Transferts', v: k.transferts_total, icon: RefreshCcw, tone: 'navy', onClick: () => go('bucket=transferts'), hint: 'Transferts internes entrants/sortants et retraits bancaires (ne sont pas des dépenses)' },
    { label: 'Prêts accordés', v: k.prets_accordes, icon: HandCoins, tone: 'orange', onClick: () => go('bucket=prets_accordes') },
    { label: 'Créances à recouvrer', v: k.receivables, icon: HandCoins, tone: 'gold', onClick: () => router.push('/prets') },
    { label: 'Remboursements reçus', v: k.remboursements_recus, icon: ArrowDownRight, tone: 'green', onClick: () => go('bucket=recouvrements') },
    { label: 'Manquants à justifier', v: k.manquants, icon: AlertTriangle, tone: 'orange', onClick: () => go('bucket=manquants') },
    { label: 'Solde théorique en espèces', v: k.closing, icon: Wallet, tone: 'green', big: true, onClick: () => go('bucket=tous') },
    { label: 'Solde physique déclaré', v: k.physical, icon: Scale, tone: 'navy', onClick: () => router.push('/rapprochement'), hint: k.physical_date ? `Dernier comptage : ${k.physical_date.split('-').reverse().join('/')}` : 'Aucun comptage sur la période' },
    { label: 'Écart de caisse', v: k.gap, icon: Scale, tone: k.gap && k.gap !== '0.00' ? 'red' : 'green', sign: true, onClick: () => router.push('/rapprochement') },
  ] : [];

  return (
    <div>
      <PageHeader
        title="Tableau de bord"
        subtitle={data ? `${data.label} · Devise ${currency}${data.scope?.length ? ` · ${data.scope.length} caisse(s)` : ''}` : 'Synthèse de trésorerie'}
        actions={<>
          <button className="btn-outline btn-sm" onClick={() => setShowAlerts((s) => !s)}><Bell className="h-4 w-4" /> Alertes {data?.alerts?.length ? <Badge color={data.alerts.some((a: any) => a.level === 'danger') ? 'red' : 'orange'}>{data.alerts.length}</Badge> : null}</button>
          <button className="btn-outline btn-sm" onClick={reload}><RefreshCcw className="h-4 w-4" /> Actualiser</button>
        </>}
      />

      {/* Filtres */}
      <div className="card mb-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1">
            {PERIODS.map(([kk, l]) => (
              <button key={kk} onClick={() => setPeriod(kk)} className={`rounded-full px-3 py-1 text-xs font-medium ${period === kk ? 'bg-navy-800 text-white dark:bg-navy-600' : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-navy-800 dark:text-slate-200'}`}>{l}</button>
            ))}
          </div>
          {period === 'custom' && <>
            <input type="date" className="input w-auto py-1" value={from} onChange={(e) => setFrom(e.target.value)} />
            <span className="text-xs muted">au</span>
            <input type="date" className="input w-auto py-1" value={to} onChange={(e) => setTo(e.target.value)} />
          </>}
          <select className="input w-auto py-1" value={currency} onChange={(e) => { setCurrency(e.target.value); setCashId(''); }}>
            {['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}
          </select>
          <button className="btn-ghost btn-sm" onClick={() => setShowFilters((s) => !s)}><Filter className="h-4 w-4" /> Plus de filtres</button>
        </div>
        {showFilters && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <select className="input" value={cashId} onChange={(e) => setCashId(e.target.value)}>
              <option value="">Toutes les caisses {currency}</option>
              {accounts.data?.cash.filter((c: any) => c.currency === currency).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <input className="input" list="dash-bens" placeholder="Bénéficiaire" value={beneficiary} onChange={(e) => setBeneficiary(e.target.value)} />
            <datalist id="dash-bens">{bens.data?.beneficiaries.map((b: any) => <option key={b.id} value={b.name} />)}</datalist>
            <select className="input" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Toutes les catégories</option>
              {cats.data?.categories.filter((c: any) => !c.parent_id).map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <input className="input" list="dash-proj" placeholder="Projet ou mission" value={project} onChange={(e) => setProject(e.target.value)} />
            <datalist id="dash-proj">{bens.data?.projects.map((p: string) => <option key={p} value={p} />)}</datalist>
          </div>
        )}
      </div>

      <ErrorBox>{error}</ErrorBox>
      {loading && !data && <Loading />}

      {showAlerts && data && (
        <div className="card mb-4 divide-y divide-slate-100 dark:divide-navy-800">
          <div className="px-4 py-3 text-sm font-semibold">Alertes et contrôles ({data.alerts.length})</div>
          {data.alerts.length === 0 && <div className="flex items-center gap-2 px-4 py-3 text-sm text-emerald-600"><CheckCircle2 className="h-4 w-4" /> Aucune alerte.</div>}
          {data.alerts.map((a: any, i: number) => (
            <Link key={i} href={a.link ?? '#'} className="flex items-start gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-navy-800/50">
              {a.level === 'danger' ? <AlertTriangle className="mt-0.5 h-4 w-4 text-red-600" /> : a.level === 'warning' ? <AlertTriangle className="mt-0.5 h-4 w-4 text-orange-500" /> : <Info className="mt-0.5 h-4 w-4 text-navy-500" />}
              <div><div className="text-sm font-medium">{a.title}</div><div className="text-xs muted">{a.detail}</div></div>
            </Link>
          ))}
        </div>
      )}

      {k && (
        <>
          {k.filtered && <div className="mb-3 rounded-lg bg-navy-50 px-3 py-2 text-xs text-navy-800 dark:bg-navy-800/50 dark:text-navy-100">Filtres bénéficiaire/catégorie/projet actifs : les totaux de flux sont filtrés ; les soldes restent ceux de l’ensemble des caisses.</div>}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
            {kpiCards.map((c) => (
              <button key={c.label} onClick={c.onClick} title={c.hint} className={`card group p-3 text-left transition hover:-translate-y-0.5 hover:shadow-md ${c.big ? 'ring-2 ring-emerald-500/30' : ''}`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium muted">{c.label}</span>
                  <c.icon className={`h-4 w-4 ${c.tone === 'green' ? 'text-emerald-600' : c.tone === 'red' ? 'text-red-600' : c.tone === 'orange' ? 'text-orange-500' : c.tone === 'gold' ? 'text-gold-500' : 'text-navy-500'}`} />
                </div>
                <div className={`mt-1 text-lg font-semibold sm:text-xl ${c.tone === 'green' ? 'pos' : c.tone === 'red' ? 'neg' : c.tone === 'orange' ? 'warn' : c.tone === 'gold' ? 'text-gold-600 dark:text-gold-300' : 'text-navy-900 dark:text-white'}`}>
                  {c.v === null ? <span className="text-sm font-normal muted">Non déclaré</span> : <Amount v={c.v} cur={currency} sign={(c as any).sign} />}
                </div>
                {c.hint && <div className="mt-0.5 line-clamp-1 text-[10px] muted">{c.hint}</div>}
              </button>
            ))}
            <button onClick={() => go('bucket=tous')} className="card p-3 text-left hover:shadow-md">
              <span className="text-xs font-medium muted">Transactions</span>
              <div className="mt-1 text-xl font-semibold">{k.tx_count}</div>
              <div className="text-[10px] muted">{k.pending ? `${k.pending} en attente de validation` : 'validées sur la période'}</div>
            </button>
            <button onClick={() => go('bucket=sans_justificatif')} className="card p-3 text-left hover:shadow-md">
              <span className="text-xs font-medium muted">Sans justificatif</span>
              <div className={`mt-1 text-xl font-semibold ${k.unjustified ? 'warn' : 'pos'}`}>{k.unjustified}</div>
              <div className="text-[10px] muted">décaissement(s) à justifier</div>
            </button>
          </div>

          <div className={`mt-3 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs ${k.check_ok ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300' : 'bg-red-50 text-red-700'}`}>
            {k.check_ok ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            <span>Contrôle :</span>
            <b><Amount v={k.fonds_a_gerer} cur={currency} /></b> =
            dépôts <Amount v={k.depots_bancaires} cur={currency} /> + autres décaissements <Amount v={k.autres_decaissements} cur={currency} />
            {k.transferts_sortants !== '0.00' && <> + transferts <Amount v={k.transferts_sortants} cur={currency} /></>}
            {' '}+ manquants <Amount v={k.manquants} cur={currency} /> + solde final <Amount v={k.closing} cur={currency} />
            {(k.excedents !== '0.00' || k.regularisations !== '0.00') && <> (excédents <Amount v={k.excedents} cur={currency} />, régularisations <Amount v={k.regularisations} cur={currency} sign />)</>}
            <span className="font-semibold">{k.check_ok ? '✔ Égalité vérifiée' : '✖ Égalité non vérifiée'}</span>
          </div>

          <div className="mt-4 grid gap-3 md:grid-cols-3">
            <div className="card p-3"><div className="text-xs muted">Trésorerie physique (espèces)</div><div className="text-lg font-semibold pos"><Amount v={k.closing} cur={currency} /></div></div>
            <div className="card p-3"><div className="text-xs muted">Avoirs bancaires théoriques (non confirmés sans relevé)</div><div className="text-lg font-semibold text-navy-800 dark:text-white"><Amount v={k.bank_theoretical} cur={currency} /></div></div>
            <div className="card p-3"><div className="text-xs muted">Créances / dépenses définitives de la période</div><div className="text-lg font-semibold"><Amount v={k.receivables} cur={currency} /> <span className="text-sm muted">/</span> <span className="neg"><Amount v={k.depenses_effectives} cur={currency} /></span></div></div>
          </div>

          <h2 className="mb-3 mt-6 text-base font-semibold text-navy-900 dark:text-white">Analyse financière</h2>
          <Charts charts={data.charts} currency={currency} linkBase={link} />
        </>
      )}
    </div>
  );
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Dashboard /></Suspense>;
}
