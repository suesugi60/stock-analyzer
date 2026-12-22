// 2つの画面(管理ページ・相手用ページ)で共通に使う部品。
var $ = function (id) { return document.getElementById(id); };

/** Google 側の関数を呼ぶ。結果は Promise で受け取る。 */
function call(name, a, b, c) {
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
