'use client';
import { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2, Lock, RotateCcw } from 'lucide-react';
import { api, qs, useApi } from '@/lib/client';
import { formatMoney, fromCents, toCents } from '@/lib/money';
import { Amount, Badge, Card, ErrorBox, Field, InfoBox, Loading, PageHeader, ReasonModal, Spinner, Tabs, useApp } from '@/components/ui';
import TxDetail, { fmtDateTime } from '@/components/TxDetail';

const TREATMENTS: Record<string, string> = {
  manquant: 'Manquant à justifier (enregistre une opération de manquant)',
  excedent: 'Excédent à justifier (enregistre une opération d’excédent)',
  erreur_saisie: 'Erreur de saisie (à corriger dans le journal)',
  operation_non_enregistree: 'Opération non enregistrée (à saisir)',
  en_verification: 'Écart en cours de vérification',
};
const STATUS: Record<string, [string, string]> = { validee: ['Validée', 'green'], ecart_en_cours: ['Écart en cours', 'orange'], reouverte: ['Rouverte', 'grey'] };
const d = (s: any) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');

function Rapprochement() {
  const sp = useSearchParams();
  const { me, can, toast } = useApp();
  const accounts = useApi<any>('/api/accounts');
  const cash = (accounts.data?.cash ?? []).filter((c: any) => c.is_active);
  const [cashId, setCashId] = useState(sp.get('cash_id') ?? '');
  const [date, setDate] = useState(sp.get('date') ?? me?.today ?? '');
  const [mode, setMode] = useState('billets');
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [physical, setPhysical] = useState('');
  const [treatment, setTreatment] = useState('');
  const [explanation, setExplanation] = useState('');
  const [observations, setObservations] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<any | null>(null);
  const [reopen, setReopen] = useState<any | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { if (!date && me?.today) setDate(me.today); }, [me, date]);
  useEffect(() => { if (!cashId && cash.length) setCashId((cash.find((c: any) => c.currency === 'USD') ?? cash[0]).id); }, [cash, cashId]);
  const query = qs({ cash_id: cashId, date });
  const { data, error, reload } = useApi<any>(cashId && date ? `/api/closures${query}` : null, [query]);
  const pv = data?.preview;
  const cur = pv?.account.currency ?? 'USD';

  // Calcul exact du billetage en centimes
  const counted = useMemo(() => {
    if (mode !== 'billets') return physical ? (() => { try { return toCents(physical); } catch { return null; } })() : null;
    let t = 0n, any = false;
    for (const v of data?.denominations ?? []) { const n = parseInt(counts[v] || '0', 10); if (n > 0) { any = true; t += toCents(v) * BigInt(n); } }
    return any ? t : null;
  }, [mode, counts, physical, data]);
  const gap = counted !== null && pv ? counted - toCents(pv.theoretical) : null;
  useEffect(() => { setResult(null); setErr(null); setTreatment(''); setConfirm(false); }, [cashId, date]);

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      const body: any = { cash_account_id: cashId, date, observations, gap_treatment: gap !== 0n ? treatment : undefined, gap_explanation: gap !== 0n ? explanation : undefined, confirm_adjustment: confirm };
      if (mode === 'billets') body.denominations = (data.denominations as number[]).map((v) => ({ value: v, count: parseInt(counts[v] || '0', 10) })).filter((x) => x.count > 0);
      else body.physical = physical;
      const r = await api('/api/closures', { body });
      setResult(r); setCounts({}); setPhysical(''); setExplanation(''); setObservations(''); setTreatment(''); setConfirm(false);
      toast(r.status === 'validee' ? 'Journée clôturée' : 'Clôture enregistrée avec un écart en cours de traitement', r.status === 'validee' ? 'success' : 'info');
      reload(); accounts.reload();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Rapprochement de caisse" subtitle="« Clôturer ma journée » : comparez le solde théorique au comptage physique. Aucun écart n’est régularisé sans votre validation." />
      <Card>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Caisse"><select className="input" value={cashId} onChange={(e) => setCashId(e.target.value)}>{cash.map((c: any) => <option key={c.id} value={c.id}>{c.name} ({c.currency})</option>)}</select></Field>
          <Field label="Journée"><input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        </div>
      </Card>
      <ErrorBox>{error}</ErrorBox>
      {!pv ? (cashId ? <Loading /> : null) : (
        <div className="grid gap-4 lg:grid-cols-5">
          <Card className="lg:col-span-2" title={`Situation théorique du ${d(date)}`}>
            <dl className="space-y-2 text-sm">
              <Row k="Solde d’ouverture" v={<Amount v={pv.opening} cur={cur} />} hint={pv.previous_closure ? `Report de la clôture du ${d(pv.previous_closure.date)}` : undefined} />
              <Row k="Entrées" v={<Amount v={pv.total_in} cur={cur} colored="in" />} />
              <Row k="Sorties (dépenses, prêts, transferts)" v={<Amount v={pv.total_out} cur={cur} colored="out" />} />
              <Row k="Dépôts bancaires" v={<Amount v={pv.total_deposits} cur={cur} colored="out" />} />
              {pv.adjustments !== '0.00' && pv.adjustments !== '0' && <Row k="Écarts / régularisations" v={<Amount v={pv.adjustments} cur={cur} colored sign />} />}
              <div className="border-t border-slate-200 pt-2 dark:border-navy-800"><Row k={<b>Solde théorique de clôture</b>} v={<Amount v={pv.theoretical} cur={cur} className="text-lg font-bold" />} /></div>
              <div className="text-xs muted">{pv.tx_count} opération(s) validée(s) ce jour.</div>
            </dl>
            {pv.pending_count > 0 && <div className="mt-3"><InfoBox tone="warn">{pv.pending_count} opération(s) en attente de validation ce jour : elles ne sont pas prises en compte.</InfoBox></div>}
          </Card>

          <Card className="lg:col-span-3" title="Comptage physique">
            {pv.existing?.status === 'validee' ? (
              <InfoBox tone="ok"><Lock className="mr-1 inline h-4 w-4" />Journée déjà clôturée le {fmtDateTime(pv.existing.validated_at)} : solde physique <Amount v={pv.existing.physical_balance} cur={cur} />. Pour la modifier, rouvrez la clôture dans l’historique ci-dessous.</InfoBox>
            ) : pv.locked_by_later ? (
              <InfoBox tone="warn">Une clôture postérieure ({d(pv.locked_by_later)}) est validée : rouvrez-la d’abord.</InfoBox>
            ) : !can('close') ? <InfoBox tone="warn">Votre profil ne permet pas de clôturer la caisse.</InfoBox> : result ? (
              <div className="space-y-3">
                <InfoBox tone={result.status === 'validee' ? 'ok' : 'warn'}>{result.status === 'validee' ? 'Journée clôturée.' : 'Clôture enregistrée : écart en cours de traitement.'} Écart : <Amount v={result.gap} cur={cur} sign />. Solde reporté à l’ouverture du {d(result.next_date)} : <b><Amount v={result.next_opening} cur={cur} /></b>.</InfoBox>
                {result.adjustment_transaction_id && <button className="btn-outline btn-sm" onClick={() => setOpen(result.adjustment_transaction_id)}>Voir l’opération d’ajustement</button>}
                <button className="btn-primary btn-sm" onClick={() => setResult(null)}>Nouveau comptage</button>
              </div>
            ) : (
              <div className="space-y-3">
                {pv.existing?.status === 'ecart_en_cours' && <InfoBox tone="warn">Une clôture avec écart en cours existe pour cette journée ; un nouveau comptage la remplacera.</InfoBox>}
                <Tabs value={mode} onChange={setMode} tabs={[{ key: 'billets', label: 'Billetage' }, { key: 'total', label: 'Montant total' }]} />
                {mode === 'billets' ? (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                    {(data.denominations as number[]).map((v) => {
                      const n = parseInt(counts[v] || '0', 10) || 0;
                      return (
                        <div key={v} className="rounded-lg border border-slate-200 p-2 dark:border-navy-800">
                          <div className="flex items-center justify-between text-xs"><b>{v.toLocaleString('fr-FR')} {cur}</b><span className="muted">{n ? formatMoney(toCents(v) * BigInt(n), cur) : ''}</span></div>
                          <input className="input mt-1 num" inputMode="numeric" placeholder="Nombre" value={counts[v] ?? ''} onChange={(e) => setCounts({ ...counts, [v]: e.target.value.replace(/\D/g, '') })} />
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <Field label={`Solde physique compté (${cur})`}><input className="input num text-lg" inputMode="decimal" value={physical} onChange={(e) => setPhysical(e.target.value.replace(/\s/g, '').replace(',', '.'))} /></Field>
                )}
                {counted !== null && gap !== null && (
                  <div className={`rounded-lg border p-3 text-sm ${gap === 0n ? 'border-emerald-200 bg-emerald-50 dark:border-emerald-500/30 dark:bg-emerald-500/10' : 'border-red-200 bg-red-50 dark:border-red-500/30 dark:bg-red-500/10'}`}>
                    <div className="flex flex-wrap justify-between gap-2"><span>Solde physique : <b><Amount v={fromCents(counted)} cur={cur} /></b></span><span>Écart : <b><Amount v={fromCents(gap)} cur={cur} colored sign /></b> {gap === 0n ? '✔ concordance' : gap < 0n ? '(manquant)' : '(excédent)'}</span></div>
                  </div>
                )}
                {gap !== null && gap !== 0n && (
                  <div className="space-y-3 rounded-lg border border-orange-200 p-3 dark:border-orange-500/30">
                    <Field label="Traitement de l’écart (obligatoire)">
                      <select className="input" value={treatment} onChange={(e) => { setTreatment(e.target.value); setConfirm(false); }}>
                        <option value="">— Choisir —</option>
                        {Object.entries(TREATMENTS).filter(([k]) => !(k === 'manquant' && gap > 0n) && !(k === 'excedent' && gap < 0n)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </Field>
                    <Field label="Explication (obligatoire)"><textarea className="input" value={explanation} onChange={(e) => setExplanation(e.target.value)} /></Field>
                    {(treatment === 'manquant' || treatment === 'excedent') && (
                      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} />
                        <span>Je confirme l’enregistrement d’une opération de {treatment === 'manquant' ? 'manquant' : 'excédent'} de <b><Amount v={fromCents(gap < 0n ? -gap : gap)} cur={cur} /></b>. Elle sera présentée séparément des dépenses et le solde de clôture deviendra le solde physique.</span></label>
                    )}
                    {treatment && treatment !== 'manquant' && treatment !== 'excedent' && <InfoBox>La clôture restera « écart en cours » ; le solde théorique est reporté sans régularisation. Corrigez ou saisissez l’opération, puis recomptez.</InfoBox>}
                  </div>
                )}
                <Field label="Observations"><input className="input" value={observations} onChange={(e) => setObservations(e.target.value)} /></Field>
                <ErrorBox>{err}</ErrorBox>
                <div className="flex justify-end">
                  <button className="btn-primary" disabled={busy || counted === null || (gap !== 0n && (!treatment || explanation.trim().length < 3 || ((treatment === 'manquant' || treatment === 'excedent') && !confirm)))} onClick={submit}>{busy ? <Spinner /> : <CheckCircle2 className="h-4 w-4" />}Clôturer ma journée</button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      <Card title="Historique des clôtures">
        {!data ? <Loading /> : !data.closures.length ? <p className="text-sm muted">Aucune clôture.</p> : (
          <div className="-m-4 overflow-x-auto"><table className="table min-w-[900px]">
            <thead><tr><th>Journée</th><th>Caisse</th><th className="text-right">Théorique</th><th className="text-right">Physique</th><th className="text-right">Écart</th><th>Traitement</th><th>Statut</th><th>Validée par</th><th /></tr></thead>
            <tbody>{data.closures.map((c: any) => (
              <tr key={c.id} className={c.status === 'reouverte' ? 'opacity-60' : ''}>
                <td>{d(c.closure_date)}</td><td>{c.account_name}</td>
                <td className="num"><Amount v={c.theoretical_balance} cur={c.currency} /></td>
                <td className="num"><Amount v={c.physical_balance} cur={c.currency} /></td>
                <td className="num"><Amount v={c.gap} cur={c.currency} colored sign /></td>
                <td className="text-xs">{c.gap_treatment ? TREATMENTS[c.gap_treatment]?.split(' (')[0] : '—'}{c.gap_explanation && <div className="muted">{c.gap_explanation}</div>}{c.adjustment_number && <button className="underline" onClick={() => setOpen(c.adjustment_transaction_id)}>{c.adjustment_number}</button>}</td>
                <td><Badge color={STATUS[c.status]?.[1]}>{STATUS[c.status]?.[0] ?? c.status}</Badge>{c.reopen_reason && <div className="text-xs muted">{c.reopen_reason}</div>}</td>
                <td className="text-xs">{c.validated_by_name}<div className="muted">{fmtDateTime(c.validated_at)}</div></td>
                <td>{can('reopen') && c.status !== 'reouverte' && <button className="btn-ghost btn-sm" onClick={() => setReopen(c)}><RotateCcw className="h-4 w-4" />Rouvrir</button>}</td>
              </tr>))}
            </tbody></table></div>
        )}
      </Card>
      <ReasonModal open={!!reopen} title={`Rouvrir la clôture du ${d(reopen?.closure_date)}`} label="Motif de la réouverture" confirmLabel="Rouvrir" danger onClose={() => setReopen(null)}
        onConfirm={async (reason) => { await api(`/api/closures/${reopen.id}`, { body: { reason } }); toast('Clôture rouverte : la période peut de nouveau être modifiée'); reload(); }}>
        <InfoBox tone="warn">La réouverture est tracée. L’éventuelle opération d’ajustement reste enregistrée : annulez-la depuis le journal si nécessaire.</InfoBox>
      </ReasonModal>
      <TxDetail id={open} onClose={() => setOpen(null)} onChanged={reload} />
    </div>
  );
}

function Row({ k, v, hint }: { k: any; v: any; hint?: string }) {
  return <div><div className="flex justify-between gap-2"><dt>{k}</dt><dd className="text-right">{v}</dd></div>{hint && <div className="text-xs muted">{hint}</div>}</div>;
}

export default function Page() {
  return <Suspense fallback={<Loading />}><Rapprochement /></Suspense>;
}
