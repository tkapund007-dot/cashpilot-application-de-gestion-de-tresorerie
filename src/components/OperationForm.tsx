'use client';
/** Formulaire complet d'une opération : les champs s'adaptent au type (entrée, sortie, opération particulière). */
import { useEffect, useMemo, useState } from 'react';
import { OP_TYPES, OP_BY_CODE, GROUP_LABELS, PAYMENT_METHODS, OpGroup } from '@/lib/optypes';
import { useApi, nowInput } from '@/lib/client';
import { Field, InfoBox } from '@/components/ui';

export interface Refs {
  cash: any[];
  banks: any[];
  categories: any[];
  beneficiaries: any[];
  projects: string[];
  authorizers: string[];
  loans: any[];
  loading: boolean;
  reload: () => void;
}

export function useRefs(): Refs {
  const acc = useApi<any>('/api/accounts');
  const cats = useApi<any>('/api/categories');
  const bens = useApi<any>('/api/beneficiaries');
  const loans = useApi<any>('/api/loans');
  return {
    cash: (acc.data?.cash ?? []).filter((c: any) => c.is_active),
    banks: (acc.data?.banks ?? []).filter((b: any) => b.is_active),
    categories: (cats.data?.categories ?? []).filter((c: any) => c.is_active),
    beneficiaries: bens.data?.beneficiaries ?? [],
    projects: bens.data?.projects ?? [],
    authorizers: bens.data?.authorizers ?? [],
    loans: loans.data?.loans ?? [],
    loading: !acc.data || !cats.data,
    reload: () => { acc.reload(); cats.reload(); bens.reload(); loans.reload(); },
  };
}

export const EMPTY_OP = () => ({
  op_date: nowInput(), op_type: 'depense_professionnelle', amount: '', currency: 'USD', category_id: '', subcategory_id: '',
  beneficiary_name: '', label: '', source_kind: 'cash', source_id: '', dest_kind: 'cash', dest_id: '', dest_amount: '', exchange_rate: '',
  third_party_bank: '', payment_method: 'Espèces', reference: '', project: '', authorized_by: '', observations: '', status: 'valide',
  adjustment_sign: 1, loan_id: '', loan_due_date: '', loan_contact: '', justification_status: '',
} as Record<string, any>);

/** Quels comptes un type d'opération mobilise. */
export function needs(op: Record<string, any>) {
  const t = OP_BY_CODE[op.op_type];
  let eff = t?.effect;
  if (op.op_type === 'approvisionnement' && op.source_id) eff = 'transfer';
  if (op.op_type === 'remboursement_recu' && op.loan_id) eff = 'loan_recovery';
  return {
    effect: eff,
    source: ['expense', 'deposit', 'loan_out', 'transfer', 'shortage'].includes(eff ?? '') || op.op_type === 'retrait_bancaire' || op.op_type === 'approvisionnement',
    dest: ['receipt', 'loan_recovery', 'withdrawal', 'transfer', 'overage'].includes(eff ?? ''),
    sourceBankOnly: eff === 'withdrawal',
    destCashOnly: eff === 'withdrawal',
    depositDest: eff === 'deposit',
    loanPick: eff === 'loan_recovery' || op.op_type === 'remboursement_recu',
    loanNew: eff === 'loan_out',
    adjustment: eff === 'adjustment',
    category: eff === 'expense' || eff === 'receipt',
    sourceOptional: op.op_type === 'approvisionnement' || op.op_type === 'retrait_bancaire',
  };
}

/** Convertit le formulaire en charge utile pour l'API (valeurs vides → null). */
export function toPayload(op: Record<string, any>) {
  const n = needs(op);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(op)) out[k] = v === '' ? null : v;
  if (!n.source && !n.adjustment) { out.source_kind = null; out.source_id = null; }
  if (!n.dest && !n.depositDest && !n.adjustment) { out.dest_kind = null; out.dest_id = null; }
  if (n.depositDest) { out.dest_kind = op.dest_id ? 'bank' : null; if (op.dest_id) out.third_party_bank = null; }
  if (n.sourceBankOnly) out.source_kind = op.source_id ? 'bank' : null;
  if (n.destCashOnly) out.dest_kind = 'cash';
  if (n.adjustment) { out.dest_kind = null; out.dest_id = null; out.adjustment_sign = Number(op.adjustment_sign) || 1; } else out.adjustment_sign = null;
  if (!n.loanPick) out.loan_id = null;
  if (!n.loanNew) { out.loan_due_date = null; out.loan_contact = null; }
  if (out.subcategory_id && !out.category_id) out.subcategory_id = null;
  delete out.justification_status;
  if (out.op_date && out.op_date.length === 16) out.op_date = `${out.op_date}:00`;
  return out;
}

function AccountSelect({ refs, kind, id, currency, onChange, bankOnly, cashOnly, allowAny, label }: { refs: Refs; kind: string; id: string; currency?: string; onChange: (kind: string, id: string) => void; bankOnly?: boolean; cashOnly?: boolean; allowAny?: boolean; label: string }) {
  const cash = refs.cash.filter((c) => allowAny || !currency || c.currency === currency);
  const banks = refs.banks.filter((b) => b.is_tracked && (allowAny || !currency || b.currency === currency));
  return (
    <Field label={label}>
      <select className="input" value={id ? `${kind}:${id}` : ''} onChange={(e) => { const [k, i] = e.target.value.split(':'); onChange(k ?? '', i ?? ''); }}>
        <option value="">— Choisir —</option>
        {!bankOnly && <optgroup label="Caisses">{cash.map((c) => <option key={c.id} value={`cash:${c.id}`}>{c.name} ({c.currency})</option>)}</optgroup>}
        {!cashOnly && <optgroup label="Comptes bancaires suivis">{banks.map((b) => <option key={b.id} value={`bank:${b.id}`}>{b.bank_name} — {b.account_label} ({b.currency})</option>)}</optgroup>}
      </select>
    </Field>
  );
}

export default function OperationForm({ refs, value, onChange, compact }: { refs: Refs; value: Record<string, any>; onChange: (v: Record<string, any>) => void; compact?: boolean }) {
  const op = value;
  const set = (patch: Record<string, any>) => onChange({ ...op, ...patch });
  const n = needs(op);
  const t = OP_BY_CODE[op.op_type];
  const parents = refs.categories.filter((c) => !c.parent_id);
  const subs = refs.categories.filter((c) => c.parent_id && c.parent_id === op.category_id);
  const destAcc = [...refs.cash, ...refs.banks].find((a) => a.id === op.dest_id);
  const fx = n.effect === 'transfer' && destAcc && destAcc.currency !== op.currency;
  const openLoans = refs.loans.filter((l) => !l.cancelled && Number(l.remaining) > 0 && l.currency === op.currency);
  const groups = useMemo(() => (['entree', 'sortie', 'particuliere'] as OpGroup[]).map((g) => ({ g, items: OP_TYPES.filter((x) => x.group === g && x.effect !== 'action') })), []);

  // Pré-sélection de la caisse principale de la devise
  useEffect(() => {
    const def = refs.cash.find((c) => c.currency === op.currency);
    if (!def) return;
    const patch: Record<string, any> = {};
    if ((n.source || n.adjustment) && !n.sourceBankOnly && !n.sourceOptional && !op.source_id) { patch.source_kind = 'cash'; patch.source_id = def.id; }
    if (n.dest && !op.dest_id && n.effect !== 'transfer') { patch.dest_kind = 'cash'; patch.dest_id = def.id; }
    if (Object.keys(patch).length) set(patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [op.op_type, op.currency, refs.cash.length]);

  return (
    <div className={`grid gap-3 ${compact ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-2'}`}>
      <Field label="Type d'opération">
        <select className="input" value={op.op_type} onChange={(e) => set({ op_type: e.target.value, category_id: '', subcategory_id: '', loan_id: '', source_id: '', dest_id: '' })}>
          {groups.map(({ g, items }) => <optgroup key={g} label={GROUP_LABELS[g]}>{items.map((x) => <option key={x.code} value={x.code}>{x.label}</option>)}</optgroup>)}
        </select>
      </Field>
      <Field label="Date et heure"><input type="datetime-local" className="input" value={String(op.op_date).slice(0, 16)} onChange={(e) => set({ op_date: e.target.value })} /></Field>
      <Field label="Montant">
        <div className="flex gap-2">
          <input className="input num flex-1" inputMode="decimal" placeholder="0,00" value={op.amount} onChange={(e) => set({ amount: e.target.value.replace(/\s/g, '').replace(',', '.') })} />
          <select className="input w-24" value={op.currency} onChange={(e) => set({ currency: e.target.value, source_id: '', dest_id: '', loan_id: '' })}>
            {['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
      </Field>
      <Field label={n.loanNew ? 'Débiteur (bénéficiaire du prêt)' : 'Bénéficiaire / provenance'}>
        <input className="input" list="cp-bens" value={op.beneficiary_name} onChange={(e) => set({ beneficiary_name: e.target.value })} placeholder="Nom" />
        <datalist id="cp-bens">{refs.beneficiaries.map((b) => <option key={b.id} value={b.name} />)}</datalist>
      </Field>
      <Field label="Libellé" className={compact ? 'lg:col-span-2' : 'sm:col-span-2'}><input className="input" value={op.label} onChange={(e) => set({ label: e.target.value })} placeholder={t?.label} /></Field>

      {n.category && (
        <>
          <Field label="Catégorie">
            <select className="input" value={op.category_id} onChange={(e) => set({ category_id: e.target.value, subcategory_id: '' })}>
              <option value="">Par défaut ({t?.defaultCategory ?? '—'})</option>
              {parents.filter((c) => (n.effect === 'receipt' ? c.kind === 'entree' : c.kind !== 'entree')).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          {subs.length > 0 && (
            <Field label="Sous-catégorie">
              <select className="input" value={op.subcategory_id} onChange={(e) => set({ subcategory_id: e.target.value })}>
                <option value="">—</option>
                {subs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
          )}
        </>
      )}

      {(n.source || n.adjustment) && (
        <AccountSelect refs={refs} label={n.adjustment ? 'Caisse ou compte concerné' : n.sourceBankOnly ? 'Compte bancaire débité' + (n.sourceOptional ? ' (facultatif)' : '') : n.sourceOptional ? 'Provenance interne (facultatif : transfert)' : 'Caisse ou compte source'}
          kind={op.source_kind} id={op.source_id} currency={op.currency} bankOnly={n.sourceBankOnly} cashOnly={n.effect === 'shortage'}
          onChange={(k, i) => set({ source_kind: k, source_id: i })} />
      )}
      {n.adjustment && (
        <Field label="Sens de la régularisation">
          <select className="input" value={op.adjustment_sign} onChange={(e) => set({ adjustment_sign: Number(e.target.value) })}>
            <option value={1}>+ augmente le solde</option>
            <option value={-1}>− diminue le solde</option>
          </select>
        </Field>
      )}
      {n.dest && (
        <AccountSelect refs={refs} label={n.destCashOnly ? 'Caisse créditée' : 'Caisse ou compte destinataire'} kind={op.dest_kind} id={op.dest_id}
          currency={n.effect === 'transfer' ? undefined : op.currency} allowAny={n.effect === 'transfer'} cashOnly={n.destCashOnly || n.effect === 'overage'}
          onChange={(k, i) => set({ dest_kind: k, dest_id: i })} />
      )}
      {n.depositDest && (
        <>
          <Field label="Compte bancaire crédité">
            <select className="input" value={op.dest_id} onChange={(e) => set({ dest_id: e.target.value })}>
              <option value="">Compte d'un tiers (non suivi)</option>
              {refs.banks.filter((b) => b.currency === op.currency).map((b) => <option key={b.id} value={b.id}>{b.bank_name} — {b.account_label}{b.is_tracked ? '' : ' (tiers)'}</option>)}
            </select>
          </Field>
          {!op.dest_id && <Field label="Banque et titulaire du compte tiers"><input className="input" value={op.third_party_bank} onChange={(e) => set({ third_party_bank: e.target.value })} placeholder="Ex. : Rawbank — compte de M. X" /></Field>}
        </>
      )}
      {fx && (
        <>
          <Field label={`Taux ${op.currency} → ${destAcc.currency}`}><input className="input num" inputMode="decimal" value={op.exchange_rate} onChange={(e) => set({ exchange_rate: e.target.value.replace(',', '.'), dest_amount: '' })} placeholder="Ex. : 2850" /></Field>
          <Field label={`ou montant reçu (${destAcc.currency})`}><input className="input num" inputMode="decimal" value={op.dest_amount} onChange={(e) => set({ dest_amount: e.target.value.replace(',', '.') })} /></Field>
        </>
      )}
      {n.loanPick && (
        <Field label={op.op_type === 'remboursement_recu' ? 'Prêt remboursé (facultatif : principal)' : 'Prêt concerné'}>
          <select className="input" value={op.loan_id} onChange={(e) => set({ loan_id: e.target.value })}>
            <option value="">{op.op_type === 'remboursement_recu' ? '— Aucun (remboursement de frais) —' : '— Choisir —'}</option>
            {openLoans.map((l) => <option key={l.id} value={l.id}>{l.debtor_name} — reste {l.remaining} {l.currency}</option>)}
          </select>
        </Field>
      )}
      {n.loanNew && (
        <>
          <Field label="Échéance de remboursement"><input type="date" className="input" value={op.loan_due_date} onChange={(e) => set({ loan_due_date: e.target.value })} /></Field>
          <Field label="Contact du débiteur"><input className="input" value={op.loan_contact} onChange={(e) => set({ loan_contact: e.target.value })} /></Field>
        </>
      )}

      <Field label="Mode de paiement">
        <select className="input" value={op.payment_method} onChange={(e) => set({ payment_method: e.target.value })}>
          <option value="">—</option>
          {PAYMENT_METHODS.map((m) => <option key={m}>{m}</option>)}
        </select>
      </Field>
      <Field label="Référence / pièce"><input className="input" value={op.reference} onChange={(e) => set({ reference: e.target.value })} placeholder="N° reçu, bordereau…" /></Field>
      <Field label="Projet ou activité">
        <input className="input" list="cp-projects" value={op.project} onChange={(e) => set({ project: e.target.value })} />
        <datalist id="cp-projects">{refs.projects.map((p) => <option key={p} value={p} />)}</datalist>
      </Field>
      <Field label="Autorisé par">
        <input className="input" list="cp-auth" value={op.authorized_by} onChange={(e) => set({ authorized_by: e.target.value })} />
        <datalist id="cp-auth">{refs.authorizers.map((p) => <option key={p} value={p} />)}</datalist>
      </Field>
      <Field label="Statut">
        <select className="input" value={op.status} onChange={(e) => set({ status: e.target.value })}>
          <option value="valide">Validée</option>
          <option value="en_attente">En attente de validation (sans effet sur le solde)</option>
        </select>
      </Field>
      <Field label="Observations" className={compact ? 'lg:col-span-3' : 'sm:col-span-2'}><textarea className="input min-h-[60px]" value={op.observations} onChange={(e) => set({ observations: e.target.value })} /></Field>
      {n.effect === 'transfer' && <div className={compact ? 'lg:col-span-4' : 'sm:col-span-2'}><InfoBox>Transfert interne : mouvement entre vos propres caisses ou comptes. Il ne constitue jamais une dépense.</InfoBox></div>}
      {n.effect === 'loan_out' && <div className={compact ? 'lg:col-span-4' : 'sm:col-span-2'}><InfoBox>Le prêt crée une créance à recouvrer : il diminue la caisse mais n’est pas une dépense définitive.</InfoBox></div>}
      {n.effect === 'deposit' && !op.dest_id && <div className={compact ? 'lg:col-span-4' : 'sm:col-span-2'}><InfoBox tone="warn">Dépôt sur le compte d’un tiers : la caisse diminue ; le montant n’augmente aucun de vos comptes suivis.</InfoBox></div>}
    </div>
  );
}
