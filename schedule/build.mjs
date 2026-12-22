// src/ のファイルを、Google Apps Script に貼り付ける1つのファイル(Code.gs)にまとめる。
//   node schedule/build.mjs        … Code.gs を作り直す
// 画面(HTML)は、見た目(style.css)と共通の部品(common.js)を中に入れたうえで、文字列として埋め込む。
// 貼り付けが1回で済むようにするため。
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, 'src', name), 'utf8');

const HEADER = `/**
 * 日程調整システム(Googleカレンダー連携)
 *
 * このファイルは自動で作られています。直すときは schedule/src/ を直して node schedule/build.mjs を実行します。
 * 使い方・導入手順は schedule/README.md にあります。
 */
`;

/** 画面のHTMLに、見た目と共通の部品を入れる。目印が無ければ、気づけるように止める。 */
function page(name) {
  let html = read(name);
  const fill = (mark, text) => {
    if (!html.includes(mark)) throw new Error(`${name} に ${mark} がありません`);
    html = html.replace(mark, () => text.trim());
  };
  fill('/*STYLE*/', read('style.css'));
  fill('/*COMMON*/', read('common.js'));
  if (!html.includes('<script>var BOOT = /*BOOT*/null;</script>')) throw new Error(`${name} に BOOT の目印がありません`);
  return html;
}

/** HTML を、1行ずつの文字列にして埋め込む(1行が長くなりすぎないように。差分も行ごとに見える)。 */
function asVar(name, html) {
  const lines = html.trimEnd().split('\n').map((line) => '  ' + JSON.stringify(line) + ',');
  return ['var ' + name + ' = [', ...lines, "].join('\\n');"].join('\n');
}

export function buildCode() {
  return [
    HEADER,
    read('core.js').trimEnd(),
    '',
    asVar('ADMIN_HTML_', page('admin.html')),
    asVar('GUEST_HTML_', page('guest.html')),
    '',
    read('server.js').trimEnd(),
    '',
  ].join('\n');
}

export const OUT = join(here, 'Code.gs');

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(OUT, buildCode());
  console.log('wrote ' + OUT);
}
