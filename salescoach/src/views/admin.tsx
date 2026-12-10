// コンサルの画面(一覧と招待)。
import { dateOfIso, formatDateJa, formatDateTimeJa } from '../dates.ts';
import type { Kpi, KpiRow } from '../kpi.ts';
import type { Invite, User } from '../types.ts';
import { ErrorBox, Field, Layout, MonthNav } from './layout.tsx';

export type MemberRow = {
  member: User;
  kpi: Kpi;
  lag: number;
  first: KpiRow | null;
  lastUpdate: string | null;
  lastReview: string | null;
  openTasks: number;
};

export function MembersPage({ user, flash, rows, month }: { user: User; flash: string | null; rows: MemberRow[]; month: string }) {
  return (
    <Layout title="営業マン一覧" user={user} flash={flash} path="/admin">
      <MonthNav month={month} base="/admin" />
      {rows.length === 0 && <p class="muted">まだ営業マンがいません。<a href="/admin/invites">招待</a>から招待リンクを作ってください。</p>}
      <p class="small muted">遅れ = 今やる順1の項目の「今日の目安 − 10段階」。大きいほど遅れています。遅れの大きい人が上。</p>
      <div class="table-wrap">
        <table class="table members">
          <thead>
            <tr><th>名前</th><th class="num">遅れ</th><th>今月の状況</th><th class="num">未完了</th><th>最終更新</th><th>最終確認</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr data-member={String(r.member.id)}>
                <td>
                  <a href={`/admin/members/${r.member.id}`}>{r.member.name}</a>
                  {r.member.disabled ? <span class="tag"> 利用停止中</span> : null}
                </td>
                <td class="num"><span class={`lag ${r.lag > 0 ? 'bad' : 'ok'}`}>{r.lag}</span></td>
                <td>
                  {r.first ? <>{r.first.label} 残り{-r.first.gap}件 <span class="muted small">({r.first.actualText}/{r.first.target})</span></>
                    : r.kpi.rows.some((x) => x.target > 0) ? '達成' : <span class="muted">目標なし</span>}
                </td>
                <td class="num">{r.openTasks}</td>
                <td>{r.lastUpdate ? formatDateTimeJa(r.lastUpdate) : <span class="muted">なし</span>}</td>
                <td>{r.lastReview ? formatDateJa(dateOfIso(r.lastReview)) : <span class="warn">未確認</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
