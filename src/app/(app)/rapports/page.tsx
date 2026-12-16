'use client';
import { useEffect, useState } from 'react';
import { ClipboardCopy, Eye, FileDown, FileSpreadsheet, FileText, Printer, Share2 } from 'lucide-react';
import { api, download } from '@/lib/client';
import { Badge, Card, ErrorBox, Field, InfoBox, Loading, PageHeader, Spinner, useApp } from '@/components/ui';

const TYPES: [string, string, string][] = [
  ['synthetique', 'Rapport synthétique', 'Une page : soldes, entrées, sorties, dépôts, prêts, écarts, contrôle d’égalité.'],
  ['detaille', 'Rapport détaillé', 'Journal complet avec solde progressif, répartitions, prêts, pièces manquantes, comparaison.'],
  ['hierarchie', 'Note à la hiérarchie', 'Note administrative structurée (I à VII) avec objet, observations et conclusion rédigées par vous.'],
  ['whatsapp', 'Résumé WhatsApp', 'Texte court prêt à copier, sans mise en forme.'],
  ['periodique', 'Rapport périodique', 'Hebdomadaire, mensuel, trimestriel ou annuel, avec comparaison à la période précédente.'],
];
const PERIODS = [['today', "Aujourd'hui"], ['yesterday', 'Hier'], ['week', 'Cette semaine'], ['month', 'Ce mois'], ['quarter', 'Ce trimestre'], ['year', 'Cette année'], ['custom', 'Personnalisée']];

export default function Rapports() {
  const { me, can, toast } = useApp();
  const demo = me?.workspace.is_demo;
  const [p, setP] = useState<any>({ type: 'synthetique', period: demo ? 'custom' : 'today', from: demo ? '2026-12-15' : '', to: demo ? '2026-12-16' : '', currency: 'USD', consolidate: false, object: '', observations: '', conclusion: '', recipient: '', author: '' });
  const [preview, setPreview] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (x: any) => { setP({ ...p, ...x }); };
  useEffect(() => { if (p.period === 'custom' && !p.from && me?.today) setP((o: any) => ({ ...o, from: me.today, to: me.today })); }, [me, p.period, p.from]);

  const params = () => ({ ...p, from: p.period === 'custom' ? p.from : undefined, to: p.period === 'custom' ? p.to : undefined });
  const doPreview = async () => {
    setLoading(true); setErr(null);
    try { setPreview(await api('/api/reports/preview', { body: params() })); } catch (e: any) { setErr(e.message); } finally { setLoading(false); }
  };
  useEffect(() => { setPreview(null); }, [p.type, p.period, p.from, p.to, p.currency, p.consolidate]);

  const exp = async (format: string, extra: any = {}) => {
    setBusy(format); setErr(null);
    try { await download('/api/reports/export', { ...params(), format, ...extra }, !!extra.inline || !!extra.print); toast('Export généré et journalisé'); } catch (e: any) { setErr(e.message); } finally { setBusy(null); }
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast('Texte copié dans le presse-papiers'); } catch { toast('Copie impossible : sélectionnez le texte manuellement', 'error'); }
  };

  return (
    <div className="space-y-4">
      <PageHeader title="Rapports financiers" subtitle="Établis exclusivement à partir des opérations enregistrées et validées. Aucun contenu n’est inventé." />
      <div className="grid gap-3 md:grid-cols-5">
        {TYPES.map(([k, l, desc]) => (
          <button key={k} onClick={() => set({ type: k })} className={`card p-3 text-left transition ${p.type === k ? 'ring-2 ring-gold-500' : 'hover:border-navy-300'}`}>
            <div className="text-sm font-semibold">{l}</div><div className="mt-1 text-xs muted">{desc}</div>
          </button>
        ))}
      </div>
      <Card title="Paramètres">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Période"><select className="input" value={p.period} onChange={(e) => set({ period: e.target.value })}>{PERIODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          {p.period === 'custom' && <>
            <Field label="Du"><input type="date" className="input" value={p.from} onChange={(e) => set({ from: e.target.value })} /></Field>
            <Field label="Au"><input type="date" className="input" value={p.to} onChange={(e) => set({ to: e.target.value })} /></Field>
          </>}
          <Field label="Devise"><select className="input" value={p.currency} onChange={(e) => set({ currency: e.target.value })}>{['USD', 'CDF', 'EUR'].map((c) => <option key={c}>{c}</option>)}</select></Field>
          <label className="flex items-center gap-2 self-end pb-2 text-sm"><input type="checkbox" checked={p.consolidate} onChange={(e) => set({ consolidate: e.target.checked })} /> Consolidation multidevise (taux enregistrés)</label>
        </div>
        {p.type === 'hierarchie' && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Destinataire" hint="Par défaut : celui des paramètres"><input className="input" value={p.recipient} onChange={(e) => set({ recipient: e.target.value })} /></Field>
            <Field label="Rédacteur" hint="Par défaut : celui des paramètres"><input className="input" value={p.author} onChange={(e) => set({ author: e.target.value })} /></Field>
            <Field label="Objet" className="sm:col-span-2"><input className="input" value={p.object} onChange={(e) => set({ object: e.target.value })} placeholder="Ex. : Situation de la caisse au 16 décembre 2026" /></Field>
            <Field label="Observations (rédigées par vous)" className="sm:col-span-2"><textarea className="input min-h-[70px]" value={p.observations} onChange={(e) => set({ observations: e.target.value })} /></Field>
            <Field label="Conclusion (rédigée par vous)" className="sm:col-span-2"><textarea className="input min-h-[70px]" value={p.conclusion} onChange={(e) => set({ conclusion: e.target.value })} /></Field>
            <div className="sm:col-span-2"><InfoBox>CashPilot n’ajoute que des constats factuels calculés (écarts, pièces manquantes, créances échues). Les appréciations et commentaires restent les vôtres.</InfoBox></div>
          </div>
        )}
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn-primary" onClick={doPreview} disabled={loading}>{loading ? <Spinner /> : <Eye className="h-4 w-4" />}Aperçu</button>
          {can('export') && <>
            <button className="btn-outline" onClick={() => exp('pdf')} disabled={!!busy}>{busy === 'pdf' ? <Spinner /> : <FileDown className="h-4 w-4" />}PDF (A4)</button>
            <button className="btn-outline" onClick={() => exp('xlsx')} disabled={!!busy}>{busy === 'xlsx' ? <Spinner /> : <FileSpreadsheet className="h-4 w-4" />}Excel</button>
            <button className="btn-outline" onClick={() => exp('docx')} disabled={!!busy}>{busy === 'docx' ? <Spinner /> : <FileText className="h-4 w-4" />}Word</button>
            <button className="btn-outline" onClick={() => exp('txt')} disabled={!!busy}>{busy === 'txt' ? <Spinner /> : <FileText className="h-4 w-4" />}Texte</button>
            <button className="btn-outline" onClick={() => exp('html', { print: true })} disabled={!!busy}>{busy === 'html' ? <Spinner /> : <Printer className="h-4 w-4" />}Imprimer</button>
          </>}
        </div>
        <p className="mt-2 text-xs muted">Les rapports sont téléchargés sur votre appareil : aucun lien public n’est créé. Chaque export est enregistré dans l’historique.</p>
      </Card>
      <ErrorBox>{err}</ErrorBox>
      {loading && <Loading label="Préparation de l’aperçu…" />}
      {preview && (
        <Card title={<span className="flex items-center gap-2">Aperçu {preview.check_ok ? <Badge color="green">Égalité vérifiée</Badge> : <Badge color="red">Égalité non vérifiée</Badge>}</span>}
          actions={<>
            <button className="btn-outline btn-sm" onClick={() => copy(preview.whatsapp)}><Share2 className="h-4 w-4" />Copier le résumé WhatsApp</button>
            <button className="btn-outline btn-sm" onClick={() => copy(preview.text)}><ClipboardCopy className="h-4 w-4" />Copier le texte</button>
          </>}>
          {p.type === 'whatsapp' ? (
            <pre className="whitespace-pre-wrap rounded-lg bg-slate-50 p-4 font-sans text-sm dark:bg-navy-950">{preview.whatsapp}</pre>
          ) : (
            <iframe title="Aperçu du rapport" sandbox="" srcDoc={preview.html} className="h-[75vh] w-full rounded-lg border border-slate-200 bg-white dark:border-navy-800" />
          )}
        </Card>
      )}
    </div>
  );
}
