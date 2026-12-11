// ダッシュボード(営業マン本人用。コンサルの詳細画面でも同じ本体を使う)。
import { formatDateJa } from '../dates.ts';
import { fmtPerDay, levelBar, type Kpi, type KpiRow } from '../kpi.ts';
import type { Task, User } from '../types.ts';
import { Layout, MonthNav } from './layout.tsx';

const STATUS_TEXT: Record<KpiRow['status'], string> = { done: '達成', green: '順調', yellow: 'やや遅れ', red: '要注意', none: '目標なし' };

export function KpiCard({ row, targetsPath }: { row: KpiRow; targetsPath: string | null }) {
  return (
    <div class={`card kpi-card ${row.status}`} data-key={row.key}>
      <div class="kpi-head">
        <span class="label">{row.order !== null && <span class="order">{row.order}</span>} {row.label}</span>
        <span class="small muted">{STATUS_TEXT[row.status]}</span>
      </div>
      <div class="kpi-nums">
        <div><div class="k">目標</div><div class="v target">{row.target > 0 ? row.target : '—'}</div></div>
        <div><div class="k">実績</div><div class="v actual">{row.actualText}</div></div>
        <div><div class="k">残り</div><div class={`v gap${row.gap < 0 ? ' neg' : ''}`}>{row.target > 0 ? row.gap : '—'}</div></div>
        <div><div class="k">達成率</div><div class="v rate">{row.rate === null ? '—' : `${Math.round(row.rate * 100)}%`}</div></div>
      </div>
      {row.level !== null && (
        <>
          <div class="bar"><span style={`width:${row.level * 10}%`} /></div>
          <div class="small muted">
            {levelBar(row.level)}
            {row.perDay !== null && row.gap < 0 && ` ・ 1日あたり ${fmtPerDay(row.perDay)}件`}
          </div>
        </>
      )}
      {row.advice && <div class="advice">{row.advice}</div>}
      {row.status === 'none' && targetsPath && <div class="small muted">目標が未設定です。<a href={targetsPath}>目標を入れる</a></div>}
    </div>
  );
}

// 今やる順のある行を先に、残りは優先順位の順
export function sortedRows(kpi: Kpi): KpiRow[] {
  return [...kpi.rows].sort((a, b) => {
    if (a.order !== null && b.order !== null) return a.order - b.order;
    if (a.order !== null) return -1;
    if (b.order !== null) return 1;
    return 0;
  });
}

export function DashboardBody({ kpi, tasks, today, base, editable, approachLabel }: {
  kpi: Kpi; tasks: Task[]; today: string; base: string; editable: boolean; approachLabel: string;
}) {
  const a = kpi.approach;
  return (
    <>
      <MonthNav month={kpi.month} base={base} />
      <div class="card">
        <div class="kpi-head">
          <span>経過 {kpi.elapsed}日 / 残り {kpi.remaining}日</span>
          <span>今日の目安 <strong>{kpi.guide}/10</strong></span>
        </div>
        <p class="headline">{kpi.headline}</p>
        {editable && (
          <div class="actions">
            <a class="btn small" href="/customers/new">＋ 見込み客</a>
            <a class="btn ghost small" href="/activities">＋ 活動</a>
            <a class="btn ghost small" href="/targets">目標を変える</a>
          </div>
        )}
      </div>
      {sortedRows(kpi).map((row) => <KpiCard row={row} targetsPath={editable ? `/targets?month=${kpi.month}` : null} />)}
      <div class="card">
        <h3>{approachLabel}の内訳</h3>
        <div class="grid3">
          <div class="center"><div class="small muted">実施</div><div class="big">{a.done}</div></div>
          <div class="center"><div class="small muted">予定(未実施)</div><div class="big">{a.planned}</div></div>
          <div class="center"><div class="small muted">商談化率</div><div class="big">{a.meetingRate === null ? '—' : `${Math.round(a.meetingRate * 100)}%`}</div></div>
        </div>
      </div>
      <div class="card">
        <h3>次回までにやること {editable && <a class="small" href="/tasks">(編集)</a>}</h3>
        {tasks.length === 0 && <p class="muted small">未完了のやることはありません。</p>}
        <ul class="list">
          {tasks.map((t) => (
            <li>
              <div class="title">{t.title}</div>
              {t.due_date && <div class="sub"><span class={t.due_date < today ? 'lag bad' : ''}>期限 {formatDateJa(t.due_date)}{t.due_date < today ? '(期限切れ)' : ''}</span></div>}
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}

export function DashboardPage({ user, flash, kpi, tasks, today, approachLabel }: {
  user: User; flash: string | null; kpi: Kpi; tasks: Task[]; today: string; approachLabel: string;
}) {
  return (
    <Layout title="ダッシュボード" user={user} flash={flash} path="/" heading={false}>
      <DashboardBody kpi={kpi} tasks={tasks} today={today} base="/" editable approachLabel={approachLabel} />
    </Layout>
  );
}
