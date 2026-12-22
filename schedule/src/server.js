// 日程調整: Google 側の処理(ページを出す・保存する・カレンダーに入れる・お知らせする)。
//
// 大事な決まり: 名前が _ で終わらないトップレベルの関数は、ページを開いた人なら誰でも呼べる。
// 外から呼んでよいのは doGet / apiGuestLoad / apiGuestBook / apiAdmin / showAdminUrl の5つだけ。
// ほかの関数は必ず名前を _ で終わらせる。
//
// 保存先(スクリプトのプロパティ):
//   ADMIN_KEY          管理ページ用の鍵
//   SETTINGS           {displayName, template, baseUrl}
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
      var ev = CalendarApp.getDefaultCalendar().createEvent(CORE_.eventTitle(poll.title, b), new Date(start), new Date(end), options);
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
      ok: true, polls: polls, settings: settings_(), defaultTemplate: CORE_.DEFAULT_TEMPLATE, base: baseUrl_(),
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

  saveSettings: function (payload) {
    var name = typeof payload.displayName === 'string' ? payload.displayName.trim() : '';
    var template = typeof payload.template === 'string' ? payload.template.replace(/\r\n?/g, '\n').trim() : '';
    var baseUrl = typeof payload.baseUrl === 'string' ? payload.baseUrl.trim() : '';
    if (name.length > 60) return { ok: false, error: '名前は60文字までにしてください。' };
    if (template.length > 3000) return { ok: false, error: '文面のひな形は3000文字までにしてください。' };
    if (template && template.indexOf('{URL}') < 0) return { ok: false, error: '文面のひな形には {URL} を入れてください(相手が日時を選ぶページのURLが入ります)。' };
    if (baseUrl && !/^https:\/\/[^\s?#]+$/.test(baseUrl)) return { ok: false, error: '共有URLは https:// で始まるURLにしてください。' };
    PropertiesService.getScriptProperties().setProperty('SETTINGS', JSON.stringify({ displayName: name, template: template, baseUrl: baseUrl }));
    return { ok: true, settings: settings_(), base: baseUrl_() };
  },

  /** 管理ページで日付を選んだとき、その日のカレンダーの予定を見せる(候補を決める参考用)。 */
  dayEvents: function (payload) {
    var from = CORE_.toMs(payload.date + 'T00:00');
    if (isNaN(from)) return { ok: false, error: '日付が正しくありません。' };
    var events = CalendarApp.getDefaultCalendar().getEvents(new Date(from), new Date(from + 24 * 60 * CORE_.MIN));
    var list = [];
    events.forEach(function (ev) {
      if (declined_(ev)) return;
      var allDay = ev.isAllDayEvent();
      var s = ev.getStartTime().getTime(), e = ev.getEndTime().getTime();
      list.push({ order: allDay ? -1 : s, time: allDay ? '終日' : CORE_.fmtTime(Math.max(s, from)) + '〜' + CORE_.fmtTime(e), title: String(ev.getTitle() || '(題名なし)') });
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
  return { displayName: s.displayName || '', template: s.template || '', baseUrl: s.baseUrl || '' };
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

/** カレンダーの「ふさがっている時間」。終日の予定・断った予定・「予定なし」扱いの予定は数えない。 */
function busy_(from, to) {
  var out = [];
  CalendarApp.getDefaultCalendar().getEvents(new Date(from), new Date(to)).forEach(function (ev) {
    if (ev.isAllDayEvent() || declined_(ev) || markedFree_(ev)) return;
    out.push({ s: ev.getStartTime().getTime(), e: ev.getEndTime().getTime() });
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
