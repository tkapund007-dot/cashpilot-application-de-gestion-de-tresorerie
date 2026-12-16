'use client';
import { useMemo, useState } from 'react';
import { HandCoins, Plus, Pencil, Undo2, FileWarning, Paperclip } from 'lucide-react';
import { api, useApi } from '@/lib/client';
import { fromCents, toCents } from '@/lib/money';
import { Amount, Badge, Card, Empty, ErrorBox, Field, InfoBox, Loading, Modal, PageHeader, Spinner, Tabs, useApp } from '@/components/ui';
import { useRefs } from '@/components/OperationForm';
import TxDetail, { fmtDateTime } from '@/components/TxDetail';

const STATUS_COLOR: Record<string, string> = { en_cours: 'blue', partiel: 'gold', rembourse: 'green', en_retard: 'red', litige: 'orange', regularise: 'grey', annule: 'grey' };
const d = (s: any) => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');

export default function Prets() {
  const { can, toast, me } = useApp();
  const refs = useRefs();
  const { data, error, reload } = useApi<any>('/api/loans');
  const [filter, setFilter] = useState('ouverts');
  const [create, setCreate] = useState<any | null>(null);
  const [repay, setRepay] = useState<any | null>(null);
  const [reg, setReg] = useState<any | null>(null);
  const [upd, setUpd] = useState<any | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const loans = (data?.loans ?? []).filter((l: any) => filter === 'tous' || (filter === 'ouverts' ? !l.cancelled && Number(l.remaining) > 0 : filter === 'retard' ? l.status === 'en_retard' : !l.cancelled && Number(l.remaining) === 0));
  const totals = useMemo(() => {
    const m = new Map<string, { p: bigint; r: bigint; rem: bigint }>();
    for (const l of data?.loans ?? []) {
      if (l.cancelled) continue;
      const x = m.get(l.currency) ?? { p: 0n, r: 0n, rem: 0n };
      x.p += toCents(l.principal); x.r += toCents(l.repaid); x.rem += toCents(l.remaining);
      m.set(l.currency, x);
    }
    return [...m.entries()];
  }, [data]);

  const run = async (fn: () => Promise<any>, msg: string, close: () => void) => {
    setBusy(true); setErr(null);
    try { await fn(); toast(msg); close(); reload(); refs.reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const accSel = (cur: string, v: string, on: (k: string, id: string) => void) => (
    <select className="input" value={v} onChange={(e) => { const [k, i] = e.target.value.split(':'); on(k, i); }}>
      <option value="">— Choisir —</option>
      <optgroup label="Caisses">{refs.cash.filter((c) => c.currency === cur).map((c) => <option key={c.id} value={`cash:${c.id}`}>{c.name}</option>)}</optgroup>
      <optgroup label="Banques">{refs.banks.filter((b) => b.is_tracked && b.currency === cur).map((b) => <option key={b.id} value={`bank:${b.id}`}>{b.bank_name} — {b.account_label}</option>)}</optgroup>
    </select>
  );

  return (
    <div className="space-y-4">
      <PageHeader title="Prêts et créances" subtitle="Un prêt est une créance à recouvrer, jamais une dépense définitive ; le remboursement du principal n’est pas un revenu."
        actions={can('write') && <button className="btn-primary btn-sm" onClick={() => { setErr(null); setCreate({ debtor_name: '', debtor_contact: '', loan_date: me?.today ?? '', amount: '', currency: 'USD', purpose: '', due_date: '', source: '', observations: '', authorized_by: '' }); }}><Plus className="h-4 w-4" />Nouveau prêt</button>} />
      <div className="grid gap-3 sm:grid-cols-3">
        {totals.map(([c, t]) => (
          <Card key={c}><div className="text-xs muted">Créances {c}</div><div className="text-xl font-bold"><Amount v={fromCents(t.rem)} cur={c} /></div><div className="text-xs muted">Prêté <Amount v={fromCents(t.p)} cur={c} /> · remboursé <Amount v={fromCents(t.r)} cur={c} /></div></Card>
        ))}
      </div>
      <Tabs value={filter} onChange={setFilter} tabs={[{ key: 'ouverts', label: 'En cours' }, { key: 'retard', label: 'En retard' }, { key: 'soldes', label: 'Soldés' }, { key: 'tous', label: 'Tous' }]} />
      <ErrorBox>{error}</ErrorBox>
      {!data ? <Loading /> : !loans.length ? <Empty>Aucun prêt dans cette catégorie.</Empty> : (
        <div className="space-y-3">
          {loans.map((l: any) => {
            const pct = Number(l.principal) > 0 ? Math.min(100, Math.round(((Number(l.repaid) + Number(l.regularized)) / Number(l.principal)) * 100)) : 0;
            return (
              <Card key={l.id} title={<span className="flex flex-wrap items-center gap-2"><HandCoins className="h-4 w-4 text-gold-500" />{l.debtor_name} <Badge color={STATUS_COLOR[l.status] ?? 'grey'}>{l.status_label}</Badge>{l.in_dispute && <Badge color="orange">En litige</Badge>}</span>}
                actions={<>
                  {can('write') && !l.cancelled && Number(l.remaining) > 0 && <button className="btn-success btn-sm" onClick={() => { setErr(null); setRepay({ loan: l, date: me?.today ?? '', amount: l.remaining, dest: '', reference: '', observations: '' }); }}><Undo2 className="h-4 w-4" />Enregistrer un remboursement</button>}
                  {can('write') && <button className="btn-ghost btn-sm" onClick={() => { setErr(null); setUpd({ loan: l, debtor_contact: l.debtor_contact ?? '', due_date: l.due_date ? String(l.due_date).slice(0, 10) : '', in_dispute: l.in_dispute, observations: l.observations ?? '' }); }}><Pencil className="h-4 w-4" /></button>}
                  {can('validate') && !l.cancelled && Number(l.remaining) > 0 && <button className="btn-ghost btn-sm" title="Régulariser (créance irrécouvrable)" onClick={() => { setErr(null); setReg({ loan: l, amount: l.remaining, reason: '' }); }}><FileWarning className="h-4 w-4" /></button>}
                </>}>
                <div className="grid gap-3 text-sm sm:grid-cols-5">
                  <div><div className="text-xs muted">Montant prêté</div><Amount v={l.principal} cur={l.currency} className="font-semibold" /></div>
                  <div><div className="text-xs muted">Remboursé</div><Amount v={l.repaid} cur={l.currency} colored="in" /></div>
                  {Number(l.regularized) > 0 && <div><div className="text-xs muted">Régularisé</div><Amount v={l.regularized} cur={l.currency} /></div>}
                  <div><div className="text-xs muted">Reste dû</div><Amount v={l.remaining} cur={l.currency} className="font-semibold text-gold-700 dark:text-gold-300" /></div>
                  <div><div className="text-xs muted">Date / échéance</div>{d(l.loan_date)} → <span className={l.status === 'en_retard' ? 'neg font-semibold' : ''}>{d(l.due_date)}</span></div>
                </div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-navy-800"><div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} /></div>
                <div className="mt-1 text-xs muted">{pct} % recouvré{l.purpose ? ` · Objet : ${l.purpose}` : ''}{l.debtor_contact ? ` · Contact : ${l.debtor_contact}` : ''}</div>
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  {l.disbursement_tx && <button className="btn-outline btn-sm" onClick={() => setOpen(l.disbursement_tx)}>Décaissement {l.disbursement_number}</button>}
                  {l.repayments.map((r: any) => <button key={r.id} className="btn-outline btn-sm" onClick={() => setOpen(r.id)}>{r.kind === 'regularisation' ? 'Régularisation' : 'Remboursement'} {d(r.op_date)} — <Amount v={r.amount} cur={r.currency} /> {r.status !== 'valide' && <Badge color="orange">{r.status === 'annulee' ? 'annulé' : 'en attente'}</Badge>}</button>)}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Modal open={!!create} onClose={() => setCreate(null)} title="Nouveau prêt accordé" footer={<>
        <button className="btn-outline" onClick={() => setCreate(null)}>Fermer</button>
        <button className="btn-primary" disabled={busy || !create?.amount || !create?.debtor_name || !create?.source} onClick={() => run(async () => {
          const [sk, sid] = create.source.split(':');
          await api('/api/loans', { body: { ...create, source_kind: sk, source_id: sid, force: true } });
        }, 'Prêt enregistré : la créance est créée', () => setCreate(null))}>{busy && <Spinner />}Enregistrer le prêt</button>
      </>}>
        {create && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Débiteur"><input className="input" list="cp-bens-l" value={create.debtor_name} onChange={(e) => setCreate({ ...create, debtor_name: e.target.value })} /><datalist id="cp-bens-l">{refs.beneficiaries.map((b) => <option key={b.id} value={b.name} />)}</datalist></Field>
            <Field label="Contact"><input className="input" value={create.debtor_contact} onChange={(e) => setCreate({ ...create, debtor_contact: e.target.value })} /></Field>
            <Field label="Date du prêt"><input type="date" className="input" value={create.loan_date} onChange={(e) => setCreate({ ...create, loan_date: e.target.value })} /></Field>
            <Field label="Échéance"><input type="date" className="input" value={create.due_date} onChange={(e) => setCreate({ ...create, due_date: e.target.value })} /></Field>
            <Field label="Montant"><div className="flex gap-2"><input className="input num" value={create.amount} onChange={(e) => setCreate({ ...create, amount: e.target.value.replace(',', '.') })} /><select className="input w-24" value={create.currency} onChange={(e) => setCreate({ ...create, currency: e.target.value, source: '' })}>{['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></div></Field>
            <Field label="Décaissé depuis">{accSel(create.currency, create.source, (k, i) => setCreate({ ...create, source: i ? `${k}:${i}` : '' }))}</Field>
            <Field label="Objet du prêt" className="sm:col-span-2"><input className="input" value={create.purpose} onChange={(e) => setCreate({ ...create, purpose: e.target.value })} /></Field>
            <Field label="Autorisé par"><input className="input" value={create.authorized_by} onChange={(e) => setCreate({ ...create, authorized_by: e.target.value })} /></Field>
            <Field label="Observations"><input className="input" value={create.observations} onChange={(e) => setCreate({ ...create, observations: e.target.value })} /></Field>
            <div className="sm:col-span-2"><ErrorBox>{err}</ErrorBox></div>
          </div>
        )}
      </Modal>

      <Modal open={!!repay} onClose={() => setRepay(null)} title={`Remboursement — ${repay?.loan.debtor_name ?? ''}`} footer={<>
        <button className="btn-outline" onClick={() => setRepay(null)}>Fermer</button>
        <button className="btn-success" disabled={busy || !repay?.amount || !repay?.dest} onClick={() => run(async () => {
          const [dk, did] = repay.dest.split(':');
          await api(`/api/loans/${repay.loan.id}`, { body: { action: 'repay', date: repay.date, amount: repay.amount, dest_kind: dk, dest_id: did, reference: repay.reference, observations: repay.observations } });
        }, 'Remboursement enregistré : la créance est diminuée', () => setRepay(null))}>{busy && <Spinner />}Enregistrer</button>
      </>}>
        {repay && (
          <div className="grid gap-3 sm:grid-cols-2">
            <InfoBox>Reste dû : <b><Amount v={repay.loan.remaining} cur={repay.loan.currency} /></b>. Les remboursements partiels sont acceptés.</InfoBox>
            <div />
            <Field label="Date"><input type="date" className="input" value={repay.date} onChange={(e) => setRepay({ ...repay, date: e.target.value })} /></Field>
            <Field label={`Montant (${repay.loan.currency})`}><input className="input num" value={repay.amount} onChange={(e) => setRepay({ ...repay, amount: e.target.value.replace(',', '.') })} /></Field>
            <Field label="Encaissé dans">{accSel(repay.loan.currency, repay.dest, (k, i) => setRepay({ ...repay, dest: i ? `${k}:${i}` : '' }))}</Field>
            <Field label="Référence"><input className="input" value={repay.reference} onChange={(e) => setRepay({ ...repay, reference: e.target.value })} /></Field>
            <Field label="Observations" className="sm:col-span-2"><input className="input" value={repay.observations} onChange={(e) => setRepay({ ...repay, observations: e.target.value })} /></Field>
            <div className="sm:col-span-2"><ErrorBox>{err}</ErrorBox></div>
          </div>
        )}
      </Modal>

      <Modal open={!!reg} onClose={() => setReg(null)} title={`Régularisation de créance — ${reg?.loan.debtor_name ?? ''}`} footer={<>
        <button className="btn-outline" onClick={() => setReg(null)}>Fermer</button>
        <button className="btn-danger" disabled={busy || !reg?.amount || (reg?.reason ?? '').trim().length < 5} onClick={() => run(() => api(`/api/loans/${reg.loan.id}`, { body: { action: 'regularize', amount: reg.amount, reason: reg.reason } }), 'Créance régularisée (passée en perte, tracée)', () => setReg(null))}>{busy && <Spinner />}Régulariser</button>
      </>}>
        {reg && (
          <div className="space-y-3">
            <InfoBox tone="warn">À n’utiliser que sur décision (créance irrécouvrable, remise de dette). La régularisation ne touche pas la caisse : la créance est passée en charge « Créances irrécouvrables ».</InfoBox>
            <Field label={`Montant (${reg.loan.currency})`}><input className="input num" value={reg.amount} onChange={(e) => setReg({ ...reg, amount: e.target.value.replace(',', '.') })} /></Field>
            <Field label="Motif et décision (obligatoire)"><textarea className="input" value={reg.reason} onChange={(e) => setReg({ ...reg, reason: e.target.value })} /></Field>
            <ErrorBox>{err}</ErrorBox>
          </div>
        )}
      </Modal>

      <Modal open={!!upd} onClose={() => setUpd(null)} title={`Fiche du prêt — ${upd?.loan.debtor_name ?? ''}`} footer={<>
        <button className="btn-outline" onClick={() => setUpd(null)}>Fermer</button>
        <button className="btn-primary" disabled={busy} onClick={() => run(() => api(`/api/loans/${upd.loan.id}`, { body: { action: 'update', debtor_contact: upd.debtor_contact, due_date: upd.due_date || null, in_dispute: upd.in_dispute, observations: upd.observations } }), 'Fiche mise à jour', () => setUpd(null))}>{busy && <Spinner />}Enregistrer</button>
      </>}>
        {upd && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Contact"><input className="input" value={upd.debtor_contact} onChange={(e) => setUpd({ ...upd, debtor_contact: e.target.value })} /></Field>
            <Field label="Échéance"><input type="date" className="input" value={upd.due_date} onChange={(e) => setUpd({ ...upd, due_date: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={upd.in_dispute} onChange={(e) => setUpd({ ...upd, in_dispute: e.target.checked })} /> Prêt en litige</label>
            <Field label="Observations" className="sm:col-span-2"><textarea className="input" value={upd.observations} onChange={(e) => setUpd({ ...upd, observations: e.target.value })} /></Field>
            <div className="sm:col-span-2 text-xs muted"><Paperclip className="mr-1 inline h-3 w-3" />Pour joindre une reconnaissance de dette, ouvrez l’opération de décaissement puis « Joindre ».</div>
            <div className="sm:col-span-2"><ErrorBox>{err}</ErrorBox></div>
          </div>
        )}
      </Modal>
      <TxDetail id={open} onClose={() => setOpen(null)} onChanged={reload} />
    </div>
  );
}
