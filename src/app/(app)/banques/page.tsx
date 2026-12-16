'use client';
import { useState } from 'react';
import { CheckCircle2, History, Pencil, Plus, Scale } from 'lucide-react';
import { api, useApi } from '@/lib/client';
import { Amount, Badge, Card, Empty, ErrorBox, Field, InfoBox, Loading, Modal, PageHeader, Spinner, useApp } from '@/components/ui';
import { fmtDateTime } from '@/components/TxDetail';
import TxDetail from '@/components/TxDetail';
import { opLabel } from '@/lib/optypes';

const BANKS = ['TMB', 'BGFI Bank', 'Equity BCDC', 'UBA', 'Rawbank', 'Ecobank'];
const d = (s: any) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');

export default function Banques() {
  const { can, toast, me } = useApp();
  const { data, error, reload } = useApi<any>('/api/accounts');
  const [edit, setEdit] = useState<any | null>(null);
  const [hist, setHist] = useState<any | null>(null);
  const [rec, setRec] = useState<any | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const history = useApi<any>(hist ? `/api/banks/${hist.id}` : null, [hist?.id]);

  const save = async () => {
    setBusy(true); setErr(null);
    try { await api('/api/accounts', { body: { ...edit, type: 'bank' } }); toast('Compte bancaire enregistré'); setEdit(null); reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const reconcile = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api('/api/banks/reconcile', { body: rec });
      toast(r.gap && Number(r.gap) !== 0 ? `Rapprochement enregistré — écart de ${r.gap} à analyser` : 'Rapprochement enregistré : solde confirmé, dépôts marqués comme confirmés', r.gap && Number(r.gap) !== 0 ? 'info' : 'success');
      setRec(null); reload(); history.reload();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const tracked = (data?.banks ?? []).filter((b: any) => b.is_tracked);
  const third = (data?.banks ?? []).filter((b: any) => !b.is_tracked);

  const BankCard = ({ b }: { b: any }) => (
    <Card title={<span className="flex flex-wrap items-center gap-2">{b.bank_name} <span className="font-normal muted">— {b.account_label}</span> <Badge color="blue">{b.currency}</Badge>{!b.is_active && <Badge>Inactif</Badge>}</span>}
      actions={can('admin') && <button className="btn-ghost btn-sm" onClick={() => { setErr(null); setEdit({ id: b.id, bank_name: b.bank_name, account_label: b.account_label, holder_name: b.holder_name ?? '', account_number: '', currency: b.currency, opening_balance: String(b.opening_balance ?? '0'), opening_date: String(b.opening_date ?? '').slice(0, 10), is_tracked: b.is_tracked, is_active: b.is_active }); }}><Pencil className="h-4 w-4" /></button>}>
      <dl className="grid grid-cols-2 gap-2 text-sm">
        <div><dt className="text-xs muted">Titulaire</dt><dd>{b.holder_name || '—'}</dd></div>
        <div><dt className="text-xs muted">Numéro</dt><dd className="font-mono">{b.account_number_masked || '—'}</dd></div>
        <div><dt className="text-xs muted">Dépôts enregistrés</dt><dd><Amount v={b.total_deposits} cur={b.currency} colored="in" /></dd></div>
        <div><dt className="text-xs muted">Retraits</dt><dd><Amount v={b.total_withdrawals} cur={b.currency} colored="out" /></dd></div>
        {b.is_tracked && <div><dt className="text-xs muted">Solde théorique</dt><dd className="font-semibold"><Amount v={b.theoretical} cur={b.currency} /></dd></div>}
        <div><dt className="text-xs muted">Solde confirmé</dt><dd>{b.last_reconciliation ? <><Amount v={b.last_reconciliation.statement_balance} cur={b.currency} /> <span className="text-xs muted">au {d(b.last_reconciliation.statement_date)}</span>{b.confirmed ? <Badge color="green" className="ml-1">concordant</Badge> : <Badge color="red" className="ml-1">écart {b.last_reconciliation.gap}</Badge>}</> : <Badge color="orange">Non confirmé — aucun relevé</Badge>}</dd></div>
        {b.unconfirmed > 0 && <div className="col-span-2"><Badge color="orange">{b.unconfirmed} dépôt(s) non confirmé(s) par la banque</Badge></div>}
      </dl>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="btn-outline btn-sm" onClick={() => setHist(b)}><History className="h-4 w-4" />Historique</button>
        {b.is_tracked && can('close') && <button className="btn-outline btn-sm" onClick={() => { setErr(null); setRec({ bank_account_id: b.id, statement_date: me?.today ?? '', statement_balance: '', notes: '', _b: b }); }}><Scale className="h-4 w-4" />Saisir un relevé</button>}
      </div>
    </Card>
  );

  return (
    <div className="space-y-4">
      <PageHeader title="Comptes bancaires" subtitle="Un solde bancaire n’est « confirmé » qu’après rapprochement avec un relevé."
        actions={can('admin') && <button className="btn-primary btn-sm" onClick={() => { setErr(null); setEdit({ bank_name: 'TMB', account_label: '', holder_name: '', account_number: '', currency: 'USD', opening_balance: '0', opening_date: me?.today ?? '', is_tracked: true }); }}><Plus className="h-4 w-4" />Nouveau compte</button>} />
      <ErrorBox>{error}</ErrorBox>
      {!data ? <Loading /> : (
        <>
          <h2 className="text-sm font-semibold uppercase tracking-wide muted">Comptes suivis (inclus dans la trésorerie)</h2>
          {!tracked.length ? <Empty>Aucun compte suivi.</Empty> : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{tracked.map((b: any) => <BankCard key={b.id} b={b} />)}</div>}
          <h2 className="pt-2 text-sm font-semibold uppercase tracking-wide muted">Comptes de tiers (dépôts pour le compte d’autrui)</h2>
          <InfoBox>Un dépôt sur le compte d’un tiers diminue votre caisse sans augmenter vos avoirs bancaires suivis.</InfoBox>
          {!third.length ? <Empty>Aucun compte de tiers enregistré. Vous pouvez aussi indiquer la banque du tiers directement lors du dépôt.</Empty> : <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{third.map((b: any) => <BankCard key={b.id} b={b} />)}</div>}
        </>
      )}

      <Modal open={!!hist} onClose={() => setHist(null)} wide title={hist ? `${hist.bank_name} — ${hist.account_label}` : ''}>
        {!history.data ? <Loading /> : (
          <div className="space-y-4">
            <div className="overflow-x-auto"><table className="table">
              <thead><tr><th>N°</th><th>Date</th><th>Opération</th><th className="text-right">Montant</th><th>Confirmation</th></tr></thead>
              <tbody>{history.data.history.length === 0 ? <tr><td colSpan={5} className="muted">Aucun mouvement.</td></tr> : history.data.history.map((h: any) => (
                <tr key={h.id + h.amount} className="cursor-pointer" onClick={() => setOpen(h.id)}>
                  <td className="font-mono text-xs">{h.number}</td><td>{fmtDateTime(h.op_date)}</td><td>{opLabel(h.op_type)}<div className="text-xs muted">{h.label}</div></td>
                  <td className="num"><Amount v={h.amount} cur={h.currency} colored sign /></td>
                  <td>{h.op_type === 'depot_bancaire' ? (h.deposit_confirmed ? <Badge color="green">Confirmé</Badge> : <Badge color="orange">Non confirmé</Badge>) : '—'}{h.attachments > 0 && <span className="ml-1 text-xs muted">📎{h.attachments}</span>}</td>
                </tr>))}
              </tbody>
            </table></div>
            <h4 className="font-semibold">Rapprochements</h4>
            {history.data.reconciliations.length === 0 ? <p className="text-sm muted">Aucun relevé saisi.</p> : (
              <table className="table"><thead><tr><th>Date du relevé</th><th className="text-right">Solde relevé</th><th className="text-right">Solde théorique</th><th className="text-right">Écart</th><th>Notes</th></tr></thead>
                <tbody>{history.data.reconciliations.map((r: any) => <tr key={r.id}><td>{d(r.statement_date)}</td><td className="num"><Amount v={r.statement_balance} cur={hist.currency} /></td><td className="num"><Amount v={r.theoretical_balance} cur={hist.currency} /></td><td className="num"><Amount v={r.gap} cur={hist.currency} colored sign /></td><td>{r.notes || '—'}</td></tr>)}</tbody></table>
            )}
          </div>
        )}
      </Modal>

      <Modal open={!!rec} onClose={() => setRec(null)} title="Rapprochement bancaire" footer={<>
        <button className="btn-outline" onClick={() => setRec(null)}>Fermer</button>
        <button className="btn-primary" disabled={busy || !rec?.statement_balance} onClick={reconcile}>{busy ? <Spinner /> : <CheckCircle2 className="h-4 w-4" />}Enregistrer</button>
      </>}>
        {rec && (
          <div className="grid gap-3 sm:grid-cols-2">
            <p className="text-sm sm:col-span-2">Comparez le solde du relevé à celui de CashPilot (<Amount v={rec._b.theoretical} cur={rec._b.currency} /> aujourd’hui). Si les deux concordent, les dépôts antérieurs sont marqués « confirmés ».</p>
            <Field label="Date du relevé"><input type="date" className="input" value={rec.statement_date} onChange={(e) => setRec({ ...rec, statement_date: e.target.value })} /></Field>
            <Field label={`Solde du relevé (${rec._b.currency})`}><input className="input num" value={rec.statement_balance} onChange={(e) => setRec({ ...rec, statement_balance: e.target.value.replace(',', '.') })} /></Field>
            <Field label="Notes" className="sm:col-span-2"><input className="input" value={rec.notes} onChange={(e) => setRec({ ...rec, notes: e.target.value })} /></Field>
            <div className="sm:col-span-2"><ErrorBox>{err}</ErrorBox></div>
          </div>
        )}
      </Modal>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Modifier le compte' : 'Nouveau compte bancaire'} footer={<>
        <button className="btn-outline" onClick={() => setEdit(null)}>Fermer</button>
        <button className="btn-primary" disabled={busy} onClick={save}>{busy && <Spinner />}Enregistrer</button>
      </>}>
        {edit && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Banque"><input className="input" list="cp-banks" value={edit.bank_name} onChange={(e) => setEdit({ ...edit, bank_name: e.target.value })} /><datalist id="cp-banks">{BANKS.map((b) => <option key={b} value={b} />)}</datalist></Field>
            <Field label="Intitulé du compte"><input className="input" value={edit.account_label} onChange={(e) => setEdit({ ...edit, account_label: e.target.value })} placeholder="Ex. : Compte courant USD" /></Field>
            <Field label="Titulaire"><input className="input" value={edit.holder_name} onChange={(e) => setEdit({ ...edit, holder_name: e.target.value })} /></Field>
            <Field label="Numéro de compte" hint={edit.id ? 'Laisser vide pour conserver le numéro actuel. Stocké chiffré, affiché masqué.' : 'Stocké chiffré, affiché masqué.'}><input className="input font-mono" value={edit.account_number} onChange={(e) => setEdit({ ...edit, account_number: e.target.value })} autoComplete="off" /></Field>
            <Field label="Devise"><select className="input" value={edit.currency} disabled={!!edit.id} onChange={(e) => setEdit({ ...edit, currency: e.target.value })}>{['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Nature"><select className="input" value={edit.is_tracked ? '1' : '0'} onChange={(e) => setEdit({ ...edit, is_tracked: e.target.value === '1' })}><option value="1">Compte suivi (vos avoirs)</option><option value="0">Compte d’un tiers</option></select></Field>
            {edit.is_tracked && <>
              <Field label="Solde d’ouverture"><input className="input num" value={edit.opening_balance} onChange={(e) => setEdit({ ...edit, opening_balance: e.target.value.replace(',', '.') })} /></Field>
              <Field label="Date d’ouverture"><input type="date" className="input" value={edit.opening_date} onChange={(e) => setEdit({ ...edit, opening_date: e.target.value })} /></Field>
            </>}
            {edit.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.is_active !== false} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} /> Compte actif</label>}
            <div className="sm:col-span-2"><ErrorBox>{err}</ErrorBox></div>
          </div>
        )}
      </Modal>
      <TxDetail id={open} onClose={() => setOpen(null)} onChanged={() => { history.reload(); reload(); }} />
    </div>
  );
}
