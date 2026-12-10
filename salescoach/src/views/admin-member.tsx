// コンサル向け: 営業マンの詳細(要約 + ダッシュボード + 見込み客一覧、読むだけ)。
import { dateOfIso, formatDateJa, formatDateTimeJa } from '../dates.ts';
import type { Kpi } from '../kpi.ts';
import { KPI_KEYS, stageLabel, stageOf } from '../labels.ts';
import type { Summary } from '../summary.ts';
import type { Customer, Labels, Task, User } from '../types.ts';
import { DashboardBody } from './dashboard.tsx';
import { Layout } from './layout.tsx';

// 見込み客の表は長くなりすぎないよう、更新が新しい順にここまで
const SHOWN_MAX = 100;

export function MemberDetailPage(p: {
  user: User; flash: string | null; member: User; kpi: Kpi; summary: Summary; tasks: Task[]; customers: Customer[];
  labels: Labels; useClose2: boolean; today: string; lastReview: string | null; resetLink?: string | null;
}) {
  const { member, summary: s, labels } = p;
  const base = `/admin/members/${member.id}`;
  const keys = KPI_KEYS.filter((k) => p.useClose2 || k !== 'close2');
  return (
    <Layout title={member.name} user={p.user} flash={p.flash} path="/admin" heading={false}>
      <p class="small"><a href="/admin">← 営業マン一覧</a></p>
      <h1>{member.name} {member.disabled ? <span class="tag">利用停止中</span> : null}</h1>
      <p class="small muted">
        {member.email} ・ 最終ログイン {member.last_login_at ? formatDateTimeJa(member.last_login_at) : 'なし'}
        ・ 見込み客の最終更新 {s.lastUpdate ? formatDateTimeJa(s.lastUpdate) : 'なし'}
        ・ <span>最終確認 {p.lastReview ? formatDateJa(dateOfIso(p.lastReview)) : '未確認'}</span>
      </p>
      {p.resetLink && (
        <div class="notice">
          <strong>パスワード再設定リンクができました。</strong>この画面を離れると表示されないので、今コピーして本人に送ってください(7日間有効)。<br />
          <a href={p.resetLink}>{p.resetLink}</a>
        </div>
      )}
      <div class="actions" style="margin-bottom:.75rem">
        <form method="post" action={`${base}/reviewed`}><button type="submit" class="btn small">確認済みにする(今日見た)</button></form>
        <a class="btn ghost small" href={`${base}/export.csv`}>CSV書き出し</a>
        <a class="btn ghost small" href={`${base}/import`}>CSV取り込み</a>
        <form method="post" action={`${base}/reset`} data-confirm="パスワード再設定リンクを作りますか?">
          <button type="submit" class="btn ghost small">パスワード再設定リンク</button>
        </form>
        <form method="post" action={`${base}/disable`} data-confirm={member.disabled ? '利用停止を解除しますか?' : '利用停止にしますか?(データは残ります)'}>
          <input type="hidden" name="disabled" value={member.disabled ? '0' : '1'} />
          <button type="submit" class="btn danger small">{member.disabled ? '利用停止を解除' : '利用停止にする'}</button>
        </form>
      </div>

      <div class="card summary">
        <h3>前回の確認({formatDateJa(dateOfIso(s.since))})からの変化</h3>
        <ul>
          <li>増えた見込み客 <strong>{s.newCustomers.length}人</strong>{s.newCustomers.length > 0 && `: ${s.newCustomers.slice(0, 20).join('、')}${s.newCustomers.length > 20 ? ' ほか' : ''}`}</li>
          <li>{keys.filter((k) => k !== 'list').map((k) => `${labels[k]} ${s.counts[k]}`).join(' ・ ')}</li>
          <li>やること: 完了 {s.tasksDone} / 未完了 {s.tasksOpen}{s.tasksOverdue > 0 && <span class="lag bad">(期限切れ {s.tasksOverdue})</span>}</li>
        </ul>
        <h3>止まっている見込み客(14日以上動きなし)</h3>
        {s.stalled.length === 0 ? <p class="muted small">止まっている見込み客はいません。</p> : (
          <ul>
            {s.stalled.map((x) => <li>{x.name} <span class={`tag ${x.stage}`}>{stageLabel(labels, x.stage)}</span> <span class="muted small">{x.days}日</span></li>)}
          </ul>
        )}
        {s.top.length > 0 && (
          <>
            <h3>今やる順</h3>
            <ul>{s.top.map((r) => <li><strong>{r.order}. {r.label}</strong> 残り{-r.gap}件 — {r.advice}</li>)}</ul>
          </>
        )}
      </div>

      <h2>ダッシュボード(本人と同じ)</h2>
      <DashboardBody kpi={p.kpi} tasks={p.tasks.filter((t) => !t.done_at)} today={p.today} base={base} editable={false} approachLabel={labels.approach} />

      <h2>見込み客 {p.customers.length}人</h2>
      {p.customers.length > SHOWN_MAX && <p class="muted small">更新が新しい{SHOWN_MAX}人を表示しています。全員は「CSV 書き出し」で。</p>}
      <div class="table-wrap customers">
        <table class="table">
          <thead>
            <tr><th>名前</th><th>ステージ</th><th>会社</th><th>出会った日</th><th>次の行動</th><th>更新</th></tr>
          </thead>
          <tbody>
            {[...p.customers].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, SHOWN_MAX).map((c) => {
              const st = stageOf(c, p.useClose2);
              return (
                <tr>
                  <td>{c.name}</td>
                  <td><span class={`tag ${st}`}>{stageLabel(labels, st)}</span></td>
                  <td>{c.company}</td>
                  <td class="num">{c.met_at ? formatDateJa(c.met_at) : ''}</td>
                  <td>{c.next_action}</td>
                  <td class="num">{formatDateTimeJa(c.updated_at)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Layout>
  );
}
