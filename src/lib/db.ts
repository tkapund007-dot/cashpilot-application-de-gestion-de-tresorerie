/**
 * Accès base de données PostgreSQL.
 *  - Si DATABASE_URL est défini : serveur PostgreSQL (production, Supabase, etc.) via `pg`.
 *  - Sinon : PostgreSQL embarqué (PGlite) persistant dans ./data/pgdata (installation locale).
 *  - CASHPILOT_DB=memory : base en mémoire (tests automatisés).
 * Les deux moteurs exécutent exactement le même schéma SQL (db/schema.sql).
 */
import fs from 'fs';
import path from 'path';

export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

// OID des types renvoyés en texte brut (précision et dates exactes)
const RAW_TYPES = [1700 /* numeric */, 1082 /* date */, 1114 /* timestamp */, 1184 /* timestamptz */, 20 /* int8 */];

export function dataDir(): string {
  return process.env.CASHPILOT_DATA_DIR || path.join(process.cwd(), 'data');
}

async function createPglite(memory: boolean): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const parsers: Record<number, (v: string) => string> = {};
  for (const t of RAW_TYPES) parsers[t] = (v: string) => v;
  let dir: string | undefined;
  if (!memory) {
    dir = path.join(dataDir(), 'pgdata');
    fs.mkdirSync(dir, { recursive: true });
  }
  const pg = new PGlite(dir, { parsers });
  await pg.waitReady;
  // Sérialisation des transactions : PGlite est mono-connexion
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const p = chain.then(fn, fn);
    chain = p.catch(() => undefined);
    return p;
  };
  const db: Db = {
    query: (sql, params) => serial(() => pg.query<any>(sql, params as any[], { parsers }).then((r) => ({ rows: r.rows }))),
    exec: (sql) => serial(() => pg.exec(sql).then(() => undefined)),
    tx: (fn) => serial(() => pg.transaction(async (t) => fn({ query: (sql, params) => t.query<any>(sql, params as any[], { parsers }).then((r) => ({ rows: r.rows })) }))),
    close: () => pg.close(),
  };
  return db;
}

async function createPg(url: string): Promise<Db> {
  const pgmod = await import('pg');
  const pg = (pgmod as any).default ?? pgmod;
  for (const t of RAW_TYPES) pg.types.setTypeParser(t, (v: string) => v);
  const pool = new pg.Pool({ connectionString: url, ssl: process.env.DATABASE_SSL === 'false' ? false : url.includes('localhost') ? false : { rejectUnauthorized: false } });
  return {
    query: (sql, params) => pool.query(sql, params),
    exec: async (sql) => { await pool.query(sql); },
    tx: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
        const r = await fn({ query: (sql, params) => client.query(sql, params) });
        await client.query('COMMIT');
        return r;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

const g = globalThis as unknown as { __cashpilotDb?: Promise<Db> };

export function schemaSql(): string {
  const candidates = [path.join(process.cwd(), 'db', 'schema.sql'), path.join(__dirname, '../../db/schema.sql')];
  for (const c of candidates) if (fs.existsSync(c)) return fs.readFileSync(c, 'utf8');
  throw new Error('db/schema.sql introuvable');
}

export async function initDb(): Promise<Db> {
  const memory = process.env.CASHPILOT_DB === 'memory';
  const db = process.env.DATABASE_URL && !memory ? await createPg(process.env.DATABASE_URL) : await createPglite(memory);
  await db.exec(schemaSql());
  return db;
}

export function getDb(): Promise<Db> {
  if (!g.__cashpilotDb) {
    g.__cashpilotDb = initDb().catch((err) => {
      g.__cashpilotDb = undefined;
      throw err;
    });
  }
  return g.__cashpilotDb;
}

/** Réinitialise le singleton (tests). */
export async function resetDb() {
  if (g.__cashpilotDb) {
    const d = await g.__cashpilotDb;
    await d.close();
  }
  g.__cashpilotDb = undefined;
}
