// src/ のファイルから、次の2つを作る。
//   Code.gs     … Google Apps Script に貼り付ける1つのファイル
//   index.html  … 相手用ページ(Google の外に置く。GitHub Pages で公開される)
//   node schedule/build.mjs        … 両方を作り直す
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

// ---------- 相手用ページ(Google の外に置く1枚のHTML) ----------
// 相手が Google に複数ログインしていると、Google のページ(…/exec)は開けないことがある。
// そこで、同じ画面(src/guest.html)を Google の外に置き、Google とは「ログインなしの通信」でやり取りする。
// URLは …/schedule/?d=<デプロイの番号>&id=<日程調整の番号>。通信の相手は script.google.com のウェブアプリに限る。
const SITE_HEAD = `<title>日程調整</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="format-detection" content="telephone=no">`;

const SITE_BOOT = `(function () {
  var q = new URLSearchParams(location.search);
  var d = q.get('d') || '', id = q.get('id') || '';
  if (!/^[A-Za-z0-9_-]{4,200}$/.test(d) || !/^[0-9a-f]{16}$/.test(id)) return { page: 'info' };
  return { page: 'guest', id: id, api: 'https://script.google.com/macros/s/' + d + '/exec' };
})()`;

// 管理ページ: 鍵は # のうしろから読む(# のうしろは、ページを置いているサーバーには送られない)。
// デプロイの番号は、はじめて開くときだけ ?d= でも受け取る(鍵を受け取ったあと、# のうしろにまとめ直す)。
const ADMIN_SITE_BOOT = `(function () {
  var q = new URLSearchParams(location.search);
  var h = new URLSearchParams(location.hash.slice(1));
  var d = h.get('d') || q.get('d') || '', k = h.get('k') || '';
  if (!/^[A-Za-z0-9_-]{4,200}$/.test(d)) d = '';
  if (!/^[0-9a-f]{64}$/.test(k)) k = '';
  return { page: 'admin', site: true, firstRun: false, d: d, key: d ? k : '', api: d ? 'https://script.google.com/macros/s/' + d + '/exec' : '' };
})()`;

export function buildSite() {
  let html = page('guest.html');
  const swap = (from, to) => {
    if (!html.includes(from)) throw new Error(`guest.html に ${from} がありません`);
    html = html.replace(from, () => to);
  };
  swap('<!doctype html>', '<!doctype html>\n<!-- このファイルは自動で作られています。直すときは schedule/src/ を直して node schedule/build.mjs を実行します。 -->');
  swap('<base target="_top">', SITE_HEAD);
  swap('<script>var BOOT = /*BOOT*/null;</script>', '<script>var BOOT = ' + SITE_BOOT + ';</script>');
  return html;
}

/** 管理ページ(Google の外に置く版)。URLは …/schedule/admin.html#d=<デプロイの番号>&k=<管理用の鍵>。 */
export function buildAdminSite() {
  let html = page('admin.html');
  const swap = (from, to) => {
    if (!html.includes(from)) throw new Error(`admin.html に ${from} がありません`);
    html = html.replace(from, () => to);
  };
  swap('<!doctype html>', '<!doctype html>\n<!-- このファイルは自動で作られています。直すときは schedule/src/ を直して node schedule/build.mjs を実行します。 -->');
  swap('<base target="_top">', SITE_HEAD.replace('<title>日程調整</title>', '<title>日程調整(管理ページ)</title>'));
  swap('<script>var BOOT = /*BOOT*/null;</script>', '<script>var BOOT = ' + ADMIN_SITE_BOOT + ';</script>');
  return html;
}

export const OUT = join(here, 'Code.gs');
export const SITE_OUT = join(here, 'index.html');
export const ADMIN_SITE_OUT = join(here, 'admin.html');

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(OUT, buildCode());
  console.log('wrote ' + OUT);
  writeFileSync(SITE_OUT, buildSite());
  console.log('wrote ' + SITE_OUT);
  writeFileSync(ADMIN_SITE_OUT, buildAdminSite());
  console.log('wrote ' + ADMIN_SITE_OUT);
}
