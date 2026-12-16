/**
 * Catalogue des types d'opérations et de leur effet comptable.
 * L'effet détermine les écritures en partie double générées par le moteur.
 */
export type OpGroup = 'entree' | 'sortie' | 'particuliere';

/**
 * Effets :
 *  - receipt        : entrée externe -> caisse/compte destinataire
 *  - loan_recovery  : remboursement de principal d'un prêt -> diminue la créance
 *  - withdrawal     : retrait bancaire : compte bancaire -> caisse (mouvement interne)
 *  - expense        : dépense définitive depuis la caisse/compte source
 *  - deposit        : dépôt bancaire (compte suivi ou compte de tiers)
 *  - loan_out       : prêt accordé -> crée une créance
 *  - transfer       : transfert interne entre caisses/comptes (jamais une dépense)
 *  - shortage       : manquant de caisse
 *  - overage        : excédent de caisse
 *  - adjustment     : régularisation signée
 *  - action         : annulation / correction (agit sur une opération existante)
 */
export type OpEffect =
  | 'receipt' | 'loan_recovery' | 'withdrawal' | 'expense' | 'deposit' | 'loan_out'
  | 'transfer' | 'shortage' | 'overage' | 'adjustment' | 'action';

export interface OpType {
  code: string;
  label: string;
  group: OpGroup;
  effect: OpEffect;
  defaultCategory?: string;
}

export const OP_TYPES: OpType[] = [
  // A. ENTRÉES
  { code: 'reception_fonds', label: 'Réception de fonds', group: 'entree', effect: 'receipt', defaultCategory: 'Réception de fonds' },
  { code: 'approvisionnement', label: 'Approvisionnement de caisse', group: 'entree', effect: 'receipt', defaultCategory: 'Approvisionnement' },
  { code: 'remboursement_recu', label: 'Remboursement reçu', group: 'entree', effect: 'receipt', defaultCategory: 'Remboursements reçus' },
  { code: 'recouvrement_pret', label: 'Recouvrement de prêt', group: 'entree', effect: 'loan_recovery' },
  { code: 'retrait_bancaire', label: 'Retrait bancaire', group: 'entree', effect: 'withdrawal' },
  { code: 'restitution_fonds', label: 'Restitution de fonds', group: 'entree', effect: 'receipt', defaultCategory: 'Restitutions' },
  { code: 'autre_encaissement', label: 'Autres encaissements', group: 'entree', effect: 'receipt', defaultCategory: 'Autres encaissements' },
  // B. SORTIES
  { code: 'depense_personnelle', label: 'Dépense personnelle', group: 'sortie', effect: 'expense', defaultCategory: 'Dépenses personnelles' },
  { code: 'depense_professionnelle', label: 'Dépense professionnelle', group: 'sortie', effect: 'expense', defaultCategory: 'Dépenses professionnelles' },
  { code: 'depot_bancaire', label: 'Dépôt bancaire', group: 'sortie', effect: 'deposit' },
  { code: 'transfert_tiers', label: 'Transfert à un tiers', group: 'sortie', effect: 'expense', defaultCategory: 'Transferts à des tiers' },
  { code: 'don', label: 'Don', group: 'sortie', effect: 'expense', defaultCategory: 'Dons' },
  { code: 'contribution', label: 'Contribution', group: 'sortie', effect: 'expense', defaultCategory: 'Contributions' },
  { code: 'pret_accorde', label: 'Prêt accordé', group: 'sortie', effect: 'loan_out' },
  { code: 'remboursement_effectue', label: 'Remboursement effectué', group: 'sortie', effect: 'expense', defaultCategory: 'Remboursements effectués' },
  { code: 'frais_mission', label: 'Frais de mission', group: 'sortie', effect: 'expense', defaultCategory: 'Frais de mission' },
  { code: 'frais_medicaux', label: 'Frais médicaux', group: 'sortie', effect: 'expense', defaultCategory: 'Santé' },
  { code: 'frais_scolaires', label: 'Frais scolaires et universitaires', group: 'sortie', effect: 'expense', defaultCategory: 'Scolarité' },
  { code: 'charges_menage', label: 'Charges du ménage', group: 'sortie', effect: 'expense', defaultCategory: 'Ménage' },
  { code: 'ration', label: 'Ration alimentaire', group: 'sortie', effect: 'expense', defaultCategory: 'Ration alimentaire' },
  { code: 'courses_maison', label: 'Courses pour la maison', group: 'sortie', effect: 'expense', defaultCategory: 'Courses maison' },
  { code: 'frais_protocolaires', label: 'Frais protocolaires', group: 'sortie', effect: 'expense', defaultCategory: 'Protocole' },
  { code: 'abonnements', label: 'Abonnements', group: 'sortie', effect: 'expense', defaultCategory: 'Abonnements' },
  { code: 'transport_carburant', label: 'Transport et carburant', group: 'sortie', effect: 'expense', defaultCategory: 'Transport et carburant' },
  { code: 'autre_decaissement', label: 'Autres décaissements', group: 'sortie', effect: 'expense', defaultCategory: 'Autres décaissements' },
  // C. OPÉRATIONS PARTICULIÈRES
  { code: 'transfert_interne', label: 'Transfert interne entre comptes', group: 'particuliere', effect: 'transfer' },
  { code: 'manquant', label: 'Manquant de caisse', group: 'particuliere', effect: 'shortage' },
  { code: 'excedent', label: 'Excédent de caisse', group: 'particuliere', effect: 'overage' },
  { code: 'regularisation', label: 'Régularisation', group: 'particuliere', effect: 'adjustment' },
  { code: 'annulation', label: 'Annulation', group: 'particuliere', effect: 'action' },
  { code: 'correction', label: "Correction d'une opération", group: 'particuliere', effect: 'action' },
];

export const OP_BY_CODE: Record<string, OpType> = Object.fromEntries(OP_TYPES.map((t) => [t.code, t]));

export const GROUP_LABELS: Record<OpGroup, string> = {
  entree: 'A. Entrées',
  sortie: 'B. Sorties',
  particuliere: 'C. Opérations particulières',
};

export function opLabel(code: string): string {
  return OP_BY_CODE[code]?.label ?? code;
}

/** Catégories créées par défaut dans un nouvel espace de travail. */
export const DEFAULT_CATEGORIES: { name: string; kind: 'depense' | 'entree' | 'autre'; children?: string[] }[] = [
  { name: 'Réception de fonds', kind: 'entree' },
  { name: 'Approvisionnement', kind: 'entree' },
  { name: 'Remboursements reçus', kind: 'entree' },
  { name: 'Restitutions', kind: 'entree' },
  { name: 'Autres encaissements', kind: 'entree' },
  { name: 'Dépenses personnelles', kind: 'depense' },
  { name: 'Dépenses professionnelles', kind: 'depense' },
  { name: 'Transferts à des tiers', kind: 'depense' },
  { name: 'Dons', kind: 'depense' },
  { name: 'Contributions', kind: 'depense' },
  { name: 'Remboursements effectués', kind: 'depense' },
  { name: 'Frais de mission', kind: 'depense' },
  { name: 'Santé', kind: 'depense', children: ['Assistance médicale', 'Pharmacie', 'Hospitalisation'] },
  { name: 'Scolarité', kind: 'depense', children: ['Université', 'École', 'Fournitures'] },
  { name: 'Ménage', kind: 'depense' },
  { name: 'Ration alimentaire', kind: 'depense' },
  { name: 'Courses maison', kind: 'depense' },
  { name: 'Protocole', kind: 'depense' },
  { name: 'Abonnements', kind: 'depense' },
  { name: 'Transport et carburant', kind: 'depense' },
  { name: 'Assistance sociale', kind: 'depense' },
  { name: 'Autres décaissements', kind: 'depense' },
  { name: 'Créances irrécouvrables', kind: 'autre' },
];

export const PAYMENT_METHODS = ['Espèces', 'Virement', 'Chèque', 'Mobile Money', 'Carte bancaire', 'Bordereau de versement', 'Autre'];

export const DEFAULT_BANKS = ['TMB', 'BGFI Bank', 'Equity BCDC', 'UBA', 'Rawbank', 'Ecobank'];

export const JUSTIF_LABELS: Record<string, string> = {
  justifie: 'Justifié',
  partiel: 'Partiellement justifié',
  non_justifie: 'Non justifié',
  en_attente: 'En attente de validation',
};

export const STATUS_LABELS: Record<string, string> = {
  en_attente: 'En attente',
  valide: 'Validée',
  annulee: 'Annulée',
};
