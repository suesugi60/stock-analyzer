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
