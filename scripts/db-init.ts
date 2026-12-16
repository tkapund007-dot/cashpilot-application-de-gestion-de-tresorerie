/** Initialise (ou met à jour) le schéma de la base de données. Idempotent. */
import { initDb, dataDir } from '../src/lib/db';
import path from 'node:path';

(async () => {
  const db = await initDb();
  const r = await db.query<{ version: number }>('SELECT MAX(version) AS version FROM schema_migrations');
  console.log(`Schéma CashPilot à jour (version ${r.rows[0]?.version ?? '?'}) — ${process.env.DATABASE_URL ? 'PostgreSQL' : `base embarquée PGlite (${path.join(dataDir(), 'pgdata')})`}`);
  await db.close();
})().catch((e) => { console.error('Échec de l’initialisation :', e.message); process.exit(1); });
