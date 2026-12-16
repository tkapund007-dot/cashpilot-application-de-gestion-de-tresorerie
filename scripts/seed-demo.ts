/**
 * Crée un espace de démonstration (scénario des 15 et 16 décembre 2026) pour un administrateur existant.
 * Usage : npm run seed:demo -- [email-de-l-administrateur]
 * Les données de démonstration restent séparées des espaces réels.
 */
import { initDb } from '../src/lib/db';
import { seedDemoWorkspace } from '../src/lib/services/demo';

(async () => {
  const db = await initDb();
  const email = process.argv[2]?.toLowerCase();
  const u = (await db.query<any>(
    `SELECT u.id, u.full_name FROM users u JOIN workspace_members m ON m.user_id=u.id AND m.role_code='admin'
     WHERE ($1::text IS NULL OR u.email=$1) ORDER BY u.created_at LIMIT 1`, [email ?? null])).rows[0];
  if (!u) {
    console.error('Aucun administrateur trouvé. Créez d’abord le compte administrateur depuis l’écran d’installation (/login).');
    process.exit(1);
  }
  const r = await db.tx((q) => seedDemoWorkspace(q, u.id, u.full_name));
  console.log(`Espace de démonstration créé (${r.workspaceId}) pour ${u.full_name}.`);
  await db.close();
})().catch((e) => { console.error('Échec :', e.message); process.exit(1); });
