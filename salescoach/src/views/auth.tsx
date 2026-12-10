// 初期設定、ログイン、招待の受け取り、パスワード再設定の画面。
import { INDUSTRIES } from '../labels.ts';
import { PASSWORD_MIN } from '../auth.ts';
import type { Invite } from '../types.ts';
import { ErrorBox, Field, Layout } from './layout.tsx';

type Values = Record<string, string>;

function PasswordFields({ label = 'パスワード' }: { label?: string }) {
  return (
    <>
      <Field label={label} hint={`${PASSWORD_MIN}文字以上`}>
        <input type="password" name="password" required minlength={PASSWORD_MIN} autocomplete="new-password" />
      </Field>
      <Field label={`${label}(確認)`}>
        <input type="password" name="confirm" required minlength={PASSWORD_MIN} autocomplete="new-password" />
      </Field>
    </>
  );
}

export function SetupPage({ error, values = {} }: { error?: string | null; values?: Values }) {
  return (
    <Layout title="初期設定" user={null} narrow>
      <p class="muted">最初にコンサル(管理者)のアカウントを作ります。この画面は1回しか使えません。</p>
      <ErrorBox error={error} />
      <form method="post" action="/setup">
        <Field label="名前"><input type="text" name="name" value={values.name ?? ''} required autocomplete="name" /></Field>
        <Field label="メールアドレス"><input type="email" name="email" value={values.email ?? ''} required autocomplete="username" /></Field>
        <PasswordFields />
        <button type="submit" class="btn block">アカウントを作る</button>
      </form>
    </Layout>
  );
}

export function LoginPage({ error, values = {}, noUsers, flash }: { error?: string | null; values?: Values; noUsers: boolean; flash?: string | null }) {
  return (
    <Layout title="ログイン" user={null} narrow flash={flash}>
      {noUsers && (
        <div class="notice">まだ利用者がいません。<a href="/setup">初期設定</a>でコンサルのアカウントを作ってください。</div>
      )}
      <ErrorBox error={error} />
      <form method="post" action="/login">
        <Field label="メールアドレス"><input type="email" name="email" value={values.email ?? ''} required autocomplete="username" /></Field>
        <Field label="パスワード"><input type="password" name="password" required autocomplete="current-password" /></Field>
        <button type="submit" class="btn block">ログイン</button>
      </form>
      <p class="small muted mt">パスワードを忘れたときは、コンサルに再設定リンクを頼んでください。</p>
    </Layout>
  );
}

export function InvitePage({ invite, token, error, values = {} }: { invite: Invite; token: string; error?: string | null; values?: Values }) {
  return (
    <Layout title="アカウントの登録" user={null} narrow>
      <p class="muted">{invite.role === 'consultant' ? 'コンサル' : '営業マン'}として招待されています。名前とパスワードを決めてください。</p>
      <ErrorBox error={error} />
      <form method="post" action={`/invite/${token}`}>
        <Field label="メールアドレス"><input type="email" value={invite.email} disabled /></Field>
        <Field label="名前"><input type="text" name="name" value={values.name ?? invite.name} required autocomplete="name" /></Field>
        {invite.role === 'member' && (
          <Field label="業種" hint="ステージの名前の初期値が決まります。あとで設定から変えられます。">
            <select name="industry">
              {INDUSTRIES.map((i) => <option value={i.key} selected={(values.industry ?? 'insurance') === i.key}>{i.name}</option>)}
            </select>
          </Field>
        )}
        <PasswordFields />
        <button type="submit" class="btn block">登録する</button>
      </form>
    </Layout>
  );
}

export function ResetPage({ invite, token, error }: { invite: Invite; token: string; error?: string | null }) {
  return (
    <Layout title="パスワードの再設定" user={null} narrow>
      <p class="muted">{invite.name} さん({invite.email})の新しいパスワードを決めてください。</p>
      <ErrorBox error={error} />
      <form method="post" action={`/invite/${token}`}>
        <PasswordFields label="新しいパスワード" />
        <button type="submit" class="btn block">パスワードを変更する</button>
      </form>
    </Layout>
  );
}

export function InviteInvalidPage() {
  return (
    <Layout title="このリンクは使えません" user={null} narrow>
      <p>招待(または再設定)のリンクが見つからないか、期限が切れているか、すでに使われています。</p>
      <p>コンサルに新しいリンクを頼んでください。</p>
      <a href="/login" class="btn ghost">ログイン画面へ</a>
    </Layout>
  );
}

export function RecoveryPage({ recoveryKey, error, values = {} }: { recoveryKey: string; error?: string | null; values?: Values }) {
  return (
    <Layout title="コンサルのパスワード復旧" user={null} narrow>
      <p class="muted">非常用の画面です。コンサルのメールアドレスと新しいパスワードを入れてください。</p>
      <ErrorBox error={error} />
      <form method="post" action="/recovery">
        <input type="hidden" name="key" value={recoveryKey} />
        <Field label="コンサルのメールアドレス"><input type="email" name="email" value={values.email ?? ''} required /></Field>
        <PasswordFields label="新しいパスワード" />
        <button type="submit" class="btn block">パスワードを付け直す</button>
      </form>
    </Layout>
  );
}
