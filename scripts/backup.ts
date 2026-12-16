/**
 * Sauvegarde chiffrée de tous les espaces de travail dans data/backups (conservation 30 jours).
 * À planifier (cron, tâche planifiée Windows) et à copier hors du serveur.
 */
import { initDb, dataDir } from '../src/lib/db';
import { autoBackup } from '../src/lib/services/backup';
import path from 'node:path';

(async () => {
  const db = await initDb();
  const day = await autoBackup(db, true);
  console.log(`Sauvegardes du ${day} écrites dans ${path.join(dataDir(), 'backups')}`);
  await db.close();
})().catch((e) => { console.error('Échec de la sauvegarde :', e.message); process.exit(1); });
