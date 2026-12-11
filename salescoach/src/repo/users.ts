// users, sessions, invites, login_attempts の読み書き。
import { LOGIN_LOCK_MS, LOGIN_MAX_FAILS } from '../auth.ts';
import type { Store } from '../store.ts';
import type { Industry, Invite, Role, User } from '../types.ts';

type UserPatch = Partial<Pick<User, 'name' | 'industry' | 'labels_json' | 'use_close2' | 'hints_json' | 'password_hash' | 'disabled' | 'last_login_at'>>;

const USER_PATCH_KEYS: (keyof UserPatch)[] = ['name', 'industry', 'labels_json', 'use_close2', 'hints_json', 'password_hash', 'disabled', 'last_login_at'];

export class UsersRepo {
  constructor(private readonly db: Store) {}

  countUsers(): number {
    return Number(this.db.one<{ n: number }>('SELECT COUNT(*) AS n FROM users')!.n);
  }

  createUser(u: { email: string; name: string; role: Role; password_hash: string; industry: Industry }, nowIso: string): User {
    this.db.run(
      'INSERT INTO users (email, name, role, password_hash, industry, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      u.email.trim().toLowerCase(), u.name.trim(), u.role, u.password_hash, u.industry, nowIso,
    );
    return this.userById(this.db.lastId())!;
  }

  userByEmail(email: string): User | null {
    return this.db.one<User>('SELECT * FROM users WHERE email = ?', email.trim().toLowerCase());
  }

  userById(id: number): User | null {
    return this.db.one<User>('SELECT * FROM users WHERE id = ?', id);
  }

  updateUser(id: number, patch: UserPatch): void {
    const sets: string[] = [];
    const args: (string | number | null)[] = [];
    for (const k of USER_PATCH_KEYS) {
      if (patch[k] !== undefined) {
        sets.push(`${k} = ?`);
        args.push(patch[k] as string | number | null);
      }
    }
    if (sets.length === 0) return;
    this.db.run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, ...args, id);
  }

  listMembers(): User[] {
    return this.db.all<User>("SELECT * FROM users WHERE role = 'member' ORDER BY disabled, name");
  }

  listConsultants(): User[] {
    return this.db.all<User>("SELECT * FROM users WHERE role = 'consultant' ORDER BY name");
  }

  // --- sessions ---

  createSession(userId: number, tokenHash: string, expiresAt: string, nowIso: string): void {
    this.db.run('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', tokenHash, userId, expiresAt, nowIso);
  }

  // 有効なセッションの利用者と期限。期限切れ・利用停止なら null
  sessionUser(tokenHash: string, nowIso: string): { user: User; expires_at: string } | null {
    const row = this.db.one<User & { session_expires_at: string }>(
      'SELECT u.*, s.expires_at AS session_expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.disabled = 0',
      tokenHash, nowIso,
    );
    if (!row) return null;
    const { session_expires_at, ...user } = row;
    return { user, expires_at: session_expires_at };
  }

  touchSession(tokenHash: string, expiresAt: string): void {
    this.db.run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', expiresAt, tokenHash);
  }

  deleteSession(tokenHash: string): void {
    this.db.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
  }

  deleteSessionsOf(userId: number): void {
    this.db.run('DELETE FROM sessions WHERE user_id = ?', userId);
  }

  purgeExpiredSessions(nowIso: string): void {
    this.db.run('DELETE FROM sessions WHERE expires_at <= ?', nowIso);
  }

  // --- invites(招待とパスワード再設定)---

  createInvite(i: { tokenHash: string; email: string; name: string; role: Role; userId: number | null; createdBy: number; expiresAt: string }, nowIso: string): number {
    this.db.run(
      'INSERT INTO invites (token_hash, email, name, role, user_id, created_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      i.tokenHash, i.email.trim().toLowerCase(), i.name.trim(), i.role, i.userId, i.createdBy, i.expiresAt, nowIso,
    );
    return this.db.lastId();
  }

  inviteByHash(tokenHash: string): Invite | null {
    return this.db.one<Invite>('SELECT * FROM invites WHERE token_hash = ?', tokenHash);
  }

  listOpenInvites(nowIso: string): Invite[] {
    return this.db.all<Invite>('SELECT * FROM invites WHERE accepted_at IS NULL AND expires_at > ? ORDER BY created_at DESC', nowIso);
  }

  acceptInvite(id: number, nowIso: string): void {
    this.db.run('UPDATE invites SET accepted_at = ? WHERE id = ?', nowIso, id);
  }

  deleteInvite(id: number): void {
    this.db.run('DELETE FROM invites WHERE id = ?', id);
  }

  // --- login_attempts ---

  // ロック中なら解除日時(ISO)を返す
  lockedUntil(key: string, nowIso: string): string | null {
    const row = this.db.one<{ locked_until: string | null }>('SELECT locked_until FROM login_attempts WHERE key = ?', key);
    if (row?.locked_until && row.locked_until > nowIso) return row.locked_until;
    return null;
  }

  // 失敗を1回記録する。上限に達したらロックして解除日時を返す
  recordLoginFail(key: string, now: Date): string | null {
    const row = this.db.one<{ count: number; locked_until: string | null }>('SELECT count, locked_until FROM login_attempts WHERE key = ?', key);
    const count = (row ? Number(row.count) : 0) + 1;
    if (count >= LOGIN_MAX_FAILS) {
      const until = new Date(now.getTime() + LOGIN_LOCK_MS).toISOString();
      this.db.run('INSERT OR REPLACE INTO login_attempts (key, count, locked_until) VALUES (?, 0, ?)', key, until);
      return until;
    }
    this.db.run('INSERT OR REPLACE INTO login_attempts (key, count, locked_until) VALUES (?, ?, NULL)', key, count);
    return null;
  }

  clearLoginFail(key: string): void {
    this.db.run('DELETE FROM login_attempts WHERE key = ?', key);
  }
}
