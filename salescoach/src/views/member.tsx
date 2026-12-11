// 活動の記録、次回までにやること、月の目標、設定の画面。
import { formatDateJa, formatMonthJa } from '../dates.ts';
import { INDUSTRIES, KPI_KEYS, KPI_KIND_JA } from '../labels.ts';
import type { Activity, Hints, KpiKey, Labels, Task, User } from '../types.ts';
import { ErrorBox, Field, Layout, MonthNav } from './layout.tsx';

export function ActivitiesPage({ user, flash, month, activities, today, labels, error }: {
  user: User; flash: string | null; month: string; activities: Activity[]; today: string; labels: Labels; error?: string | null;
}) {
  return (
    <Layout title="活動の記録" user={user} flash={flash} path="/activities">
      <p class="muted small">{labels.activity}の日付とメモを残します。件数がダッシュボードの「{labels.activity}」の実績になります。</p>
      <div class="card">
        <h3>記録する</h3>
        <ErrorBox error={error} />
        <form method="post" action="/activities">
          <div class="grid2">
            <Field label="日付"><input type="date" name="date" value={today} required /></Field>
            <Field label="種類"><input type="text" name="label" placeholder="飲み会 / 交流会 / 紹介依頼" list="activity-labels" /></Field>
          </div>
          <datalist id="activity-labels">
            <option value="飲み会" /><option value="交流会" /><option value="紹介依頼" /><option value="セミナー" /><option value="訪問" />
          </datalist>
          <Field label="メモ(誰と・どこで)"><input type="text" name="note" /></Field>
          <button type="submit" class="btn block">記録する</button>
        </form>
      </div>
      <MonthNav month={month} base="/activities" />
      <p class="small muted">{formatMonthJa(month)}の活動: <strong>{activities.length}件</strong></p>
      {activities.length === 0 && <p class="muted">この月の記録はありません。</p>}
      <ul class="list">
        {activities.map((a) => (
          <li>
            <div class="inline">
              <div>
                <div class="title">{formatDateJa(a.date)} {a.label || labels.activity}</div>
                {a.note && <div class="sub"><span>{a.note}</span></div>}
              </div>
              <form method="post" action={`/activities/${a.id}/delete`} class="fixed" data-confirm="この記録を削除しますか?">
                <input type="hidden" name="month" value={month} />
                <button type="submit" class="btn danger small">削除</button>
              </form>
            </div>
          </li>
        ))}
      </ul>
    </Layout>
  );
}

export function TasksPage({ user, flash, tasks, today, error }: { user: User; flash: string | null; tasks: Task[]; today: string; error?: string | null }) {
  const open = tasks.filter((t) => !t.done_at);
  const done = tasks.filter((t) => t.done_at);
  const item = (t: Task) => (
    <li class={t.done_at ? 'done' : ''}>
      <div class="inline">
        <div>
          <div class="title">{t.title}</div>
          <div class="sub">
            {t.due_date && <span class={!t.done_at && t.due_date < today ? 'lag bad' : ''}>期限 {formatDateJa(t.due_date)}{!t.done_at && t.due_date < today ? '(期限切れ)' : ''}</span>}
          </div>
        </div>
        <form method="post" action={`/tasks/${t.id}/toggle`} class="fixed">
          <button type="submit" class={t.done_at ? 'btn ghost small' : 'btn small'}>{t.done_at ? '戻す' : '完了'}</button>
        </form>
        <form method="post" action={`/tasks/${t.id}/delete`} class="fixed" data-confirm="削除しますか?">
          <button type="submit" class="btn danger small">削除</button>
        </form>
      </div>
    </li>
  );
  return (
    <Layout title="次回までにやること" user={user} flash={flash} path="/tasks">
      <p class="muted small">ミーティングで決めた宿題を登録し、できたら「完了」を押します。コンサルにも見えます。</p>
      <div class="card">
        <ErrorBox error={error} />
        <form method="post" action="/tasks">
          <Field label="やること"><input type="text" name="title" required placeholder="例: ターゲット5人にアポ打診" /></Field>
          <Field label="期限(任意)"><input type="date" name="due_date" /></Field>
          <button type="submit" class="btn block">追加する</button>
        </form>
      </div>
      <h2>未完了 {open.length}件</h2>
      {open.length === 0 && <p class="muted">ありません。</p>}
      <ul class="list">{open.map(item)}</ul>
      {done.length > 0 && (
        <>
          <h2>完了 {done.length}件</h2>
          <ul class="list">{done.map(item)}</ul>
        </>
      )}
    </Layout>
  );
}

export function TargetsPage({ user, flash, month, values, hasPrev, labels, useClose2 }: {
  user: User; flash: string | null; month: string; values: Partial<Record<KpiKey, number>>; hasPrev: boolean; labels: Labels; useClose2: boolean;
}) {
  const keys = KPI_KEYS.filter((k) => useClose2 || k !== 'close2');
  return (
    <Layout title="月の目標" user={user} flash={flash} path="/targets">
      <MonthNav month={month} base="/targets" />
      <form method="post" action="/targets" class="card">
        <input type="hidden" name="month" value={month} />
        <p class="muted small">{formatMonthJa(month)}の目標数。空欄の項目は集計に出ません。</p>
        {keys.map((k) => (
          <Field label={labels[k]}>
            <input type="number" name={`t_${k}`} min="0" step="1" inputmode="numeric" value={values[k] === undefined ? '' : String(values[k])} />
          </Field>
        ))}
        <button type="submit" class="btn block">保存する</button>
      </form>
      {hasPrev && (
        <form method="post" action="/targets/copy" class="right">
          <input type="hidden" name="month" value={month} />
          <button type="submit" class="btn ghost small">前月の目標をコピーする</button>
        </form>
      )}
    </Layout>
  );
}

export function SettingsPage({ user, flash, labels, hints, useClose2, error, passwordError }: {
  user: User; flash: string | null; labels: Labels; hints: Hints; useClose2: boolean; error?: string | null; passwordError?: string | null;
}) {
  return (
    <Layout title="設定" user={user} flash={flash} path="/settings">
      <form method="post" action="/settings" class="card">
        <h3>表示と業種</h3>
        <ErrorBox error={error} />
        <Field label="名前"><input type="text" name="name" value={user.name} required /></Field>
        <Field label="業種" hint="業種を変えると、ステージの名前が業種の初期値に戻ります。">
          <select name="industry">
            {INDUSTRIES.map((i) => <option value={i.key} selected={user.industry === i.key}>{i.name}</option>)}
          </select>
        </Field>
        <label class="check"><input type="checkbox" name="use_close2" checked={useClose2} /> 2段階目の契約({labels.close2 || '成立・決済'})を使う</label>
        <h3 class="mt">ステージ・項目の名前</h3>
        <div class="grid2">
          {KPI_KEYS.map((k) => (
            <Field label={`${KPI_KIND_JA[k]}の表示名`}><input type="text" name={`label_${k}`} value={labels[k]} /></Field>
          ))}
        </div>
        <h3 class="mt">アドバイスに付ける行動ヒント</h3>
        {KPI_KEYS.map((k) => (
          <Field label={labels[k] || k}><textarea name={`hint_${k}`} rows={2}>{hints[k]}</textarea></Field>
        ))}
        <button type="submit" class="btn block">保存する</button>
      </form>
      <form method="post" action="/settings/password" class="card">
        <h3>パスワードの変更</h3>
        <ErrorBox error={passwordError} />
        <Field label="今のパスワード"><input type="password" name="current" required autocomplete="current-password" /></Field>
        <Field label="新しいパスワード" hint="8文字以上"><input type="password" name="password" required minlength={8} autocomplete="new-password" /></Field>
        <Field label="新しいパスワード(確認)"><input type="password" name="confirm" required minlength={8} autocomplete="new-password" /></Field>
        <button type="submit" class="btn ghost block">パスワードを変える</button>
      </form>
      <p class="small muted">メールアドレス: {user.email}(変更はコンサルに相談してください)</p>
    </Layout>
  );
}
