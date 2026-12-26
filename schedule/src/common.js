// 2つの画面(管理ページ・相手用ページ)で共通に使う部品。
var $ = function (id) { return document.getElementById(id); };

/**
 * Google の外に置いたページから、Google 側を呼ぶ(BOOT.api がウェブアプリのURL)。
 * ログインの情報(Cookie)は送らない。開いた人が Google に複数ログインしていても、ログインしていなくても、同じように動かすため。
 * 送り方は、ブラウザが事前の確認をしない形(GET か、text/plain の POST)にする。Google 側は事前の確認に答えないため。
 */
function callHttp(name, arg, action, payload) {
  var url = BOOT.api;
  var opt = { credentials: 'omit', cache: 'no-store', redirect: 'follow' };
  var send = null;
  if (name === 'apiGuestLoad') url += '?api=load&id=' + encodeURIComponent(arg);
  else if (name === 'apiGuestBook') send = { api: 'book', req: arg };
  else if (name === 'apiClaim') send = { api: 'claim' }; // 管理用の鍵を受け取る(まだ誰も受け取っていないときだけ)
  else if (name === 'apiAdmin') send = { api: 'admin', key: arg, action: action, payload: payload, seen: true };
  else return Promise.reject(new Error('unknown api: ' + name));
  if (send) {
    opt.method = 'POST';
    opt.headers = { 'Content-Type': 'text/plain;charset=utf-8' };
    opt.body = JSON.stringify(send);
  }
  var timer = null;
  if (typeof AbortController === 'function') { // 返事が来ないまま待ち続けないように
    var stop = new AbortController();
    opt.signal = stop.signal;
    timer = setTimeout(function () { stop.abort(); }, 45000);
  }
  var done = function () { clearTimeout(timer); };
  return fetch(url, opt).then(function (res) {
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return res.json();
  }).then(function (v) { done(); return v; }, function (e) { done(); throw e; });
}

/** Google 側の関数を呼ぶ。結果は Promise で受け取る。 */
function call(name, a, b, c) {
  if (typeof BOOT === 'object' && BOOT && BOOT.api) return callHttp(name, a, b, c);
  var count = arguments.length - 1;
  return new Promise(function (resolve, reject) {
    var run = google.script.run.withSuccessHandler(resolve).withFailureHandler(reject);
    if (count <= 0) run[name]();
    else if (count === 1) run[name](a);
    else if (count === 2) run[name](a, b);
    else run[name](a, b, c);
  });
}

/** 要素を作る。文字は必ず textContent で入れる(相手が入力した文字がプログラムとして動かないように)。 */
function el(tag, props, kids) {
  var node = document.createElement(tag);
  Object.keys(props || {}).forEach(function (k) {
    if (k === 'text') node.textContent = props[k];
    else if (k === 'class') node.className = props[k];
    else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), props[k]);
    else node.setAttribute(k, props[k]);
  });
  (kids || []).forEach(function (kid) { if (kid) node.appendChild(kid); });
  return node;
}

/** 文字をコピーして、押したボタンに「コピーしました」と少しのあいだ出す。 */
function copyText(text, button) {
  var label = button.dataset.label || (button.dataset.label = button.textContent);
  var done = function (ok) {
    button.textContent = ok ? 'コピーしました' : 'コピーできませんでした';
    clearTimeout(button._timer);
    button._timer = setTimeout(function () { button.textContent = label; }, 1800);
  };
  // まず昔ながらの方法(Google の画面の中では、新しい方法が止められていることがあるため)
  var box = el('textarea', { readonly: '', 'aria-hidden': 'true', style: 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0' });
  box.value = text;
  document.body.appendChild(box);
  box.select();
  box.setSelectionRange(0, text.length);
  var ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  document.body.removeChild(box);
  if (ok) { done(true); return; }
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
  } else done(false);
}
