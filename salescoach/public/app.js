// 画面の小さな動き。JavaScript が無くてもフォームはそのまま動く。
(function () {
  // data-confirm="文言" の付いたフォームは、送信前に確認する
  document.addEventListener('submit', function (e) {
    var form = e.target;
    var msg = form.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) e.preventDefault();
  });

  // data-autosubmit の付いた select / input は、変更したらフォームを送る
  document.addEventListener('change', function (e) {
    var el = e.target;
    if (el.hasAttribute && el.hasAttribute('data-autosubmit') && el.form) el.form.submit();
  });

  // data-today を押すと、指定した日付欄に今日(端末の日付)を入れる
  document.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('[data-today]') : null;
    if (!btn) return;
    var input = document.getElementById(btn.getAttribute('data-today'));
    if (!input) return;
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    input.value = d.getFullYear() + '-' + m + '-' + day;
    e.preventDefault();
  });
})();
