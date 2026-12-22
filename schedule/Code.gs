/**
 * 日程調整システム(Googleカレンダー連携)
 *
 * このファイルは自動で作られています。直すときは schedule/src/ を直して node schedule/build.mjs を実行します。
 * 使い方・導入手順は schedule/README.md にあります。
 */

// 日程調整: 日時の計算・文面づくり・入力チェック。Google のサービスには触らない(テストしやすくするため)。
// 日時は「日本時間の文字列 2026-12-24T10:00」と「時刻(ミリ秒)」の2つの形で扱う。
var CORE_ = (function () {
  var MIN = 60000;
  var JST = 9 * 60 * MIN;
  var STEP = 30; // 選べる開始時刻のきざみ(分)
  var DURATIONS = [15, 30, 45, 60, 90, 120];
  var MAX_RANGES = 30;
  var WEEK = ['日', '月', '火', '水', '木', '金', '土'];
  var DEFAULT_TEMPLATE = [
    'お世話になっております。',
    '',
    '{件名}の日程について、下記の日時でご都合はいかがでしょうか。',
    '(所要時間:{所要時間})',
    '場所:{場所}',
    '',
    '{候補日時}',
    '',
    '下記のURLからご都合のよい日時を選んでいただくと、そのまま確定となります。',
    '{URL}',
    '',
    '合う日時がない場合は、お手数ですがその旨お知らせください。',
    'どうぞよろしくお願いいたします。',
    '',
    '{名前}',
  ].join('\n');

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  /** 日本時間の '2026-12-24T10:00' → 時刻(ミリ秒)。正しくなければ NaN。 */
  function toMs(local) {
    var m = typeof local === 'string' && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
    if (!m) return NaN;
    var y = +m[1], mo = +m[2], d = +m[3], h = +m[4], mi = +m[5];
    if (h > 23 || mi > 59) return NaN;
    var utc = Date.UTC(y, mo - 1, d, h, mi);
    var back = new Date(utc);
    if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return NaN;
    return utc - JST;
  }

  function parts(ms) {
    var d = new Date(ms + JST);
    return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), w: d.getUTCDay() };
  }

  function toLocal(ms) {
    var p = parts(ms);
    return p.y + '-' + pad(p.mo) + '-' + pad(p.d) + 'T' + pad(p.h) + ':' + pad(p.mi);
  }
  function fmtDay(ms) { var p = parts(ms); return p.mo + '月' + p.d + '日(' + WEEK[p.w] + ')'; }
  function fmtTime(ms) { var p = parts(ms); return p.h + ':' + pad(p.mi); }
  function fmtSpan(s, e) { return fmtDay(s) + ' ' + fmtTime(s) + '〜' + fmtTime(e); }

  function durLabel(min) {
    if (min < 60) return min + '分';
    var h = Math.floor(min / 60), m = min % 60;
    return h + '時間' + (m ? m + '分' : '');
  }

  /** 画面から来た [{d:'2026-12-24', f:'10:00', t:'12:00'}] を確かめ、早い順に並べ、重なりをまとめる。 */
  function cleanRanges(input, duration) {
    if (!Array.isArray(input) || input.length === 0) return { error: '空いている日時を1つ以上入れてください。' };
    if (input.length > MAX_RANGES) return { error: '日時は' + MAX_RANGES + '件までにしてください。' };
    var list = [];
    for (var i = 0; i < input.length; i++) {
      var r = input[i] || {};
      var s = toMs(r.d + 'T' + r.f), e = toMs(r.d + 'T' + r.t);
      if (isNaN(s) || isNaN(e)) return { error: '日付か時刻が正しくない行があります。' };
      if (e <= s) return { error: '終わりの時刻は、始まりの時刻より後にしてください。' };
      if (e - s < duration * MIN) return { error: '所要時間(' + durLabel(duration) + ')より短い時間帯があります。' };
      list.push({ s: s, e: e });
    }
    list.sort(function (a, b) { return a.s - b.s; });
    var merged = [];
    list.forEach(function (r) {
      var last = merged[merged.length - 1];
      if (last && r.s <= last.e) last.e = Math.max(last.e, r.e);
      else merged.push({ s: r.s, e: r.e });
    });
    return { ranges: merged.map(function (r) { return { s: toLocal(r.s), e: toLocal(r.e) }; }) };
  }

  /** 相手が選べる開始時刻(ミリ秒)の一覧。busy は [{s, e}](ミリ秒)。 */
  function openStarts(ranges, duration, busy, nowMs) {
    var len = duration * MIN, seen = {}, out = [];
    (ranges || []).forEach(function (r) {
      var s = toMs(r.s), e = toMs(r.e);
      for (var t = s; t + len <= e; t += STEP * MIN) {
        if (t <= nowMs || seen[t]) continue;
        var end = t + len;
        var clash = (busy || []).some(function (b) { return b.s < end && b.e > t; });
        if (!clash) { seen[t] = true; out.push(t); }
      }
    });
    return out.sort(function (a, b) { return a - b; });
  }

  /** 続いている開始時刻を「何時〜何時」の時間帯にまとめる。 */
  function windowsOf(starts, duration) {
    var len = duration * MIN, out = [];
    starts.forEach(function (t, i) {
      var last = out[out.length - 1];
      if (last && i > 0 && t - starts[i - 1] <= STEP * MIN) last.e = t + len;
      else out.push({ s: t, e: t + len });
    });
    return out;
  }

  function candidateLines(windows) {
    var lines = [], days = {};
    windows.forEach(function (w) {
      var day = fmtDay(w.s), span = fmtTime(w.s) + '〜' + fmtTime(w.e);
      if (days[day] === undefined) { days[day] = lines.length; lines.push('・' + day + ' ' + span); }
      else lines[days[day]] += '、' + span;
    });
    return lines;
  }

  function daysOf(starts) {
    var out = [];
    starts.forEach(function (t) {
      var label = fmtDay(t), last = out[out.length - 1];
      if (!last || last.label !== label) { last = { label: label, times: [] }; out.push(last); }
      last.times.push({ v: toLocal(t), t: fmtTime(t) });
    });
    return out;
  }

  /** ひな形の {件名} などを置き換える。中身が空の項目を含む行は、行ごと消す。 */
  function buildMessage(template, values) {
    var has = function (k) { return Object.prototype.hasOwnProperty.call(values, k); };
    var re = /\{([^{}\n]+)\}/g;
    var lines = [];
    String(template).split('\n').forEach(function (line) {
      var drop = false;
      var done = line.replace(re, function (all, key) {
        if (!has(key)) return all;
        var v = values[key] == null ? '' : String(values[key]);
        if (v === '') drop = true;
        return v;
      });
      if (!drop) lines.push(done);
    });
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '');
  }

  function text(v) { return typeof v === 'string' ? v.trim() : ''; }
  /** 1行で使う項目(名前・件名など): 途中の改行や連続した空白を、空白1つにまとめる。 */
  function line(v) { return text(v).replace(/\s+/g, ' '); }

  function checkBooking(input) {
    var v = input || {};
    var out = { name: line(v.name), company: line(v.company), email: text(v.email), memo: text(v.memo) };
    if (!out.name) return { error: 'お名前を入れてください。' };
    if (out.name.length > 60) return { error: 'お名前は60文字までにしてください。' };
    if (out.company.length > 80) return { error: '会社名は80文字までにしてください。' };
    if (out.memo.length > 500) return { error: 'メッセージは500文字までにしてください。' };
    if (out.email && (out.email.length > 120 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(out.email))) {
      return { error: 'メールアドレスの形が正しくありません。' };
    }
    return { value: out };
  }

  function checkPoll(input, nowMs) {
    var v = input || {};
    var title = line(v.title), place = line(v.place);
    var mode = v.mode === undefined ? 'single' : v.mode;
    if (!title) return { error: '件名を入れてください。' };
    if (title.length > 80) return { error: '件名は80文字までにしてください。' };
    if (place.length > 120) return { error: '場所は120文字までにしてください。' };
    if (DURATIONS.indexOf(v.duration) < 0) return { error: '所要時間を選んでください。' };
    if (mode !== 'single' && mode !== 'multi') return { error: '使い方の指定が正しくありません。' };
    var r = cleanRanges(v.ranges, v.duration);
    if (r.error) return { error: r.error };
    if (openStarts(r.ranges, v.duration, [], nowMs).length === 0) return { error: '選べる日時がありません(すべて過ぎた日時です)。' };
    return { value: { title: title, duration: v.duration, place: place, mode: mode, ranges: r.ranges } };
  }

  /** 'open' 受付中 / 'booked' 確定(1人用で予約が入った) / 'expired' 選べる時刻がもう無い */
  function pollStatus(poll, bookingCount, nowMs) {
    if (poll.mode === 'single' && bookingCount > 0) return 'booked';
    return openStarts(poll.ranges, poll.duration, [], nowMs).length ? 'open' : 'expired';
  }

  function eventTitle(title, booking) {
    return title + '(' + (booking.company ? booking.company + ' ' : '') + booking.name + '様)';
  }

  function stamp(ms) {
    var d = new Date(ms);
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' + pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + '00Z';
  }
  function gcalLink(title, s, e, place) {
    return 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(title) +
      '&dates=' + stamp(s) + '/' + stamp(e) + (place ? '&location=' + encodeURIComponent(place) : '');
  }

  return {
    MIN: MIN, STEP: STEP, DURATIONS: DURATIONS, DEFAULT_TEMPLATE: DEFAULT_TEMPLATE,
    toMs: toMs, toLocal: toLocal, fmtDay: fmtDay, fmtTime: fmtTime, fmtSpan: fmtSpan, durLabel: durLabel,
    cleanRanges: cleanRanges, openStarts: openStarts, windowsOf: windowsOf, candidateLines: candidateLines, daysOf: daysOf,
    buildMessage: buildMessage, checkBooking: checkBooking, checkPoll: checkPoll, pollStatus: pollStatus,
    eventTitle: eventTitle, gcalLink: gcalLink,
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CORE_;

var ADMIN_HTML_ = [
  "<!doctype html>",
  "<html lang=\"ja\">",
  "<head>",
  "<meta charset=\"utf-8\">",
  "<base target=\"_top\">",
  "<style>:root {",
  "  /* 縦1列。明るい灰緑の地に白い紙、深い青緑を1色だけ効かせる。仕事相手に見せる落ち着いた見た目。 */",
  "  --bg: #eef2f1;",
  "  --bg-soft: #f6f8f7;",
  "  --surface: #ffffff;",
  "  --ink: #17282a;",
  "  --muted: #586769;",
  "  --line: #d3dcda;",
  "  --accent: #0a6b62;",
  "  --accent-ink: #ffffff;",
  "  --accent-soft: #e0f0ed;",
  "  --warn-bg: #fff3d6;",
  "  --warn-ink: #6f4400;",
  "  --danger: #b3261e;",
  "  --radius: 12px;",
  "  --font: \"Hiragino Sans\", \"Hiragino Kaku Gothic ProN\", \"Yu Gothic UI\", \"Yu Gothic Medium\", \"Noto Sans JP\", Meiryo, system-ui, sans-serif;",
  "  color-scheme: light;",
  "}",
  "*, *::before, *::after { box-sizing: border-box; }",
  "[hidden] { display: none !important; }",
  "html { -webkit-text-size-adjust: 100%; }",
  "body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.7 var(--font); }",
  ".wrap { max-width: 560px; margin: 0 auto; padding: 28px 16px 64px; display: flex; flex-direction: column; gap: 20px; }",
  ".wrap.wide { max-width: 720px; }",
  ".wrap-in { display: flex; flex-direction: column; gap: 20px; }",
  "",
  "h1 { font-size: 22px; line-height: 1.45; margin: 0; text-wrap: balance; overflow-wrap: anywhere; }",
  "h2 { font-size: 16px; line-height: 1.5; margin: 0; }",
  "h3 { font-size: 15px; line-height: 1.5; margin: 0; overflow-wrap: anywhere; }",
  "p { margin: 0; }",
  ".eyebrow { font-size: 13px; font-weight: 700; color: var(--accent); letter-spacing: .04em; overflow-wrap: anywhere; }",
  ".note, small { font-size: 13px; line-height: 1.6; color: var(--muted); }",
  ".head { display: flex; flex-direction: column; gap: 6px; }",
  ".meta { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 4px 0 0; font-size: 14px; }",
  ".meta div { display: flex; gap: 8px; min-width: 0; }",
  ".meta dt { color: var(--muted); flex: none; }",
  ".meta dd { margin: 0; overflow-wrap: anywhere; }",
  "",
  ".card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 20px 16px; display: flex; flex-direction: column; gap: 16px; min-width: 0; }",
  ".card.result { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }",
  ".notice { background: var(--accent-soft); border-radius: var(--radius); padding: 16px; display: flex; flex-direction: column; gap: 10px; }",
  ".notice.warn { background: var(--warn-bg); color: var(--warn-ink); }",
  "",
  ".field { display: flex; flex-direction: column; gap: 6px; border: 0; padding: 0; margin: 0; min-width: 0; }",
  ".field > span, legend { font-size: 13px; font-weight: 700; padding: 0; }",
  "legend { margin-bottom: 6px; }",
  ".field i { font-style: normal; font-weight: 400; color: var(--muted); }",
  ".req { font-style: normal; font-size: 11px; font-weight: 700; color: var(--accent-ink); background: var(--accent); border-radius: 4px; padding: 1px 6px; margin-left: 6px; vertical-align: 1px; }",
  ".two { display: grid; grid-template-columns: 1fr; gap: 16px; }",
  "@media (min-width: 600px) { .two { grid-template-columns: 180px 1fr; } }",
  "",
  "input, select, textarea, button { font: inherit; color: inherit; }",
  "input, select, textarea { width: 100%; min-width: 0; min-height: 46px; padding: 9px 12px; font-size: 16px; border: 1px solid var(--line); border-radius: 8px; background: #fff; }",
  "input[readonly] { background: var(--bg-soft); color: var(--muted); }",
  "textarea { line-height: 1.7; resize: vertical; }",
  "input[type=\"radio\"], input[type=\"checkbox\"] { width: 20px; min-height: 20px; height: 20px; margin: 0; padding: 0; flex: none; accent-color: var(--accent); }",
  ".radio { display: flex; align-items: center; gap: 10px; min-height: 40px; overflow-wrap: anywhere; }",
  "",
  "button, a.button { cursor: pointer; min-height: 46px; padding: 8px 16px; border: 1px solid var(--line); border-radius: 8px; background: #fff; font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; justify-content: center; text-align: center; }",
  "button.primary, a.button.primary { min-height: 52px; background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 700; }",
  "button.ghost { border-style: dashed; color: var(--accent); background: transparent; }",
  "button.danger { color: var(--danger); }",
  "button.danger.armed { background: var(--danger); border-color: var(--danger); color: #fff; }",
  "button:disabled { opacity: .5; cursor: not-allowed; }",
  "a { color: var(--accent); }",
  ":focus-visible { outline: 3px solid #5fb3aa; outline-offset: 2px; }",
  ".actions { display: flex; flex-wrap: wrap; gap: 8px; }",
  ".actions .primary { flex: 1 1 200px; }",
  ".copyrow { display: flex; gap: 8px; }",
  ".copyrow input { flex: 1; }",
  ".copyrow button { flex: none; }",
  ".error { background: #fdecea; color: var(--danger); border-radius: 8px; padding: 10px 12px; font-weight: 600; }",
  "",
  "/* 相手の画面: 日ごとの時刻ボタン */",
  "#days { display: flex; flex-direction: column; gap: 18px; }",
  ".day { display: flex; flex-direction: column; gap: 8px; }",
  ".times { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 8px; }",
  ".time { min-height: 48px; padding: 4px; font-variant-numeric: tabular-nums; }",
  ".time[aria-pressed=\"true\"] { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }",
  ".done { align-items: center; text-align: center; padding: 32px 16px; }",
  ".done-mark { width: 56px; height: 56px; border-radius: 50%; background: var(--accent); color: var(--accent-ink); display: grid; place-items: center; }",
  ".done-when { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }",
  "",
  "/* 管理ページ: 空いている日時の行 */",
  "#ranges { display: flex; flex-direction: column; gap: 10px; margin-bottom: 10px; }",
  ".range-row { display: grid; grid-template-columns: 1fr auto 1fr 46px; grid-template-areas: \"date date date del\" \"from tilde to to\" \"ev ev ev ev\"; gap: 8px; align-items: center; padding: 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg-soft); }",
  ".range-row .r-date { grid-area: date; }",
  ".range-row .r-from { grid-area: from; }",
  ".range-row .r-to { grid-area: to; }",
  ".range-row .tilde { grid-area: tilde; }",
  ".range-row .r-del { grid-area: del; padding: 0; color: var(--muted); }",
  ".range-row .r-events { grid-area: ev; font-size: 13px; line-height: 1.6; color: var(--muted); overflow-wrap: anywhere; }",
  "@media (min-width: 600px) {",
  "  .range-row { grid-template-columns: 1.4fr 1fr auto 1fr 46px; grid-template-areas: \"date from tilde to del\" \"ev ev ev ev ev\"; }",
  "}",
  "",
  "/* 管理ページ: 作成済みの一覧 */",
  "#polls { display: flex; flex-direction: column; gap: 12px; }",
  ".poll { gap: 10px; }",
  ".poll-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }",
  ".pill { flex: none; font-size: 12px; font-weight: 700; border-radius: 999px; padding: 2px 10px; background: var(--accent-soft); color: var(--accent); }",
  ".pill.booked { background: var(--accent); color: var(--accent-ink); }",
  ".pill.expired { background: var(--bg); color: var(--muted); }",
  ".poll-sub { font-size: 13px; color: var(--muted); overflow-wrap: anywhere; }",
  ".poll-lines { margin: 0; padding: 0; list-style: none; font-size: 14px; font-variant-numeric: tabular-nums; }",
  ".booking { border-left: 3px solid var(--accent); padding: 2px 0 2px 12px; font-size: 14px; overflow-wrap: anywhere; white-space: pre-wrap; }",
  ".booking strong { display: block; font-variant-numeric: tabular-nums; }",
  ".poll .actions button { min-height: 40px; padding: 6px 12px; font-size: 14px; }",
  "",
  "details > summary { cursor: pointer; font-weight: 700; }",
  "details[open] > summary { margin-bottom: 14px; }",
  ".stack { display: flex; flex-direction: column; gap: 16px; }",
  "details details > summary { font-size: 13px; font-weight: 600; color: var(--muted); }",
  "details details[open] > summary { margin-bottom: 8px; }",
  ".keys { font-size: 13px; color: var(--muted); }",
  ".keys code { font-family: inherit; background: var(--bg); border-radius: 4px; padding: 1px 5px; color: var(--ink); white-space: nowrap; }",
  "",
  "@media (prefers-reduced-motion: no-preference) {",
  "  button, .time { transition: background-color .12s, border-color .12s, color .12s; }",
  "}</style>",
  "</head>",
  "<body>",
  "<main class=\"wrap wide\">",
  "  <header class=\"head\">",
  "    <p class=\"eyebrow\">管理ページ</p>",
  "    <h1>日程調整</h1>",
  "    <p class=\"note\" id=\"owner\"></p>",
  "  </header>",
  "",
  "  <section class=\"notice\" id=\"first-run\" hidden>",
  "    <h2>準備ができました</h2>",
  "    <p>下のボタンで管理ページを開き、開いたページをブックマーク(お気に入り)に入れてください。次からは、そのブックマークから開きます。</p>",
  "    <a class=\"button primary\" id=\"open-admin\">管理ページを開く</a>",
  "    <p class=\"note\">管理ページのURLを知っている人は誰でも管理できます。ほかの人には教えないでください。ボタンで開けないときは、下のURLをコピーして開いてください。</p>",
  "    <div class=\"copyrow\"><input id=\"admin-url\" readonly aria-label=\"管理ページのURL\"><button type=\"button\" id=\"copy-admin\">コピー</button></div>",
  "  </section>",
  "",
  "  <div class=\"wrap-in\" id=\"app\" hidden>",
  "  <section class=\"notice warn\" id=\"base-warn\" hidden>",
  "    <h2>共有用のURLを確かめてください</h2>",
  "    <p>相手に送るURLが正しく取れていないかもしれません。デプロイのときに表示された「ウェブアプリのURL」(最後が /exec のもの)を、下の「設定」の「共有URL」に貼り付けて保存してください。</p>",
  "  </section>",
  "",
  "  <section class=\"notice warn\" id=\"fatal\" hidden><p id=\"fatal-text\"></p></section>",
  "",
  "  <section class=\"card\" id=\"form\">",
  "    <h2>新しく作る</h2>",
  "    <label class=\"field\"><span>件名</span>",
  "      <input id=\"f-title\" maxlength=\"80\" value=\"お打ち合わせ\">",
  "      <small>相手の画面と、カレンダーに入る予定の名前に出ます。</small></label>",
  "    <div class=\"two\">",
  "      <label class=\"field\"><span>所要時間</span>",
  "        <select id=\"f-duration\">",
  "          <option value=\"15\">15分</option><option value=\"30\">30分</option><option value=\"45\">45分</option>",
  "          <option value=\"60\" selected>1時間</option><option value=\"90\">1時間30分</option><option value=\"120\">2時間</option>",
  "        </select></label>",
  "      <label class=\"field\"><span>場所・方法 <i>(なくてもよい)</i></span>",
  "        <input id=\"f-place\" maxlength=\"120\" placeholder=\"例: オンライン(URLは別途お送りします)\"></label>",
  "    </div>",
  "    <fieldset class=\"field\">",
  "      <legend>空いている日時</legend>",
  "      <div id=\"ranges\"></div>",
  "      <button type=\"button\" class=\"ghost\" id=\"add-range\">+ 日時を足す</button>",
  "      <small>入れた時間帯の中から、相手が30分きざみで開始時刻を選びます。Googleカレンダーに予定がある時間は、自動で候補から外れます。</small>",
  "    </fieldset>",
  "    <fieldset class=\"field\">",
  "      <legend>このURLを使う人</legend>",
  "      <label class=\"radio\"><input type=\"radio\" name=\"mode\" value=\"single\" id=\"mode-single\" checked>1人だけ(日時が決まったら締め切る)</label>",
  "      <label class=\"radio\"><input type=\"radio\" name=\"mode\" value=\"multi\" id=\"mode-multi\">何人でも(1つの時間に1人ずつ予約できる)</label>",
  "    </fieldset>",
  "    <p class=\"error\" id=\"form-error\" role=\"alert\" hidden></p>",
  "    <button type=\"button\" class=\"primary\" id=\"create\">作成して、文面を出す</button>",
  "  </section>",
  "",
  "  <section class=\"card result\" id=\"result\" hidden>",
  "    <div>",
  "      <h2>相手に送る文面</h2>",
  "      <p class=\"note\">コピーして、メールやLINEに貼り付けます。ここで書き直してからコピーしてもかまいません。</p>",
  "    </div>",
  "    <textarea id=\"message\" rows=\"15\" aria-label=\"相手に送る文面\"></textarea>",
  "    <div class=\"actions\"><button type=\"button\" class=\"primary\" id=\"copy-message\">文面をコピー</button></div>",
  "    <label class=\"field\"><span>URLだけ使うとき</span>",
  "      <div class=\"copyrow\"><input id=\"share-url\" readonly><button type=\"button\" id=\"copy-url\">コピー</button></div></label>",
  "    <p><a id=\"open-guest\" target=\"_blank\" rel=\"noopener\">相手に見える画面を確かめる</a></p>",
  "  </section>",
  "",
  "  <section class=\"head\">",
  "    <h2>作成済みの日程調整</h2>",
  "    <div id=\"polls\"><p class=\"note\">読み込んでいます…</p></div>",
  "  </section>",
  "",
  "  <details class=\"card\" id=\"settings\">",
  "    <summary>設定(名前・カレンダー・文面)</summary>",
  "    <div class=\"stack\">",
  "    <label class=\"field\"><span>あなたの名前 <i>(会社名を入れてもよい)</i></span>",
  "      <input id=\"s-name\" maxlength=\"60\" placeholder=\"例: 株式会社サンプル 山田\">",
  "      <small>文面の最後と、相手の画面のいちばん上に出ます。</small></label>",
  "    <label class=\"field\"><span>予定を入れるカレンダー</span>",
  "      <select id=\"s-target\"></select></label>",
  "    <fieldset class=\"field\">",
  "      <legend>空き時間の確認に使うカレンダー</legend>",
  "      <div id=\"s-watch\"></div>",
  "      <small>チェックを入れたカレンダーに予定がある時間は、相手の候補から外れます。予定を入れるカレンダーは、必ず確認します。</small>",
  "    </fieldset>",
  "    <label class=\"field\"><span>文面のひな形</span>",
  "      <textarea id=\"s-template\" rows=\"14\"></textarea>",
  "      <small class=\"keys\">次の印は、作成のたびに中身へ置き換わります: <code>{件名}</code> <code>{所要時間}</code> <code>{場所}</code> <code>{候補日時}</code> <code>{URL}</code> <code>{名前}</code>。中身が空の印がある行は、行ごと消えます。</small></label>",
  "    <details>",
  "      <summary>相手に送るURLがうまく出ないとき</summary>",
  "      <label class=\"field\"><span>共有URL <i>(ふつうは空のまま)</i></span>",
  "        <input id=\"s-base\" inputmode=\"url\" placeholder=\"https://script.google.com/macros/s/…/exec\">",
  "        <small>デプロイのときに表示された「ウェブアプリのURL」を貼り付けます。</small></label>",
  "    </details>",
  "    <div class=\"actions\">",
  "      <button type=\"button\" class=\"primary\" id=\"s-save\">設定を保存</button>",
  "      <button type=\"button\" id=\"s-reset\">文面をはじめの形に戻す</button>",
  "    </div>",
  "    <p class=\"note\" id=\"s-status\" role=\"status\"></p>",
  "    </div>",
  "  </details>",
  "  </div>",
  "</main>",
  "<script>var BOOT = /*BOOT*/null;</script>",
  "<script>// 2つの画面(管理ページ・相手用ページ)で共通に使う部品。",
  "var $ = function (id) { return document.getElementById(id); };",
  "",
  "/** Google 側の関数を呼ぶ。結果は Promise で受け取る。 */",
  "function call(name, a, b, c) {",
  "  var count = arguments.length - 1;",
  "  return new Promise(function (resolve, reject) {",
  "    var run = google.script.run.withSuccessHandler(resolve).withFailureHandler(reject);",
  "    if (count <= 0) run[name]();",
  "    else if (count === 1) run[name](a);",
  "    else if (count === 2) run[name](a, b);",
  "    else run[name](a, b, c);",
  "  });",
  "}",
  "",
  "/** 要素を作る。文字は必ず textContent で入れる(相手が入力した文字がプログラムとして動かないように)。 */",
  "function el(tag, props, kids) {",
  "  var node = document.createElement(tag);",
  "  Object.keys(props || {}).forEach(function (k) {",
  "    if (k === 'text') node.textContent = props[k];",
  "    else if (k === 'class') node.className = props[k];",
  "    else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), props[k]);",
  "    else node.setAttribute(k, props[k]);",
  "  });",
  "  (kids || []).forEach(function (kid) { if (kid) node.appendChild(kid); });",
  "  return node;",
  "}",
  "",
  "/** 文字をコピーして、押したボタンに「コピーしました」と少しのあいだ出す。 */",
  "function copyText(text, button) {",
  "  var label = button.dataset.label || (button.dataset.label = button.textContent);",
  "  var done = function (ok) {",
  "    button.textContent = ok ? 'コピーしました' : 'コピーできませんでした';",
  "    clearTimeout(button._timer);",
  "    button._timer = setTimeout(function () { button.textContent = label; }, 1800);",
  "  };",
  "  // まず昔ながらの方法(Google の画面の中では、新しい方法が止められていることがあるため)",
  "  var box = el('textarea', { readonly: '', 'aria-hidden': 'true', style: 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0' });",
  "  box.value = text;",
  "  document.body.appendChild(box);",
  "  box.select();",
  "  box.setSelectionRange(0, text.length);",
  "  var ok = false;",
  "  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }",
  "  document.body.removeChild(box);",
  "  if (ok) { done(true); return; }",
  "  if (navigator.clipboard && navigator.clipboard.writeText) {",
  "    navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });",
  "  } else done(false);",
  "}</script>",
  "<script>",
  "(function () {",
  "  var KEY = BOOT.key;",
  "  var today = '';",
  "  var defaultTemplate = '';",
  "  var polls = [];",
  "  var dayCache = {}; // 日付 → その日の予定の文",
  "  var calendars = []; // {id, name, owned}",
  "  var saved = { target: '', watch: [] }; // 保存されているカレンダーの設定(変えたときだけ送るために覚えておく)",
  "  var STATUS = { open: '受付中', booked: '確定', expired: '終了' };",
  "",
  "  function admin(action, payload) {",
  "    return call('apiAdmin', KEY, action, payload || {}).then(function (r) {",
  "      if (r && r.reason === 'forbidden') {",
  "        $('fatal-text').textContent = 'このURLでは管理ページを使えません。控えておいた管理ページのURLで開き直してください。';",
  "        $('fatal').hidden = false;",
  "        $('form').hidden = true;",
  "      }",
  "      return r || { ok: false, error: 'うまくいきませんでした。' };",
  "    });",
  "  }",
  "  function offline() { return { ok: false, error: '通信に失敗しました。電波のよいところで、もう一度お試しください。' }; }",
  "  function formError(text) { $('form-error').textContent = text || ''; $('form-error').hidden = !text; }",
  "",
  "  // ---------- 空いている日時の行 ----------",
  "  function pad(n) { return n < 10 ? '0' + n : String(n); }",
  "  function addDays(date, n) {",
  "    var m = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(date);",
  "    if (!m) return today;",
  "    var d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n));",
  "    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());",
  "  }",
  "  function timeSelect(cls, value, label) {",
  "    var select = el('select', { class: cls, 'aria-label': label });",
  "    for (var h = 6; h <= 23; h++) {",
  "      ['00', '30'].forEach(function (mi) {",
  "        var v = pad(h) + ':' + mi;",
  "        var opt = el('option', { value: v, text: h + ':' + mi });",
  "        if (v === value) opt.selected = true;",
  "        select.appendChild(opt);",
  "      });",
  "    }",
  "    return select;",
  "  }",
  "  function showDayEvents(row) {",
  "    var date = row.querySelector('.r-date').value;",
  "    var box = row.querySelector('.r-events');",
  "    if (!date) { box.textContent = '日付を選ぶと、その日のカレンダーの予定がここに出ます。'; return; }",
  "    if (dayCache[date] !== undefined) { box.textContent = dayCache[date]; return; }",
  "    box.textContent = 'カレンダーを確かめています…';",
  "    admin('dayEvents', { date: date }).then(function (r) {",
  "      if (!r.ok) { box.textContent = 'カレンダーの予定を読み込めませんでした。'; return; }",
  "      dayCache[date] = r.events.length",
  "        ? 'この日の予定: ' + r.events.map(function (e) { return e.time + ' ' + e.title; }).join(' / ')",
  "        : 'この日は、カレンダーに予定がありません。';",
  "      if (row.querySelector('.r-date').value === date) box.textContent = dayCache[date];",
  "    }, function () { box.textContent = 'カレンダーの予定を読み込めませんでした。'; });",
  "  }",
  "  function addRow() {",
  "    var rows = $('ranges').querySelectorAll('.range-row');",
  "    var last = rows[rows.length - 1];",
  "    var date = last ? addDays(last.querySelector('.r-date').value || today, 1) : addDays(today, 1);",
  "    var from = last ? last.querySelector('.r-from').value : '10:00';",
  "    var to = last ? last.querySelector('.r-to').value : '18:00';",
  "    var row = el('div', { class: 'range-row' }, [",
  "      el('input', { type: 'date', class: 'r-date', value: date, min: today, 'aria-label': '日付' }),",
  "      timeSelect('r-from', from, '始まりの時刻'),",
  "      el('span', { class: 'tilde', text: '〜' }),",
  "      timeSelect('r-to', to, '終わりの時刻'),",
  "      el('button', { type: 'button', class: 'r-del', 'aria-label': 'この行を消す', text: '×', onclick: function () {",
  "        if ($('ranges').querySelectorAll('.range-row').length > 1) row.remove();",
  "      } }),",
  "      el('p', { class: 'r-events' }),",
  "    ]);",
  "    row.querySelector('.r-date').addEventListener('change', function () { showDayEvents(row); });",
  "    $('ranges').appendChild(row);",
  "    showDayEvents(row);",
  "  }",
  "",
  "  // ---------- 文面の表示 ----------",
  "  function showResult(poll, message) {",
  "    $('message').value = message;",
  "    $('share-url').value = poll.url;",
  "    $('open-guest').setAttribute('href', poll.url);",
  "    $('result').hidden = false;",
  "    // 文面がすべて見えるように、入力欄の高さを中身に合わせる",
  "    $('message').style.height = 'auto';",
  "    $('message').style.height = ($('message').scrollHeight + 4) + 'px';",
  "    $('result').scrollIntoView({ block: 'start' });",
  "  }",
  "",
  "  // ---------- 作成済みの一覧 ----------",
  "  function renderPolls() {",
  "    var box = $('polls');",
  "    box.textContent = '';",
  "    if (!polls.length) { box.appendChild(el('p', { class: 'note', text: 'まだありません。上の「新しく作る」から始めます。' })); return; }",
  "    polls.forEach(function (poll) {",
  "      var sub = [poll.duration, poll.place, poll.mode === 'multi' ? '何人でも' : '1人だけ'].filter(Boolean).join(' ・ ');",
  "      var card = el('article', { class: 'card poll' }, [",
  "        el('div', { class: 'poll-head' }, [",
  "          el('h3', { class: 'poll-title', text: poll.title }),",
  "          el('span', { class: 'pill ' + poll.status, text: STATUS[poll.status] || poll.status }),",
  "        ]),",
  "        el('p', { class: 'poll-sub', text: sub }),",
  "        el('ul', { class: 'poll-lines' }, poll.lines.map(function (line) { return el('li', { text: line }); })),",
  "      ]);",
  "      poll.bookings.forEach(function (b) {",
  "        var who = (b.company ? b.company + ' ' : '') + b.name + ' 様';",
  "        var rest = [who, b.email, b.memo].filter(Boolean).join('\\n');",
  "        card.appendChild(el('div', { class: 'booking' }, [el('strong', { text: '確定 ' + b.when }), document.createTextNode(rest)]));",
  "      });",
  "      var del = el('button', { type: 'button', class: 'poll-delete danger', text: '削除' });",
  "      del.addEventListener('click', function () {",
  "        if (!del.classList.contains('armed')) {",
  "          del.classList.add('armed');",
  "          del.textContent = 'もう一度押すと削除';",
  "          setTimeout(function () { del.classList.remove('armed'); del.textContent = '削除'; }, 4000);",
  "          return;",
  "        }",
  "        del.disabled = true;",
  "        admin('delete', { id: poll.id }).catch(offline).then(function (r) {",
  "          if (!r.ok) { del.disabled = false; del.classList.remove('armed'); del.textContent = '削除できませんでした'; return; }",
  "          polls = polls.filter(function (p) { return p.id !== poll.id; });",
  "          renderPolls();",
  "        });",
  "      });",
  "      var msg = el('button', { type: 'button', class: 'poll-message', text: '文面を出す' });",
  "      msg.addEventListener('click', function () {",
  "        msg.disabled = true;",
  "        admin('message', { id: poll.id }).catch(offline).then(function (r) {",
  "          msg.disabled = false;",
  "          if (r.ok) showResult(poll, r.message);",
  "          else msg.textContent = '出せませんでした';",
  "        });",
  "      });",
  "      var copy = el('button', { type: 'button', class: 'poll-copy', text: 'URLをコピー' });",
  "      copy.addEventListener('click', function () { copyText(poll.url, copy); });",
  "      card.appendChild(el('div', { class: 'actions' }, [msg, copy, del]));",
  "      box.appendChild(card);",
  "    });",
  "  }",
  "",
  "  // ---------- 作成 ----------",
  "  $('add-range').addEventListener('click', addRow);",
  "  $('create').addEventListener('click', function () {",
  "    var ranges = [];",
  "    var missing = false;",
  "    Array.prototype.forEach.call($('ranges').querySelectorAll('.range-row'), function (row) {",
  "      var d = row.querySelector('.r-date').value;",
  "      if (!d) missing = true;",
  "      ranges.push({ d: d, f: row.querySelector('.r-from').value, t: row.querySelector('.r-to').value });",
  "    });",
  "    if (missing) { formError('日付が入っていない行があります。日付を選ぶか、その行を消してください。'); return; }",
  "    var button = $('create');",
  "    button.disabled = true; button.textContent = '作成しています…'; formError('');",
  "    admin('create', {",
  "      title: $('f-title').value, duration: Number($('f-duration').value), place: $('f-place').value,",
  "      mode: $('mode-multi').checked ? 'multi' : 'single', ranges: ranges,",
  "    }).catch(offline).then(function (r) {",
  "      button.disabled = false; button.textContent = '作成して、文面を出す';",
  "      if (!r.ok) { formError(r.error || 'うまくいきませんでした。'); return; }",
  "      polls.unshift(r.poll);",
  "      renderPolls();",
  "      showResult(r.poll, r.message);",
  "    });",
  "  });",
  "  $('copy-message').addEventListener('click', function () { copyText($('message').value, $('copy-message')); });",
  "  $('copy-url').addEventListener('click', function () { copyText($('share-url').value, $('copy-url')); });",
  "  $('copy-admin').addEventListener('click', function () { copyText($('admin-url').value, $('copy-admin')); });",
  "",
  "  // ---------- 設定 ----------",
  "  function watchBoxes() { return Array.prototype.slice.call($('s-watch').querySelectorAll('input')); }",
  "  function checkedWatch() { return watchBoxes().filter(function (b) { return b.checked; }).map(function (b) { return b.value; }); }",
  "  /** 予定を入れるカレンダーは、必ず確認の対象にする(チェックを外せないようにする)。 */",
  "  function lockTarget() {",
  "    watchBoxes().forEach(function (b) {",
  "      var isTarget = b.value === $('s-target').value;",
  "      if (isTarget) b.checked = true;",
  "      else if (b.disabled) b.checked = saved.watch.indexOf(b.value) >= 0; // 入れる先から外れたら、保存されている状態に戻す",
  "      b.disabled = isTarget;",
  "    });",
  "  }",
  "  function fillSettings(s) {",
  "    $('s-name').value = s.displayName;",
  "    $('s-template').value = s.template || defaultTemplate;",
  "    $('s-base').value = s.baseUrl;",
  "    saved = { target: s.target, watch: s.watch.slice() };",
  "    $('s-target').textContent = '';",
  "    $('s-watch').textContent = '';",
  "    calendars.forEach(function (c) {",
  "      if (c.owned) {",
  "        var opt = el('option', { value: c.id, text: c.name });",
  "        if (c.id === s.target) opt.selected = true;",
  "        $('s-target').appendChild(opt);",
  "      }",
  "      var box = el('input', { type: 'checkbox', value: c.id });",
  "      box.checked = s.watch.indexOf(c.id) >= 0;",
  "      $('s-watch').appendChild(el('label', { class: 'radio' }, [box, document.createTextNode(c.name)]));",
  "    });",
  "    lockTarget();",
  "    var target = calendars.filter(function (c) { return c.id === s.target; })[0];",
  "    $('owner').textContent = target ? '予定は「' + target.name + '」のGoogleカレンダーに入ります。' : '';",
  "  }",
  "  function sameSet(a, b) { return a.length === b.length && a.every(function (x) { return b.indexOf(x) >= 0; }); }",
  "  $('s-target').addEventListener('change', lockTarget);",
  "  function checkBase(base, s) { $('base-warn').hidden = !!s.baseUrl || /\\/exec$/.test(base); }",
  "  $('s-reset').addEventListener('click', function () { $('s-template').value = defaultTemplate; $('s-status').textContent = 'はじめの文面に戻しました。「設定を保存」を押すと反映されます。'; });",
  "  $('s-save').addEventListener('click', function () {",
  "    var template = $('s-template').value.replace(/\\r\\n?/g, '\\n').trim();",
  "    $('s-save').disabled = true; $('s-status').textContent = '保存しています…';",
  "    var payload = { displayName: $('s-name').value, template: template === defaultTemplate ? '' : template, baseUrl: $('s-base').value };",
  "    // カレンダーは、変えたときだけ送る(変えていなければ「自分のカレンダーすべて」のまま。あとで作ったカレンダーも対象になる)",
  "    var watchNow = checkedWatch();",
  "    var savedWatch = saved.watch.indexOf(saved.target) >= 0 ? saved.watch : saved.watch.concat([saved.target]);",
  "    if ($('s-target').value && $('s-target').value !== saved.target) payload.target = $('s-target').value;",
  "    if (!sameSet(watchNow, savedWatch) || payload.target) payload.watch = watchNow;",
  "    admin('saveSettings', payload)",
  "      .catch(offline).then(function (r) {",
  "        $('s-save').disabled = false;",
  "        if (!r.ok) { $('s-status').textContent = r.error || '保存できませんでした。'; return; }",
  "        fillSettings(r.settings);",
  "        checkBase(r.base, r.settings);",
  "        $('s-status').textContent = '保存しました。';",
  "        dayCache = {}; // 確認するカレンダーが変わったかもしれないので、その日の予定を読み直す",
  "        Array.prototype.forEach.call($('ranges').querySelectorAll('.range-row'), showDayEvents);",
  "        admin('init').then(function (again) { if (again.ok) { polls = again.polls; renderPolls(); } }, function () {});",
  "      });",
  "  });",
  "",
  "  // ---------- はじめに読み込む ----------",
  "  if (BOOT.firstRun) {",
  "    // 初回は、鍵つきのURLへ移ってもらうだけ(このページのまま使うと、開き直したときに入れなくなるため)",
  "    var adminUrl = BOOT.base + '?admin=' + KEY;",
  "    $('admin-url').value = adminUrl;",
  "    $('open-admin').setAttribute('href', adminUrl);",
  "    $('first-run').hidden = false;",
  "    return;",
  "  }",
  "  $('app').hidden = false;",
  "  admin('init').then(function (r) {",
  "    if (!r.ok) { if ($('fatal').hidden) $('polls').textContent = '読み込めませんでした。ページを開き直してください。'; return; }",
  "    today = r.today;",
  "    defaultTemplate = r.defaultTemplate;",
  "    polls = r.polls;",
  "    calendars = r.calendars;",
  "    fillSettings(r.settings);",
  "    checkBase(r.base, r.settings);",
  "    renderPolls();",
  "    addRow();",
  "  }, function () { $('polls').textContent = '読み込めませんでした。ページを開き直してください。'; });",
  "})();",
  "</script>",
  "</body>",
  "</html>",
].join('\n');
var GUEST_HTML_ = [
  "<!doctype html>",
  "<html lang=\"ja\">",
  "<head>",
  "<meta charset=\"utf-8\">",
  "<base target=\"_top\">",
  "<style>:root {",
  "  /* 縦1列。明るい灰緑の地に白い紙、深い青緑を1色だけ効かせる。仕事相手に見せる落ち着いた見た目。 */",
  "  --bg: #eef2f1;",
  "  --bg-soft: #f6f8f7;",
  "  --surface: #ffffff;",
  "  --ink: #17282a;",
  "  --muted: #586769;",
  "  --line: #d3dcda;",
  "  --accent: #0a6b62;",
  "  --accent-ink: #ffffff;",
  "  --accent-soft: #e0f0ed;",
  "  --warn-bg: #fff3d6;",
  "  --warn-ink: #6f4400;",
  "  --danger: #b3261e;",
  "  --radius: 12px;",
  "  --font: \"Hiragino Sans\", \"Hiragino Kaku Gothic ProN\", \"Yu Gothic UI\", \"Yu Gothic Medium\", \"Noto Sans JP\", Meiryo, system-ui, sans-serif;",
  "  color-scheme: light;",
  "}",
  "*, *::before, *::after { box-sizing: border-box; }",
  "[hidden] { display: none !important; }",
  "html { -webkit-text-size-adjust: 100%; }",
  "body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.7 var(--font); }",
  ".wrap { max-width: 560px; margin: 0 auto; padding: 28px 16px 64px; display: flex; flex-direction: column; gap: 20px; }",
  ".wrap.wide { max-width: 720px; }",
  ".wrap-in { display: flex; flex-direction: column; gap: 20px; }",
  "",
  "h1 { font-size: 22px; line-height: 1.45; margin: 0; text-wrap: balance; overflow-wrap: anywhere; }",
  "h2 { font-size: 16px; line-height: 1.5; margin: 0; }",
  "h3 { font-size: 15px; line-height: 1.5; margin: 0; overflow-wrap: anywhere; }",
  "p { margin: 0; }",
  ".eyebrow { font-size: 13px; font-weight: 700; color: var(--accent); letter-spacing: .04em; overflow-wrap: anywhere; }",
  ".note, small { font-size: 13px; line-height: 1.6; color: var(--muted); }",
  ".head { display: flex; flex-direction: column; gap: 6px; }",
  ".meta { display: flex; flex-wrap: wrap; gap: 4px 20px; margin: 4px 0 0; font-size: 14px; }",
  ".meta div { display: flex; gap: 8px; min-width: 0; }",
  ".meta dt { color: var(--muted); flex: none; }",
  ".meta dd { margin: 0; overflow-wrap: anywhere; }",
  "",
  ".card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius); padding: 20px 16px; display: flex; flex-direction: column; gap: 16px; min-width: 0; }",
  ".card.result { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }",
  ".notice { background: var(--accent-soft); border-radius: var(--radius); padding: 16px; display: flex; flex-direction: column; gap: 10px; }",
  ".notice.warn { background: var(--warn-bg); color: var(--warn-ink); }",
  "",
  ".field { display: flex; flex-direction: column; gap: 6px; border: 0; padding: 0; margin: 0; min-width: 0; }",
  ".field > span, legend { font-size: 13px; font-weight: 700; padding: 0; }",
  "legend { margin-bottom: 6px; }",
  ".field i { font-style: normal; font-weight: 400; color: var(--muted); }",
  ".req { font-style: normal; font-size: 11px; font-weight: 700; color: var(--accent-ink); background: var(--accent); border-radius: 4px; padding: 1px 6px; margin-left: 6px; vertical-align: 1px; }",
  ".two { display: grid; grid-template-columns: 1fr; gap: 16px; }",
  "@media (min-width: 600px) { .two { grid-template-columns: 180px 1fr; } }",
  "",
  "input, select, textarea, button { font: inherit; color: inherit; }",
  "input, select, textarea { width: 100%; min-width: 0; min-height: 46px; padding: 9px 12px; font-size: 16px; border: 1px solid var(--line); border-radius: 8px; background: #fff; }",
  "input[readonly] { background: var(--bg-soft); color: var(--muted); }",
  "textarea { line-height: 1.7; resize: vertical; }",
  "input[type=\"radio\"], input[type=\"checkbox\"] { width: 20px; min-height: 20px; height: 20px; margin: 0; padding: 0; flex: none; accent-color: var(--accent); }",
  ".radio { display: flex; align-items: center; gap: 10px; min-height: 40px; overflow-wrap: anywhere; }",
  "",
  "button, a.button { cursor: pointer; min-height: 46px; padding: 8px 16px; border: 1px solid var(--line); border-radius: 8px; background: #fff; font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; justify-content: center; text-align: center; }",
  "button.primary, a.button.primary { min-height: 52px; background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 700; }",
  "button.ghost { border-style: dashed; color: var(--accent); background: transparent; }",
  "button.danger { color: var(--danger); }",
  "button.danger.armed { background: var(--danger); border-color: var(--danger); color: #fff; }",
  "button:disabled { opacity: .5; cursor: not-allowed; }",
  "a { color: var(--accent); }",
  ":focus-visible { outline: 3px solid #5fb3aa; outline-offset: 2px; }",
  ".actions { display: flex; flex-wrap: wrap; gap: 8px; }",
  ".actions .primary { flex: 1 1 200px; }",
  ".copyrow { display: flex; gap: 8px; }",
  ".copyrow input { flex: 1; }",
  ".copyrow button { flex: none; }",
  ".error { background: #fdecea; color: var(--danger); border-radius: 8px; padding: 10px 12px; font-weight: 600; }",
  "",
  "/* 相手の画面: 日ごとの時刻ボタン */",
  "#days { display: flex; flex-direction: column; gap: 18px; }",
  ".day { display: flex; flex-direction: column; gap: 8px; }",
  ".times { display: grid; grid-template-columns: repeat(auto-fill, minmax(84px, 1fr)); gap: 8px; }",
  ".time { min-height: 48px; padding: 4px; font-variant-numeric: tabular-nums; }",
  ".time[aria-pressed=\"true\"] { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); }",
  ".done { align-items: center; text-align: center; padding: 32px 16px; }",
  ".done-mark { width: 56px; height: 56px; border-radius: 50%; background: var(--accent); color: var(--accent-ink); display: grid; place-items: center; }",
  ".done-when { font-size: 20px; font-weight: 700; font-variant-numeric: tabular-nums; }",
  "",
  "/* 管理ページ: 空いている日時の行 */",
  "#ranges { display: flex; flex-direction: column; gap: 10px; margin-bottom: 10px; }",
  ".range-row { display: grid; grid-template-columns: 1fr auto 1fr 46px; grid-template-areas: \"date date date del\" \"from tilde to to\" \"ev ev ev ev\"; gap: 8px; align-items: center; padding: 12px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg-soft); }",
  ".range-row .r-date { grid-area: date; }",
  ".range-row .r-from { grid-area: from; }",
  ".range-row .r-to { grid-area: to; }",
  ".range-row .tilde { grid-area: tilde; }",
  ".range-row .r-del { grid-area: del; padding: 0; color: var(--muted); }",
  ".range-row .r-events { grid-area: ev; font-size: 13px; line-height: 1.6; color: var(--muted); overflow-wrap: anywhere; }",
  "@media (min-width: 600px) {",
  "  .range-row { grid-template-columns: 1.4fr 1fr auto 1fr 46px; grid-template-areas: \"date from tilde to del\" \"ev ev ev ev ev\"; }",
  "}",
  "",
  "/* 管理ページ: 作成済みの一覧 */",
  "#polls { display: flex; flex-direction: column; gap: 12px; }",
  ".poll { gap: 10px; }",
  ".poll-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }",
  ".pill { flex: none; font-size: 12px; font-weight: 700; border-radius: 999px; padding: 2px 10px; background: var(--accent-soft); color: var(--accent); }",
  ".pill.booked { background: var(--accent); color: var(--accent-ink); }",
  ".pill.expired { background: var(--bg); color: var(--muted); }",
  ".poll-sub { font-size: 13px; color: var(--muted); overflow-wrap: anywhere; }",
  ".poll-lines { margin: 0; padding: 0; list-style: none; font-size: 14px; font-variant-numeric: tabular-nums; }",
  ".booking { border-left: 3px solid var(--accent); padding: 2px 0 2px 12px; font-size: 14px; overflow-wrap: anywhere; white-space: pre-wrap; }",
  ".booking strong { display: block; font-variant-numeric: tabular-nums; }",
  ".poll .actions button { min-height: 40px; padding: 6px 12px; font-size: 14px; }",
  "",
  "details > summary { cursor: pointer; font-weight: 700; }",
  "details[open] > summary { margin-bottom: 14px; }",
  ".stack { display: flex; flex-direction: column; gap: 16px; }",
  "details details > summary { font-size: 13px; font-weight: 600; color: var(--muted); }",
  "details details[open] > summary { margin-bottom: 8px; }",
  ".keys { font-size: 13px; color: var(--muted); }",
  ".keys code { font-family: inherit; background: var(--bg); border-radius: 4px; padding: 1px 5px; color: var(--ink); white-space: nowrap; }",
  "",
  "@media (prefers-reduced-motion: no-preference) {",
  "  button, .time { transition: background-color .12s, border-color .12s, color .12s; }",
  "}</style>",
  "</head>",
  "<body>",
  "<main class=\"wrap\">",
  "  <header class=\"head\">",
  "    <p class=\"eyebrow\" id=\"g-host\">日程調整</p>",
  "    <h1 id=\"g-title\">読み込んでいます…</h1>",
  "    <dl class=\"meta\" id=\"g-meta\" hidden>",
  "      <div><dt>所要時間</dt><dd id=\"g-duration\"></dd></div>",
  "      <div id=\"g-place-row\"><dt>場所</dt><dd id=\"g-place\"></dd></div>",
  "    </dl>",
  "  </header>",
  "",
  "  <section class=\"card\" id=\"pick\" hidden>",
  "    <div>",
  "      <h2>ご都合のよい日時を1つお選びください</h2>",
  "      <p class=\"note\">時刻は日本時間です。</p>",
  "    </div>",
  "    <div id=\"days\"></div>",
  "",
  "    <h2>お名前など</h2>",
  "    <label class=\"field\"><span>お名前<em class=\"req\">必須</em></span>",
  "      <input id=\"g-name\" autocomplete=\"name\" maxlength=\"60\"></label>",
  "    <label class=\"field\"><span>会社名 <i>(なくてもかまいません)</i></span>",
  "      <input id=\"g-company\" autocomplete=\"organization\" maxlength=\"80\"></label>",
  "    <label class=\"field\"><span>メールアドレス <i>(なくてもかまいません)</i></span>",
  "      <input id=\"g-email\" type=\"email\" inputmode=\"email\" autocomplete=\"email\" maxlength=\"120\">",
  "      <small>入力すると、確定した日時がカレンダーの招待メールで届きます。</small></label>",
  "    <label class=\"field\"><span>メッセージ <i>(なくてもかまいません)</i></span>",
  "      <textarea id=\"g-memo\" rows=\"3\" maxlength=\"500\"></textarea></label>",
  "",
  "    <p class=\"error\" id=\"g-error\" role=\"alert\" hidden></p>",
  "    <button class=\"primary\" id=\"g-submit\" disabled>日時を選んでください</button>",
  "  </section>",
  "",
  "  <section class=\"card done\" id=\"done\" hidden>",
  "    <div class=\"done-mark\" aria-hidden=\"true\">",
  "      <svg width=\"28\" height=\"28\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"3\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M5 12.5l4.5 4.5L19 7.5\"></path></svg>",
  "    </div>",
  "    <h2>日程が確定しました</h2>",
  "    <p class=\"done-when\" id=\"done-when\"></p>",
  "    <p id=\"done-place\"></p>",
  "    <a class=\"button\" id=\"done-gcal\" target=\"_blank\" rel=\"noopener\">自分のGoogleカレンダーに追加する</a>",
  "    <p class=\"note\">このページは閉じて大丈夫です。</p>",
  "  </section>",
  "",
  "  <section class=\"card\" id=\"closed\" hidden>",
  "    <p id=\"closed-text\"></p>",
  "  </section>",
  "</main>",
  "<script>var BOOT = /*BOOT*/null;</script>",
  "<script>// 2つの画面(管理ページ・相手用ページ)で共通に使う部品。",
  "var $ = function (id) { return document.getElementById(id); };",
  "",
  "/** Google 側の関数を呼ぶ。結果は Promise で受け取る。 */",
  "function call(name, a, b, c) {",
  "  var count = arguments.length - 1;",
  "  return new Promise(function (resolve, reject) {",
  "    var run = google.script.run.withSuccessHandler(resolve).withFailureHandler(reject);",
  "    if (count <= 0) run[name]();",
  "    else if (count === 1) run[name](a);",
  "    else if (count === 2) run[name](a, b);",
  "    else run[name](a, b, c);",
  "  });",
  "}",
  "",
  "/** 要素を作る。文字は必ず textContent で入れる(相手が入力した文字がプログラムとして動かないように)。 */",
  "function el(tag, props, kids) {",
  "  var node = document.createElement(tag);",
  "  Object.keys(props || {}).forEach(function (k) {",
  "    if (k === 'text') node.textContent = props[k];",
  "    else if (k === 'class') node.className = props[k];",
  "    else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), props[k]);",
  "    else node.setAttribute(k, props[k]);",
  "  });",
  "  (kids || []).forEach(function (kid) { if (kid) node.appendChild(kid); });",
  "  return node;",
  "}",
  "",
  "/** 文字をコピーして、押したボタンに「コピーしました」と少しのあいだ出す。 */",
  "function copyText(text, button) {",
  "  var label = button.dataset.label || (button.dataset.label = button.textContent);",
  "  var done = function (ok) {",
  "    button.textContent = ok ? 'コピーしました' : 'コピーできませんでした';",
  "    clearTimeout(button._timer);",
  "    button._timer = setTimeout(function () { button.textContent = label; }, 1800);",
  "  };",
  "  // まず昔ながらの方法(Google の画面の中では、新しい方法が止められていることがあるため)",
  "  var box = el('textarea', { readonly: '', 'aria-hidden': 'true', style: 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0' });",
  "  box.value = text;",
  "  document.body.appendChild(box);",
  "  box.select();",
  "  box.setSelectionRange(0, text.length);",
  "  var ok = false;",
  "  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }",
  "  document.body.removeChild(box);",
  "  if (ok) { done(true); return; }",
  "  if (navigator.clipboard && navigator.clipboard.writeText) {",
  "    navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });",
  "  } else done(false);",
  "}</script>",
  "<script>",
  "(function () {",
  "  var selected = null; // {v:'2026-12-24T10:00', label:'12月24日(木) 10:00'}",
  "  var sending = false;",
  "  var REASONS = {",
  "    notfound: 'この日程調整のページは見つかりませんでした。お手数ですが、URLをもう一度お確かめください。',",
  "    booked: 'この日程調整は、すでに日時が確定しています。',",
  "    expired: 'この日程調整は、受付を終了しました。',",
  "    full: 'ご案内できる日時がなくなりました。お手数ですが、直接ご連絡ください。',",
  "  };",
  "",
  "  function show(id) {",
  "    ['pick', 'done', 'closed'].forEach(function (s) { $(s).hidden = s !== id; });",
  "  }",
  "  function head(data) {",
  "    $('g-host').textContent = data && data.host ? data.host + ' との日程調整' : '日程調整';",
  "    $('g-title').textContent = (data && data.title) || '日程調整';",
  "  }",
  "  function closed(reason, data) {",
  "    head(data);",
  "    $('g-meta').hidden = true;",
  "    $('closed-text').textContent = REASONS[reason] || '読み込みに失敗しました。ページを開き直してください。';",
  "    show('closed');",
  "  }",
  "  function error(text) {",
  "    $('g-error').textContent = text || '';",
  "    $('g-error').hidden = !text;",
  "  }",
  "  function refreshSubmit() {",
  "    $('g-submit').disabled = !selected || sending;",
  "    $('g-submit').textContent = sending ? '確定しています…' : selected ? selected.label + ' で確定する' : '日時を選んでください';",
  "  }",
  "",
  "  function renderDays(days) {",
  "    var box = $('days');",
  "    box.textContent = '';",
  "    var stillThere = false;",
  "    days.forEach(function (day) {",
  "      var times = el('div', { class: 'times' });",
  "      day.times.forEach(function (t) {",
  "        var on = !!selected && selected.v === t.v;",
  "        if (on) stillThere = true;",
  "        times.appendChild(el('button', {",
  "          type: 'button', class: 'time', 'data-v': t.v, 'aria-pressed': on ? 'true' : 'false', text: t.t,",
  "          onclick: function () {",
  "            selected = { v: t.v, label: day.label + ' ' + t.t };",
  "            Array.prototype.forEach.call(box.querySelectorAll('.time'), function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-v') === t.v ? 'true' : 'false'); });",
  "            error('');",
  "            refreshSubmit();",
  "          },",
  "        }));",
  "      });",
  "      box.appendChild(el('div', { class: 'day' }, [el('h3', { text: day.label }), times]));",
  "    });",
  "    if (!stillThere) selected = null;",
  "    refreshSubmit();",
  "  }",
  "",
  "  function load() {",
  "    return call('apiGuestLoad', BOOT.id).then(function (data) {",
  "      if (!data || !data.ok) { closed(data && data.reason, data); return; }",
  "      head(data);",
  "      $('g-duration').textContent = data.duration;",
  "      $('g-place').textContent = data.place;",
  "      $('g-place-row').hidden = !data.place;",
  "      $('g-meta').hidden = false;",
  "      renderDays(data.days);",
  "      show('pick');",
  "    });",
  "  }",
  "",
  "  $('g-submit').addEventListener('click', function () {",
  "    if (!selected || sending) return;",
  "    var name = $('g-name').value.trim();",
  "    if (!name) { error('お名前を入れてください。'); $('g-name').focus(); return; }",
  "    sending = true; error(''); refreshSubmit();",
  "    call('apiGuestBook', { id: BOOT.id, start: selected.v, name: name, company: $('g-company').value, email: $('g-email').value, memo: $('g-memo').value })",
  "      .then(function (r) {",
  "        sending = false;",
  "        if (r && r.ok) {",
  "          $('done-when').textContent = r.when;",
  "          $('done-place').textContent = r.place ? '場所: ' + r.place : '';",
  "          $('done-place').hidden = !r.place;",
  "          $('done-gcal').setAttribute('href', r.gcal);",
  "          $('g-meta').hidden = true;",
  "          show('done');",
  "          return;",
  "        }",
  "        var reason = r && r.reason;",
  "        if (reason === 'taken') {",
  "          selected = null;",
  "          error('申し訳ありません。その日時は、たった今ほかの予定が入りました。別の日時をお選びください。');",
  "          return load().catch(function () { closed('error'); });",
  "        }",
  "        if (reason === 'booked' || reason === 'expired' || reason === 'notfound') { closed(reason, { title: $('g-title').textContent }); return; }",
  "        error((r && r.error) || 'うまく登録できませんでした。もう一度お試しください。');",
  "        refreshSubmit();",
  "      })",
  "      .catch(function () {",
  "        sending = false;",
  "        error('通信に失敗しました。電波のよいところで、もう一度お試しください。');",
  "        refreshSubmit();",
  "      });",
  "  });",
  "",
  "  if (!BOOT || BOOT.page !== 'guest') closed('notfound');",
  "  else load().catch(function () { closed('error'); });",
  "})();",
  "</script>",
  "</body>",
  "</html>",
].join('\n');

// 日程調整: Google 側の処理(ページを出す・保存する・カレンダーに入れる・お知らせする)。
//
// 大事な決まり: 名前が _ で終わらないトップレベルの関数は、ページを開いた人なら誰でも呼べる。
// 外から呼んでよいのは doGet / apiGuestLoad / apiGuestBook / apiAdmin / showAdminUrl の5つだけ。
// ほかの関数は必ず名前を _ で終わらせる。
//
// 保存先(スクリプトのプロパティ):
//   ADMIN_KEY          管理ページ用の鍵
//   SETTINGS           {displayName, template, baseUrl, target, watch}  target: 予定を入れるカレンダー / watch: 空きの確認に使うカレンダー
//   P_<id>             日程調整 {id, title, duration, place, mode, ranges:[{s,e}], created}
//   B_<id>_<開始時刻>   予約 {start, name, company, email, memo, at, eventId}

var ID_RE_ = /^[0-9a-f]{16}$/;
var KEEP_DAYS_ = 60; // 終わってからこの日数を過ぎた日程調整は片づける

// ---------- ページを出す ----------
function doGet(e) {
  var p = (e && e.parameter) || {};
  var props = PropertiesService.getScriptProperties();
  var key = props.getProperty('ADMIN_KEY');
  if (!key) {
    // 初めて開いた人(=デプロイした本人)を持ち主として、管理用の鍵を作る
    key = newKey_();
    props.setProperty('ADMIN_KEY', key);
    return page_(ADMIN_HTML_, '日程調整(管理ページ)', { page: 'admin', key: key, firstRun: true, base: baseUrl_() });
  }
  if (isAdmin_(p.admin)) {
    return page_(ADMIN_HTML_, '日程調整(管理ページ)', { page: 'admin', key: key, firstRun: false, base: baseUrl_() });
  }
  if (typeof p.id === 'string' && ID_RE_.test(p.id)) {
    return page_(GUEST_HTML_, '日程調整', { page: 'guest', id: p.id });
  }
  return page_(GUEST_HTML_, '日程調整', { page: 'info' });
}

function page_(html, title, boot) {
  // <script> の中に入れるので、< を無害な書き方に変える(URLに仕込まれた文字が動かないように)
  var json = JSON.stringify(boot).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  return HtmlService.createHtmlOutput(html.replace('/*BOOT*/null', function () { return json; }))
    .setTitle(title)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/** 鍵を忘れたとき用: エディタでこの関数を実行すると、実行ログに管理ページのURLが出る。 */
function showAdminUrl() {
  var key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  // この関数は外からも呼べてしまうので、鍵は作らず、何も返さない(ログに出すだけ)
  if (!key) { Logger.log('まだ初回設定が済んでいません。ウェブアプリのURLを開いてください。'); return; }
  Logger.log('管理ページ: ' + baseUrl_() + '?admin=' + key);
}

// ---------- 相手(日時を選ぶ人)から呼ばれる ----------
function apiGuestLoad(id) {
  var poll = loadPoll_(id);
  if (!poll) return { ok: false, reason: 'notfound' };
  var now = Date.now();
  var host = settings_().displayName;
  var status = CORE_.pollStatus(poll, bookingsOf_(poll.id).length, now);
  if (status !== 'open') return { ok: false, reason: status, title: poll.title, host: host };
  var starts = openNow_(poll, now);
  if (!starts.length) return { ok: false, reason: 'full', title: poll.title, host: host };
  return { ok: true, title: poll.title, duration: CORE_.durLabel(poll.duration), place: poll.place, host: host, days: CORE_.daysOf(starts) };
}

function apiGuestBook(req) {
  req = req || {};
  var checked = CORE_.checkBooking(req);
  if (checked.error) return { ok: false, reason: 'invalid', error: checked.error };
  var b = checked.value;
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000); // 同時に押された場合に備えて、1人ずつ順番に処理する
  } catch (err) {
    return { ok: false, reason: 'error', error: 'ただいま混み合っています。少し待ってから、もう一度お試しください。' };
  }
  var poll, start, end;
  try {
    poll = loadPoll_(req.id);
    if (!poll) return { ok: false, reason: 'notfound' };
    var now = Date.now();
    var status = CORE_.pollStatus(poll, bookingsOf_(poll.id).length, now);
    if (status !== 'open') return { ok: false, reason: status };
    start = CORE_.toMs(req.start);
    if (isNaN(start) || openNow_(poll, now).indexOf(start) < 0) return { ok: false, reason: 'taken' };
    end = start + poll.duration * CORE_.MIN;

    // 先に予約の記録を残し、カレンダーに入れられなかったら取り消す(確定したのに受付が続く、を防ぐ)
    var bookingKey = 'B_' + poll.id + '_' + CORE_.toLocal(start);
    var record = { start: CORE_.toLocal(start), name: b.name, company: b.company, email: b.email, memo: b.memo, at: now, eventId: '' };
    props.setProperty(bookingKey, JSON.stringify(record));
    try {
      var options = { description: describe_(b) };
      if (poll.place) options.location = poll.place;
      if (b.email) { options.guests = b.email; options.sendInvites = true; }
      var ev = targetCalendar_().createEvent(CORE_.eventTitle(poll.title, b), new Date(start), new Date(end), options);
      record.eventId = String(ev.getId());
      props.setProperty(bookingKey, JSON.stringify(record));
    } catch (err) {
      props.deleteProperty(bookingKey);
      throw err;
    }
  } catch (err) {
    return { ok: false, reason: 'error', error: 'うまく登録できませんでした。少し待ってから、もう一度お試しください。' };
  } finally {
    lock.releaseLock();
  }
  var when = CORE_.fmtSpan(start, end);
  notify_(poll, b, when);
  return { ok: true, title: poll.title, when: when, place: poll.place, gcal: CORE_.gcalLink(poll.title, start, end, poll.place) };
}

function describe_(b) {
  var lines = ['日程調整システムで確定した予定です。', '', 'お名前: ' + b.name];
  if (b.company) lines.push('会社名: ' + b.company);
  if (b.email) lines.push('メール: ' + b.email);
  if (b.memo) lines.push('メッセージ: ' + b.memo);
  return lines.join('\n');
}

/** 持ち主にメールで知らせる。送れなくても予約は成立させる。 */
function notify_(poll, b, when) {
  try {
    var to = Session.getEffectiveUser().getEmail();
    if (!to) return;
    var body = [
      '日程が確定し、Googleカレンダーに予定を入れました。',
      '',
      '件名: ' + poll.title,
      '日時: ' + when,
      poll.place ? '場所: ' + poll.place : '',
      '',
      describe_(b).split('\n').slice(2).join('\n'),
    ].filter(function (line, i, all) { return line !== '' || all[i - 1] !== ''; }).join('\n');
    MailApp.sendEmail(to, '【日程確定】' + poll.title + ' ' + when + '(' + b.name + '様)', body);
  } catch (err) { /* お知らせは失敗してもよい */ }
}

// ---------- 管理ページから呼ばれる ----------
function apiAdmin(key, action, payload) {
  if (!isAdmin_(key)) return { ok: false, reason: 'forbidden' };
  if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(ADMIN_ACTIONS_, action)) {
    return { ok: false, error: 'この操作はできません。' };
  }
  try {
    return ADMIN_ACTIONS_[action](payload || {});
  } catch (err) {
    return { ok: false, error: 'うまくいきませんでした: ' + (err && err.message ? err.message : err) };
  }
}

var ADMIN_ACTIONS_ = {
  init: function () {
    prune_();
    var now = Date.now();
    var polls = allPolls_().map(function (poll) { return summary_(poll, now); });
    return {
      ok: true, polls: polls, settings: shownSettings_(), calendars: calendarList_(), defaultTemplate: CORE_.DEFAULT_TEMPLATE, base: baseUrl_(),
      owner: Session.getEffectiveUser().getEmail(),
      today: CORE_.toLocal(now).slice(0, 10), // 画面の「今日」は端末の時計ではなく日本時間で決める
    };
  },

  create: function (payload) {
    var now = Date.now();
    var checked = CORE_.checkPoll(payload, now);
    if (checked.error) return { ok: false, error: checked.error };
    var poll = checked.value;
    poll.id = newId_();
    poll.created = now;
    PropertiesService.getScriptProperties().setProperty('P_' + poll.id, JSON.stringify(poll));
    return { ok: true, poll: summary_(poll, now), message: messageFor_(poll, now) };
  },

  message: function (payload) {
    var poll = loadPoll_(payload.id);
    if (!poll) return { ok: false, error: 'この日程調整は見つかりません。' };
    return { ok: true, message: messageFor_(poll, Date.now()) };
  },

  delete: function (payload) {
    var poll = loadPoll_(payload.id);
    if (!poll) return { ok: false, error: 'この日程調整は見つかりません。' };
    removePoll_(poll.id);
    return { ok: true };
  },

  /** 渡された項目だけを変える(渡されなかった項目は、いまのまま)。 */
  saveSettings: function (payload) {
    var now = settings_();
    var given = function (k) { return payload[k] !== undefined; };
    var name = given('displayName') ? (typeof payload.displayName === 'string' ? payload.displayName.trim() : '') : now.displayName;
    var template = given('template') ? (typeof payload.template === 'string' ? payload.template.replace(/\r\n?/g, '\n').trim() : '') : now.template;
    var baseUrl = given('baseUrl') ? (typeof payload.baseUrl === 'string' ? payload.baseUrl.trim() : '') : now.baseUrl;
    var target = now.target, watch = now.watch;
    if (name.length > 60) return { ok: false, error: '名前は60文字までにしてください。' };
    if (template.length > 3000) return { ok: false, error: '文面のひな形は3000文字までにしてください。' };
    if (template && template.indexOf('{URL}') < 0) return { ok: false, error: '文面のひな形には {URL} を入れてください(相手が日時を選ぶページのURLが入ります)。' };
    if (baseUrl && !/^https:\/\/[^\s?#]+$/.test(baseUrl)) return { ok: false, error: '共有URLは https:// で始まるURLにしてください。' };
    if (given('target') || given('watch')) {
      var list = calendarList_();
      var known = function (id, ownedOnly) {
        return typeof id === 'string' && list.some(function (c) { return c.id === id && (!ownedOnly || c.owned); });
      };
      if (given('target')) {
        if (payload.target !== '' && !known(payload.target, true)) return { ok: false, error: '予定を入れるカレンダーは、自分が書き込めるカレンダーから選んでください。' };
        target = payload.target;
      }
      if (given('watch')) {
        if (!Array.isArray(payload.watch) || !payload.watch.every(function (id) { return known(id, false); })) {
          return { ok: false, error: '空きの確認に使うカレンダーの指定が正しくありません。ページを開き直してから、もう一度お試しください。' };
        }
        watch = payload.watch.slice();
      }
    }
    PropertiesService.getScriptProperties().setProperty('SETTINGS', JSON.stringify({ displayName: name, template: template, baseUrl: baseUrl, target: target, watch: watch }));
    return { ok: true, settings: shownSettings_(), base: baseUrl_() };
  },

  /** 管理ページで日付を選んだとき、その日のカレンダーの予定を見せる(候補を決める参考用)。 */
  dayEvents: function (payload) {
    var from = CORE_.toMs(payload.date + 'T00:00');
    if (isNaN(from)) return { ok: false, error: '日付が正しくありません。' };
    var to = from + 24 * 60 * CORE_.MIN;
    var list = [], seen = {};
    watchCalendars_().forEach(function (cal) {
      eventsOf_(cal, from, to).forEach(function (ev) {
        if (declined_(ev)) return;
        var allDay = ev.isAllDayEvent();
        var s = ev.getStartTime().getTime(), e = ev.getEndTime().getTime();
        var item = { order: allDay ? -1 : s, time: allDay ? '終日' : CORE_.fmtTime(Math.max(s, from)) + '〜' + CORE_.fmtTime(e), title: String(ev.getTitle() || '(題名なし)') };
        var key = item.order + '|' + item.time + '|' + item.title; // 同じ予定が2つのカレンダーにあっても1回だけ出す
        if (seen[key]) return;
        seen[key] = true;
        list.push(item);
      });
    });
    list.sort(function (a, b) { return a.order - b.order; });
    return { ok: true, events: list.map(function (x) { return { time: x.time, title: x.title }; }) };
  },
};

// ---------- 共通の部品 ----------
function isAdmin_(key) {
  var stored = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  return typeof key === 'string' && key.length >= 32 && typeof stored === 'string' && key === stored;
}

function hex_() { return Utilities.getUuid().replace(/-/g, ''); }
function newKey_() { return hex_() + hex_(); }
function newId_() { return hex_().slice(0, 16); }

function settings_() {
  var s = {};
  try { s = JSON.parse(PropertiesService.getScriptProperties().getProperty('SETTINGS') || '{}') || {}; } catch (err) { s = {}; }
  return {
    displayName: s.displayName || '', template: s.template || '', baseUrl: s.baseUrl || '',
    target: typeof s.target === 'string' ? s.target : '', // '' はメインのカレンダー
    watch: Array.isArray(s.watch) ? s.watch : null, // null は「自分が持ち主のカレンダーすべて」
  };
}

// ---------- カレンダー ----------
/** 予定を入れるカレンダー。設定したものが無くなっていたら、メインのカレンダー。 */
function targetCalendar_() {
  var id = settings_().target;
  var cal = null;
  if (id) { try { cal = CalendarApp.getCalendarById(id); } catch (err) { cal = null; } }
  return cal && cal.isOwnedByMe() ? cal : CalendarApp.getDefaultCalendar();
}

/** 空きの確認に使うカレンダー。予定を入れるカレンダーは必ず含める。無くなったカレンダーは飛ばす。 */
function watchCalendars_() {
  var watch = settings_().watch;
  var target = targetCalendar_();
  var out = [target], seen = {};
  seen[target.getId()] = true;
  var add = function (cal) {
    if (!cal || seen[cal.getId()]) return;
    seen[cal.getId()] = true;
    out.push(cal);
  };
  if (watch) {
    watch.forEach(function (id) { try { add(CalendarApp.getCalendarById(id)); } catch (err) { /* 見られなくなったカレンダーは飛ばす */ } });
  } else {
    try { CalendarApp.getAllOwnedCalendars().forEach(add); } catch (err) { /* メインだけで続ける */ }
  }
  return out;
}

function eventsOf_(cal, from, to) {
  try { return cal.getEvents(new Date(from), new Date(to)); } catch (err) { return []; }
}

/** 管理ページに見せるカレンダーの一覧(メインを先頭に)。 */
function calendarList_() {
  var main = CalendarApp.getDefaultCalendar();
  var list = [{ id: main.getId(), name: String(main.getName()), owned: true }];
  try {
    CalendarApp.getAllCalendars().forEach(function (cal) {
      if (cal.getId() === main.getId()) return;
      list.push({ id: cal.getId(), name: String(cal.getName()), owned: !!cal.isOwnedByMe() });
    });
  } catch (err) { /* メインだけで続ける */ }
  return list;
}

/** 管理ページに見せる設定。カレンダーは、いま実際に使われるもの(無くなったものを除く)を返す。 */
function shownSettings_() {
  var s = settings_();
  var target = targetCalendar_().getId();
  var watch;
  if (s.watch) {
    var list = calendarList_();
    watch = s.watch.filter(function (id) { return list.some(function (c) { return c.id === id; }); });
  } else {
    watch = watchCalendars_().map(function (cal) { return cal.getId(); });
  }
  return { displayName: s.displayName, template: s.template, baseUrl: s.baseUrl, target: target, watch: watch };
}

/** 共有するURLの土台。設定で上書きしていなければ、このウェブアプリ自身のURL。 */
function baseUrl_() {
  return settings_().baseUrl || ScriptApp.getService().getUrl();
}

function loadPoll_(id) {
  if (typeof id !== 'string' || !ID_RE_.test(id)) return null;
  var raw = PropertiesService.getScriptProperties().getProperty('P_' + id);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (err) { return null; }
}

function allPolls_() {
  var all = PropertiesService.getScriptProperties().getProperties();
  var polls = [];
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('P_') !== 0) return;
    try { polls.push(JSON.parse(all[k])); } catch (err) { /* 壊れた記録は飛ばす */ }
  });
  return polls.sort(function (a, b) { return b.created - a.created; });
}

function bookingsOf_(id) {
  var all = PropertiesService.getScriptProperties().getProperties();
  var prefix = 'B_' + id + '_';
  var list = [];
  Object.keys(all).forEach(function (k) {
    if (k.indexOf(prefix) !== 0) return;
    try { list.push(JSON.parse(all[k])); } catch (err) { /* 壊れた記録は飛ばす */ }
  });
  return list.sort(function (a, b) { return a.start < b.start ? -1 : 1; });
}

function removePoll_(id) {
  var props = PropertiesService.getScriptProperties();
  var all = props.getProperties();
  Object.keys(all).forEach(function (k) {
    if (k === 'P_' + id || k.indexOf('B_' + id + '_') === 0) props.deleteProperty(k);
  });
}

function prune_() {
  var limit = Date.now() - KEEP_DAYS_ * 24 * 60 * CORE_.MIN;
  allPolls_().forEach(function (poll) {
    var lastEnd = Math.max.apply(null, poll.ranges.map(function (r) { return CORE_.toMs(r.e); }));
    if (lastEnd < limit) removePoll_(poll.id);
  });
}

// 列挙値は、同じ値どうしの比較と、名前(文字)での比較の両方で確かめる(どちらかが使えない環境でも動くように)。
function declined_(ev) {
  try { var st = ev.getMyStatus(); return st === CalendarApp.GuestStatus.NO || String(st) === 'NO'; } catch (err) { return false; }
}
function markedFree_(ev) {
  try { var tr = ev.getTransparency(); return tr === CalendarApp.EventTransparency.TRANSPARENT || String(tr) === 'TRANSPARENT'; } catch (err) { return false; }
}

/** 確認に使うカレンダーの「ふさがっている時間」。終日の予定・断った予定・「予定なし」扱いの予定は数えない。 */
function busy_(from, to) {
  var out = [];
  watchCalendars_().forEach(function (cal) {
    eventsOf_(cal, from, to).forEach(function (ev) {
      if (ev.isAllDayEvent() || declined_(ev) || markedFree_(ev)) return;
      out.push({ s: ev.getStartTime().getTime(), e: ev.getEndTime().getTime() });
    });
  });
  return out;
}

/** いま相手が選べる開始時刻(カレンダーの予定と重ならないもの)。 */
function openNow_(poll, now) {
  var from = Math.min.apply(null, poll.ranges.map(function (r) { return CORE_.toMs(r.s); }));
  var to = Math.max.apply(null, poll.ranges.map(function (r) { return CORE_.toMs(r.e); }));
  return CORE_.openStarts(poll.ranges, poll.duration, busy_(from, to), now);
}

function messageFor_(poll, now) {
  var s = settings_();
  var lines = CORE_.candidateLines(CORE_.windowsOf(openNow_(poll, now), poll.duration));
  return CORE_.buildMessage(s.template || CORE_.DEFAULT_TEMPLATE, {
    件名: poll.title,
    所要時間: CORE_.durLabel(poll.duration),
    場所: poll.place,
    候補日時: lines.length ? lines.join('\n') : '(いま選べる日時がありません)',
    URL: baseUrl_() + '?id=' + poll.id,
    名前: s.displayName,
  });
}

function summary_(poll, now) {
  var bookings = bookingsOf_(poll.id);
  var len = poll.duration * CORE_.MIN;
  return {
    id: poll.id,
    title: poll.title,
    duration: CORE_.durLabel(poll.duration),
    place: poll.place,
    mode: poll.mode,
    status: CORE_.pollStatus(poll, bookings.length, now),
    url: baseUrl_() + '?id=' + poll.id,
    lines: CORE_.candidateLines(poll.ranges.map(function (r) { return { s: CORE_.toMs(r.s), e: CORE_.toMs(r.e) }; })),
    bookings: bookings.map(function (b) {
      var s = CORE_.toMs(b.start);
      return { when: CORE_.fmtSpan(s, s + len), name: b.name, company: b.company, email: b.email, memo: b.memo };
    }),
  };
}
