// 手元で画面を確かめるためのサーバー。Google の代わりに、にせものの環境(gas-fake.mjs)で Code.gs と同じ中身を動かす。
//   node schedule/test/dev-server.mjs   … http://127.0.0.1:8787/exec を開く(カレンダーには見本の予定が入っている)
// 画面からの呼び出し(google.script.run)は、このサーバーへの通信に置き換える。本物のGoogleカレンダーには一切触らない。
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadApp } from './gas-fake.mjs';
import { buildSite, buildAdminSite } from '../build.mjs';

const SHIM = `<script>
window.google = { script: { run: (function () {
  function runner(ok, ng) {
    return new Proxy({}, { get: function (_, name) {
      if (name === 'withSuccessHandler') return function (f) { return runner(f, ng); };
      if (name === 'withFailureHandler') return function (f) { return runner(ok, f); };
      return function () {
        fetch('/rpc', { method: 'POST', body: JSON.stringify({ fn: name, args: Array.prototype.slice.call(arguments) }) })
          .then(function (r) { return r.json(); })
          .then(function (j) { if (j.error) { if (ng) ng(new Error(j.error)); } else if (ok) ok(j.value); })
          .catch(function (e) { if (ng) ng(e); });
      };
    } });
  }
  return runner(null, null);
})() } };
</script>`;

/**
 * @param {{now?:number, port?:number}} opt now を渡すと「いま」をその時刻に固定する(テスト用)。渡さなければ実際の時刻。
 */
export async function startDevServer(opt = {}) {
  let app;
  let failRpc = false;
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (opt.now === undefined) app.state.now = Date.now();
    try {
      if (req.method === 'GET' && url.pathname === '/exec') {
        const page = app.open(Object.fromEntries(url.searchParams));
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(page.html.replace('<head>', '<head><title>' + page.title + '</title><meta name="viewport" content="' + page.meta.viewport + '">' + SHIM));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/rpc') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const { fn, args } = JSON.parse(body);
        res.writeHead(200, { 'content-type': 'application/json' });
        if (failRpc) { res.end(JSON.stringify({ error: 'テスト用の通信失敗' })); return; }
        if (!app.publicFunctions().includes(fn)) { res.end(JSON.stringify({ error: 'この関数は外から呼べません: ' + fn })); return; }
        res.end(JSON.stringify({ value: app.run(fn, ...args) ?? null }));
        return;
      }
      res.writeHead(404); res.end('not found');
    } catch (err) {
      res.writeHead(500); res.end(String(err && err.stack));
    }
  });
  await new Promise((r) => server.listen(opt.port || 0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/exec`;
  app = loadApp({ now: opt.now ?? Date.now(), url: base });
  return {
    url: base, app, setRpcFailure: (v) => { failRpc = v; },
    // 開いたままのページがつないでいる回線が残っていても、待たずに閉じる
    close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }),
  };
}

export const SITE_HOST = 'suesugi60.github.io';
export const SITE_PATH = '/stock-analyzer/schedule/';
export const GOOGLE_HOSTS = ['script.google.com', 'script.googleusercontent.com'];

/**
 * 「Google の外に置いた相手用ページ」と「Google のウェブアプリ」を、https の1つのポートで演じるにせもの。
 * ブラウザ側で、上の3つの名前をこのサーバーに向けて使う(e2e.test.mjs)。別々の場所どうしの通信になるので、
 * ブラウザの決まり(別の場所への通信の制限)が本物と同じようにかかる。
 * 相手用ページが頼っている Google のふるまいを、次のようにまねる:
 *   - …/exec への GET / POST には、結果そのものではなく「結果の置き場所(script.googleusercontent.com)」への転送を返す
 *   - どちらの返事にも「どこからでも読んでよい」の印(Access-Control-Allow-Origin: *)が付く
 *   - 事前の確認(OPTIONS)には答えない
 * @param {() => ReturnType<typeof loadApp>} getApp いま使っているアプリ(テストごとに入れ替わる)
 */
export async function startFakeGoogle(getApp) {
  const dir = mkdtempSync(join(tmpdir(), 'fake-google-'));
  let key, cert;
  try {
    // その場かぎりの証明書(ブラウザ側は、証明書の確かめを切って使う)
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=fake-google',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem')], { stdio: 'ignore' });
    key = readFileSync(join(dir, 'key.pem'));
    cert = readFileSync(join(dir, 'cert.pem'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const log = []; // Google あての通信の記録 {host, method, path, cookie, contentType}
  const results = new Map(); // 結果の置き場所
  let down = false;
  let count = 0;
  const ANY = { 'access-control-allow-origin': '*' };
  const server = createHttpsServer({ key, cert }, async (req, res) => {
    const host = String(req.headers.host || '').split(':')[0];
    const url = new URL(req.url, 'https://' + host);
    try {
      if (host === SITE_HOST) {
        if (req.method === 'GET' && url.pathname === SITE_PATH) {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(buildSite());
        } else if (req.method === 'GET' && url.pathname === SITE_PATH + 'admin.html') {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
          res.end(buildAdminSite());
        } else { res.writeHead(404); res.end('not found'); }
        return;
      }
      if (!GOOGLE_HOSTS.includes(host)) { res.writeHead(404); res.end('not found'); return; }
      log.push({ host, method: req.method, path: url.pathname, cookie: req.headers.cookie || '', contentType: req.headers['content-type'] || '' });
      if (down) { res.writeHead(500); res.end('down'); return; } // 「どこからでも読んでよい」の印も無い(本物のエラーのページと同じ)
      if (host === 'script.googleusercontent.com') {
        const text = results.get(url.searchParams.get('user_content_key'));
        if (req.method !== 'GET' || text === undefined) { res.writeHead(404); res.end('not found'); return; }
        res.writeHead(200, { ...ANY, 'content-type': 'application/json; charset=utf-8' });
        res.end(text);
        return;
      }
      if (!/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url.pathname)) { res.writeHead(404); res.end('not found'); return; }
      if (req.method !== 'GET' && req.method !== 'POST') { res.writeHead(405); res.end('method not allowed'); return; }
      let body = '';
      for await (const chunk of req) body += chunk;
      const app = getApp();
      const out = req.method === 'POST' ? app.apiPost(body) : app.apiGet(Object.fromEntries(url.searchParams));
      const id = 'k' + (++count);
      results.set(id, out.text);
      res.writeHead(302, { ...ANY, location: 'https://script.googleusercontent.com/macros/echo?user_content_key=' + id });
      res.end();
    } catch (err) {
      res.writeHead(500); res.end(String(err && err.stack));
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return {
    port: server.address().port, log,
    siteUrl: 'https://' + SITE_HOST + SITE_PATH,
    setDown: (v) => { down = v; },
    reset: () => { log.length = 0; results.clear(); down = false; },
    close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const srv = await startDevServer({ port: 8787 });
  // 見本の予定: 明日と明後日に1件ずつ
  const day = 24 * 3600000;
  const midnight = Math.floor((Date.now() + 9 * 3600000) / day) * day - 9 * 3600000; // 日本時間の今日 0:00
  srv.app.addEvent({ title: '定例ミーティング', s: midnight + day + 10 * 3600000, e: midnight + day + 11 * 3600000 });
  srv.app.addEvent({ title: '撮影', s: midnight + 2 * day + 13 * 3600000, e: midnight + 2 * day + 15 * 3600000 });
  console.log('管理ページ(初回): ' + srv.url);
}
