// コンサルの画面。
import type { Invite, User } from '../types.ts';
import { ErrorBox, Field, Layout } from './layout.tsx';

export function MembersPage({ user, flash, members }: { user: User; flash: string | null; members: User[] }) {
  return (
    <Layout title="営業マン一覧" user={user} flash={flash} path="/admin">
      {members.length === 0 && <p class="muted">まだ営業マンがいません。<a href="/admin/invites">招待</a>から招待リンクを作ってください。</p>}
      <ul class="list">
        {members.map((m) => (
          <li>
            <a class="main" href={`/admin/members/${m.id}`}>
              <div class="title">{m.name}{m.disabled ? <span class="tag"> 利用停止中</span> : null}</div>
              <div class="sub"><span>{m.email}</span></div>
            </a>
          </li>
        ))}
      </ul>
    </Layout>
  );
}

function fmtJst(iso: string): string {
  const d = new Date(Date.parse(iso) + 9 * 3600 * 1000);
  return `${d.getUTCFullYear()}/${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
}

export function InvitesPage({ user, flash, invites, link, error, values = {} }: {
  user: User; flash: string | null; invites: Invite[]; link?: string | null; error?: string | null; values?: Record<string, string>;
}) {
  return (
    <Layout title="招待" user={user} flash={flash} path="/admin/invites">
      {link && (
        <div class="notice">
          <strong>招待リンクができました。</strong>この画面を離れると表示されないので、今コピーして相手に送ってください(7日間有効)。<br />
          <a href={link}>{link}</a>
        </div>
      )}
      <div class="card">
        <h3>新しく招待する</h3>
        <ErrorBox error={error} />
        <form method="post" action="/admin/invites">
          <Field label="メールアドレス(ログインに使います)"><input type="email" name="email" value={values.email ?? ''} required /></Field>
          <Field label="名前"><input type="text" name="name" value={values.name ?? ''} required /></Field>
          <Field label="役割">
            <select name="role">
              <option value="member" selected={(values.role ?? 'member') === 'member'}>営業マン</option>
              <option value="consultant" selected={values.role === 'consultant'}>コンサル(予備のアカウントなど)</option>
            </select>
          </Field>
          <button type="submit" class="btn">招待リンクを作る</button>
        </form>
      </div>
      <h2>未使用の招待・再設定リンク</h2>
      {invites.length === 0 && <p class="muted">ありません。</p>}
      <ul class="list">
        {invites.map((i) => (
          <li>
            <div class="title">{i.name} <span class="muted small">{i.email}</span></div>
            <div class="sub">
              <span>{i.user_id ? 'パスワード再設定' : i.role === 'consultant' ? 'コンサル' : '営業マン'}</span>
              <span>期限 {fmtJst(i.expires_at)}</span>
            </div>
            <form method="post" action={`/admin/invites/${i.id}/delete`} class="mt" data-confirm="この招待を取り消しますか?">
              <button type="submit" class="btn danger small">取り消す</button>
            </form>
          </li>
        ))}
      </ul>
    </Layout>
  );
}
