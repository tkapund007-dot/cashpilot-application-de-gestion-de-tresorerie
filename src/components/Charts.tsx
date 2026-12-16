'use client';
/** Les 9 graphiques d'analyse financière (Recharts), cliquables vers les transactions sous-jacentes. */
import { useRouter } from 'next/navigation';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip, Legend, BarChart, Bar, XAxis, YAxis, CartesianGrid, LineChart, Line, AreaChart, Area } from 'recharts';
import { Info } from 'lucide-react';
import { fmt } from '@/lib/client';
import { useApp } from './ui';

export const PALETTE = ['#34558f', '#c9a14a', '#059669', '#dc2626', '#ea580c', '#5371b2', '#7c3aed', '#0891b2', '#a16207', '#be185d', '#475569', '#65a30d'];

function ChartCard({ title, basis, children, className = '' }: { title: string; basis: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={`card flex flex-col p-4 ${className}`}>
      <div className="mb-2 flex items-start justify-between gap-2">
        <h3 className="text-sm font-semibold text-navy-900 dark:text-white">{title}</h3>
        <span className="group relative">
          <Info className="h-4 w-4 cursor-help text-slate-400" />
          <span className="pointer-events-none absolute right-0 top-5 z-10 hidden w-64 rounded-lg bg-navy-900 p-2 text-xs text-white shadow-lg group-hover:block">{basis}</span>
        </span>
      </div>
      <p className="mb-2 text-[11px] leading-snug muted">Base : {basis}</p>
      <div className="min-h-[240px] flex-1">{children}</div>
    </section>
  );
}

function NoData() {
  return <div className="flex h-full min-h-[200px] items-center justify-center text-sm muted">Aucune donnée sur la période</div>;
}

export default function Charts({ charts, currency, linkBase }: { charts: any; currency: string; linkBase: string }) {
  const router = useRouter();
  const { hidden } = useApp();
  const money = (v: number) => (hidden ? '••••' : fmt(String(v.toFixed(2)), currency, { decimals: false }));
  const tip = (v: any, n: any, p: any) => [`${money(Number(v))}${p?.payload?.pct !== undefined ? ` (${String(p.payload.pct).replace('.', ',')} %)` : ''}`, n];
  const go = (q: string) => router.push(`/journal?${linkBase}&${q}`);
  const axis = { fontSize: 11, fill: '#94a3b8' };
  const short = (v: number) => (hidden ? '' : Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)} M` : Math.abs(v) >= 1e3 ? `${Math.round(v / 1e3)} k` : String(v));

  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      <ChartCard title="1. Dépenses effectives par catégorie" basis={charts.bases.expensesByCategory}>
        {charts.expensesByCategory.length ? (
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie data={charts.expensesByCategory} dataKey="value" nameKey="name" outerRadius={85} label={false} onClick={(d: any) => go(`bucket=depenses_effectives&category_name=${encodeURIComponent(d.name)}`)} className="cursor-pointer">
                {charts.expensesByCategory.map((_: any, i: number) => <Cell key={i} fill={PALETTE[i % PALETTE.length]} />)}
              </Pie>
              <Tooltip formatter={tip} />
              <Legend wrapperStyle={{ fontSize: 11 }} formatter={(name: any, e: any) => (hidden ? name : `${name} (${String(e?.payload?.pct ?? '').replace('.', ',')} %)`)} />
            </PieChart>
          </ResponsiveContainer>
        ) : <NoData />}
      </ChartCard>

      <ChartCard title="2. Répartition des fonds" basis={charts.bases.allocation}>
        {charts.allocation.length ? (
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie data={charts.allocation} dataKey="value" nameKey="name" innerRadius={55} outerRadius={90} paddingAngle={1} onClick={(d: any) => d.key !== 'closing' ? go(`bucket=${d.key}`) : router.push('/caisses')} className="cursor-pointer">
                {charts.allocation.map((a: any, i: number) => <Cell key={i} fill={a.key === 'closing' ? '#059669' : a.key === 'manquants' ? '#ea580c' : PALETTE[i % PALETTE.length]} />)}
              </Pie>
              <Tooltip formatter={tip} />
              <Legend wrapperStyle={{ fontSize: 11 }} />
            </PieChart>
          </ResponsiveContainer>
        ) : <NoData />}
      </ChartCard>

      <ChartCard title="3. Entrées et sorties par jour" basis={charts.bases.series}>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={charts.series} onClick={(e: any) => e?.activePayload && router.push(`/journal?from=${e.activePayload[0].payload.date}&to=${e.activePayload[0].payload.date}&currency=${currency}`)}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.5} />
            <XAxis dataKey="label" tick={axis} />
            <YAxis tick={axis} tickFormatter={short} width={45} />
            <Tooltip formatter={tip} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="entrees" name="Entrées" fill="#059669" radius={[3, 3, 0, 0]} className="cursor-pointer" />
            <Bar dataKey="sorties" name="Sorties" fill="#dc2626" radius={[3, 3, 0, 0]} className="cursor-pointer" />
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="4. Évolution du solde de caisse" basis={charts.bases.balance}>
        <ResponsiveContainer width="100%" height={260}>
          <AreaChart data={charts.series}>
            <defs><linearGradient id="g1" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#34558f" stopOpacity={0.4} /><stop offset="100%" stopColor="#34558f" stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.5} />
            <XAxis dataKey="label" tick={axis} />
            <YAxis tick={axis} tickFormatter={short} width={45} />
            <Tooltip formatter={tip} />
            <Area type="monotone" dataKey="solde" name="Solde théorique" stroke="#34558f" strokeWidth={2} fill="url(#g1)" />
          </AreaChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="5. Dépôts par banque" basis={charts.bases.depositsByBank}>
        {charts.depositsByBank.length ? (
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={charts.depositsByBank} layout="vertical" margin={{ left: 10 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.5} />
              <XAxis type="number" tick={axis} tickFormatter={short} />
              <YAxis type="category" dataKey="name" tick={axis} width={90} />
              <Tooltip formatter={tip} />
              <Bar dataKey="value" name="Dépôts" fill="#34558f" radius={[0, 4, 4, 0]} onClick={() => go('bucket=depots_bancaires')} className="cursor-pointer" label={hidden ? false : { position: 'insideRight', fill: '#fff', fontSize: 10, formatter: (v: any) => short(Number(v)) }} />
            </BarChart>
          </ResponsiveContainer>
        ) : <NoData />}
      </ChartCard>

      <ChartCard title="6. Dix principaux bénéficiaires" basis={charts.bases.topBeneficiaries}>
        {charts.topBeneficiaries.length ? (
          <ResponsiveContainer width="100%" height={Math.max(240, charts.topBeneficiaries.length * 28)}>
            <BarChart data={charts.topBeneficiaries} layout="vertical" margin={{ left: 10 }}>
              <XAxis type="number" tick={axis} tickFormatter={short} />
              <YAxis type="category" dataKey="name" tick={axis} width={110} />
              <Tooltip formatter={tip} />
              <Bar dataKey="value" name="Décaissements" fill="#c9a14a" radius={[0, 4, 4, 0]} onClick={(d: any) => go(`beneficiary=${encodeURIComponent(d.name)}`)} className="cursor-pointer" />
            </BarChart>
          </ResponsiveContainer>
        ) : <NoData />}
      </ChartCard>

      <ChartCard title="7. Suivi des créances" basis={charts.bases.loans}>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={[{ name: 'Accordé', value: charts.loans.accorde }, { name: 'Remboursé', value: charts.loans.rembourse }, { name: 'Restant à recouvrer', value: charts.loans.restant }]} onClick={() => router.push('/prets')}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.5} />
            <XAxis dataKey="name" tick={axis} />
            <YAxis tick={axis} tickFormatter={short} width={45} />
            <Tooltip formatter={tip} />
            <Bar dataKey="value" name="Montant" radius={[4, 4, 0, 0]} className="cursor-pointer">
              <Cell fill="#34558f" /><Cell fill="#059669" /><Cell fill="#ea580c" />
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="8. Suivi des anomalies" basis={charts.bases.anomalies}>
        <ResponsiveContainer width="100%" height={260}>
          <LineChart data={charts.series} onClick={() => go('bucket=anomalies')}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.5} />
            <XAxis dataKey="label" tick={axis} />
            <YAxis tick={axis} tickFormatter={short} width={45} />
            <Tooltip formatter={tip} />
            <Legend wrapperStyle={{ fontSize: 11 }} />
            <Line type="monotone" dataKey="manquants" name="Manquants" stroke="#ea580c" strokeWidth={2} dot />
            <Line type="monotone" dataKey="excedents" name="Excédents" stroke="#0891b2" strokeWidth={2} dot />
          </LineChart>
        </ResponsiveContainer>
      </ChartCard>

      <ChartCard title="9. Du solde initial au solde final" basis={charts.bases.waterfall}>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={charts.waterfall} margin={{ bottom: 40 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" opacity={0.5} />
            <XAxis dataKey="name" tick={{ ...axis, fontSize: 9 }} interval={0} angle={-35} textAnchor="end" />
            <YAxis tick={axis} tickFormatter={short} width={45} />
            <Tooltip formatter={(v: any, n: any, p: any) => (n === 'base' ? null : [money(Number(p.payload.delta)), p.payload.name])} />
            <Bar dataKey="base" stackId="w" fill="transparent" />
            <Bar dataKey="value" stackId="w" name="Montant" radius={[3, 3, 0, 0]}>
              {charts.waterfall.map((w: any, i: number) => <Cell key={i} fill={w.kind === 'total' ? '#34558f' : w.kind === 'up' ? '#059669' : '#dc2626'} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </ChartCard>
    </div>
  );
}
