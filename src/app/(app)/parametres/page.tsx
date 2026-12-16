'use client';
import { useEffect, useRef, useState } from 'react';
import { Download, KeyRound, Pencil, Plus, Save, ShieldCheck, Upload, Play, Database } from 'lucide-react';
import { api, download, useApi } from '@/lib/client';
import { opLabel } from '@/lib/optypes';
import { Badge, Card, ErrorBox, Field, InfoBox, Loading, Modal, PageHeader, Spinner, Tabs, useApp } from '@/components/ui';
import { fmtDateTime } from '@/components/TxDetail';

const ROLES: Record<string, string> = { admin: 'Administrateur', gestionnaire: 'Gestionnaire de caisse', validateur: 'Validateur', lecture: 'Consultation uniquement' };
const FREQ: Record<string, string> = { quotidienne: 'Quotidienne', hebdomadaire: 'Hebdomadaire', mensuelle: 'Mensuelle' };

export default function Parametres() {
  const { can } = useApp();
  const admin = can('admin');
  const [tab, setTab] = useState(admin ? 'general' : 'securite');
  const tabs = [
    ...(admin ? [{ key: 'general', label: 'Général et alertes' }, { key: 'rapports', label: 'Rapports' }] : []),
    { key: 'categories', label: 'Catégories' },
    ...(admin ? [{ key: 'coupures', label: 'Coupures' }, { key: 'utilisateurs', label: 'Utilisateurs' }] : []),
    { key: 'securite', label: 'Sécurité' },
    { key: 'recurrences', label: 'Récurrences' },
    ...(admin ? [{ key: 'sauvegardes', label: 'Sauvegardes' }] : []),
    { key: 'espaces', label: 'Espaces de travail' },
  ];
  return (
    <div className="space-y-4">
      <PageHeader title="Paramètres" />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'general' && <General />}
      {tab === 'rapports' && <ReportSettings />}
      {tab === 'categories' && <Categories />}
      {tab === 'coupures' && <Denominations />}
      {tab === 'utilisateurs' && <Users />}
      {tab === 'securite' && <Security />}
      {tab === 'recurrences' && <Recurring />}
      {tab === 'sauvegardes' && <Backups />}
      {tab === 'espaces' && <Workspaces />}
    </div>
  );
}

function useSettings() {
  const { toast, refreshMe } = useApp();
  const { data, reload } = useApi<any>('/api/settings');
  const [s, setS] = useState<any>(null);
  const [w, setW] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (data) { setS(data.settings); setW(data.workspace); } }, [data]);
  const save = async () => {
    setBusy(true); setErr(null);
    try { await api('/api/settings', { method: 'PUT', body: { settings: s, workspace: { name: w.name, reference_currency: w.reference_currency } } }); toast('Paramètres enregistrés'); reload(); refreshMe(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  const bar = <div className="space-y-2"><ErrorBox>{err}</ErrorBox><div className="flex justify-end"><button className="btn-primary" disabled={busy} onClick={save}>{busy ? <Spinner /> : <Save className="h-4 w-4" />}Enregistrer</button></div></div>;
  return { s, setS, w, setW, bar };
}

function General() {
  const { s, setS, w, setW, bar } = useSettings();
  if (!s) return <Loading />;
  const th = (cur: string, k: string, v: string) => setS({ ...s, thresholds: { ...s.thresholds, [cur]: { ...s.thresholds[cur], [k]: v.replace(',', '.') } } });
  return (
    <div className="space-y-4">
      <Card title="Espace de travail">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Nom"><input className="input" value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} /></Field>
          <Field label="Devise de référence"><select className="input" value={w.reference_currency} onChange={(e) => setW({ ...w, reference_currency: e.target.value })}>{['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Verrouillage automatique (minutes d’inactivité)"><input type="number" min={1} max={60} className="input" value={s.auto_lock_minutes} onChange={(e) => setS({ ...s, auto_lock_minutes: Number(e.target.value) })} /></Field>
          <label className="flex items-start gap-2 text-sm sm:col-span-3"><input type="checkbox" className="mt-1" checked={s.require_validation} onChange={(e) => setS({ ...s, require_validation: e.target.checked })} /><span>Double validation : les opérations saisies par un profil sans droit de validation restent <b>en attente</b> (sans effet sur le solde) jusqu’à validation.</span></label>
        </div>
      </Card>
      <Card title="Seuils d’alerte">
        <div className="overflow-x-auto"><table className="table">
          <thead><tr><th>Devise</th><th>Solde de caisse minimal</th><th>Dépense importante à partir de</th><th>Plafond journalier de sorties</th></tr></thead>
          <tbody>{Object.keys(s.thresholds).map((c) => (
            <tr key={c}><td><b>{c}</b></td>
              {['low_cash', 'large_expense', 'daily_ceiling'].map((k) => <td key={k}><input className="input num" value={s.thresholds[c][k]} onChange={(e) => th(c, k, e.target.value)} /></td>)}
            </tr>))}
          </tbody></table></div>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label="Alerte d’échéance de prêt (jours avant)"><input type="number" className="input" value={s.loan_due_days} onChange={(e) => setS({ ...s, loan_due_days: Number(e.target.value) })} /></Field>
          <Field label="Dépôt non confirmé après (jours)"><input type="number" className="input" value={s.deposit_confirm_days} onChange={(e) => setS({ ...s, deposit_confirm_days: Number(e.target.value) })} /></Field>
          <Field label="Justificatif exigé à partir de (montant)"><input className="input num" value={s.justification_min} onChange={(e) => setS({ ...s, justification_min: e.target.value.replace(',', '.') })} /></Field>
        </div>
      </Card>
      {bar}
    </div>
  );
}

function ReportSettings() {
  const { s, setS, bar } = useSettings();
  const fileRef = useRef<HTMLInputElement>(null);
  const { toast } = useApp();
  if (!s) return <Loading />;
  const r = s.report;
  const set = (k: string, v: string) => setS({ ...s, report: { ...r, [k]: v } });
  return (
    <div className="space-y-4">
      <Card title="Présentation des rapports">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="En-tête"><input className="input" value={r.header} onChange={(e) => set('header', e.target.value)} /></Field>
          <Field label="Organisation / service"><input className="input" value={r.organisation} onChange={(e) => set('organisation', e.target.value)} /></Field>
          <Field label="Rédacteur"><input className="input" value={r.author} onChange={(e) => set('author', e.target.value)} /></Field>
          <Field label="Fonction du rédacteur"><input className="input" value={r.author_title} onChange={(e) => set('author_title', e.target.value)} /></Field>
          <Field label="Destinataire par défaut"><input className="input" value={r.recipient} onChange={(e) => set('recipient', e.target.value)} /></Field>
          <Field label="Mention de signature"><input className="input" value={r.signature_label} onChange={(e) => set('signature_label', e.target.value)} /></Field>
          <Field label="Pied de page" className="sm:col-span-2"><input className="input" value={r.footer} onChange={(e) => set('footer', e.target.value)} /></Field>
          <div className="sm:col-span-2">
            <span className="label">Logo (PNG ou JPEG, 300 Ko maximum)</span>
            <div className="flex items-center gap-3">
              {r.logo_data_url ? <img src={r.logo_data_url} alt="Logo" className="h-14 rounded border border-slate-200 bg-white p-1" /> : <span className="text-sm muted">Aucun logo</span>}
              <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => {
                const f = e.target.files?.[0]; if (!f) return;
                if (f.size > 300_000) { toast('Logo trop volumineux (300 Ko maximum)', 'error'); return; }
                const rd = new FileReader(); rd.onload = () => set('logo_data_url', String(rd.result)); rd.readAsDataURL(f);
              }} />
              <button className="btn-outline btn-sm" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4" />Choisir</button>
              {r.logo_data_url && <button className="btn-ghost btn-sm" onClick={() => set('logo_data_url', '')}>Retirer</button>}
            </div>
          </div>
        </div>
      </Card>
      {bar}
    </div>
  );
}

function Denominations() {
  const { s, setS, bar } = useSettings();
  if (!s) return <Loading />;
  return (
    <div className="space-y-4">
      <Card title="Coupures utilisées pour le billetage">
        <InfoBox>USD : 100, 50, 20, 10, 5, 2, 1 (fixe). Pour les autres devises, saisissez les coupures séparées par des virgules, de la plus grande à la plus petite.</InfoBox>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {Object.keys(s.denominations).map((c) => (
            <Field key={c} label={c}><input className="input" defaultValue={s.denominations[c].join(', ')} onBlur={(e) => {
              const v = e.target.value.split(/[,;\s]+/).map((x) => Number(x)).filter((x) => x > 0).sort((a, b) => b - a);
              setS({ ...s, denominations: { ...s.denominations, [c]: v } });
            }} /></Field>
          ))}
        </div>
      </Card>
      {bar}
    </div>
  );
}

function Categories() {
  const { can, toast } = useApp();
  const { data, reload } = useApi<any>('/api/categories');
  const [edit, setEdit] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data) return <Loading />;
  const cats = data.categories;
  const parents = cats.filter((c: any) => !c.parent_id);
  const save = async (c: any) => {
    setBusy(true); setErr(null);
    try { await api('/api/categories', { body: c }); toast('Catégorie enregistrée'); setEdit(null); reload(); } catch (e: any) { setErr(e.message); toast(e.message, 'error'); } finally { setBusy(false); }
  };
  const KIND: Record<string, string> = { depense: 'Dépense', entree: 'Entrée', autre: 'Autre' };
  return (
    <Card title="Catégories et sous-catégories" actions={can('write') && <button className="btn-primary btn-sm" onClick={() => { setErr(null); setEdit({ name: '', kind: 'depense', parent_id: '' }); }}><Plus className="h-4 w-4" />Nouvelle catégorie</button>}>
      <p className="mb-3 text-sm muted">Une catégorie utilisée n’est jamais supprimée : elle peut être désactivée pour ne plus être proposée.</p>
      <div className="grid gap-2 md:grid-cols-2">
        {parents.map((p: any) => (
          <div key={p.id} className={`rounded-lg border border-slate-200 p-3 dark:border-navy-800 ${!p.is_active ? 'opacity-50' : ''}`}>
            <div className="flex items-center justify-between gap-2"><span className="font-medium">{p.name} <Badge>{KIND[p.kind]}</Badge>{!p.is_active && <Badge>désactivée</Badge>}</span>
              {can('write') && <span className="flex gap-1">
                <button className="btn-ghost btn-sm" title="Ajouter une sous-catégorie" onClick={() => { setErr(null); setEdit({ name: '', kind: p.kind, parent_id: p.id }); }}><Plus className="h-4 w-4" /></button>
                <button className="btn-ghost btn-sm" onClick={() => { setErr(null); setEdit({ ...p, parent_id: '' }); }}><Pencil className="h-4 w-4" /></button>
              </span>}
            </div>
            {cats.filter((c: any) => c.parent_id === p.id).map((c: any) => (
              <div key={c.id} className={`ml-4 mt-1 flex items-center justify-between text-sm ${!c.is_active ? 'opacity-50' : ''}`}><span>› {c.name}</span>{can('write') && <button className="btn-ghost btn-sm" onClick={() => { setErr(null); setEdit({ ...c }); }}><Pencil className="h-3.5 w-3.5" /></button>}</div>
            ))}
          </div>
        ))}
      </div>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Modifier la catégorie' : edit?.parent_id ? 'Nouvelle sous-catégorie' : 'Nouvelle catégorie'} footer={<>
        <button className="btn-outline" onClick={() => setEdit(null)}>Fermer</button>
        <button className="btn-primary" disabled={busy || !edit?.name?.trim()} onClick={() => save({ ...edit, parent_id: edit.parent_id || null })}>{busy && <Spinner />}Enregistrer</button>
      </>}>
        {edit && (
          <div className="grid gap-3">
            <Field label="Nom"><input className="input" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus /></Field>
            {!edit.parent_id && <Field label="Nature"><select className="input" value={edit.kind} onChange={(e) => setEdit({ ...edit, kind: e.target.value })}><option value="depense">Dépense</option><option value="entree">Entrée</option><option value="autre">Autre</option></select></Field>}
            {edit.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.is_active !== false} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} /> Active</label>}
            <ErrorBox>{err}</ErrorBox>
          </div>
        )}
      </Modal>
    </Card>
  );
}

function Users() {
  const { me, toast } = useApp();
  const { data, reload } = useApi<any>('/api/users');
  const [add, setAdd] = useState<any | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const upd = async (user_id: string, p: any) => {
    try { await api('/api/users', { method: 'PUT', body: { user_id, ...p } }); toast('Droits mis à jour'); reload(); } catch (e: any) { toast(e.message, 'error'); }
  };
  if (!data) return <Loading />;
  return (
    <Card title="Utilisateurs de l’espace" actions={<button className="btn-primary btn-sm" onClick={() => { setErr(null); setAdd({ email: '', full_name: '', password: '', role: 'gestionnaire' }); }}><Plus className="h-4 w-4" />Ajouter</button>}>
      <div className="-m-4 overflow-x-auto"><table className="table min-w-[720px]">
        <thead><tr><th>Nom</th><th>E-mail</th><th>Profil</th><th>2FA</th><th>Dernière connexion</th><th>Statut</th></tr></thead>
        <tbody>{data.users.map((u: any) => (
          <tr key={u.id}>
            <td>{u.full_name}{u.id === me?.user.id && <Badge color="gold" className="ml-1">vous</Badge>}</td><td className="text-xs">{u.email}</td>
            <td><select className="input w-auto" value={u.role_code} disabled={u.id === me?.user.id} onChange={(e) => upd(u.id, { role: e.target.value })}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
            <td>{u.totp_enabled ? <Badge color="green">Activée</Badge> : <Badge color="orange">Non</Badge>}</td>
            <td className="text-xs">{fmtDateTime(u.last_login_at)}</td>
            <td>{u.id !== me?.user.id && <button className={u.is_active ? 'btn-outline btn-sm' : 'btn-success btn-sm'} onClick={() => upd(u.id, { is_active: !u.is_active })}>{u.is_active ? 'Désactiver' : 'Réactiver'}</button>}</td>
          </tr>))}
        </tbody></table></div>
      <div className="mt-6 text-xs muted">
        <b>Administrateur</b> : tous les droits · <b>Gestionnaire de caisse</b> : saisie, clôture, exports · <b>Validateur</b> : validation, clôture, réouverture, exports · <b>Consultation</b> : lecture seule.
      </div>
      <Modal open={!!add} onClose={() => setAdd(null)} title="Ajouter un utilisateur" footer={<>
        <button className="btn-outline" onClick={() => setAdd(null)}>Fermer</button>
        <button className="btn-primary" disabled={busy} onClick={async () => { setBusy(true); setErr(null); try { await api('/api/users', { body: add }); toast('Utilisateur ajouté'); setAdd(null); reload(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } }}>{busy && <Spinner />}Ajouter</button>
      </>}>
        {add && (
          <div className="grid gap-3">
            <Field label="Nom complet"><input className="input" value={add.full_name} onChange={(e) => setAdd({ ...add, full_name: e.target.value })} /></Field>
            <Field label="Adresse e-mail"><input type="email" className="input" value={add.email} onChange={(e) => setAdd({ ...add, email: e.target.value })} autoComplete="off" /></Field>
            <Field label="Mot de passe initial" hint="Inutile si la personne a déjà un compte CashPilot. 10 caractères minimum, lettres et chiffres. Communiquez-le de vive voix."><input type="password" className="input" value={add.password} onChange={(e) => setAdd({ ...add, password: e.target.value })} autoComplete="new-password" /></Field>
            <Field label="Profil"><select className="input" value={add.role} onChange={(e) => setAdd({ ...add, role: e.target.value })}>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <ErrorBox>{err}</ErrorBox>
          </div>
        )}
      </Modal>
    </Card>
  );
}

function Security() {
  const { me, toast, refreshMe } = useApp();
  const [pw, setPw] = useState({ current: '', next: '', next2: '' });
  const [totp, setTotp] = useState<any | null>(null);
  const [code, setCode] = useState('');
  const [disablePw, setDisablePw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<any>, msg: string) => {
    setBusy(true); setErr(null);
    try { await fn(); toast(msg); refreshMe(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={<span className="flex items-center gap-2"><KeyRound className="h-4 w-4" />Mot de passe</span>}>
        <div className="grid gap-3">
          <Field label="Mot de passe actuel"><input type="password" className="input" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" /></Field>
          <Field label="Nouveau mot de passe" hint="10 caractères minimum, avec lettres et chiffres."><input type="password" className="input" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" /></Field>
          <Field label="Confirmation"><input type="password" className="input" value={pw.next2} onChange={(e) => setPw({ ...pw, next2: e.target.value })} autoComplete="new-password" /></Field>
          <button className="btn-primary" disabled={busy || !pw.current || !pw.next || pw.next !== pw.next2} onClick={() => run(async () => { await api('/api/auth/password', { body: { current: pw.current, next: pw.next } }); setPw({ current: '', next: '', next2: '' }); }, 'Mot de passe modifié ; les autres sessions ont été fermées')}>Modifier</button>
          {pw.next2 && pw.next !== pw.next2 && <p className="text-xs neg">Les deux saisies diffèrent.</p>}
        </div>
      </Card>
      <Card title={<span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4" />Double authentification (TOTP)</span>}>
        {me?.user.totp_enabled ? (
          <div className="space-y-3">
            <InfoBox tone="ok">La double authentification est activée sur votre compte.</InfoBox>
            <Field label="Mot de passe pour désactiver"><input type="password" className="input" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} /></Field>
            <button className="btn-danger" disabled={busy || !disablePw} onClick={() => run(async () => { await api('/api/auth/totp', { body: { action: 'disable', password: disablePw } }); setDisablePw(''); }, 'Double authentification désactivée')}>Désactiver</button>
          </div>
        ) : totp ? (
          <div className="space-y-3">
            <p className="text-sm">Scannez ce code avec une application d’authentification (Google Authenticator, Microsoft Authenticator, FreeOTP…), puis saisissez le code à 6 chiffres.</p>
            <img src={totp.qr} alt="QR code TOTP" className="rounded-lg bg-white p-2" />
            <p className="break-all font-mono text-xs">Clé : {totp.secret}</p>
            <Field label="Code à 6 chiffres"><input className="input w-40 text-center font-mono text-lg tracking-widest" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} /></Field>
            <button className="btn-primary" disabled={busy || code.length !== 6} onClick={() => run(async () => { await api('/api/auth/totp', { body: { action: 'confirm', code } }); setTotp(null); setCode(''); }, 'Double authentification activée')}>Activer</button>
          </div>
        ) : (
          <div className="space-y-3">
            <InfoBox tone="warn">Recommandé : protégez votre compte avec un code à usage unique généré par votre téléphone.</InfoBox>
            <button className="btn-primary" disabled={busy} onClick={() => run(async () => setTotp(await api('/api/auth/totp', { body: { action: 'start' } })), 'Code généré')}>Configurer</button>
          </div>
        )}
      </Card>
      <div className="lg:col-span-2"><ErrorBox>{err}</ErrorBox></div>
      <Card title="Protection des données" className="lg:col-span-2">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          <li>Sessions protégées (cookie HttpOnly, SameSite strict), expiration après inactivité et verrouillage automatique de l’écran.</li>
          <li>Compte bloqué 15 minutes après 5 échecs de connexion ; historique des connexions conservé.</li>
          <li>Justificatifs, numéros de compte et sauvegardes chiffrés (AES-256-GCM).</li>
          <li>Aucune donnée financière n’est envoyée à un service externe ; aucun lien public n’est généré.</li>
        </ul>
      </Card>
    </div>
  );
}

function Recurring() {
  const { can, toast } = useApp();
  const { data, reload } = useApi<any>('/api/recurring');
  if (!data) return <Loading />;
  return (
    <Card title="Opérations récurrentes" actions={can('write') && <button className="btn-outline btn-sm" onClick={async () => { try { const r = await api('/api/recurring', { body: { action: 'run' } }); toast(`${r.created.length} opération(s) générée(s) en attente de validation`, 'info'); reload(); } catch (e: any) { toast(e.message, 'error'); } }}><Play className="h-4 w-4" />Générer les échéances dues</button>}>
      <p className="mb-3 text-sm muted">Pour créer une récurrence, ouvrez une opération dans le journal puis « Rendre récurrente ». Les opérations générées restent en attente jusqu’à validation.</p>
      {!data.items.length ? <p className="text-sm muted">Aucune récurrence.</p> : (
        <div className="-m-4 overflow-x-auto"><table className="table">
          <thead><tr><th>Opération</th><th className="text-right">Montant</th><th>Fréquence</th><th>Prochaine échéance</th><th>Statut</th><th /></tr></thead>
          <tbody>{data.items.map((r: any) => (
            <tr key={r.id}><td>{opLabel(r.template.op_type)}<div className="text-xs muted">{r.template.label} {r.template.beneficiary_name}</div></td>
              <td className="num">{r.template.amount} {r.template.currency}</td><td>{FREQ[r.frequency] ?? r.frequency}</td>
              <td>{String(r.next_date).slice(0, 10).split('-').reverse().join('/')}</td>
              <td>{r.is_active ? <Badge color="green">Active</Badge> : <Badge>Suspendue</Badge>}</td>
              <td>{can('write') && <button className="btn-outline btn-sm" onClick={async () => { try { await api('/api/recurring', { body: { action: 'toggle', id: r.id } }); reload(); } catch (e: any) { toast(e.message, 'error'); } }}>{r.is_active ? 'Suspendre' : 'Réactiver'}</button>}</td>
            </tr>))}
          </tbody></table></div>
      )}
    </Card>
  );
}

function Backups() {
  const { toast, refreshMe } = useApp();
  const { data, reload } = useApi<any>('/api/backup?list=1');
  const [busy, setBusy] = useState<string | null>(null);
  const [name, setName] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const restore = async (f: File | undefined) => {
    if (!f) return;
    setBusy('restore');
    try {
      const form = new FormData(); form.set('file', f); if (name) form.set('name', name);
      const r = await api('/api/backup', { form });
      toast(`Sauvegarde restaurée dans un nouvel espace (${Object.values(r.counts ?? {}).reduce((a: number, b: any) => a + Number(b), 0)} enregistrements). Basculez dessus depuis « Espaces de travail » pour la vérifier.`);
      refreshMe();
    } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(null); if (fileRef.current) fileRef.current.value = ''; }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={<span className="flex items-center gap-2"><Database className="h-4 w-4" />Sauvegarde</span>}>
        <p className="text-sm">Fichier chiffré (AES-256-GCM) et doté d’une somme de contrôle, contenant toutes les données de l’espace, y compris les justificatifs joints.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button className="btn-primary" disabled={!!busy} onClick={async () => { setBusy('dl'); try { await download('/api/backup'); toast('Sauvegarde téléchargée'); } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(null); } }}>{busy === 'dl' ? <Spinner /> : <Download className="h-4 w-4" />}Télécharger une sauvegarde</button>
          <button className="btn-outline" disabled={!!busy} onClick={async () => { setBusy('auto'); try { await api('/api/backup?run=auto', { method: 'POST' }); toast('Sauvegarde automatique exécutée'); reload(); } catch (e: any) { toast(e.message, 'error'); } finally { setBusy(null); } }}>{busy === 'auto' ? <Spinner /> : <Play className="h-4 w-4" />}Lancer la sauvegarde automatique</button>
        </div>
        <h4 className="mt-4 text-sm font-semibold">Sauvegardes automatiques (quotidiennes, conservées 30 jours)</h4>
        {!data ? <Loading /> : !data.backups.length ? <p className="text-sm muted">Aucune pour le moment.</p> : (
          <ul className="mt-2 space-y-1 text-sm">{data.backups.map((b: any) => <li key={b.file} className="flex items-center justify-between gap-2"><span className="font-mono text-xs">{b.file}</span><span className="text-xs muted">{Math.round(b.size / 1024)} Ko</span><button className="btn-ghost btn-sm" onClick={() => download(`/api/backup?file=${encodeURIComponent(b.file)}`).catch((e) => toast(e.message, 'error'))}><Download className="h-4 w-4" /></button></li>)}</ul>
        )}
        <InfoBox tone="warn">Copiez régulièrement les sauvegardes hors du serveur (disque externe, coffre chiffré). La clé maîtresse (CASHPILOT_MASTER_KEY ou data/master.key) est indispensable pour les relire : conservez-la séparément.</InfoBox>
      </Card>
      <Card title="Restauration (testable sans risque)">
        <p className="text-sm">La sauvegarde est restaurée dans un <b>nouvel espace de travail</b> : vos données actuelles ne sont jamais écrasées. Vous pouvez ainsi vérifier la restauration à tout moment.</p>
        <div className="mt-3 grid gap-3">
          <Field label="Nom du nouvel espace (facultatif)"><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Restauration du …" /></Field>
          <input ref={fileRef} type="file" accept=".cpbak" className="hidden" onChange={(e) => restore(e.target.files?.[0])} />
          <button className="btn-outline" disabled={!!busy} onClick={() => fileRef.current?.click()}>{busy === 'restore' ? <Spinner /> : <Upload className="h-4 w-4" />}Choisir un fichier .cpbak et restaurer</button>
        </div>
      </Card>
    </div>
  );
}

function Workspaces() {
  const { me, can, toast } = useApp();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async (body: any, msg: string) => {
    setBusy(true);
    try { await api('/api/auth/workspace', { body }); toast(msg); location.href = '/'; } catch (e: any) { toast(e.message, 'error'); setBusy(false); }
  };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Mes espaces">
        <ul className="space-y-2">{me?.workspaces.map((w) => (
          <li key={w.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 p-2 dark:border-navy-800">
            <span>{w.name} {w.is_demo && <Badge color="gold">Démonstration</Badge>} <Badge>{ROLES[w.role_code] ?? w.role_code}</Badge></span>
            {w.id === me.workspace.id ? <Badge color="green">Actif</Badge> : <button className="btn-outline btn-sm" disabled={busy} onClick={() => go({ workspace_id: w.id }, `Espace « ${w.name} » ouvert`)}>Ouvrir</button>}
          </li>))}
        </ul>
        <p className="mt-3 text-xs muted">Les données de démonstration sont totalement séparées des données réelles.</p>
      </Card>
      {can('admin') && (
        <Card title="Créer un espace">
          <div className="grid gap-3">
            <Field label="Nom du nouvel espace réel"><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <button className="btn-primary" disabled={busy || !name.trim()} onClick={() => go({ action: 'create', name }, 'Espace créé')}>Créer</button>
            <hr className="border-slate-200 dark:border-navy-800" />
            <button className="btn-outline" disabled={busy} onClick={() => go({ action: 'create_demo' }, 'Espace de démonstration créé (scénario des 15 et 16 décembre 2026)')}>Créer un nouvel espace de démonstration</button>
          </div>
        </Card>
      )}
    </div>
  );
}
