// ルートで共通に使う小道具: Cookie、リダイレクト、フォームの読み取り、時刻。
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { FLASH_COOKIE, SESSION_COOKIE, SESSION_DAYS } from './auth.ts';
import { parseDateInput, todayJst } from './dates.ts';
import type { AppEnv } from './app.tsx';
import type { User } from './types.ts';

export type Ctx = Context<AppEnv>;

export function isHttps(c: Ctx): boolean {
  return new URL(c.req.url).protocol === 'https:';
}

export function originOf(c: Ctx): string {
  return new URL(c.req.url).origin;
}

export function clock(c: Ctx): { now: Date; nowIso: string; today: string } {
  const now = c.get('deps').now();
  return { now, nowIso: now.toISOString(), today: todayJst(now) };
}

export function homeOf(user: User): string {
  return user.role === 'consultant' ? '/admin' : '/';
}

export function redirect(c: Ctx, path: string, flash?: string): Response {
  if (flash) {
    setCookie(c, FLASH_COOKIE, flash, { path: '/', maxAge: 60, httpOnly: true, sameSite: 'Lax', secure: isHttps(c) });
  }
  return c.redirect(path, 303);
}

export function readFlash(c: Ctx): string | null {
  const v = getCookie(c, FLASH_COOKIE);
  if (!v) return null;
  deleteCookie(c, FLASH_COOKIE, { path: '/' });
  return v;
}

export function sessionToken(c: Ctx): string | undefined {
  return getCookie(c, SESSION_COOKIE);
}

export function setSessionCookie(c: Ctx, token: string): void {
  setCookie(c, SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'Lax', secure: isHttps(c), maxAge: SESSION_DAYS * 86400 });
}

export function clearSessionCookie(c: Ctx): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
}

export function sessionExpiry(now: Date): string {
  return new Date(now.getTime() + SESSION_DAYS * 86400000).toISOString();
}

// フォームの値を型ごとに読む
export class Form {
  constructor(private readonly body: Record<string, string | File | (string | File)[]>) {}

  has(key: string): boolean {
    return this.body[key] !== undefined;
  }

  str(key: string): string {
    const v = this.body[key];
    return typeof v === 'string' ? v.trim() : '';
  }

  // そのまま(CSV 本文など)
  raw(key: string): string {
    const v = this.body[key];
    return typeof v === 'string' ? v : '';
  }

  // 複数行のメモ(前後の空白だけ落とす)
  text(key: string): string {
    const v = this.body[key];
    return typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '';
  }

  int(key: string): number | null {
    const s = this.str(key).replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? Math.floor(n) : null;
  }

  // チェックボックス(on / 1 / true)
  flag(key: string): number {
    const v = this.str(key).toLowerCase();
    return v === 'on' || v === '1' || v === 'true' ? 1 : 0;
  }

  // 日付。空なら null、読めなければ undefined
  date(key: string, today: string): string | null | undefined {
    const s = this.str(key);
    if (!s) return null;
    return parseDateInput(s, today) ?? undefined;
  }

  file(key: string): File | null {
    const v = this.body[key];
    return v instanceof File ? v : null;
  }
}

export async function formOf(c: Ctx): Promise<Form> {
  const body = await c.req.parseBody();
  return new Form(body);
}

export function isEmail(s: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
}

export function idParam(c: Ctx, name = 'id'): number | null {
  const n = Number(c.req.param(name));
  return Number.isInteger(n) && n > 0 ? n : null;
}
