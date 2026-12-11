# 営業コーチ(salescoach) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 営業マンがスマホから見込み客と目標を入力し、コンサルが全員を横断して見る Web アプリを `salescoach/` に作り、Cloudflare Workers で公開できる状態にする。

**Architecture:** Worker の入口が静的ファイル以外の要求を 1 つの Durable Object(`Org`)へ渡し、その中で Hono がルーティングと画面描画(hono/jsx)を行い、`ctx.storage.sql` の SQLite を直接読み書きする。集計(kpi)・要約(summary)・CSV・認証の計算は純粋な TypeScript モジュールにして node --test で検証し、画面は wrangler dev + Playwright で通す。

**Tech Stack:** Cloudflare Workers, Durable Objects(SQLite), Hono 4(hono/jsx, hono/csrf), TypeScript 5.9, wrangler 4, node:test(型は Node 22 の type stripping で直接実行), Playwright(環境にプリインストール済み。`createRequire(import.meta.url)('playwright')` で読み込む)。

**Spec:** `docs/superpowers/specs/2026-12-10-salescoach-design.md`

## Global Constraints

- 置き場所は `salescoach/` サブフォルダ。既存コード(株式分析、bingo など)とは一切共有しない。
- 日付は `YYYY-MM-DD` の文字列、日時は ISO 文字列(UTC)。時刻の基準は Asia/Tokyo 固定。
- 役割は `consultant` と `member` の 2 つ。営業マン同士は互いのデータを見られない。コンサルは読むだけ(確認済み・招待・利用停止を除く)。
- 集計キーは固定 7 つ、優先順位は `activity > list > target > approach > meeting > close > close2`。
- パスワードは PBKDF2-SHA256(反復 100,000、ソルト 16 バイト)、8 文字以上。セッション/招待トークンは 32 バイト乱数、DB にはハッシュ(SHA-256)のみ。セッション 30 日、招待 7 日。ログイン失敗 5 回で 5 分ロック。
- POST は Origin が自分のホストと一致するときだけ受け付ける(`hono/csrf`)。
- CSV は UTF-8(BOM 付き)、ヘッダは仕様書の順。日付は `2026/12/10` `2026-12-10` `12/10` を受け付ける。
- 画面の文言は日本語。スマホ幅(390px)で片手入力できること。
- `npm run typecheck`、`npm test`、`npm run test:e2e` がすべて通ってから commit する。commit は `claude/brave-mccarthy-6jkpwy` ブランチ。

## Review Focus

1. 見込み客の日付欄に `12/10` のような年なしの日付や全角数字が入力される → 年は今年で補い、全角は半角に直して保存する(Task 2 `parseDateInput` のテストで固定)。
2. 目標が 0 または未設定の項目 → 達成率・バー・今やる順を出さず、エラーにしない(Task 3 のテストで固定)。
3. 利用停止にした営業マンがログイン済みのタブで操作を続ける → セッションは即座に無効で、ログイン画面に戻る(Task 12 の e2e で固定)。
4. 営業マンが他人の見込み客 ID を URL に直打ちする → 404 を返し、内容を漏らさない(Task 9 の e2e で固定)。
5. CSV に見出し「名前」が無い、または 2MB を超える → 取り込まずに理由を表示する(Task 13 のテストと e2e で固定)。

---

## File Structure

```
salescoach/
  package.json, wrangler.jsonc, tsconfig.json, README.md
  src/
    index.ts            Worker 入口。export { Org }。全要求を ORG(idFromName('main')) へ
    org.ts              class Org extends DurableObject。Store と Hono app を持ち fetch を委譲
    types.ts            User, Customer, Activity, Target, Task, Review, KpiKey, Labels, Hints, Industry, Role, Stage
    dates.ts            今日(JST)、月、日付の解釈と整形
    labels.ts           KPI_KEYS、業種テンプレート、ラベル・ヒントの既定値、stageOf
    kpi.ts              月次集計・10段階・今やる順・アドバイス(純粋関数)
    summary.ts          コンサル用の自動要約と「遅れ」(純粋関数)
    csv.ts              CSV の読み書き、見込み客との変換(純粋関数)
    auth.ts             PBKDF2、SHA-256、乱数トークン、Cookie 文字列(純粋関数+Web Crypto)
    store.ts            class Store(sql ラッパ、スキーマ作成、バージョン管理)
    repo/users.ts       users, sessions, invites, login_attempts の読み書き
    repo/data.ts        customers, activities, targets, tasks, reviews の読み書き
    app.tsx             createApp(store, deps)。ミドルウェア(セッション、CSRF、役割)と各ルートの結合
    routes/auth.tsx     /setup /login /logout /invite/:token
    routes/member.tsx   / /customers* /activities* /tasks* /targets* /settings*
    routes/admin.tsx    /admin*
    views/layout.tsx    Layout(ナビ、フラッシュ)、共通部品(Field, Button, MonthNav)
    views/auth.tsx      SetupPage, LoginPage, InvitePage
    views/dashboard.tsx DashboardView(kpi, tasks)
    views/customers.tsx CustomerList, CustomerForm, CustomerDetail, ImportPage
    views/member.tsx    ActivitiesPage, TasksPage, TargetsPage, SettingsPage
    views/admin.tsx     MembersPage, MemberDetailPage, InvitesPage
  public/app.css, public/app.js
  test/
    dates.test.ts kpi.test.ts summary.test.ts csv.test.ts auth.test.ts
    helpers.mjs e2e.test.mjs
```

---

### Task 1: 土台(Worker + Durable Object + Hono)と e2e の起動確認

**Files:**
- Create: `salescoach/src/index.ts`, `salescoach/src/org.ts`, `salescoach/src/app.tsx`, `salescoach/src/store.ts`, `salescoach/src/types.ts`, `salescoach/public/app.css`, `salescoach/public/app.js`, `salescoach/test/helpers.mjs`, `salescoach/test/e2e.test.mjs`
- Already created: `salescoach/package.json`, `salescoach/wrangler.jsonc`, `salescoach/tsconfig.json`

**Interfaces:**
- Produces: `type Env = { ORG: DurableObjectNamespace; ASSETS: Fetcher; FAKE_NOW?: string }` (types.ts)
- Produces: `class Store { constructor(storage: DurableObjectStorage); all<T>(sql, ...args): T[]; one<T>(sql, ...args): T | null; run(sql, ...args): void; atomic<T>(fn: () => T): T }` (store.ts)。スキーマは Task 7 で足す。
- Produces: `type Deps = { now: () => Date; secure: boolean }`、`createApp(store: Store, deps: Deps): Hono` (app.tsx)
- Produces: `startServer({ persistTo?, vars? })` → `{ http, stop(), log() }`、bingo の helpers.mjs と同じ形(待ち受けは `GET /healthz` が 200 を返すまで)。

- [ ] **Step 1: e2e の雛形を書く** — `test/e2e.test.mjs` に `before: startServer({ vars: { FAKE_NOW: '2026-12-10T03:00:00Z' } })` と、`GET /healthz` が `ok` を返すテスト 1 本。
- [ ] **Step 2: 実行して失敗を確認** — `npm run test:e2e`。Expected: wrangler が `src/index.ts` を見つけられず失敗。
- [ ] **Step 3: 実装** — `index.ts`: `export { Org }` と `fetch(req, env) => env.ORG.get(env.ORG.idFromName('main')).fetch(req)`。`org.ts`: `Org extends DurableObject<Env>`、constructor で `new Store(ctx.storage)` と `createApp(store, { now, secure })`(`now` は `env.FAKE_NOW` があればそれを返す。`secure` は要求 URL が https か)。`app.tsx`: `GET /healthz` → `ok`。`store.ts`: ラッパのみ。`public/app.css`: 変数と基本の見た目(Apps Script 版の配色)。`public/app.js`: `data-confirm` と `data-autosubmit` の処理。
- [ ] **Step 4: 通す** — `npm run typecheck && npm run test:e2e`。Expected: PASS。
- [ ] **Step 5: Commit** — `git add salescoach docs/superpowers && git commit -m "salescoach: Workers + Durable Object + Hono の土台"`

### Task 2: 日付と業種テンプレート(dates.ts, labels.ts)

**Files:**
- Create: `salescoach/src/dates.ts`, `salescoach/src/labels.ts`, `salescoach/test/dates.test.ts`

**Interfaces:**
- Produces (dates.ts): `todayJst(now: Date): string`、`monthOf(date: string): string`、`daysInMonth(month: string): number`、`addMonths(month: string, n: number): string`、`parseDateInput(s: string, today: string): string | null`、`formatMonthJa(month: string): string`("2026年12月")、`formatDateJa(date: string): string`("12/10")、`diffDays(a: string, b: string): number`(b − a)。
- Produces (labels.ts): `KPI_KEYS: readonly KpiKey[]`(優先順)、`INDUSTRIES: { key: Industry; name: string }[]`、`defaultLabels(industry: Industry): Labels`、`defaultHints(): Hints`、`stageOf(c: Pick<Customer, 'is_target'|'approach_planned'|'approach_at'|'meeting_at'|'close_at'|'close2_at'>, useClose2: boolean): Stage`、`STAGES: readonly Stage[]`(上から順)、`stageLabel(labels: Labels, stage: Stage): string`("アプローチ予定" は `labels.approach + '予定'`)。
- Produces (types.ts に追加): `KpiKey = 'activity'|'list'|'target'|'approach'|'meeting'|'close'|'close2'`、`Stage = 'close2'|'close'|'meeting'|'approach'|'approach_planned'|'target'|'list'`、`Industry = 'insurance'|'realestate'|'other'`、`Labels = Record<KpiKey,string>`、`Hints = Record<KpiKey,string>`。

- [ ] **Step 1: テスト** — `todayJst(new Date('2026-12-10T16:30:00Z')) === '2026-12-11'`、`daysInMonth('2026-02') === 28`、`addMonths('2026-12', 1) === '2027-01'`、`parseDateInput('12/10','2026-12-10') === '2026-12-10'`、`parseDateInput('２０２６/１/５', …) === '2026-01-05'`、`parseDateInput('abc', …) === null`、`stageOf({... meeting_at:'2026-12-01', close_at:null...}, true) === 'meeting'`、`defaultLabels('realestate').close === '契約'`、`defaultLabels('other')` の close2 は `''`。
- [ ] **Step 2: 失敗を確認** — `node --test test/dates.test.ts`。
- [ ] **Step 3: 実装**。JST は `now.getTime() + 9*3600*1000` を UTC として整形する。
- [ ] **Step 4: 通す** — PASS。
- [ ] **Step 5: Commit** — `salescoach: 日付と業種テンプレート`

### Task 3: 月次集計(kpi.ts)

**Files:**
- Create: `salescoach/src/kpi.ts`, `salescoach/test/kpi.test.ts`

**Interfaces:**
- Consumes: Task 2 の dates/labels。
- Produces:
  ```ts
  type KpiInput = { month: string; today: string; customers: Customer[]; activities: Activity[];
    targets: Partial<Record<KpiKey, number>>; labels: Labels; hints: Hints; useClose2: boolean }
  type KpiRow = { key: KpiKey; label: string; target: number; actual: number; planned: number;
    actualText: string; gap: number; rate: number | null; level: number | null;
    status: 'done' | 'green' | 'yellow' | 'red' | 'none'; perDay: number | null; order: number | null; advice: string }
  type Kpi = { month: string; today: string; isCurrent: boolean; isPast: boolean; daysInMonth: number;
    elapsed: number; remaining: number; guide: number; rows: KpiRow[]; headline: string;
    approach: { done: number; planned: number; meetings: number; meetingRate: number | null } }
  function countMonth(customers: Customer[], activities: Activity[], month: string, useClose2: boolean): { counts: Record<KpiKey, number>; planned: number; meetingsFromApproach: number }
  function computeKpi(input: KpiInput): Kpi
  function levelBar(level: number): string   // "■■□□□□□□□□ 2/10"
  ```

- [ ] **Step 1: テスト(Next View の値を再現)** — 月 `2026-12`、今日 `2026-12-10`、目標 `{activity:8,list:40,target:15,approach:9,meeting:5,close:3}`、データは活動 8 件、12 月に出会った 3 人(うち 1 人 is_target)、approach_at が 12 月の 1 人、approach_planned で approach_at 空の 3 人、meeting_at が 12 月の 5 人、close なし。Expected: `elapsed 10, remaining 21, guide 3`; list: `gap -37, rate≈0.075, level 0, status 'red', order 1, perDay≈1.76`; target: `gap -14, order 2`; approach: `actualText '実施1、予定3', gap -5, level 1, status 'yellow', order 3, advice` に `【やや遅れ】` と `予定3件を実施に進める。` を含む; meeting: `status 'done', order null, advice` が `【達成】` で始まる; close: `order 4`; headline が `【最優先】リスト → ` で始まり `次点：「ターゲット」残り14件` を含む。
  追加ケース: 目標なし(`targets: {}`)→ 全行 `status 'none'`, `order null`, headline = `今月の目標はすべて達成しています。来月に向けてリスト作りを続けましょう。`; 過去月(`today` が翌月)→ `isPast true, guide 10, remaining 0, perDay null`, 未達の advice は `【今月終了】未達` で始まる; approach で実施 2・予定 8・目標 9 → `gap 1`, advice が `【予定込みで目標到達】予定8件を確実に実施する。` で始まる; `useClose2:false` → rows に close2 がない。
- [ ] **Step 2: 失敗を確認**。
- [ ] **Step 3: 実装**。仕様書「月次の集計ルール」の通り。`perDay` は小数のまま返し、表示側で 1 桁に丸める。advice の末尾に `hints[key]` を足す。
- [ ] **Step 4: 通す**。
- [ ] **Step 5: Commit** — `salescoach: 月次集計と今やる順`

### Task 4: コンサル用の要約(summary.ts)

**Files:**
- Create: `salescoach/src/summary.ts`, `salescoach/test/summary.test.ts`

**Interfaces:**
- Consumes: `Kpi`, `stageOf`。
- Produces:
  ```ts
  type Summary = { since: string; newCustomers: string[]; counts: Record<KpiKey, number>;
    tasksDone: number; tasksOpen: number; tasksOverdue: number;
    stalled: { id: number; name: string; stage: Stage; days: number }[];
    top: KpiRow[]; lastLogin: string | null; lastUpdate: string | null }
  function computeSummary(args: { customers: Customer[]; activities: Activity[]; tasks: Task[]; since: string | null;
    now: Date; today: string; useClose2: boolean; kpi: Kpi; lastLogin: string | null }): Summary
  function lagOf(kpi: Kpi): number   // 今やる順1 の行の guide − level。全達成なら 0
  ```
  `since` が null なら `now − 14 日`。counts は「起点以降に日付が入った」件数(list は met_at または created_at、target は is_target かつ updated_at、approach は approach_at、…)。stalled は stage ∈ {target, approach_planned, approach} かつ updated_at が 14 日より前、古い順に最大 10 件。

- [ ] **Step 1: テスト** — since 省略で 14 日前になる、stalled に 20 日前更新のターゲットが入り 3 日前更新は入らない、`lagOf` が order 1 の行で guide 3・level 0 なら 3、全達成なら 0。
- [ ] **Step 2〜4: 失敗確認 → 実装 → 通す**。
- [ ] **Step 5: Commit** — `salescoach: コンサル用の自動要約`

### Task 5: CSV(csv.ts)

**Files:**
- Create: `salescoach/src/csv.ts`, `salescoach/test/csv.test.ts`

**Interfaces:**
- Produces: `toCsv(rows: string[][]): string`(BOM + CRLF + 必要な欄だけ引用)、`parseCsv(text: string): string[][]`、`csvHeaders(labels: Labels, useClose2: boolean): string[]`、`customersToCsv(customers: Customer[], labels: Labels, useClose2: boolean): string`、`csvToCustomers(text: string, labels: Labels, today: string): { rows: NewCustomer[]; errors: string[] }`。`NewCustomer` は `Customer` から id/user_id/created_at/updated_at/archived を除いたもの(types.ts に追加)。
  見出しの対応は位置ではなく名前で行う(「名前」必須。無ければ `errors` に「見出し「名前」が見つかりません」)。ターゲット/アプローチ予定は `1` `はい` `✅` `☑️` `TRUE` を真。

- [ ] **Step 1: テスト** — 往復(書いて読んで同じ)、値にカンマ・改行・引用符、`12/10` と全角、見出しが不動産ラベル(契約日・決済日)、「名前」欠落のエラー、空行は飛ばす。
- [ ] **Step 2〜4**。
- [ ] **Step 5: Commit** — `salescoach: CSV の読み書き`

### Task 6: 認証の部品(auth.ts)

**Files:**
- Create: `salescoach/src/auth.ts`, `salescoach/test/auth.test.ts`

**Interfaces:**
- Produces: `hashPassword(pw: string): Promise<string>`(`pbkdf2$100000$<saltHex>$<hashHex>`)、`verifyPassword(pw: string, stored: string): Promise<boolean>`、`randomToken(): string`(64 hex)、`sha256Hex(s: string): Promise<string>`、`SESSION_COOKIE = 'sc_session'`、`SESSION_DAYS = 30`、`INVITE_DAYS = 7`、`LOGIN_MAX_FAILS = 5`、`LOGIN_LOCK_MS = 300000`、`PASSWORD_MIN = 8`。

- [ ] **Step 1: テスト** — 往復で true、別パスワードで false、同じパスワードでもハッシュ文字列が毎回違う、`randomToken()` が 64 文字 hex で 2 回で異なる。
- [ ] **Step 2〜4**(Node 22 の `globalThis.crypto` で動く)。
- [ ] **Step 5: Commit** — `salescoach: パスワードとトークン`

### Task 7: スキーマとリポジトリ(store.ts, repo/*)

**Files:**
- Modify: `salescoach/src/store.ts`(`migrate()` を追加し constructor から呼ぶ。meta の `schema_version` が 1 でなければ CREATE TABLE 群を流す)
- Create: `salescoach/src/repo/users.ts`, `salescoach/src/repo/data.ts`
- Modify: `salescoach/src/types.ts`(行の型)

**Interfaces:**
- Produces (users.ts): `countUsers()`, `createUser({email,name,role,password_hash,industry}): User`, `userByEmail(email)`, `userById(id)`, `updateUser(id, patch: Partial<Pick<User,'name'|'industry'|'labels_json'|'use_close2'|'hints_json'|'password_hash'|'disabled'|'last_login_at'>>)`, `listMembers(): User[]`, `createSession(userId, tokenHash, expiresAt)`, `sessionUser(tokenHash, nowIso): User | null`(期限切れ・disabled は null)、`touchSession(tokenHash, expiresAt)`, `deleteSession(tokenHash)`, `deleteSessionsOf(userId)`, `createInvite({tokenHash,email,name,role,createdBy,expiresAt})`, `inviteByHash(tokenHash)`, `listOpenInvites()`, `acceptInvite(tokenHash)`, `deleteInvite(id)`, `loginAttempt(key)`, `recordLoginFail(key, now)`, `clearLoginFail(key)`。
- Produces (data.ts): `listCustomers(userId, { q?, stage?, sort?, limit, offset }): Customer[]`, `allCustomers(userId): Customer[]`, `customerById(userId, id)`, `createCustomer(userId, c: NewCustomer): number`, `updateCustomer(userId, id, c: Partial<NewCustomer>)`, `archiveCustomer(userId, id, archived)`, `lastCustomerUpdate(userId): string | null`, `listActivities(userId, month)`, `allActivities(userId)`, `createActivity(userId, {date,label,note})`, `deleteActivity(userId, id)`, `targetsFor(userId, month): Partial<Record<KpiKey,number>>`, `saveTargets(userId, month, values)`, `listTasks(userId)`, `createTask(userId,{title,due_date})`, `toggleTask(userId,id, nowIso)`, `deleteTask(userId,id)`, `lastReview(memberId): string | null`, `addReview(consultantId, memberId, nowIso)`。
  すべて `user_id` を WHERE に含める(他人のデータに触れない)。customers には `target_at`(is_target を初めて 1 にした日)を持ち、`createCustomer`/`updateCustomer` で is_target が 1 かつ target_at が空なら today を入れる(today は引数で渡す)。invites には `id` と `user_id`(再設定用)を持つ。

- [ ] **Step 1: 実装**(テストは Task 8 以降の e2e で担う)。`updated_at` は customers の更新時に必ず更新する。
- [ ] **Step 2: 型確認** — `npm run typecheck`。
- [ ] **Step 3: Commit** — `salescoach: スキーマとデータの読み書き`

### Task 8: レイアウト、初期設定、ログイン、招待の受け取り

**Files:**
- Modify: `salescoach/src/app.tsx`(セッション読み込み、`csrf()`、フラッシュ、`requireMember`/`requireConsultant`、ルートの結合)
- Create: `salescoach/src/routes/auth.tsx`, `salescoach/src/views/layout.tsx`, `salescoach/src/views/auth.tsx`
- Modify: `salescoach/test/e2e.test.mjs`, `salescoach/test/helpers.mjs`

**Interfaces:**
- Produces (app.tsx): Hono の Variables `{ user: User | null; store: Store; deps: Deps; flash: string | null }`。`setFlash(c, msg)`/`redirect(c, path, msg?)` はフラッシュを Cookie `sc_flash`(Path=/, 1 分)に入れて 303。
- Produces (layout.tsx): `Layout(props: { title: string; user: User | null; flash?: string | null; children })`、`Field({label, children})`、`Btn`。ナビは member: ダッシュボード/見込み客/活動/やること/目標/設定、consultant: 営業マン/招待。
- Routes: `GET/POST /setup`(users が 0 のときだけ)、`GET/POST /login`、`POST /logout`、`GET/POST /invite/:token`(名前・業種・パスワード×2。invite に user_id があれば「パスワード再設定」として既存ユーザーのパスワードを置き換え、その人のセッションを全削除)、`GET/POST /recovery`(`env.RECOVERY_KEY` が設定されていて `key` が一致するときだけ。メールと新パスワードでコンサルのパスワードを付け直す)。ログイン後は member → `/`、consultant → `/admin`。

- [ ] **Step 1: e2e** — `/` が未ログインで `/login` へ、users 0 なら `/login` に「初期設定」の案内。`/setup` でコンサル作成 → `/admin` に着く。`/setup` を再び開くと 404。間違ったパスワード 5 回で「しばらく待って」の文言。ログアウトで `/login` へ。
- [ ] **Step 2: 失敗確認 → 実装 → 通す**。
- [ ] **Step 3: Commit** — `salescoach: ログインと初期設定`

### Task 9: 見込み客(一覧・追加・編集・ワンタップ更新)

**Files:**
- Create: `salescoach/src/routes/member.tsx`, `salescoach/src/views/customers.tsx`
- Modify: `salescoach/src/app.tsx`, `salescoach/test/e2e.test.mjs`

**Interfaces:**
- Routes: `GET /customers?q&stage&sort&page`、`GET /customers/new`、`POST /customers`、`GET /customers/:id`、`POST /customers/:id`、`POST /customers/:id/quick`(`action` ∈ `plan|approach|meeting|close|close2|unplan`、日付は `date` 欄があればそれ、無ければ今日)、`POST /customers/:id/archive`(`archived` = 1/0)。
- フォーム項目(name 属性): `name, referrer, company, income, age, met_at, is_target, approach_planned, approach_at, meeting_at, close_at, close2_at, memo, next_action`。日付は `parseDateInput` で解釈し、無効なら「日付の形式」が分かるエラーを同じ画面に出す。
- 一覧は 1 ページ 100 件、`page` で送る。stage 絞り込みは `stageOf` で計算後に絞る(全件読んでから)。

- [ ] **Step 1: e2e** — 招待から営業マンを作る(コンサルで `/admin/invites` に投稿 → 画面のリンクを別コンテキストで開く → 登録)、見込み客を追加(`12/1` 入力が `2026-12-01` になる)、一覧に出る、詳細で「アプローチ予定」→「アプローチ実施」で approach_at が今日、他人の ID(コンサルの別メンバー)を直打ちで 404。
- [ ] **Step 2: 失敗確認 → 実装 → 通す**。
- [ ] **Step 3: Commit** — `salescoach: 見込み客の一覧と編集`

### Task 10: 活動・やること・目標・設定

**Files:**
- Modify: `salescoach/src/routes/member.tsx`
- Create: `salescoach/src/views/member.tsx`
- Modify: `salescoach/test/e2e.test.mjs`

**Interfaces:**
- Routes: `GET /activities?month`、`POST /activities`(date,label,note)、`POST /activities/:id/delete`; `GET /tasks`、`POST /tasks`(title,due_date)、`POST /tasks/:id/toggle`、`POST /tasks/:id/delete`; `GET /targets?month`、`POST /targets`(month と `t_<key>`)、`POST /targets/copy`(month: 前月の値を入れて保存); `GET /settings`、`POST /settings`(name, industry, `label_<key>`, use_close2, `hint_<key>`)、`POST /settings/password`(current, password, confirm)。
- 設定の保存: industry が変わったときは labels をテンプレートに戻す。labels_json/hints_json は JSON 文字列で保存し、読むときは既定値で補う(`labelsOf(user): Labels`, `hintsOf(user): Hints` を labels.ts に追加)。

- [ ] **Step 1: e2e** — 活動 2 件登録で月の件数 2、やること追加→完了、目標を保存して再表示、設定で不動産にすると「契約」「決済」に変わる、パスワード変更後に新しいもので入れる。
- [ ] **Step 2〜3**。Commit — `salescoach: 活動・やること・目標・設定`

### Task 11: 営業マンのダッシュボード

**Files:**
- Create: `salescoach/src/views/dashboard.tsx`
- Modify: `salescoach/src/routes/member.tsx`, `salescoach/test/e2e.test.mjs`

**Interfaces:**
- Route: `GET /?month=YYYY-MM`(既定は今月)。`computeKpi` に `allCustomers`, `allActivities`, `targetsFor`, `labelsOf/hintsOf` を渡す。未完了のやること(期限順)も出す。
- 画面: 上段(表示中の月と前後ボタン、経過/残り日数、今日の目安)、今日のアドバイス、項目カード(目標/実績/残り/達成率/1日あたり/バー/今やる順/アドバイス、順は今やる順→優先順位)、アプローチの内訳(実施・予定・商談化率)、やること。Apps Script 版の見た目を手本に。

- [ ] **Step 1: e2e** — 目標 list 40 を保存し見込み客 3 人を 12 月に登録 → ダッシュボードに「残り -37」「今やる順 1」が出る。月を前に送ると `2026-11` の表示になる。
- [ ] **Step 2〜3**。Commit — `salescoach: ダッシュボード`

### Task 12: コンサル画面(一覧・詳細・確認済み・招待・利用停止・書き出し)

**Files:**
- Create: `salescoach/src/routes/admin.tsx`, `salescoach/src/views/admin.tsx`
- Modify: `salescoach/src/app.tsx`, `salescoach/test/e2e.test.mjs`

**Interfaces:**
- Routes: `GET /admin`、`GET /admin/members/:id?month`、`POST /admin/members/:id/reviewed`、`GET /admin/invites`、`POST /admin/invites`(email,name,role)→ 同じ画面にリンクを 1 度だけ表示、`POST /admin/invites/:id/delete`、`POST /admin/members/:id/disable`(disabled 1/0。1 のときセッション全削除)、`POST /admin/members/:id/reset`(user_id 付きの invite を作り、再設定リンクを 1 度だけ表示)、`GET /admin/members/:id/export.csv`。
- 一覧の各行: 名前、今月の達成状況(今やる順 1 の項目と残り)、遅れ(`lagOf`)、最終更新、最終確認、未完了のやること。遅れの大きい順。

- [ ] **Step 1: e2e** — 一覧に営業マンが出て遅れが表示される、詳細に要約(増えた見込み客の名前、止まっている人)が出る、「確認済み」で最終確認が今日になる、利用停止にすると営業マンのタブで次の操作がログイン画面に戻る、解除で入れる。
- [ ] **Step 2〜3**。Commit — `salescoach: コンサル画面`

### Task 13: CSV の取り込みと書き出し

**Files:**
- Modify: `salescoach/src/routes/member.tsx`, `salescoach/src/views/customers.tsx`, `salescoach/test/e2e.test.mjs`

**Interfaces:**
- Routes: `GET /customers/export.csv`、`GET /customers/import`、`POST /customers/import`(multipart `file`、または hidden `text` + `confirm=1`)。1 回目は件数・エラー・先頭 5 行のプレビューを出し、hidden に CSV 本文を入れて確認ボタン。2 回目で登録。2MB 超は「2MB まで」と表示。コンサル用に `GET/POST /admin/members/:id/import` も同じ処理を対象ユーザーだけ変えて提供する(取り込み処理は `importHandler(targetUserId, backPath)` として共有)。

- [ ] **Step 1: e2e** — 書き出した CSV を読み込ませて件数が倍になる、「名前」見出しのない CSV は理由を表示して登録しない。
- [ ] **Step 2〜3**。Commit — `salescoach: CSV の取り込みと書き出し`

### Task 14: README と Next View からの移行 CSV

**Files:**
- Create: `salescoach/README.md`
- Create(リポジトリには入れない): scratchpad に `nextview_import.csv`(公隆シートの内容を仕様書の CSV 形式に変換したもの。個人情報を含むので commit しない。利用者に添付で渡す)

- [ ] **Step 1: README** — 何ができるか、2 つの画面、公開のしかた(bingo の README と同じ流れ。Root directory `salescoach`、公開後すぐ `/setup`)、営業マンの招待の手順、CSV の形式、上限と無料枠、フォルダ構成。
- [ ] **Step 2: 移行 CSV** — Google Sheets から公隆!A13:V と 商談管理!B:J を読み、仕様書の対応で変換して CSV を作る。先頭 5 行を目で確認する。
- [ ] **Step 3: Commit(README のみ)** — `salescoach: README`

### Task 15: 仕上げ

- [ ] **Step 1:** `npm run typecheck && npm test && npm run test:e2e` がすべて PASS。
- [ ] **Step 2:** スマホ幅(390px)でダッシュボード・見込み客一覧・編集・コンサル一覧のスクリーンショットを撮り、崩れを直す。
- [ ] **Step 3:** `git push -u origin claude/brave-mccarthy-6jkpwy`。
- [ ] **Step 4:** 利用者への報告(公開手順、移行 CSV の添付、作る途中で決めた点の一覧)。
