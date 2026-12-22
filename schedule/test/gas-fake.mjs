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
    events: [], // {id, title, s, e, allDay, status, transparency, options, lockHeld}
    mails: [], // {to, subject, body}
    lockHeld: false,
    failCreateEvent: false,
    failMail: false,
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
  const calendar = {
    getEvents(start, end) {
      if (!isDate(start) || !isDate(end)) throw new Error('getEvents: 日時は Date で渡す');
      return state.events.filter((ev) => ev.s < end.getTime() && ev.e > start.getTime()).map(eventOf);
    },
    createEvent(title, start, end, options) {
      if (typeof title !== 'string' || !isDate(start) || !isDate(end)) throw new Error('createEvent: 引数の型が違う');
      if (state.failCreateEvent) throw new Error('カレンダーに書き込めません(テスト用の失敗)');
      const raw = { id: 'ev' + (state.events.length + 1) + '@google.com', title, s: start.getTime(), e: end.getTime(), options: { ...(options || {}) }, lockHeld: state.lockHeld, created: true };
      state.events.push(raw);
      return eventOf(raw);
    },
  };

  const store = {
    getProperty: (k) => (state.props.has(k) ? state.props.get(k) : null),
    setProperty(k, v) {
      if (typeof k !== 'string' || typeof v !== 'string') throw new Error('setProperty: 文字列だけ保存できる');
      if (Buffer.byteLength(v) > 9 * 1024) throw new Error('setProperty: 1件 9KB まで');
      state.props.set(k, v);
      return store;
    },
    deleteProperty(k) { state.props.delete(k); return store; },
    getProperties: () => Object.fromEntries(state.props),
  };

  const lock = {
    waitLock() { if (state.lockHeld) throw new Error('ロックを二重に取ろうとした'); state.lockHeld = true; },
    releaseLock() { state.lockHeld = false; },
  };

  const sandbox = {
    PropertiesService: { getScriptProperties: () => store },
    LockService: { getScriptLock: () => lock },
    CalendarApp: { getDefaultCalendar: () => calendar, GuestStatus, EventTransparency },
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
    /** カレンダーにもとからある予定を足す。 */
    addEvent(raw) { state.events.push({ id: 'pre' + (state.events.length + 1), ...raw }); },
    /** このシステムが作った予定だけ。 */
    created: () => state.events.filter((ev) => ev.created),
    /** 外から呼べる関数(名前が _ で終わらないトップレベル関数)の名前。 */
    publicFunctions: () => Object.keys(ctx).filter((k) => typeof ctx[k] === 'function' && !k.endsWith('_') && k !== '__clock').sort(),
  };
}
