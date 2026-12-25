// Google Apps Script の代わりになる、テスト用のにせもの(メモリ上だけで動く)。
// 本物と同じ呼び方・同じ決まり(日時は Date で渡す、保存できるのは文字列だけ、など)にしてある。
// 貼り付け用の Code.gs と同じ中身(build.mjs の出力)を、この環境の中で動かす。
import vm from 'node:vm';
import { randomUUID } from 'node:crypto';
import { buildCode } from '../build.mjs';

const isDate = (v) => Object.prototype.toString.call(v) === '[object Date]' && !Number.isNaN(v.getTime());
// 本物の列挙値は文字列ではなく、toString() で名前が出るオブジェクト。
const enumOf = (...names) => Object.freeze(Object.fromEntries(names.map((n) => [n, Object.freeze({ toString: () => n })])));

/**
 * @param {{now:number, ownerEmail?:string, url?:string}} opt now は「いま」の時刻(ミリ秒)。state.now を書き換えると進められる。
 */
export function loadApp(opt) {
  const state = {
    now: opt.now,
    props: new Map(),
    // カレンダー。1つ目がメイン。owned は「自分が持ち主」、false は見ているだけ(他の人のカレンダーなど)
    calendars: [{ id: opt.ownerEmail || 'owner@example.com', name: opt.ownerEmail || 'owner@example.com', owned: true }],
    events: [], // {id, cal, title, s, e, allDay, status, transparency, options, lockHeld}
    mails: [], // {to, subject, body}
    lockHeld: false,
    failCreateEvent: false,
    failMail: false,
    // 失敗を起こすスイッチ(テスト用): getEvents / ownedCalendars / allCalendars / calendarById / guests(招待つきの予定だけ作れない)
    fail: {},
    failSet: null, // (キー, 値) を受け取り、true を返したら setProperty を失敗させる
    writes: [], // setProperty の記録 {k, lockHeld}
    reads: [], // getEvents の記録 {cal, s, e}
    url: opt.url || 'https://script.google.com/macros/s/DEPLOY/exec',
    ownerEmail: opt.ownerEmail || 'owner@example.com',
    logs: [],
  };

  const GuestStatus = enumOf('OWNER', 'YES', 'NO', 'MAYBE', 'INVITED');
  const EventTransparency = enumOf('OPAQUE', 'TRANSPARENT');
  const eventOf = (raw) => ({
    getId: () => raw.id,
    getTitle: () => raw.title,
    getStartTime: () => new Date(raw.s),
    getEndTime: () => new Date(raw.e),
    isAllDayEvent: () => !!raw.allDay,
    getMyStatus: () => GuestStatus[raw.status || 'OWNER'],
    getTransparency: () => EventTransparency[raw.transparency || 'OPAQUE'],
  });
  const calendarOf = (cal) => ({
    getId: () => cal.id,
    getName: () => cal.name,
    isOwnedByMe: () => !!cal.owned,
    getEvents(start, end) {
      if (!isDate(start) || !isDate(end)) throw new Error('getEvents: 日時は Date で渡す');
      if (state.fail.getEvents) throw new Error('カレンダーを読めません(テスト用の失敗)');
      state.reads.push({ cal: cal.id, s: start.getTime(), e: end.getTime() });
      return state.events.filter((ev) => ev.cal === cal.id && ev.s < end.getTime() && ev.e > start.getTime()).map(eventOf);
    },
    createEvent(title, start, end, options) {
      if (typeof title !== 'string' || !isDate(start) || !isDate(end)) throw new Error('createEvent: 引数の型が違う');
      if (!cal.owned) throw new Error('createEvent: このカレンダーには書き込めない');
      if (state.failCreateEvent) throw new Error('カレンダーに書き込めません(テスト用の失敗)');
      if (state.fail.guests && options && options.guests) throw new Error('この相手は招待できません(テスト用の失敗)');
      const raw = { id: 'ev' + (state.events.length + 1) + '@google.com', cal: cal.id, title, s: start.getTime(), e: end.getTime(), options: { ...(options || {}) }, lockHeld: state.lockHeld, created: true };
      state.events.push(raw);
      return eventOf(raw);
    },
  });

  const store = {
    getProperty: (k) => (state.props.has(k) ? state.props.get(k) : null),
    setProperty(k, v) {
      if (typeof k !== 'string' || typeof v !== 'string') throw new Error('setProperty: 文字列だけ保存できる');
      if (Buffer.byteLength(v) > 9 * 1024) throw new Error('setProperty: 1件 9KB まで');
      if (state.failSet && state.failSet(k, v)) throw new Error('保存できません(テスト用の失敗)');
      state.writes.push({ k, lockHeld: state.lockHeld });
      state.props.set(k, v);
      return store;
    },
    deleteProperty(k) { state.props.delete(k); return store; },
    getProperties: () => Object.fromEntries(state.props),
  };

  const boom = (what) => { if (state.fail[what]) throw new Error('カレンダーの一覧を読めません(テスト用の失敗: ' + what + ')'); };

  const lock = {
    waitLock() { if (state.lockHeld) throw new Error('ロックを二重に取ろうとした'); state.lockHeld = true; },
    releaseLock() { state.lockHeld = false; },
  };

  const sandbox = {
    PropertiesService: { getScriptProperties: () => store },
    LockService: { getScriptLock: () => lock },
    CalendarApp: {
      getDefaultCalendar: () => calendarOf(state.calendars[0]),
      getAllCalendars: () => { boom('allCalendars'); return state.calendars.map(calendarOf); },
      getAllOwnedCalendars: () => { boom('ownedCalendars'); return state.calendars.filter((c) => c.owned).map(calendarOf); },
      getCalendarById: (id) => { boom('calendarById'); const cal = state.calendars.find((c) => c.id === id); return cal ? calendarOf(cal) : null; },
      GuestStatus,
      EventTransparency,
    },
    MailApp: {
      sendEmail(to, subject, body) {
        if (state.failMail) throw new Error('メールを送れません(テスト用の失敗)');
        if (typeof to !== 'string' || !to || typeof subject !== 'string' || typeof body !== 'string') throw new Error('sendEmail: 引数の型が違う');
        state.mails.push({ to, subject, body });
      },
    },
    Session: { getEffectiveUser: () => ({ getEmail: () => state.ownerEmail }), getActiveUser: () => ({ getEmail: () => '' }) },
    Utilities: { getUuid: () => randomUUID() },
    HtmlService: {
      createHtmlOutput(html) {
        const out = { html: String(html), title: '', meta: {}, getContent: () => out.html, setTitle(t) { out.title = t; return out; }, addMetaTag(n, c) { out.meta[n] = c; return out; } };
        return out;
      },
    },
    // 通信(HTTP)で返す文字。本物と同じく、種類は列挙値で指定する
    ContentService: {
      MimeType: enumOf('JSON', 'TEXT'),
      createTextOutput(text) {
        const out = { text: String(text), mime: 'TEXT', getContent: () => out.text, setMimeType(m) { out.mime = String(m); return out; } };
        return out;
      },
    },
    ScriptApp: { getService: () => ({ getUrl: () => state.url }) },
    Logger: { log: (m) => { state.logs.push(String(m)); } },
    __clock: () => state.now,
  };
  const ctx = vm.createContext(sandbox);
  vm.runInContext('Date.now = function () { return __clock(); };', ctx);
  vm.runInContext(buildCode(), ctx, { filename: 'Code.gs' });

  const json = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
  return {
    state,
    ctx,
    /** 画面からの呼び出し(google.script.run)と同じく、引数と戻り値は JSON にできる値だけが通る。 */
    run: (name, ...args) => json(ctx[name](...args.map(json))),
    /** URL を開いたときのページ。{title, html, boot} を返す。 */
    open(parameter = {}) {
      const out = ctx.doGet({ parameter });
      const m = /var BOOT = (.*?);<\/script>/.exec(out.html);
      return { title: out.title, html: out.html, meta: out.meta, boot: m ? JSON.parse(m[1]) : undefined };
    },
    /** 外のページからの読み込み(GET …/exec?api=…)。返ってきた文字と、その種類を返す。 */
    apiGet(parameter = {}) {
      const out = ctx.doGet({ parameter });
      return { mime: out.mime, text: out.text, json: out.text === undefined ? undefined : JSON.parse(out.text) };
    },
    /** 外のページからの送信(POST …/exec)。body は送られてきた文字そのまま。 */
    apiPost(body) {
      const out = ctx.doPost({ parameter: {}, postData: { contents: body, type: 'text/plain' } });
      return { mime: out.mime, text: out.text, json: JSON.parse(out.text) };
    },
    /** カレンダーにもとからある予定を足す。cal を省くとメインのカレンダー。 */
    addEvent(raw) { state.events.push({ id: 'pre' + (state.events.length + 1), cal: state.calendars[0].id, ...raw }); },
    /** カレンダーを足す(owned: 自分が持ち主か)。 */
    addCalendar(cal) { state.calendars.push(cal); },
    /** このシステムが作った予定だけ。 */
    created: () => state.events.filter((ev) => ev.created),
    /** 外から呼べる関数(名前が _ で終わらないトップレベル関数)の名前。 */
    publicFunctions: () => Object.keys(ctx).filter((k) => typeof ctx[k] === 'function' && !k.endsWith('_') && k !== '__clock').sort(),
  };
}
