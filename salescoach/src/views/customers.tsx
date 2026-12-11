// 見込み客の一覧・追加・詳細(編集とワンタップ更新)。
import { formatDateJa, formatDateTimeJa } from '../dates.ts';
import { STAGES, stageLabel, stageOf } from '../labels.ts';
import type { Customer, Labels, User } from '../types.ts';
import { ErrorBox, Field, Layout } from './layout.tsx';

export type CustomerValues = Record<string, string | number | null | undefined>;

type ListProps = {
  user: User; flash: string | null; customers: Customer[]; total: number; page: number; pages: number;
  q: string; stage: string; sort: string; archived: boolean; labels: Labels; useClose2: boolean;
};

function pageLink(p: ListProps, page: number): string {
  const u = new URLSearchParams();
  if (p.q) u.set('q', p.q);
  if (p.stage) u.set('stage', p.stage);
  if (p.sort && p.sort !== 'updated') u.set('sort', p.sort);
  if (p.archived) u.set('archived', '1');
  if (page > 1) u.set('page', String(page));
  const s = u.toString();
  return '/customers' + (s ? '?' + s : '');
}

export function StageTag({ customer, labels, useClose2 }: { customer: Customer; labels: Labels; useClose2: boolean }) {
  const stage = stageOf(customer, useClose2);
  return <span class={`tag ${stage}`}>{stageLabel(labels, stage)}</span>;
}

export function CustomerList(p: ListProps) {
  const { labels, useClose2 } = p;
  return (
    <Layout title={p.archived ? 'アーカイブした見込み客' : '見込み客'} user={p.user} flash={p.flash} path="/customers">
      {!p.archived && (
        <div class="actions" style="margin:0 0 .75rem">
          <a class="btn" href="/customers/new">＋ 追加</a>
          <a class="btn ghost small" href="/customers/import">CSV取り込み</a>
          <a class="btn ghost small" href="/customers/export.csv">CSV書き出し</a>
        </div>
      )}
      <form method="get" action="/customers" class="card">
        <div class="inline">
          <input type="search" name="q" value={p.q} placeholder="名前・紹介者・会社で検索" />
          <button type="submit" class="btn fixed">検索</button>
        </div>
        <div class="inline mt">
          <select name="stage" data-autosubmit>
            <option value="">すべてのステージ</option>
            {STAGES.filter((s) => useClose2 || s !== 'close2').map((s) => (
              <option value={s} selected={p.stage === s}>{stageLabel(labels, s)}</option>
            ))}
          </select>
          <select name="sort" data-autosubmit>
            <option value="updated" selected={p.sort === 'updated'}>更新が新しい順</option>
            <option value="met" selected={p.sort === 'met'}>出会った日が新しい順</option>
            <option value="name" selected={p.sort === 'name'}>名前順</option>
          </select>
        </div>
        {p.archived && <input type="hidden" name="archived" value="1" />}
      </form>
      <p class="small muted">
        {p.total}件
        {p.archived ? <>　<a href="/customers">通常の一覧に戻る</a></> : <>　<a href="/customers?archived=1">アーカイブを見る</a></>}
      </p>
      {p.customers.length === 0 && <p class="muted">該当する見込み客がいません。</p>}
      <ul class="list">
        {p.customers.map((c) => (
          <li>
            <a class="main" href={`/customers/${c.id}`}>
              <div class="title">{c.name} <StageTag customer={c} labels={labels} useClose2={useClose2} /></div>
              <div class="sub">
                {c.company && <span>{c.company}</span>}
                {c.referrer && <span>紹介: {c.referrer}</span>}
                {c.met_at && <span>出会い {formatDateJa(c.met_at)}</span>}
                <span>更新 {formatDateTimeJa(c.updated_at)}</span>
              </div>
              {c.next_action && <div class="small">次: {c.next_action}</div>}
            </a>
          </li>
        ))}
      </ul>
      {p.pages > 1 && (
        <div class="pager">
          {p.page > 1 ? <a class="btn ghost small" href={pageLink(p, p.page - 1)}>← 前の100件</a> : <span />}
          <span class="muted small">{p.page} / {p.pages}</span>
          {p.page < p.pages ? <a class="btn ghost small" href={pageLink(p, p.page + 1)}>次の100件 →</a> : <span />}
        </div>
      )}
    </Layout>
  );
}

function str(v: string | number | null | undefined): string {
  return v === null || v === undefined ? '' : String(v);
}

export function CustomerForm({ action, values, labels, useClose2, submitLabel, error }: {
  action: string; values: CustomerValues; labels: Labels; useClose2: boolean; submitLabel: string; error?: string | null;
}) {
  return (
    <form method="post" action={action} class="customer-form">
      <ErrorBox error={error} />
      <Field label="名前(必須)"><input type="text" name="name" value={str(values.name)} required autocomplete="off" /></Field>
      <div class="grid2">
        <Field label="紹介者"><input type="text" name="referrer" value={str(values.referrer)} /></Field>
        <Field label="会社名"><input type="text" name="company" value={str(values.company)} /></Field>
        <Field label="年収(万円)"><input type="text" name="income" value={str(values.income)} inputmode="numeric" /></Field>
        <Field label="年齢"><input type="text" name="age" value={str(values.age)} inputmode="numeric" /></Field>
      </div>
      <Field label="出会った日"><input type="date" name="met_at" value={str(values.met_at)} /></Field>
      <div class="grid2">
        <label class="check"><input type="checkbox" name="is_target" checked={Boolean(Number(values.is_target))} /> {labels.target}</label>
        <label class="check"><input type="checkbox" name="approach_planned" checked={Boolean(Number(values.approach_planned))} /> {labels.approach}予定</label>
      </div>
      <div class="grid2">
        <Field label={`${labels.approach}日`}><input type="date" name="approach_at" value={str(values.approach_at)} /></Field>
        <Field label={`${labels.meeting}日`}><input type="date" name="meeting_at" value={str(values.meeting_at)} /></Field>
        <Field label={`${labels.close}日`}><input type="date" name="close_at" value={str(values.close_at)} /></Field>
        {useClose2 && <Field label={`${labels.close2}日`}><input type="date" name="close2_at" value={str(values.close2_at)} /></Field>}
      </div>
      <Field label="ネクストアクション"><input type="text" name="next_action" value={str(values.next_action)} /></Field>
      <Field label="状況メモ"><textarea name="memo">{str(values.memo)}</textarea></Field>
      <button type="submit" class="btn block">{submitLabel}</button>
    </form>
  );
}

export function CustomerNewPage({ user, flash, values, labels, useClose2, error }: {
  user: User; flash: string | null; values: CustomerValues; labels: Labels; useClose2: boolean; error?: string | null;
}) {
  return (
    <Layout title="見込み客を追加" user={user} flash={flash} path="/customers">
      <div class="card">
        <CustomerForm action="/customers" values={values} labels={labels} useClose2={useClose2} submitLabel="登録する" error={error} />
      </div>
    </Layout>
  );
}

export function CustomerDetailPage({ user, flash, customer, values, labels, useClose2, today, error }: {
  user: User; flash: string | null; customer: Customer; values: CustomerValues; labels: Labels; useClose2: boolean; today: string; error?: string | null;
}) {
  const c = customer;
  const quick = `/customers/${c.id}/quick`;
  return (
    <Layout title={c.name} user={user} flash={flash} path="/customers" heading={false}>
      <p class="small"><a href="/customers">← 見込み客一覧</a></p>
      <h1>{c.name} <StageTag customer={c} labels={labels} useClose2={useClose2} /></h1>
      {c.archived ? (
        <div class="notice">アーカイブ済みです(集計に入りません)。</div>
      ) : (
        <form method="post" action={quick} class="card quick-form">
          <h3>ワンタップで進める</h3>
          <Field label="日付(押したボタンの日付になります)"><input type="date" name="date" value={today} /></Field>
          <div class="actions">
            {!c.is_target && <button type="submit" class="btn ghost small" name="action" value="target">{labels.target}にする</button>}
            {!c.approach_planned && !c.approach_at && <button type="submit" class="btn ghost small" name="action" value="plan">{labels.approach}予定</button>}
            {Boolean(c.approach_planned) && !c.approach_at && <button type="submit" class="btn ghost small" name="action" value="unplan">予定を外す</button>}
            {!c.approach_at && <button type="submit" class="btn small" name="action" value="approach">{labels.approach}実施</button>}
            {!c.meeting_at && <button type="submit" class="btn small" name="action" value="meeting">{labels.meeting}日を入れる</button>}
            {!c.close_at && <button type="submit" class="btn small" name="action" value="close">{labels.close}日を入れる</button>}
            {useClose2 && !c.close2_at && <button type="submit" class="btn small" name="action" value="close2">{labels.close2}日を入れる</button>}
          </div>
        </form>
      )}
      <div class="card">
        <h3>詳細を編集</h3>
        <CustomerForm action={`/customers/${c.id}`} values={values} labels={labels} useClose2={useClose2} submitLabel="保存する" error={error} />
      </div>
      <form method="post" action={`/customers/${c.id}/archive`} class="archive-form right"
        data-confirm={c.archived ? 'アーカイブを解除しますか?' : 'アーカイブしますか?(集計から外れます。一覧の「アーカイブを見る」から戻せます)'}>
        <input type="hidden" name="archived" value={c.archived ? '0' : '1'} />
        <button type="submit" class="btn danger small">{c.archived ? 'アーカイブを解除' : 'アーカイブする'}</button>
      </form>
      <p class="small muted right">登録 {formatDateTimeJa(c.created_at)} / 更新 {formatDateTimeJa(c.updated_at)}</p>
    </Layout>
  );
}
