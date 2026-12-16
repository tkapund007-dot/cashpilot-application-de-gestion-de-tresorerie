'use client';
import { useState } from 'react';
import Link from 'next/link';
import { Pencil, Plus, Scale, ListOrdered } from 'lucide-react';
import { api, useApi } from '@/lib/client';
import { Amount, Badge, Card, Empty, ErrorBox, Field, InfoBox, Loading, Modal, PageHeader, Spinner, useApp } from '@/components/ui';
import { fmtDateTime } from '@/components/TxDetail';

export default function Caisses() {
  const { can, toast, me } = useApp();
  const { data, error, reload } = useApi<any>('/api/accounts');
  const rates = useApi<any>('/api/rates');
  const [edit, setEdit] = useState<any | null>(null);
  const [rate, setRate] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const saveCash = async () => {
    setBusy(true); setErr(null);
    try { await api('/api/accounts', { body: { ...edit, type: 'cash' } }); toast('Caisse enregistrée'); setEdit(null); reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const saveRate = async () => {
    setBusy(true); setErr(null);
    try { await api('/api/rates', { body: rate }); toast('Taux enregistré (conservé avec sa date)'); setRate(null); rates.reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Gestion des caisses" subtitle="Soldes théoriques calculés à partir des seules opérations validées."
        actions={can('admin') && <button className="btn-primary btn-sm" onClick={() => { setErr(null); setEdit({ name: '', currency: 'USD', opening_balance: '0', opening_date: me?.today ?? '' }); }}><Plus className="h-4 w-4" />Nouvelle caisse</button>} />
      <ErrorBox>{error}</ErrorBox>
      {!data ? <Loading /> : !data.cash.length ? <Empty>Aucune caisse.</Empty> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.cash.map((c: any) => (
            <Card key={c.id} title={<span className="flex items-center gap-2">{c.name} <Badge color="blue">{c.currency}</Badge>{!c.is_active && <Badge>Inactive</Badge>}</span>}
              actions={can('admin') && <button className="btn-ghost btn-sm" onClick={() => { setErr(null); setEdit({ id: c.id, name: c.name, currency: c.currency, opening_balance: String(c.opening_balance), opening_date: String(c.opening_date).slice(0, 10), is_active: c.is_active }); }}><Pencil className="h-4 w-4" /></button>}>
              <div className="text-xs muted">Solde théorique actuel</div>
              <div className="text-2xl font-bold"><Amount v={c.balance} cur={c.currency} colored /></div>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <div><dt className="text-xs muted">Solde d’ouverture</dt><dd><Amount v={c.opening_balance} cur={c.currency} /> <span className="text-xs muted">au {String(c.opening_date).slice(0, 10).split('-').reverse().join('/')}</span></dd></div>
                <div><dt className="text-xs muted">Opérations en attente</dt><dd>{c.pending_delta && c.pending_delta !== '0' ? <Amount v={c.pending_delta} cur={c.currency} sign className="warn" /> : '—'}</dd></div>
                <div className="col-span-2"><dt className="text-xs muted">Dernière clôture</dt><dd>{c.last_closure ? <>{String(c.last_closure.closure_date).slice(0, 10).split('-').reverse().join('/')} — physique <Amount v={c.last_closure.physical_balance} cur={c.currency} />{c.last_closure.gap && Number(c.last_closure.gap) !== 0 ? <> · écart <Amount v={c.last_closure.gap} cur={c.currency} colored sign /></> : <Badge color="green" className="ml-1">sans écart</Badge>}{c.last_closure.status === 'ecart_en_cours' && <Badge color="orange" className="ml-1">écart en cours</Badge>}</> : <span className="warn">Aucune clôture</span>}</dd></div>
              </dl>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link className="btn-outline btn-sm" href={`/journal?account_id=${c.id}`}><ListOrdered className="h-4 w-4" />Mouvements</Link>
                {can('close') && <Link className="btn-outline btn-sm" href={`/rapprochement?cash_id=${c.id}`}><Scale className="h-4 w-4" />Clôturer la journée</Link>}
              </div>
            </Card>
          ))}
        </div>
      )}

      <Card title="Taux de change (saisie manuelle)" actions={can('write') && <button className="btn-outline btn-sm" onClick={() => { setErr(null); setRate({ rate_date: me?.today ?? '', from_currency: 'USD', to_currency: 'CDF', rate: '', source: '' }); }}><Plus className="h-4 w-4" />Nouveau taux</button>}>
        <InfoBox>Les montants de devises différentes ne sont jamais additionnés directement. Toute consolidation utilise un taux daté et conservé ici, indiqué dans les rapports.</InfoBox>
        {!rates.data ? <Loading /> : !rates.data.rates.length ? <p className="mt-3 text-sm muted">Aucun taux enregistré.</p> : (
          <div className="mt-3 overflow-x-auto"><table className="table">
            <thead><tr><th>Date</th><th>Conversion</th><th className="text-right">Taux</th><th>Source</th><th>Saisi le</th></tr></thead>
            <tbody>{rates.data.rates.map((r: any) => <tr key={r.id}><td>{String(r.rate_date).slice(0, 10).split('-').reverse().join('/')}</td><td>1 {r.from_currency} = … {r.to_currency}</td><td className="num">{r.rate}</td><td>{r.source || '—'}</td><td className="text-xs muted">{fmtDateTime(r.created_at)}</td></tr>)}</tbody>
          </table></div>
        )}
      </Card>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Modifier la caisse' : 'Nouvelle caisse'} footer={<>
        <button className="btn-outline" onClick={() => setEdit(null)}>Fermer</button>
        <button className="btn-primary" disabled={busy} onClick={saveCash}>{busy && <Spinner />}Enregistrer</button>
      </>}>
        {edit && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nom" className="sm:col-span-2"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
            <Field label="Devise"><select className="input" value={edit.currency} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, currency: e.target.value })}>{['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Date d’ouverture"><input type="date" className="input" value={edit.opening_date} onChange={(e) => setEdit({ ...edit, opening_date: e.target.value })} /></Field>
            <Field label="Solde d’ouverture" hint="Jamais compté comme une entrée. Sa modification est tracée."><input className="input num" value={edit.opening_balance} onChange={(e) => setEdit({ ...edit, opening_balance: e.target.value.replace(',', '.') })} /></Field>
            {edit.id && <label className="flex items-center gap-2 self-end text-sm"><input type="checkbox" checked={edit.is_active !== false} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} /> Caisse active</label>}
            <div className="sm:col-span-2"><ErrorBox>{err}</ErrorBox></div>
          </div>
        )}
      </Modal>
      <Modal open={!!rate} onClose={() => setRate(null)} title="Nouveau taux de change" footer={<>
        <button className="btn-outline" onClick={() => setRate(null)}>Fermer</button>
        <button className="btn-primary" disabled={busy || !rate?.rate} onClick={saveRate}>{busy && <Spinner />}Enregistrer</button>
      </>}>
        {rate && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Date"><input type="date" className="input" value={rate.rate_date} onChange={(e) => setRate({ ...rate, rate_date: e.target.value })} /></Field>
            <Field label="Source (facultatif)"><input className="input" value={rate.source} onChange={(e) => setRate({ ...rate, source: e.target.value })} placeholder="Ex. : BCC, marché" /></Field>
            <Field label="De"><select className="input" value={rate.from_currency} onChange={(e) => setRate({ ...rate, from_currency: e.target.value })}>{['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Vers"><select className="input" value={rate.to_currency} onChange={(e) => setRate({ ...rate, to_currency: e.target.value })}>{['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label={`1 ${rate.from_currency} = ? ${rate.to_currency}`} className="sm:col-span-2"><input className="input num" value={rate.rate} onChange={(e) => setRate({ ...rate, rate: e.target.value.replace(',', '.') })} /></Field>
            <div className="sm:col-span-2"><ErrorBox>{err}</ErrorBox></div>
          </div>
        )}
      </Modal>
    </div>
  );
}
