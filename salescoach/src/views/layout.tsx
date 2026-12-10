// 共通のレイアウトと部品。
import { raw } from 'hono/html';
import type { PropsWithChildren } from 'hono/jsx';
import type { User } from '../types.ts';

type LayoutProps = PropsWithChildren<{
  title: string;
  user: User | null;
  flash?: string | null;
  path?: string;
  narrow?: boolean;
  heading?: string | false;
}>;

const MEMBER_NAV: [string, string][] = [
  ['/', 'ダッシュボード'], ['/customers', '見込み客'], ['/activities', '活動'], ['/tasks', 'やること'], ['/targets', '目標'], ['/settings', '設定'],
];
const CONSULTANT_NAV: [string, string][] = [['/admin', '営業マン'], ['/admin/invites', '招待']];

function isOn(path: string, href: string): boolean {
  if (href === '/') return path === '/';
  if (href === '/admin') return path === '/admin' || path.startsWith('/admin/members');
  return path === href || path.startsWith(href + '/');
}

export function Layout({ title, user, flash, path = '', narrow, heading, children }: LayoutProps) {
  const nav = user ? (user.role === 'consultant' ? CONSULTANT_NAV : MEMBER_NAV) : [];
  return (
    <>
      {raw('<!DOCTYPE html>')}
      <html lang="ja">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title} | 営業コーチ</title>
          <link rel="stylesheet" href="/app.css" />
          <script src="/app.js" defer></script>
        </head>
        <body>
          <header class="topbar">
            <a class="brand" href={user ? (user.role === 'consultant' ? '/admin' : '/') : '/login'}>営業コーチ</a>
            {user && (
              <div class="who">
                <span>{user.name}</span>
                <form method="post" action="/logout"><button type="submit">ログアウト</button></form>
              </div>
            )}
          </header>
          {nav.length > 0 && (
            <nav class="nav">
              {nav.map(([href, label]) => <a href={href} class={isOn(path, href) ? 'on' : ''}>{label}</a>)}
            </nav>
          )}
          <main class={narrow ? 'wrap narrow' : 'wrap'}>
            {flash && <div class="flash">{flash}</div>}
            {heading !== false && <h1>{heading ?? title}</h1>}
            {children}
          </main>
          <footer>営業コーチ</footer>
        </body>
      </html>
    </>
  );
}

export function Field({ label, hint, children }: PropsWithChildren<{ label: string; hint?: string }>) {
  return (
    <label class="field">
      <span class="lbl">{label}</span>
      {children}
      {hint && <span class="small muted">{hint}</span>}
    </label>
  );
}

export function ErrorBox({ error }: { error?: string | null }) {
  return error ? <div class="error">{error}</div> : null;
}

// 日付の入力欄。type=date はスマホで入れやすいが、PC では文字でも入れられるように text にしている
export function DateInput({ name, value, id }: { name: string; value?: string | null; id?: string }) {
  return <input type="date" name={name} id={id ?? name} value={value ?? ''} placeholder="2026-12-10" />;
}
