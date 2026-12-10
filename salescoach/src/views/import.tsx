// CSV 取り込み(営業マン本人と、コンサルの代行の両方で使う)。
import { csvHeaders } from '../csv.ts';
import { formatDateJa } from '../dates.ts';
import { stageLabel, stageOf } from '../labels.ts';
import type { Labels, NewCustomer, User } from '../types.ts';
import { ErrorBox, Layout } from './layout.tsx';

export type ImportPreview = { text: string; rows: NewCustomer[]; errors: string[] };

export function ImportPage(p: {
  user: User; flash: string | null; action: string; backPath: string; ownerName: string | null;
  labels: Labels; useClose2: boolean; preview?: ImportPreview | null; error?: string | null;
}) {
  const headers = csvHeaders(p.labels, p.useClose2);
  const path = p.user.role === 'consultant' ? '/admin' : '/customers';
  return (
    <Layout title={p.ownerName ? `CSV取り込み(${p.ownerName})` : 'CSV取り込み'} user={p.user} flash={p.flash} path={path}>
      <p class="small"><a href={p.backPath}>← 戻る</a></p>
      <ErrorBox error={p.error} />
      {p.preview ? (
        <div class="card">
          <h3>{p.preview.rows.length}件を取り込みます</h3>
          {p.preview.errors.length > 0 && (
            <div class="notice">
              次の行は取り込みません:
              <ul>{p.preview.errors.slice(0, 20).map((e) => <li>{e}</li>)}{p.preview.errors.length > 20 && <li>ほか {p.preview.errors.length - 20}件</li>}</ul>
            </div>
          )}
          <p class="small muted">先頭の5件:</p>
          <div class="table-wrap">
            <table class="table">
              <thead><tr><th>名前</th><th>会社</th><th>出会った日</th><th>ステージ</th></tr></thead>
              <tbody>
                {p.preview.rows.slice(0, 5).map((r) => (
                  <tr>
                    <td>{r.name}</td><td>{r.company}</td><td>{r.met_at ? formatDateJa(r.met_at) : ''}</td>
                    <td>{stageLabel(p.labels, stageOf(r, p.useClose2))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p class="small muted">同じ名前の人がいても追加されます(重複は手で消してください)。</p>
          <form method="post" action={p.action} class="actions">
            <input type="hidden" name="text" value={p.preview.text} />
            <input type="hidden" name="confirm" value="1" />
            <button type="submit" class="btn">この内容で取り込む</button>
            <a class="btn ghost" href={p.action}>やめる</a>
          </form>
        </div>
      ) : (
        <div class="card">
          <form method="post" action={p.action} enctype="multipart/form-data">
            <label class="field">
              <span class="lbl">CSVファイル(UTF-8、2MBまで)</span>
              <input type="file" name="file" accept=".csv,text/csv" required />
            </label>
            <button type="submit" class="btn">読み込んで確認する</button>
          </form>
        </div>
      )}
      <div class="card">
        <h3>ファイルの形式</h3>
        <p class="small">1行目は見出し。順番は自由で、「名前」だけ必須です。「CSV書き出し」で出したファイルをそのまま読めます。</p>
        <pre class="csv">{headers.join(',')}</pre>
        <ul class="small">
          <li>日付は <code>2026/12/10</code> <code>2026-12-10</code> <code>12/10</code>(年なしは今年)のどれでも。</li>
          <li>「ターゲット」「アプローチ予定」は <code>1</code> <code>はい</code> <code>✅</code> <code>☑️</code> を「あり」とみなします。</li>
          <li>Excel で保存するときは「CSV UTF-8(コンマ区切り)」を選んでください。Shift_JIS のファイルは UTF-8 で保存し直してください。</li>
        </ul>
      </div>
    </Layout>
  );
}
