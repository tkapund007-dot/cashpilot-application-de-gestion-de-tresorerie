import { Queryable } from '../db';
import { uuid, sha256, randomToken, hashPassword, verifyPassword, passwordPolicy, verifyTotp, generateTotpSecret, otpauthUri } from '../security';
import { AppError, Ctx, Permission, audit, createWorkspace, requirePerm } from './core';
import { seedDemoWorkspace } from './demo';

export const IDLE_MINUTES = Number(process.env.SESSION_IDLE_MINUTES || 30);
export const ABSOLUTE_HOURS = Number(process.env.SESSION_MAX_HOURS || 12);
export const COOKIE = 'cp_session';

export async function setupNeeded(q: Queryable): Promise<boolean> {
  const r = await q.query<any>('SELECT COUNT(*)::int AS n FROM users');
  return Number(r.rows[0].n) === 0;
}

export async function setupFirstAdmin(q: Queryable, p: { email: string; full_name: string; password: string; workspace_name?: string; with_demo?: boolean }) {
  if (!(await setupNeeded(q))) throw new AppError("L'application est déjà initialisée", 409);
  const email = (p.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AppError('Adresse e-mail invalide');
  if (!p.full_name?.trim()) throw new AppError('Le nom complet est obligatoire');
  const pol = passwordPolicy(p.password);
  if (pol) throw new AppError(pol);
  const userId = uuid();
  await q.query('INSERT INTO users (id, email, full_name, password_hash) VALUES ($1,$2,$3,$4)', [userId, email, p.full_name.trim(), hashPassword(p.password)]);
  const ws = await createWorkspace(q, p.workspace_name?.trim() || 'Espace principal', false, userId);
  await audit(q, { userId, userName: p.full_name, workspaceId: ws }, 'utilisateur', userId, 'initialisation', undefined, { email, role: 'admin' }, null);
  if (p.with_demo !== false) await seedDemoWorkspace(q, userId, p.full_name.trim());
  return { userId, workspaceId: ws };
}

async function permsFor(q: Queryable, role: string): Promise<Permission[]> {
  const r = await q.query<any>('SELECT permissions FROM roles WHERE code=$1', [role]);
  return (r.rows[0]?.permissions ?? []) as Permission[];
}

export async function login(q: Queryable, emailRaw: string, password: string, ip: string, ua: string) {
  const email = (emailRaw || '').trim().toLowerCase();
  const u = (await q.query<any>('SELECT * FROM users WHERE email=$1', [email])).rows[0];
  const fail = async (reason: string) => {
    await q.query('INSERT INTO login_history (user_id, email, success, reason, ip, user_agent) VALUES ($1,$2,false,$3,$4,$5)', [u?.id ?? null, email, reason, ip, ua]);
    throw new AppError('Identifiants incorrects ou compte verrouillé', 401);
  };
  if (!u || !u.is_active) return fail(u ? 'compte_desactive' : 'utilisateur_inconnu');
  if (u.locked_until && new Date(u.locked_until) > new Date()) return fail('compte_verrouille');
  if (!verifyPassword(password || '', u.password_hash)) {
    const attempts = u.failed_attempts + 1;
    await q.query(`UPDATE users SET failed_attempts=$2, locked_until = CASE WHEN $2 >= 5 THEN now() + interval '15 minutes' ELSE NULL END WHERE id=$1`, [u.id, attempts >= 5 ? 0 : attempts]);
    return fail(attempts >= 5 ? 'mot_de_passe_incorrect_verrouillage' : 'mot_de_passe_incorrect');
  }
  await q.query('UPDATE users SET failed_attempts=0, locked_until=NULL WHERE id=$1', [u.id]);
  const ws = (await q.query<any>(`SELECT m.workspace_id FROM workspace_members m JOIN workspaces w ON w.id=m.workspace_id WHERE m.user_id=$1 ORDER BY w.is_demo, w.created_at LIMIT 1`, [u.id])).rows[0];
  const token = randomToken();
  await q.query(
    `INSERT INTO sessions (id, user_id, workspace_id, mfa_passed, ip, user_agent, expires_at) VALUES ($1,$2,$3,$4,$5,$6, now() + ($7 || ' hours')::interval)`,
    [sha256(token), u.id, ws?.workspace_id ?? null, !u.totp_enabled, ip, ua, String(ABSOLUTE_HOURS)],
  );
  if (!u.totp_enabled) {
    await q.query('UPDATE users SET last_login_at=now() WHERE id=$1', [u.id]);
    await q.query('INSERT INTO login_history (user_id, email, success, reason, ip, user_agent) VALUES ($1,$2,true,$3,$4,$5)', [u.id, email, 'connexion', ip, ua]);
  }
  return { token, mfaRequired: !!u.totp_enabled };
}

export async function verifyMfa(q: Queryable, token: string, code: string, ip: string, ua: string) {
  const s = (await q.query<any>('SELECT s.*, u.totp_secret, u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND NOT s.revoked AND s.expires_at > now()', [sha256(token)])).rows[0];
  if (!s) throw new AppError('Session expirée', 401);
  if (!verifyTotp(s.totp_secret, code)) {
    await q.query('INSERT INTO login_history (user_id, email, success, reason, ip, user_agent) VALUES ($1,$2,false,$3,$4,$5)', [s.user_id, s.email, 'code_2fa_invalide', ip, ua]);
    throw new AppError('Code de vérification invalide', 401);
  }
  await q.query('UPDATE sessions SET mfa_passed=true, last_seen_at=now() WHERE id=$1', [s.id]);
  await q.query('UPDATE users SET last_login_at=now() WHERE id=$1', [s.user_id]);
  await q.query('INSERT INTO login_history (user_id, email, success, reason, ip, user_agent) VALUES ($1,$2,true,$3,$4,$5)', [s.user_id, s.email, 'connexion_2fa', ip, ua]);
}

export interface SessionInfo {
  ctx: Ctx;
  user: { id: string; email: string; full_name: string; totp_enabled: boolean };
  workspace: { id: string; name: string; is_demo: boolean; reference_currency: string };
  sessionId: string;
}

export async function resolveSession(q: Queryable, token: string | undefined, ip?: string): Promise<SessionInfo> {
  if (!token) throw new AppError('Authentification requise', 401, 'AUTH');
  const id = sha256(token);
  const s = (await q.query<any>(
    `SELECT s.*, u.email, u.full_name, u.is_active, u.totp_enabled,
       EXTRACT(EPOCH FROM (now() - s.last_seen_at))/60 AS idle_min
     FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=$1`, [id])).rows[0];
  if (!s || s.revoked || !s.is_active || new Date(s.expires_at) < new Date()) throw new AppError('Session expirée, veuillez vous reconnecter', 401, 'AUTH');
  if (Number(s.idle_min) > IDLE_MINUTES) {
    await q.query('UPDATE sessions SET revoked=true WHERE id=$1', [id]);
    throw new AppError("Session fermée après inactivité, veuillez vous reconnecter", 401, 'AUTH');
  }
  if (!s.mfa_passed) throw new AppError('Double authentification requise', 401, 'MFA');
  await q.query('UPDATE sessions SET last_seen_at=now() WHERE id=$1', [id]);
  let wsRow = s.workspace_id
    ? (await q.query<any>(`SELECT w.*, m.role_code FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id AND m.user_id=$2 WHERE w.id=$1`, [s.workspace_id, s.user_id])).rows[0]
    : null;
  if (!wsRow) {
    wsRow = (await q.query<any>(`SELECT w.*, m.role_code FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id AND m.user_id=$1 ORDER BY w.is_demo, w.created_at LIMIT 1`, [s.user_id])).rows[0];
    if (!wsRow) throw new AppError('Aucun espace de travail accessible', 403);
    await q.query('UPDATE sessions SET workspace_id=$2 WHERE id=$1', [id, wsRow.id]);
  }
  const perms = await permsFor(q, wsRow.role_code);
  return {
    sessionId: id,
    ctx: { userId: s.user_id, userName: s.full_name, workspaceId: wsRow.id, role: wsRow.role_code, perms, ip },
    user: { id: s.user_id, email: s.email, full_name: s.full_name, totp_enabled: s.totp_enabled },
    workspace: { id: wsRow.id, name: wsRow.name, is_demo: wsRow.is_demo, reference_currency: wsRow.reference_currency.trim() },
  };
}

export async function logout(q: Queryable, token: string) {
  await q.query('UPDATE sessions SET revoked=true WHERE id=$1', [sha256(token)]);
}

export async function unlock(q: Queryable, token: string, password: string) {
  const s = (await q.query<any>('SELECT s.id, u.password_hash, u.id AS uid, u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=$1 AND NOT s.revoked', [sha256(token)])).rows[0];
  if (!s) throw new AppError('Session expirée', 401, 'AUTH');
  if (!verifyPassword(password || '', s.password_hash)) {
    await q.query('INSERT INTO login_history (user_id, email, success, reason) VALUES ($1,$2,false,$3)', [s.uid, s.email, 'deverrouillage_refuse']);
    throw new AppError('Mot de passe incorrect', 401);
  }
  await q.query('UPDATE sessions SET last_seen_at=now() WHERE id=$1', [s.id]);
}

export async function switchWorkspace(q: Queryable, info: SessionInfo, workspaceId: string) {
  const m = (await q.query<any>('SELECT 1 FROM workspace_members WHERE workspace_id=$1 AND user_id=$2', [workspaceId, info.user.id])).rows[0];
  if (!m) throw new AppError('Espace de travail non autorisé', 403);
  await q.query('UPDATE sessions SET workspace_id=$2 WHERE id=$1', [info.sessionId, workspaceId]);
}

export async function listMyWorkspaces(q: Queryable, userId: string) {
  const r = await q.query<any>(`SELECT w.id, w.name, w.is_demo, m.role_code FROM workspaces w JOIN workspace_members m ON m.workspace_id=w.id WHERE m.user_id=$1 ORDER BY w.is_demo, w.created_at`, [userId]);
  return r.rows;
}

export async function changePassword(q: Queryable, ctx: Ctx, current: string, next: string, keepSessionId?: string) {
  const u = (await q.query<any>('SELECT password_hash FROM users WHERE id=$1', [ctx.userId])).rows[0];
  if (!verifyPassword(current || '', u.password_hash)) throw new AppError('Mot de passe actuel incorrect', 401);
  const pol = passwordPolicy(next);
  if (pol) throw new AppError(pol);
  await q.query('UPDATE users SET password_hash=$2 WHERE id=$1', [ctx.userId, hashPassword(next)]);
  // Les autres sessions ouvertes sont fermées
  await q.query('UPDATE sessions SET revoked=true WHERE user_id=$1 AND id<>$2', [ctx.userId, keepSessionId ?? '']);
  await audit(q, ctx, 'utilisateur', ctx.userId, 'changement_mot_de_passe', undefined, undefined, null);
}

export async function startTotp(q: Queryable, ctx: Ctx, email: string) {
  const secret = generateTotpSecret();
  await q.query('UPDATE users SET totp_secret=$2 WHERE id=$1 AND NOT totp_enabled', [ctx.userId, secret]);
  return { secret, uri: otpauthUri(secret, email) };
}

export async function confirmTotp(q: Queryable, ctx: Ctx, code: string) {
  const u = (await q.query<any>('SELECT totp_secret, totp_enabled FROM users WHERE id=$1', [ctx.userId])).rows[0];
  if (!u.totp_secret) throw new AppError('Générez d’abord un secret');
  if (!verifyTotp(u.totp_secret, code)) throw new AppError('Code invalide : vérifiez l’heure du téléphone et réessayez');
  await q.query('UPDATE users SET totp_enabled=true WHERE id=$1', [ctx.userId]);
  await audit(q, ctx, 'utilisateur', ctx.userId, 'activation_2fa', { totp_enabled: false }, { totp_enabled: true }, null);
}

export async function disableTotp(q: Queryable, ctx: Ctx, password: string) {
  const u = (await q.query<any>('SELECT password_hash FROM users WHERE id=$1', [ctx.userId])).rows[0];
  if (!verifyPassword(password || '', u.password_hash)) throw new AppError('Mot de passe incorrect', 401);
  await q.query('UPDATE users SET totp_enabled=false, totp_secret=NULL WHERE id=$1', [ctx.userId]);
  await audit(q, ctx, 'utilisateur', ctx.userId, 'desactivation_2fa', { totp_enabled: true }, { totp_enabled: false }, null);
}

// ---------------- Administration des utilisateurs ----------------
export async function listMembers(q: Queryable, ctx: Ctx) {
  requirePerm(ctx, 'admin');
  const r = await q.query<any>(
    `SELECT u.id, u.email, u.full_name, u.is_active, u.totp_enabled, u.last_login_at, m.role_code
     FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1 ORDER BY u.full_name`, [ctx.workspaceId]);
  return r.rows;
}

export async function addMember(q: Queryable, ctx: Ctx, p: { email: string; full_name: string; password?: string; role: string }) {
  requirePerm(ctx, 'admin');
  if (!['admin', 'gestionnaire', 'validateur', 'lecture'].includes(p.role)) throw new AppError('Profil invalide');
  const email = (p.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new AppError('Adresse e-mail invalide');
  let u = (await q.query<any>('SELECT id FROM users WHERE email=$1', [email])).rows[0];
  if (!u) {
    const pol = passwordPolicy(p.password || '');
    if (pol) throw new AppError(`Mot de passe initial : ${pol}`);
    u = { id: uuid() };
    await q.query('INSERT INTO users (id, email, full_name, password_hash) VALUES ($1,$2,$3,$4)', [u.id, email, p.full_name?.trim() || email, hashPassword(p.password!)]);
  }
  await q.query('INSERT INTO workspace_members (workspace_id, user_id, role_code) VALUES ($1,$2,$3) ON CONFLICT (workspace_id, user_id) DO UPDATE SET role_code=EXCLUDED.role_code', [ctx.workspaceId, u.id, p.role]);
  await audit(q, ctx, 'utilisateur', u.id, 'ajout_membre', undefined, { email, role: p.role }, null);
  return u.id;
}

export async function updateMember(q: Queryable, ctx: Ctx, userId: string, p: { role?: string; is_active?: boolean }) {
  requirePerm(ctx, 'admin');
  if (userId === ctx.userId && (p.is_active === false || (p.role && p.role !== 'admin'))) throw new AppError('Vous ne pouvez pas retirer vos propres droits d’administrateur');
  const old = (await q.query<any>('SELECT m.role_code, u.is_active FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.workspace_id=$1 AND m.user_id=$2', [ctx.workspaceId, userId])).rows[0];
  if (!old) throw new AppError('Membre introuvable', 404);
  if (p.role) await q.query('UPDATE workspace_members SET role_code=$3 WHERE workspace_id=$1 AND user_id=$2', [ctx.workspaceId, userId, p.role]);
  if (p.is_active !== undefined) {
    await q.query('UPDATE users SET is_active=$2 WHERE id=$1', [userId, p.is_active]);
    if (!p.is_active) await q.query('UPDATE sessions SET revoked=true WHERE user_id=$1', [userId]);
  }
  await audit(q, ctx, 'utilisateur', userId, 'modification_droits', old, { role_code: p.role ?? old.role_code, is_active: p.is_active ?? old.is_active }, null);
}

export async function loginHistory(q: Queryable, ctx: Ctx) {
  const isAdmin = ctx.perms.includes('admin');
  const r = await q.query<any>(
    `SELECT h.* FROM login_history h WHERE ($1 AND h.user_id IN (SELECT user_id FROM workspace_members WHERE workspace_id=$2)) OR h.user_id=$3
     ORDER BY h.created_at DESC LIMIT 200`, [isAdmin, ctx.workspaceId, ctx.userId]);
  return r.rows;
}
