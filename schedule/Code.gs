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
  var STEP = 30; // 選べる開始時刻のきざみ(分)。所要時間がこれより短いときは、所要時間がきざみになる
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
      list.push({ s: s, e: e });
    }
    list.sort(function (a, b) { return a.s - b.s; });
    var merged = [];
    list.forEach(function (r) {
      var last = merged[merged.length - 1];
      if (last && r.s <= last.e) last.e = Math.max(last.e, r.e);
      else merged.push({ s: r.s, e: r.e });
    });
    // 長さは、つなげたあとで確かめる(10:00〜10:30 と 10:30〜11:00 は、合わせて1時間として使える)
    if (merged.some(function (r) { return r.e - r.s < duration * MIN; })) {
      return { error: '所要時間(' + durLabel(duration) + ')より短い時間帯があります。' };
    }
    return { ranges: merged.map(function (r) { return { s: toLocal(r.s), e: toLocal(r.e) }; }) };
  }

  function stepOf(duration) { return Math.min(STEP, duration) * MIN; }

  /** 相手が選べる開始時刻(ミリ秒)の一覧。busy は [{s, e}](ミリ秒)。 */
  function openStarts(ranges, duration, busy, nowMs) {
    var len = duration * MIN, step = stepOf(duration), seen = {}, out = [];
    (ranges || []).forEach(function (r) {
      var s = toMs(r.s), e = toMs(r.e);
      for (var t = s; t + len <= e; t += step) {
        if (t <= nowMs || seen[t]) continue;
        var end = t + len;
        var clash = (busy || []).some(function (b) { return b.s < end && b.e > t; });
        if (!clash) { seen[t] = true; out.push(t); }
      }
    });
    return out.sort(function (a, b) { return a - b; });
  }

  /** 続いている開始時刻を「何時〜何時」の時間帯にまとめる。あいだに選べない時刻があれば、そこで分ける。 */
  function windowsOf(starts, duration) {
    var len = duration * MIN, step = stepOf(duration), out = [];
    starts.forEach(function (t, i) {
      var last = out[out.length - 1];
      if (last && i > 0 && t - starts[i - 1] <= step) last.e = t + len;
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

  /** ひな形の {件名} などを置き換える。中身が空の項目を含む行は、行ごと消す(ただし {URL} の入った行は必ず残す)。 */
  function buildMessage(template, values) {
    var has = function (k) { return Object.prototype.hasOwnProperty.call(values, k); };
    var re = /\{([^{}\n]+)\}/g;
    var lines = [];
    String(template).split('\n').forEach(function (line) {
      var drop = false, keep = false;
      var done = line.replace(re, function (all, key) {
        if (!has(key)) return all;
        var v = values[key] == null ? '' : String(values[key]);
        if (v === '') drop = true;
        else if (key === 'URL') keep = true;
        return v;
      });
      if (!drop || keep) lines.push(done);
    });
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, '');
  }

  // メールアドレス: 半角の英数字と一部の記号だけ。点は、先頭・末尾・連続では使えない(カレンダーの招待で失敗しない形に絞る)
  var EMAIL = /^[A-Za-z0-9_%+-]+(\.[A-Za-z0-9_%+-]+)*@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

  function text(v) { return typeof v === 'string' ? v.trim() : ''; }
  /** 1行で使う項目(名前・件名など): 途中の改行や連続した空白を、空白1つにまとめる。 */
  function line(v) { return text(v).replace(/\s+/g, ' '); }

  function checkBooking(input) {
    var v = input || {};
    var out = { name: line(v.name), company: line(v.company), email: text(v.email), memo: text(v.memo).replace(/\r\n?/g, '\n') };
    if (!out.name) return { error: 'お名前を入れてください。' };
    if (out.name.length > 60) return { error: 'お名前は60文字までにしてください。' };
    if (out.company.length > 80) return { error: '会社名は80文字までにしてください。' };
    if (out.memo.length > 500) return { error: 'メッセージは500文字までにしてください。' };
    if (out.email && (out.email.length > 120 || !EMAIL.test(out.email))) {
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

  /**
   * 持ち主が貼り付けた「ウェブアプリのURL」を整える。使えない形なら ''。
   * うしろの ? 以降と、アカウントの番号(/u/1 など)は取り除く。URLではなくデプロイIDだけを貼られた場合も受け付ける。
   */
  function webAppUrl(input) {
    var v = text(input).split(/[?#]/)[0].replace(/\/u\/\d+(?=\/)/, '');
    if (/^AKfycb[A-Za-z0-9_-]{20,}$/.test(v)) return 'https://script.google.com/macros/s/' + v + '/exec';
    var ok = /^https:\/\/script\.google\.com\/(macros\/|a\/macros\/[A-Za-z0-9.-]+\/|a\/[A-Za-z0-9.-]+\/macros\/)s\/[A-Za-z0-9_-]+\/exec$/.test(v);
    return ok ? v : '';
  }

  /**
   * 相手に送るURL。
   * 相手用ページ(Google の外に置いたページ)があれば、そこに「デプロイの番号」と「日程調整の番号」を付ける。
   * 無いとき・ウェブアプリのURLから番号を取り出せないときは、Google のページのURL。
   */
  function shareUrl(base, guestPage, id) {
    var d = deployId(base);
    return guestPage && d ? guestPage + '?d=' + d + '&id=' + id : base + '?id=' + id;
  }
  /** ウェブアプリのURLから「デプロイの番号」を取り出す。取り出せないときは ''。 */
  function deployId(base) {
    var m = /^https:\/\/script\.google\.com\/(?:[A-Za-z0-9.\/-]*\/)?s\/([A-Za-z0-9_-]+)\/exec$/.exec(text(base));
    return m ? m[1] : '';
  }

  /**
   * 管理ページのURL。
   * Google の外に置いたページがあれば、その隣の admin.html にする。鍵は # のうしろに付ける(# のうしろは、ページを置いているサーバーへ送られない)。
   * 無いとき・ウェブアプリのURLから番号を取り出せないときは、Google のページのURL。
   */
  function adminUrl(base, guestPage, key) {
    var d = deployId(base);
    if (!guestPage || !d) return base + '?admin=' + key;
    return text(guestPage).replace(/[^\/]*$/, '') + 'admin.html#d=' + d + '&k=' + key;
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
    eventTitle: eventTitle, gcalLink: gcalLink, webAppUrl: webAppUrl, shareUrl: shareUrl, adminUrl: adminUrl,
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
  ".booking-check { margin-top: 4px; font-size: 13px; color: var(--warn-ink); background: var(--warn-bg); border-radius: 6px; padding: 4px 8px; }",
  ".poll .actions button { min-height: 40px; padding: 6px 12px; font-size: 14px; }",
  "",
  "details > summary { cursor: pointer; font-weight: 700; }",
  "details[open] > summary { margin-bottom: 14px; }",
  ".stack { display: flex; flex-direction: column; gap: 16px; }",
  "details details > summary, .notice details > summary { font-size: 13px; font-weight: 600; color: var(--muted); }",
  "details details[open] > summary, .notice details[open] > summary { margin-bottom: 8px; }",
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
  "    <h2>準備ができました(あと少しです)</h2>",
  "    <label class=\"field\"><span>1. いまこのページを開いているURLを、下に貼り付けてください</span>",
  "      <div class=\"copyrow\"><input id=\"first-url\" inputmode=\"url\" placeholder=\"https://script.google.com/macros/s/…/exec\" aria-describedby=\"first-url-help\"><button type=\"button\" id=\"first-set\">決定</button></div>",
  "      <small id=\"first-url-help\">ブラウザのいちばん上の欄に出ているURLです(最後が /exec)。デプロイのときに表示された「ウェブアプリのURL」と同じものです。</small></label>",
  "    <p class=\"error\" id=\"first-error\" role=\"alert\" hidden></p>",
  "    <div class=\"stack\" id=\"first-go\" hidden>",
  "      <p><strong>2. 下のボタンで管理ページを開き、開いたページをブックマーク(お気に入り)に入れてください。</strong>次からは、そのブックマークから開きます。</p>",
  "      <a class=\"button primary\" id=\"open-admin\">管理ページを開く</a>",
  "      <p class=\"note\">管理ページのURLを知っている人は誰でも管理できます。ほかの人には教えないでください。</p>",
  "      <details id=\"first-help\">",
  "        <summary>ボタンで開けないとき</summary>",
  "        <div class=\"stack\">",
  "          <p class=\"note\">下のURLをコピーして、ブラウザで開いてください。</p>",
  "          <div class=\"copyrow\"><input id=\"admin-url\" readonly aria-label=\"管理ページのURL\"><button type=\"button\" id=\"copy-admin\">コピー</button></div>",
  "          <p class=\"note\">それでも開けないときは、いま開いているページのURL(最後が /exec のもの)のすぐうしろに、下の文字を付けて開いてください。</p>",
  "          <div class=\"copyrow\"><input id=\"admin-suffix\" readonly aria-label=\"URLのうしろに付ける文字\"><button type=\"button\" id=\"copy-suffix\">コピー</button></div>",
  "        </div>",
  "      </details>",
  "    </div>",
  "  </section>",
  "",
  "  <section class=\"notice\" id=\"connect\" hidden>",
  "    <h2>はじめに、ウェブアプリのURLを貼り付けてください</h2>",
  "    <label class=\"field\"><span>Apps Script でデプロイしたときに表示された「ウェブアプリのURL」</span>",
  "      <div class=\"copyrow\"><input id=\"connect-url\" inputmode=\"url\" placeholder=\"https://script.google.com/macros/s/…/exec\" aria-describedby=\"connect-help\"><button type=\"button\" class=\"primary\" id=\"connect-set\">つなぐ</button></div>",
  "      <small id=\"connect-help\">最後が /exec で終わるURLです。前に使っていた管理ページのURL(…/exec?admin=…)を貼り付けてもかまいません。</small></label>",
  "    <p class=\"error\" id=\"connect-error\" role=\"alert\" hidden></p>",
  "  </section>",
  "",
  "  <div class=\"wrap-in\" id=\"app\" hidden>",
  "  <section class=\"notice\" id=\"keep-note\" hidden>",
  "    <h2>このページをブックマーク(お気に入り)に入れてください</h2>",
  "    <p>次からは、そのブックマークから開きます。スマホなど、ほかの端末で使うときも、このページのURLをそのまま開きます。</p>",
  "    <p class=\"note\">このページのURLを知っている人は誰でも管理できます。ほかの人には教えないでください(画面の写真を送るときは、URLの欄が写らないようにしてください)。</p>",
  "  </section>",
  "  <section class=\"notice warn\" id=\"base-warn\" hidden>",
  "    <h2>はじめに、ウェブアプリのURLを貼り付けてください</h2>",
  "    <p>相手に送るURLを正しく作るために必要です。デプロイのときに表示された「ウェブアプリのURL」(最後が /exec のもの)を貼り付けて「保存」を押してください。保存するまで、新しい日程調整は作れません。</p>",
  "    <div class=\"copyrow\"><input id=\"base-url\" inputmode=\"url\" placeholder=\"https://script.google.com/macros/s/…/exec\" aria-label=\"ウェブアプリのURL\"><button type=\"button\" id=\"base-set\">保存</button></div>",
  "    <p class=\"error\" id=\"base-error\" role=\"alert\" hidden></p>",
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
  "      <small>入れた時間帯の中から、相手が30分きざみ(所要時間が15分のときは15分きざみ)で開始時刻を選びます。Googleカレンダーに予定がある時間は、自動で候補から外れます。</small>",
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
  "    <p><a id=\"open-guest\" target=\"_blank\" rel=\"noopener\">相手に見える画面を確かめる</a> <span class=\"note\">(はじめて送る前に、一度開いてみてください)</span></p>",
  "  </section>",
  "",
  "  <section class=\"head\" id=\"list\">",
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
  "    <div class=\"stack\" id=\"s-cal\">",
  "    <label class=\"field\"><span>予定を入れるカレンダー</span>",
  "      <select id=\"s-target\"></select></label>",
  "    <fieldset class=\"field\">",
  "      <legend>空き時間の確認に使うカレンダー</legend>",
  "      <div id=\"s-watch\"></div>",
  "      <small>チェックを入れたカレンダーに予定がある時間は、相手の候補から外れます。予定を入れるカレンダーは、必ず確認します。</small>",
  "    </fieldset>",
  "    </div>",
  "    <p class=\"note\" id=\"s-cal-off\" hidden>カレンダーの一覧を読み込めませんでした。ページを開き直すと、ここでカレンダーを選べます(いまの設定は変わりません)。</p>",
  "    <label class=\"field\"><span>文面のひな形</span>",
  "      <textarea id=\"s-template\" rows=\"14\"></textarea>",
  "      <small class=\"keys\">次の印は、作成のたびに中身へ置き換わります: <code>{件名}</code> <code>{所要時間}</code> <code>{場所}</code> <code>{候補日時}</code> <code>{URL}</code> <code>{名前}</code>。中身が空の印がある行は、行ごと消えます。</small></label>",
  "    <details id=\"s-urls\">",
  "      <summary>URLの設定(ふつうは変えません)</summary>",
  "      <div class=\"stack\">",
  "        <label class=\"field\"><span>ウェブアプリのURL</span>",
  "          <input id=\"s-base\" inputmode=\"url\" placeholder=\"https://script.google.com/macros/s/…/exec\">",
  "          <small>デプロイのときに表示されたURL(最後が /exec)です。デプロイし直してURLが変わったときに、貼り付け直します。</small></label>",
  "        <label class=\"field\"><span>相手用ページのURL</span>",
  "          <input id=\"s-guest\" inputmode=\"url\" placeholder=\"(空のとき: Google のページを使います)\">",
  "          <small>相手に送るURLの置き場所です。Google の外に置いたページなので、相手が Google に複数ログインしていても開けます。空にすると Google のページを使いますが、相手によっては開けないことがあります。</small></label>",
  "        <div class=\"field\" id=\"s-rotate-box\" hidden><span>管理ページのURL</span>",
  "          <div><button type=\"button\" id=\"s-rotate\">管理ページのURLを作り直す</button></div>",
  "          <small>管理ページのURLをほかの人に知られてしまったときに使います。いまのURL(ブックマーク)は使えなくなり、新しいURLに変わります。日程調整や設定は残ります。</small></div>",
  "      </div>",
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
  "/**",
  " * Google の外に置いたページから、Google 側を呼ぶ(BOOT.api がウェブアプリのURL)。",
  " * ログインの情報(Cookie)は送らない。開いた人が Google に複数ログインしていても、ログインしていなくても、同じように動かすため。",
  " * 送り方は、ブラウザが事前の確認をしない形(GET か、text/plain の POST)にする。Google 側は事前の確認に答えないため。",
  " */",
  "function callHttp(name, arg, action, payload) {",
  "  var url = BOOT.api;",
  "  var opt = { credentials: 'omit', cache: 'no-store', redirect: 'follow' };",
  "  var send = null;",
  "  if (name === 'apiGuestLoad') url += '?api=load&id=' + encodeURIComponent(arg);",
  "  else if (name === 'apiGuestBook') send = { api: 'book', req: arg };",
  "  else if (name === 'apiClaim') send = { api: 'claim' }; // 管理用の鍵を受け取る(まだ誰も受け取っていないときだけ)",
  "  else if (name === 'apiAdmin') send = { api: 'admin', key: arg, action: action, payload: payload, seen: true };",
  "  else return Promise.reject(new Error('unknown api: ' + name));",
  "  if (send) {",
  "    opt.method = 'POST';",
  "    opt.headers = { 'Content-Type': 'text/plain;charset=utf-8' };",
  "    opt.body = JSON.stringify(send);",
  "  }",
  "  var timer = null;",
  "  if (typeof AbortController === 'function') { // 返事が来ないまま待ち続けないように",
  "    var stop = new AbortController();",
  "    opt.signal = stop.signal;",
  "    timer = setTimeout(function () { stop.abort(); }, 45000);",
  "  }",
  "  var done = function () { clearTimeout(timer); };",
  "  return fetch(url, opt).then(function (res) {",
  "    if (!res.ok) throw new Error('HTTP ' + res.status);",
  "    return res.json();",
  "  }).then(function (v) { done(); return v; }, function (e) { done(); throw e; });",
  "}",
  "",
  "/** Google 側の関数を呼ぶ。結果は Promise で受け取る。 */",
  "function call(name, a, b, c) {",
  "  if (typeof BOOT === 'object' && BOOT && BOOT.api) return callHttp(name, a, b, c);",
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
  "  var SITE = !!BOOT.site; // Google の外に置いた管理ページ",
  "  var today = '';",
  "  var defaultTemplate = '';",
  "  var polls = [];",
  "  var dayCache = {}; // 日付 → その日の予定の文",
  "  var calendars = null; // [{id, name, owned}]。一覧を読めなかったときは null(カレンダーの設定は出さず、送りもしない)",
  "  var saved = { target: '', watch: [] }; // 保存されているカレンダーの設定(変えたときだけ送るために覚えておく)",
  "  var STATUS = { open: '受付中', booked: '確定', expired: '終了' };",
  "",
  "  /** 使えないことを知らせて、作成の欄などを片づける。 */",
  "  function fatal(text) {",
  "    $('fatal-text').textContent = text;",
  "    $('fatal').hidden = false;",
  "    $('app').hidden = false;",
  "    ['form', 'result', 'list', 'settings', 'keep-note', 'base-warn', 'connect'].forEach(function (id) { $(id).hidden = true; });",
  "  }",
  "  function admin(action, payload) {",
  "    return call('apiAdmin', KEY, action, payload || {}).then(function (r) {",
  "      if (r && r.reason === 'forbidden') {",
  "        if (SITE) forget(); // 使えなくなった鍵は、覚えたままにしない",
  "        // 外のページを開いた直後だけは、鍵の受け取り直しを試す(start の中)。それ以外は、使えないことを知らせる",
  "        if (!(SITE && action === 'init' && !started && !retried)) fatal(SITE ? CLAIMED : 'このURLでは管理ページを使えません。控えておいた管理ページのURLで開き直してください。');",
  "      }",
  "      return r || { ok: false, error: 'うまくいきませんでした。' };",
  "    });",
  "  }",
  "",
  "  // ---------- Google の外に置いた管理ページ(BOOT.site)のときの、鍵のやりとり ----------",
  "  // 鍵は「このブラウザの保存場所」と「URLの # のうしろ」に置く(# のうしろは、ページを置いているサーバーへ送られない)。",
  "  var STORE = 'schedule-admin';",
  "  function remembered() {",
  "    try {",
  "      var v = JSON.parse(localStorage.getItem(STORE) || 'null');",
  "      return v && /^[A-Za-z0-9_-]{4,200}$/.test(v.d) && /^[0-9a-f]{64}$/.test(v.k) ? v : null;",
  "    } catch (e) { return null; }",
  "  }",
  "  function remember() {",
  "    try { localStorage.setItem(STORE, JSON.stringify({ d: BOOT.d, k: KEY })); } catch (e) { /* 保存できないブラウザでは、URLだけが頼り */ }",
  "    try { history.replaceState(null, '', location.pathname + '#d=' + BOOT.d + '&k=' + KEY); } catch (e) { location.hash = 'd=' + BOOT.d + '&k=' + KEY; }",
  "  }",
  "  function forget() {",
  "    try { var v = remembered(); if (v && v.k === KEY) localStorage.removeItem(STORE); } catch (e) { /* 何もしない */ }",
  "  }",
  "  function useDeploy(d) { BOOT.d = d; BOOT.api = 'https://script.google.com/macros/s/' + d + '/exec'; }",
  "  /** 貼り付けられたURLから「デプロイの番号」と(あれば)鍵を取り出す。 */",
  "  function parsePasted(input) {",
  "    var raw = String(input || '').trim();",
  "    var key = (/[?&#]admin=([0-9a-f]{64})(?:[&#]|$)/.exec(raw) || /[#&]k=([0-9a-f]{64})(?:&|$)/.exec(raw) || [])[1] || '';",
  "    var dHash = (/[?#&]d=([A-Za-z0-9_-]{4,200})(?:[&#]|$)/.exec(raw) || [])[1] || ''; // この管理ページのURLを貼ったとき",
  "    var plain = raw.split(/[?#]/)[0];",
  "    var m = /^https:\\/\\/script\\.google\\.com\\/(?:[A-Za-z0-9.\\/-]*\\/)?s\\/([A-Za-z0-9_-]{4,200})\\/exec$/.exec(plain);",
  "    var d = m ? m[1] : (/^AKfycb[A-Za-z0-9_-]{20,194}$/.test(plain) ? plain : dHash);",
  "    return d ? { d: d, k: key } : null;",
  "  }",
  "  var CANNOT_REACH = 'Google と通信できませんでした。電波のよいところで、ページを開き直してください。何度やっても同じときは、Apps Script の「デプロイ」→「デプロイを管理」で、鉛筆のボタンから「バージョン」を「新バージョン」にしてデプロイし直したか、アクセスできるユーザーが「全員」になっているかを確かめてください。';",
  "  var OLD_CODE = 'Google 側のプログラムが、まだ前の版のままです。Apps Script で「デプロイ」→「デプロイを管理」→ 鉛筆のボタン →「バージョン」を「新バージョン」にして「デプロイ」を押してから、このページを開き直してください。';",
  "  var CLAIMED = 'この日程調整の管理ページは、すでに別のURLで使われています。ブックマークしておいた管理ページを開いてください。見つからないときは、Apps Script の画面で、上の欄から「showAdminUrl」を選んで「実行」を押すと、管理ページのURLが「実行ログ」に出ます。';",
  "  /** まだ誰も鍵を受け取っていなければ、受け取る。 */",
  "  function claim() {",
  "    return call('apiClaim').then(function (r) {",
  "      if (r && r.ok && /^[0-9a-f]{64}$/.test(r.key)) { KEY = r.key; remember(); return true; }",
  "      fatal(r && r.reason === 'claimed' ? CLAIMED : OLD_CODE);",
  "      return false;",
  "    }, function () { fatal(CANNOT_REACH); return false; });",
  "  }",
  "",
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
  "        var box = el('div', { class: 'booking' }, [el('strong', { text: '確定 ' + b.when }), document.createTextNode(rest)]);",
  "        if (b.check) box.appendChild(el('p', { class: 'booking-check', text: 'カレンダーに予定が入っているか、念のため確かめてください。' }));",
  "        card.appendChild(box);",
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
  "  $('copy-suffix').addEventListener('click', function () { copyText($('admin-suffix').value, $('copy-suffix')); });",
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
  "  function fillSettings(s, list) {",
  "    calendars = list || null;",
  "    $('s-name').value = s.displayName;",
  "    $('s-template').value = s.template || defaultTemplate;",
  "    $('s-base').value = s.baseUrl;",
  "    $('s-guest').value = s.guestPage;",
  "    saved = { target: s.target, watch: s.watch.slice() };",
  "    $('s-target').textContent = '';",
  "    $('s-watch').textContent = '';",
  "    $('s-cal').hidden = !calendars;",
  "    $('s-cal-off').hidden = !!calendars;",
  "    if (!calendars) { $('owner').textContent = ''; return; }",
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
  "  /** ウェブアプリのURLをまだ覚えていないあいだは、注意を出し、作成を止める(Google が返すURLは実際と違うことがあるため)。 */",
  "  function checkBase(s) {",
  "    $('base-warn').hidden = !!s.baseUrl;",
  "    $('create').disabled = !s.baseUrl;",
  "  }",
  "  /** 貼り付けられたウェブアプリのURLを保存する。うまくいけば、整えたURLを渡して then を呼ぶ。 */",
  "  function setBase(input, button, errorBox, then) {",
  "    var label = button.textContent;",
  "    button.disabled = true; button.textContent = '確かめています…';",
  "    errorBox.hidden = true;",
  "    admin('setBase', { url: input.value }).catch(offline).then(function (r) {",
  "      button.disabled = false; button.textContent = label;",
  "      if (!r.ok) { errorBox.textContent = r.error || 'うまくいきませんでした。'; errorBox.hidden = false; return; }",
  "      input.value = r.base;",
  "      then(r.base);",
  "    });",
  "  }",
  "  $('base-set').addEventListener('click', function () {",
  "    setBase($('base-url'), $('base-set'), $('base-error'), function (base) {",
  "      $('s-base').value = base;",
  "      checkBase({ baseUrl: base });",
  "      admin('init').then(function (again) { if (again.ok) { polls = again.polls; renderPolls(); } }, function () {}); // 一覧のURLを出し直す",
  "    });",
  "  });",
  "  $('s-reset').addEventListener('click', function () { $('s-template').value = defaultTemplate; $('s-status').textContent = 'はじめの文面に戻しました。「設定を保存」を押すと反映されます。'; });",
  "  $('s-save').addEventListener('click', function () {",
  "    var template = $('s-template').value.replace(/\\r\\n?/g, '\\n').trim();",
  "    $('s-save').disabled = true; $('s-status').textContent = '保存しています…';",
  "    var payload = { displayName: $('s-name').value, template: template === defaultTemplate ? '' : template, baseUrl: $('s-base').value, guestPage: $('s-guest').value };",
  "    // カレンダーは、変えたときだけ送る(変えていなければ「自分のカレンダーすべて」のまま。あとで作ったカレンダーも対象になる)",
  "    if (calendars) {",
  "      var watchNow = checkedWatch();",
  "      var savedWatch = saved.watch.indexOf(saved.target) >= 0 ? saved.watch : saved.watch.concat([saved.target]);",
  "      if ($('s-target').value && $('s-target').value !== saved.target) payload.target = $('s-target').value;",
  "      if (!sameSet(watchNow, savedWatch) || payload.target) payload.watch = watchNow;",
  "    }",
  "    admin('saveSettings', payload)",
  "      .catch(offline).then(function (r) {",
  "        $('s-save').disabled = false;",
  "        if (!r.ok) { $('s-status').textContent = r.error || '保存できませんでした。'; return; }",
  "        fillSettings(r.settings, r.calendars);",
  "        checkBase(r.settings);",
  "        $('s-status').textContent = '保存しました。';",
  "        dayCache = {}; // 確認するカレンダーが変わったかもしれないので、その日の予定を読み直す",
  "        Array.prototype.forEach.call($('ranges').querySelectorAll('.range-row'), showDayEvents);",
  "        admin('init').then(function (again) { if (again.ok) { polls = again.polls; renderPolls(); } }, function () {});",
  "      });",
  "  });",
  "",
  "  // ---------- はじめに読み込む ----------",
  "  if (BOOT.firstRun) {",
  "    // 初回は、ウェブアプリのURLを貼り付けてもらい、鍵つきのURLへ移ってもらうだけ(ブックマークするのは鍵つきのURL)。",
  "    // URLを Google に聞かずに貼り付けてもらうのは、Google が返すURLが実際と違うことがあるため。",
  "    var showGo = function (base) {",
  "      var adminUrl = base + '?admin=' + KEY;",
  "      $('admin-url').value = adminUrl;",
  "      $('admin-suffix').value = '?admin=' + KEY;",
  "      $('open-admin').setAttribute('href', adminUrl);",
  "      $('first-go').hidden = false;",
  "    };",
  "    $('first-set').addEventListener('click', function () {",
  "      $('first-go').hidden = true;",
  "      setBase($('first-url'), $('first-set'), $('first-error'), showGo);",
  "    });",
  "    $('first-url').addEventListener('keydown', function (e) { if (e.key === 'Enter') $('first-set').click(); });",
  "    if (BOOT.baseSet) { $('first-url').value = BOOT.base; showGo(BOOT.base); } // 前に貼り付けたところまで済んでいれば、続きから",
  "    $('first-run').hidden = false;",
  "    return;",
  "  }",
  "  var started = false; // 一度でも画面に出せたか",
  "  var retried = false; // 鍵の受け取り直しを試したか",
  "  function show(r) {",
  "    today = r.today;",
  "    defaultTemplate = r.defaultTemplate;",
  "    polls = r.polls;",
  "    fillSettings(r.settings, r.calendars);",
  "    checkBase(r.settings);",
  "    renderPolls();",
  "    if (!started) addRow();",
  "    started = true;",
  "  }",
  "  function start() {",
  "    $('app').hidden = false;",
  "    return admin('init').then(function (r) {",
  "      if (!r.ok && SITE && r.reason === 'forbidden' && !started && !retried) {",
  "        // 持っている鍵が使えない。鍵が捨てられたあとで、まだ誰も受け取っていなければ、受け取り直す",
  "        retried = true; KEY = '';",
  "        return claim().then(function (ok) { if (ok) { $('keep-note').hidden = false; return start(); } });",
  "      }",
  "      if (!r.ok) { if ($('fatal').hidden) { if (SITE) fatal(r.reason === 'invalid' ? OLD_CODE : CANNOT_REACH); else $('polls').textContent = '読み込めませんでした。ページを開き直してください。'; } return; }",
  "      // 外のページでは、いま通信している相手(ウェブアプリのURL)を、相手に送るURLの土台として覚えさせる",
  "      if (SITE && r.settings.baseUrl !== BOOT.api) {",
  "        return admin('setBase', { url: BOOT.api }).then(function (set) {",
  "          if (set.ok) r.settings.baseUrl = set.base;",
  "          show(r);",
  "          if (set.ok) admin('init').then(function (again) { if (again.ok) { polls = again.polls; renderPolls(); } }, function () {}); // 一覧のURLを新しい土台で出し直す",
  "        });",
  "      }",
  "      show(r);",
  "    }, function () { if (SITE) fatal(CANNOT_REACH); else $('polls').textContent = '読み込めませんでした。ページを開き直してください。'; });",
  "  }",
  "  if (!SITE) { start(); return; }",
  "",
  "  // ---------- Google の外に置いた管理ページ ----------",
  "  $('s-rotate-box').hidden = false;",
  "  $('s-rotate').addEventListener('click', function () {",
  "    var button = $('s-rotate');",
  "    if (!button.dataset.armed) { // 押しまちがいで変わらないように、2回押してもらう",
  "      button.dataset.armed = '1'; button.textContent = 'もう一度押すと作り直します';",
  "      setTimeout(function () { delete button.dataset.armed; button.textContent = '管理ページのURLを作り直す'; }, 5000);",
  "      return;",
  "    }",
  "    delete button.dataset.armed; button.textContent = '管理ページのURLを作り直す'; button.disabled = true;",
  "    $('s-status').textContent = '作り直しています…';",
  "    admin('release').catch(offline).then(function (r) {",
  "      if (!r.ok) { button.disabled = false; $('s-status').textContent = r.error || '作り直せませんでした。'; return; }",
  "      forget();",
  "      claim().then(function (ok) {",
  "        button.disabled = false;",
  "        if (ok) { $('s-status').textContent = '管理ページのURLを作り直しました。このページをブックマークに入れ直してください(前のURLは、もう使えません)。'; $('keep-note').hidden = false; }",
  "      });",
  "    });",
  "  });",
  "  function begin() {",
  "    $('connect').hidden = true;",
  "    if (KEY) { remember(); return start(); }",
  "    return claim().then(function (ok) { if (ok) { $('keep-note').hidden = false; return start(); } });",
  "  }",
  "  var kept = remembered();",
  "  if (!BOOT.d && kept) { useDeploy(kept.d); KEY = kept.k; }",
  "  else if (BOOT.d && !KEY && kept && kept.d === BOOT.d) KEY = kept.k;",
  "  if (BOOT.d) { begin(); return; }",
  "  var connect = function () {",
  "    var got = parsePasted($('connect-url').value);",
  "    $('connect-error').hidden = !!got;",
  "    if (!got) { $('connect-error').textContent = '最後が /exec で終わるURLを貼り付けてください(Apps Script でデプロイしたときに表示された「ウェブアプリのURL」です)。'; return; }",
  "    useDeploy(got.d);",
  "    KEY = got.k || ((kept && kept.d === got.d) ? kept.k : '');",
  "    begin();",
  "  };",
  "  $('connect-set').addEventListener('click', connect);",
  "  $('connect-url').addEventListener('keydown', function (e) { if (e.key === 'Enter') connect(); });",
  "  $('connect').hidden = false;",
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
  ".booking-check { margin-top: 4px; font-size: 13px; color: var(--warn-ink); background: var(--warn-bg); border-radius: 6px; padding: 4px 8px; }",
  ".poll .actions button { min-height: 40px; padding: 6px 12px; font-size: 14px; }",
  "",
  "details > summary { cursor: pointer; font-weight: 700; }",
  "details[open] > summary { margin-bottom: 14px; }",
  ".stack { display: flex; flex-direction: column; gap: 16px; }",
  "details details > summary, .notice details > summary { font-size: 13px; font-weight: 600; color: var(--muted); }",
  "details details[open] > summary, .notice details[open] > summary { margin-bottom: 8px; }",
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
  "    <p class=\"note\" id=\"done-mail\" hidden></p>",
  "    <a class=\"button\" id=\"done-gcal\" target=\"_blank\" rel=\"noopener noreferrer\">自分のGoogleカレンダーに追加する</a>",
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
  "/**",
  " * Google の外に置いたページから、Google 側を呼ぶ(BOOT.api がウェブアプリのURL)。",
  " * ログインの情報(Cookie)は送らない。開いた人が Google に複数ログインしていても、ログインしていなくても、同じように動かすため。",
  " * 送り方は、ブラウザが事前の確認をしない形(GET か、text/plain の POST)にする。Google 側は事前の確認に答えないため。",
  " */",
  "function callHttp(name, arg, action, payload) {",
  "  var url = BOOT.api;",
  "  var opt = { credentials: 'omit', cache: 'no-store', redirect: 'follow' };",
  "  var send = null;",
  "  if (name === 'apiGuestLoad') url += '?api=load&id=' + encodeURIComponent(arg);",
  "  else if (name === 'apiGuestBook') send = { api: 'book', req: arg };",
  "  else if (name === 'apiClaim') send = { api: 'claim' }; // 管理用の鍵を受け取る(まだ誰も受け取っていないときだけ)",
  "  else if (name === 'apiAdmin') send = { api: 'admin', key: arg, action: action, payload: payload, seen: true };",
  "  else return Promise.reject(new Error('unknown api: ' + name));",
  "  if (send) {",
  "    opt.method = 'POST';",
  "    opt.headers = { 'Content-Type': 'text/plain;charset=utf-8' };",
  "    opt.body = JSON.stringify(send);",
  "  }",
  "  var timer = null;",
  "  if (typeof AbortController === 'function') { // 返事が来ないまま待ち続けないように",
  "    var stop = new AbortController();",
  "    opt.signal = stop.signal;",
  "    timer = setTimeout(function () { stop.abort(); }, 45000);",
  "  }",
  "  var done = function () { clearTimeout(timer); };",
  "  return fetch(url, opt).then(function (res) {",
  "    if (!res.ok) throw new Error('HTTP ' + res.status);",
  "    return res.json();",
  "  }).then(function (v) { done(); return v; }, function (e) { done(); throw e; });",
  "}",
  "",
  "/** Google 側の関数を呼ぶ。結果は Promise で受け取る。 */",
  "function call(name, a, b, c) {",
  "  if (typeof BOOT === 'object' && BOOT && BOOT.api) return callHttp(name, a, b, c);",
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
  "    error: 'ただいま、ご案内できる日時を確認できません。少し時間をおいて、ページを開き直してください。',",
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
  "          $('done-mail').textContent = r.invited === true ? '入力いただいたメールアドレスに、カレンダーの招待メールをお送りしました。'",
  "            : r.invited === false ? '招待メールはお送りできませんでした。下のボタンから、ご自身のカレンダーに追加できます。' : '';",
  "          $('done-mail').hidden = r.invited !== true && r.invited !== false;",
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
// 外から呼んでよいのは doGet / doPost / apiGuestLoad / apiGuestBook / apiAdmin / showAdminUrl の6つだけ。
// ほかの関数は必ず名前を _ で終わらせる。
//
// 保存先(スクリプトのプロパティ):
//   ADMIN_KEY          管理ページ用の鍵
//   ADMIN_SEEN         鍵つきで管理ページを開いたことがあれば '1'(それまでは、初回の案内を出し続け、Google の外の管理ページにも鍵を渡す)
//   SETTINGS           {displayName, template, baseUrl, guestPage, target, watch}  target: 予定を入れるカレンダー / watch: 空きの確認に使うカレンダー
//                      guestPage は、相手用ページの置き場所。無ければ GUEST_PAGE_、'' なら Google のページを使う。
//                      baseUrl は、持ち主に貼り付けてもらった「ウェブアプリのURL」。
//                      Google に聞いて取れるURL(ScriptApp.getService().getUrl())は、実際とは違うことがあるので当てにしない。
//   P_<id>             日程調整 {id, title, duration, place, mode, ranges:[{s,e}], created}
//   B_<id>_<開始時刻>   予約 {start, end, name, company, email, memo, at, eventId, invited}

// 相手用ページの置き場所(schedule/index.html を GitHub Pages で公開したもの)。設定で変えられる。
// 相手が Google に複数ログインしていると Google のページ(…/exec)は開けないことがあるので、相手にはこちらのURLを送る。
var GUEST_PAGE_ = 'https://suesugi60.github.io/stock-analyzer/schedule/';
var ID_RE_ = /^[0-9a-f]{16}$/;
var KEEP_DAYS_ = 60; // 終わってからこの日数を過ぎた日程調整は片づける
var HOLD_MIN_ = 10; // 入ったばかりの予約は、この分数のあいだ、カレンダーに映っていなくても「ふさがっている」と数える

// ---------- ページを出す ----------
function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.api !== undefined) return apiGet_(p); // 相手用ページ(Google の外)からの読み込み。ページは返さない
  var props = PropertiesService.getScriptProperties();
  // 初めて開いた人(=デプロイした本人)を持ち主として、管理用の鍵を作る
  var key = props.getProperty('ADMIN_KEY') || firstKey_();
  if (isAdmin_(p.admin)) {
    if (!props.getProperty('ADMIN_SEEN')) props.setProperty('ADMIN_SEEN', '1');
    return page_(ADMIN_HTML_, '日程調整(管理ページ)', adminBoot_(key, false));
  }
  if (typeof p.id === 'string' && ID_RE_.test(p.id)) {
    return page_(GUEST_HTML_, '日程調整', { page: 'guest', id: p.id });
  }
  if (!props.getProperty('ADMIN_SEEN')) {
    // 鍵つきのURLで管理ページを開くまでは、初回の案内を出し続ける(閉じたり開き直したりしても、入れなくならないように)
    return page_(ADMIN_HTML_, '日程調整(管理ページ)', adminBoot_(key, true));
  }
  return page_(GUEST_HTML_, '日程調整', { page: 'info' });
}

// ---------- 相手用ページ(Google の外)との通信 ----------
// 受け付けるのは、相手の画面に必要な2つ(読み込み・予約)だけ。管理の操作は受け付けない。
// 途中で失敗しても、必ずJSONで返す(エラーのページを返すと、外のページでは中身を読めない)。
function apiGet_(p) {
  var out;
  try {
    out = p.api === 'load' ? apiGuestLoad(p.id) : { ok: false, reason: 'invalid' };
  } catch (err) {
    out = { ok: false, reason: 'error' };
  }
  return jsonOut_(out);
}

function doPost(e) {
  var out;
  try {
    var body = e && e.postData && typeof e.postData.contents === 'string' ? e.postData.contents : '';
    var msg = body.length <= 20000 ? json_(body) : null;
    if (msg && msg.api === 'book' && msg.req && typeof msg.req === 'object' && !Array.isArray(msg.req)) {
      out = body.length <= 8000 ? apiGuestBook(msg.req) : null;
    } else if (msg && msg.api === 'claim') {
      out = claim_();
    } else if (msg && msg.api === 'admin') {
      out = adminHttp_(msg);
    }
    if (!out) {
      out = { ok: false, reason: 'invalid', error: '送られた内容を読み取れませんでした。ページを開き直して、もう一度お試しください。' };
    }
  } catch (err) {
    out = { ok: false, reason: 'error', error: 'うまく登録できませんでした。少し待ってから、もう一度お試しください。' };
  }
  return jsonOut_(out);
}

/**
 * 管理ページ(Google の外に置いたページ)に、管理用の鍵を渡す。
 * 渡すのは、鍵つきで管理ページを開いた人がまだいない間だけ(Google のページの「初回の案内」と同じ決まり)。
 */
function claim_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('ADMIN_SEEN')) return { ok: false, reason: 'claimed' };
  return { ok: true, key: props.getProperty('ADMIN_KEY') || firstKey_() };
}
/** 管理ページ(Google の外に置いたページ)からの操作。鍵が合っているときだけ動く。 */
function adminHttp_(msg) {
  if (msg.seen === true && isAdmin_(msg.key)) { // 鍵を控えたページからの操作。これ以降、鍵を持たない人には渡さない
    var props = PropertiesService.getScriptProperties();
    if (!props.getProperty('ADMIN_SEEN')) props.setProperty('ADMIN_SEEN', '1');
  }
  var payload = msg.payload && typeof msg.payload === 'object' && !Array.isArray(msg.payload) ? msg.payload : {};
  return apiAdmin(msg.key, msg.action, payload);
}
function jsonOut_(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}

/** 管理ページに渡す最初の情報。baseSet: ウェブアプリのURLを、持ち主に貼り付けてもらって覚えたか。 */
function adminBoot_(key, firstRun) {
  return { page: 'admin', key: key, firstRun: firstRun, base: baseUrl_(), baseSet: !!settings_().baseUrl };
}

/** 管理用の鍵を作る。同時に開かれても1つだけになるよう、順番待ちの中で確かめ直す。 */
function firstKey_() {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var props = PropertiesService.getScriptProperties();
    var key = props.getProperty('ADMIN_KEY');
    if (!key) { key = newKey_(); props.setProperty('ADMIN_KEY', key); }
    return key;
  } finally {
    lock.releaseLock();
  }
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
  var outside = CORE_.adminUrl(baseUrl_(), guestPage_(), key);
  if (outside.indexOf('?admin=') < 0) Logger.log('管理ページ(ふだん使うほう): ' + outside);
  Logger.log('管理ページ(Google のページ): ' + baseUrl_() + '?admin=' + key);
  Logger.log('上のURLで開けないときは、ウェブアプリのURL(最後が /exec のもの)のうしろに、次の文字を付けて開いてください: ?admin=' + key);
}

// ---------- 相手(日時を選ぶ人)から呼ばれる ----------
function apiGuestLoad(id) {
  var poll = loadPoll_(id);
  if (!poll) return { ok: false, reason: 'notfound' };
  var now = Date.now();
  var host = settings_().displayName;
  var status = CORE_.pollStatus(poll, bookingsOf_(poll.id).length, now);
  if (status !== 'open') return { ok: false, reason: status, title: poll.title, host: host };
  var starts;
  try {
    starts = openNow_(poll, now);
  } catch (err) {
    // カレンダーを読めないときは、時刻を出さない(予定が無いものとして出すと、二重に入ってしまう)
    return { ok: false, reason: 'error', title: poll.title, host: host };
  }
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
  var poll, start, end, invited;
  try {
    poll = loadPoll_(req.id);
    if (!poll) return { ok: false, reason: 'notfound' };
    var now = Date.now();
    start = CORE_.toMs(req.start);
    if (isNaN(start)) return { ok: false, reason: 'taken' };
    end = start + poll.duration * CORE_.MIN;
    var bookingKey = 'B_' + poll.id + '_' + CORE_.toLocal(start);

    // 同じ人が同じ日時を送り直してきたとき(返事が届かず押し直した場合など)は、予定を増やさず、確定として返す
    var before = json_(props.getProperty(bookingKey));
    if (before && before.name === b.name && before.email === b.email) return booked_(poll, start, end, before.invited);

    var status = CORE_.pollStatus(poll, bookingsOf_(poll.id).length, now);
    if (status !== 'open') return { ok: false, reason: status };
    // 候補にある開始時刻か(範囲・きざみ・過ぎていないか)を確かめ、その時間だけカレンダーを見る
    if (CORE_.openStarts(poll.ranges, poll.duration, [], now).indexOf(start) < 0) return { ok: false, reason: 'taken' };
    if (busy_(start, end).some(function (x) { return x.s < end && x.e > start; })) return { ok: false, reason: 'taken' };

    // 先に予約の記録を残し、カレンダーに入れられなかったら取り消す(確定したのに受付が続く、を防ぐ)
    var record = {
      start: CORE_.toLocal(start), end: CORE_.toLocal(end), name: b.name, company: b.company, email: b.email, memo: b.memo,
      at: now, eventId: '', invited: null,
    };
    props.setProperty(bookingKey, JSON.stringify(record));
    var made;
    try {
      made = addEvent_(poll, b, start, end);
    } catch (err) {
      props.deleteProperty(bookingKey);
      throw err;
    }
    // ここから先は、予定がもうカレンダーに入っている。何が起きても「失敗」とは返さない
    invited = made.invited;
    try {
      record.eventId = String(made.event.getId());
      record.invited = invited;
      props.setProperty(bookingKey, JSON.stringify(record));
    } catch (err) { /* 予定の番号を控えられなくても、予約は成立している */ }
  } catch (err) {
    return { ok: false, reason: 'error', error: 'うまく登録できませんでした。少し待ってから、もう一度お試しください。' };
  } finally {
    lock.releaseLock();
  }
  notify_(poll, b, CORE_.fmtSpan(start, end));
  return booked_(poll, start, end, invited);
}

/** 確定したときに相手へ返す内容。invited: 招待メールを送れたら true / 送れなかったら false / メールアドレスなしなら null */
function booked_(poll, start, end, invited) {
  return {
    ok: true, title: poll.title, when: CORE_.fmtSpan(start, end), place: poll.place,
    invited: invited === true ? true : invited === false ? false : null,
    gcal: CORE_.gcalLink(poll.title, start, end, poll.place),
  };
}

/** カレンダーに予定を入れる。招待つきで作れなかったら(アドレスが受け付けられない・招待の上限など)、招待なしで入れる。 */
function addEvent_(poll, b, start, end) {
  var cal = targetCalendar_();
  var title = CORE_.eventTitle(poll.title, b);
  var options = function (withGuest) {
    var o = { description: describe_(b) };
    if (poll.place) o.location = poll.place;
    if (withGuest) { o.guests = b.email; o.sendInvites = true; }
    return o;
  };
  if (b.email) {
    try {
      return { event: cal.createEvent(title, new Date(start), new Date(end), options(true)), invited: true };
    } catch (err) { /* 下で、招待なしで入れ直す */ }
  }
  return { event: cal.createEvent(title, new Date(start), new Date(end), options(false)), invited: b.email ? false : null };
}

/** カレンダーの説明はHTMLの一部が効くので、相手が入れた < > は全角に変える(リンクなどに化けないように)。 */
function plain_(text) {
  return String(text).replace(/</g, '＜').replace(/>/g, '＞');
}

/** 相手が入れた内容。メッセージは1行ずつ字下げする(「メール:」などの行のふりをさせない)。 */
function guestLines_(b) {
  var lines = ['お名前: ' + plain_(b.name)];
  if (b.company) lines.push('会社名: ' + plain_(b.company));
  if (b.email) lines.push('メール: ' + b.email);
  if (b.memo) {
    lines.push('メッセージ:');
    plain_(b.memo).split('\n').forEach(function (line) { lines.push('　' + line); });
  }
  return lines;
}

function describe_(b) {
  return ['日程調整システムで確定した予定です。', '以下は、相手の方が入力した内容です。', ''].concat(guestLines_(b)).join('\n');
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
      '以下は、相手の方が入力した内容です。',
      guestLines_(b).join('\n'),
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
    var calendars = calendarsOrNull_();
    return {
      ok: true, polls: polls, settings: shownSettings_(calendars), calendars: calendars, defaultTemplate: CORE_.DEFAULT_TEMPLATE, base: baseUrl_(),
      owner: Session.getEffectiveUser().getEmail(),
      today: CORE_.toLocal(now).slice(0, 10), // 画面の「今日」は端末の時計ではなく日本時間で決める
    };
  },

  /**
   * いまの管理用の鍵を捨てる(管理ページのURLを作り直すとき)。日程調整や設定は残る。
   * このあと最初に鍵を受け取った人が、新しい持ち主になる。
   */
  release: function () {
    var props = PropertiesService.getScriptProperties();
    props.deleteProperty('ADMIN_KEY');
    props.deleteProperty('ADMIN_SEEN');
    return { ok: true };
  },

  /** 持ち主に貼り付けてもらった「ウェブアプリのURL」を覚える(管理ページのURLと、相手に送るURLの土台になる)。 */
  setBase: function (payload) {
    var given = typeof payload.url === 'string' ? payload.url.trim().split(/[?#]/)[0] : '';
    var url = CORE_.webAppUrl(given);
    if (!url && given && given === serviceUrl_()) url = given; // Google が返すURLと同じものなら、形が違っても受け付ける
    if (!url) {
      return { ok: false, error: '最後が /exec で終わるURLを貼り付けてください(デプロイのときに表示された「ウェブアプリのURL」です。いまこのページを開いているURLと同じものです)。' };
    }
    var now = settings_();
    now.baseUrl = url;
    PropertiesService.getScriptProperties().setProperty('SETTINGS', JSON.stringify(now));
    return { ok: true, base: url };
  },

  create: function (payload) {
    if (!settings_().baseUrl) {
      return { ok: false, error: '先に、このページの上のほうにある「ウェブアプリのURL」を貼り付けて保存してください(相手に送るURLを正しく作るために必要です)。' };
    }
    var now = Date.now();
    var checked = CORE_.checkPoll(payload, now);
    if (checked.error) return { ok: false, error: checked.error };
    var poll = checked.value;
    poll.id = newId_();
    poll.created = now;
    var message = messageFor_(poll, now); // 文面を作れなかったら(カレンダーを読めないなど)保存しない
    PropertiesService.getScriptProperties().setProperty('P_' + poll.id, JSON.stringify(poll));
    return { ok: true, poll: summary_(poll, now), message: message };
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
    baseUrl = CORE_.webAppUrl(baseUrl) || baseUrl; // ウェブアプリのURLなら、うしろの ? 以降などを取り除いて整える
    var guestPage = now.guestPage;
    if (given('guestPage')) {
      guestPage = typeof payload.guestPage === 'string' ? payload.guestPage.trim() : null;
      if (guestPage === null || guestPage.length > 200 || (guestPage && !/^https:\/\/[^\s?#]+$/.test(guestPage))) {
        return { ok: false, error: '相手用ページのURLは、https:// で始まるURLにしてください(? や # は付けません)。空にすると、Google のページを使います。' };
      }
      if (guestPage === GUEST_PAGE_) guestPage = null; // はじめの置き場所のままなら、覚えない(あとで置き場所が変わったときに付いていけるように)
    }
    var target = now.target, watch = now.watch;
    if (name.length > 60) return { ok: false, error: '名前は60文字までにしてください。' };
    if (template.length > 3000) return { ok: false, error: '文面のひな形は3000文字までにしてください。' };
    if (template && template.indexOf('{URL}') < 0) return { ok: false, error: '文面のひな形には {URL} を入れてください(相手が日時を選ぶページのURLが入ります)。' };
    // 変えていなければ、そのまま通す。変えるときは https:// で始まるURLだけ
    if (baseUrl && baseUrl !== now.baseUrl && !/^https:\/\/[^\s?#]+$/.test(baseUrl)) return { ok: false, error: 'ウェブアプリのURLは https:// で始まるURLにしてください。' };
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
    PropertiesService.getScriptProperties().setProperty('SETTINGS', JSON.stringify({ displayName: name, template: template, baseUrl: baseUrl, guestPage: guestPage, target: target, watch: watch }));
    var calendars = calendarsOrNull_();
    return { ok: true, settings: shownSettings_(calendars), calendars: calendars, base: baseUrl_() };
  },

  /** 管理ページで日付を選んだとき、その日のカレンダーの予定を見せる(候補を決める参考用)。 */
  dayEvents: function (payload) {
    var from = CORE_.toMs(payload.date + 'T00:00');
    if (isNaN(from)) return { ok: false, error: '日付が正しくありません。' };
    var to = from + 24 * 60 * CORE_.MIN;
    var list = [], seen = {};
    watchCalendars_().forEach(function (cal) {
      cal.getEvents(new Date(from), new Date(to)).forEach(function (ev) {
        if (declined_(ev)) return;
        var allDay = ev.isAllDayEvent();
        var s = ev.getStartTime().getTime(), e = ev.getEndTime().getTime();
        // 日をまたぐ予定は、この日の中の時間だけを見せる(終わりが翌日以降なら 24:00)
        var span = CORE_.fmtTime(Math.max(s, from)) + '〜' + (e >= to ? '24:00' : CORE_.fmtTime(e));
        var item = { order: allDay ? -1 : Math.max(s, from), time: allDay ? '終日' : span, title: String(ev.getTitle() || '(題名なし)') };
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
    guestPage: typeof s.guestPage === 'string' ? s.guestPage : null, // null は「はじめの置き場所(GUEST_PAGE_)」、'' は「Google のページを使う」
    target: typeof s.target === 'string' ? s.target : '', // '' はメインのカレンダー
    watch: Array.isArray(s.watch) ? s.watch : null, // null は「自分が持ち主のカレンダーすべて」
  };
}

// ---------- カレンダー ----------
// 空きの確認と予約では、カレンダーを読めなかったら必ず失敗にする(読めないまま「予定なし」として進めると、二重に入る)。

/** 予定を入れるカレンダー。設定したものが無くなっていたら、メインのカレンダー。 */
function targetCalendar_() {
  var id = settings_().target;
  var cal = id ? CalendarApp.getCalendarById(id) : null; // 無くなったカレンダーは null で返ってくる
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
  if (watch) watch.forEach(function (id) { add(CalendarApp.getCalendarById(id)); });
  else CalendarApp.getAllOwnedCalendars().forEach(add);
  return out;
}

/** 管理ページに見せるカレンダーの一覧(メインを先頭に)。 */
function calendarList_() {
  var main = CalendarApp.getDefaultCalendar();
  var list = [{ id: main.getId(), name: String(main.getName()), owned: true }];
  CalendarApp.getAllCalendars().forEach(function (cal) {
    if (cal.getId() === main.getId()) return;
    list.push({ id: cal.getId(), name: String(cal.getName()), owned: !!cal.isOwnedByMe() });
  });
  return list;
}

/** 一覧を読めなかったら null(管理ページは開けるようにし、カレンダーの設定だけ出さない。欠けた一覧は渡さない)。 */
function calendarsOrNull_() {
  try { return calendarList_(); } catch (err) { return null; }
}

/** 管理ページに見せる設定。カレンダーは、一覧にあるもの(=いま実際に使われるもの)だけを返す。 */
function shownSettings_(list) {
  var s = settings_();
  var out = { displayName: s.displayName, template: s.template, baseUrl: s.baseUrl, guestPage: guestPage_(), target: '', watch: [] };
  if (!list) return out;
  var has = function (id, ownedOnly) { return list.some(function (c) { return c.id === id && (!ownedOnly || c.owned); }); };
  out.target = s.target && has(s.target, true) ? s.target : list[0].id;
  if (s.watch) {
    out.watch = s.watch.filter(function (id) { return has(id, false); });
  } else {
    out.watch = [out.target].concat(list.filter(function (c) { return c.owned && c.id !== out.target; }).map(function (c) { return c.id; }));
  }
  return out;
}

/**
 * 共有するURLの土台。持ち主に貼り付けてもらったURL。
 * まだ無いときだけ、Google に聞いたURLで代用する(実際とは違うことがあるので、それで日程調整は作らせない)。
 */
function baseUrl_() {
  return settings_().baseUrl || serviceUrl_();
}

/** 相手用ページの置き場所。'' なら、Google のページ(…/exec)をそのまま使う。 */
function guestPage_() {
  var g = settings_().guestPage;
  return g === null ? GUEST_PAGE_ : g;
}

/** 相手に送るURL。 */
function shareUrl_(id) {
  return CORE_.shareUrl(baseUrl_(), guestPage_(), id);
}

function serviceUrl_() {
  try { return String(ScriptApp.getService().getUrl() || ''); } catch (err) { return ''; }
}

/** 保存してある文字を読み戻す。無い・壊れているときは null。 */
function json_(raw) {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch (err) { return null; }
}

function loadPoll_(id) {
  if (typeof id !== 'string' || !ID_RE_.test(id)) return null;
  return json_(PropertiesService.getScriptProperties().getProperty('P_' + id));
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

/**
 * 「ふさがっている時間」。確認に使うカレンダーの予定(終日・断った予定・「予定なし」扱いは数えない)と、
 * このシステムで入ったばかりの予約(カレンダーの読み出しに映るのが遅れても、二重に入れないため)。
 */
function busy_(from, to) {
  var out = recentHolds_();
  watchCalendars_().forEach(function (cal) {
    cal.getEvents(new Date(from), new Date(to)).forEach(function (ev) {
      if (ev.isAllDayEvent() || declined_(ev) || markedFree_(ev)) return;
      out.push({ s: ev.getStartTime().getTime(), e: ev.getEndTime().getTime() });
    });
  });
  return out;
}

/** 直近 HOLD_MIN_ 分のあいだに入った予約の時間(どの日程調整のものでも)。 */
function recentHolds_() {
  var all = PropertiesService.getScriptProperties().getProperties();
  var since = Date.now() - HOLD_MIN_ * CORE_.MIN;
  var out = [];
  Object.keys(all).forEach(function (k) {
    if (k.indexOf('B_') !== 0) return;
    var r = json_(all[k]);
    if (!r || !(r.at > since)) return;
    var s = CORE_.toMs(r.start), e = CORE_.toMs(r.end);
    if (!isNaN(s) && !isNaN(e)) out.push({ s: s, e: e });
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
    URL: shareUrl_(poll.id),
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
    url: shareUrl_(poll.id),
    lines: CORE_.candidateLines(poll.ranges.map(function (r) { return { s: CORE_.toMs(r.s), e: CORE_.toMs(r.e) }; })),
    bookings: bookings.map(function (b) {
      var s = CORE_.toMs(b.start);
      // check: 予定の番号を控えられなかった予約(まれ)。管理ページで「カレンダーを確かめてください」と出す
      return { when: CORE_.fmtSpan(s, s + len), name: b.name, company: b.company, email: b.email, memo: b.memo, check: !b.eventId };
    }),
  };
}
