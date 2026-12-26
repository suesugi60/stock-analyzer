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
