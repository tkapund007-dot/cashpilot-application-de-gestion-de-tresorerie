import { describe, it, expect } from 'vitest';
import { parseNaturalText } from '@/lib/nlp';

describe('Saisie en langage naturel', () => {
  it("analyse l'exemple du cahier des charges", () => {
    const { ops } = parseNaturalText("Aujourd'hui, j'ai reçu 8 000 USD et 10 000 USD. J'ai payé 1 500 USD pour l'abonnement de Musandji, 500 USD pour une assistance médicale et prêté 2 000 USD à Monsieur Papy.", '2026-12-16');
    expect(ops.map((o) => [o.op_type, o.amount, o.currency, o.op_date])).toEqual([
      ['reception_fonds', '8000.00', 'USD', '2026-12-16'],
      ['reception_fonds', '10000.00', 'USD', '2026-12-16'],
      ['abonnements', '1500.00', 'USD', '2026-12-16'],
      ['frais_medicaux', '500.00', 'USD', '2026-12-16'],
      ['pret_accorde', '2000.00', 'USD', '2026-12-16'],
    ]);
    expect(ops[2].beneficiary_name).toBe('Musandji');
    expect(ops[4].beneficiary_name).toBe('Monsieur Papy');
  });
  it('reconnaît hier, les dates et les devises', () => {
    const { ops } = parseNaturalText('Hier j’ai déposé 5000 $ à la Rawbank. Le 14/12/2026 payé 250 000 FC de carburant.', '2026-12-16');
    expect(ops[0]).toMatchObject({ op_type: 'depot_bancaire', amount: '5000.00', currency: 'USD', op_date: '2026-12-15' });
    expect(ops[1]).toMatchObject({ op_type: 'transport_carburant', amount: '250000.00', currency: 'CDF', op_date: '2026-12-14' });
  });
  it('signale les ambiguïtés et doublons', () => {
    const { ops } = parseNaturalText('Payé 300 pour la ration et payé 300 pour la ration.', '2026-12-16');
    expect(ops[0].issues.join()).toMatch(/Devise/);
    expect(ops[1].issues.join()).toMatch(/Doublon/);
  });
});
