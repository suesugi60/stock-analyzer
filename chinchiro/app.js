// ===== 表示層: 役割の判定、親機・リスナー・表示専用の画面 =====
(() => {
  'use strict';
  const L = ChinchiroLogic;
  const W = ChinchiroWidgets;
  const SY = ChinchiroSync;
  const params = new URLSearchParams(location.search);
  const $ = (id) => document.getElementById(id);
  const MOCK = params.get('mock') === '1';
  const ROOM_PARAM = (params.get('room') || '').toUpperCase();
  const ROOM_OK = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$/.test(ROOM_PARAM);
  const IS_STAGE = params.get('stage') === '1';
  const QUICK = params.get('quick') === '1'; // 演出を一瞬で終える(テスト用)
  const SHARED_UID = params.get('shareduid') === '1'; // mock で uid をタブ間で共有(テスト用)
  const KEY_HOST = 'chinchiro.host';
  const KEY_SETUP = 'chinchiro.setup';
  const KEY_MUTED = 'chinchiro.muted';
  const MAX_PRESENCE = 80; // 無料枠(同時100接続)の安全装置
  const PROXY_ROLL_MS = Number(params.get('proxy')) || 20000; // 子が反応しないとき「代わりに振る」を出すまで
  const WAIT_HOST_MS = Number(params.get('waitms')) || 6000; // 「振る」に親機が応えないとき案内を出すまで
  const WATCH_MS = Number(params.get('watchms')) || 15000;    // 親機が演出を見終わった印(state.watched)が来ないとき、諦めて振れるようにするまで

  const CHARACTERS = [
    { id: 'momotaro', name: 'ももたろう' }, { id: 'kintaro', name: 'きんたろう' }, { id: 'urashima', name: 'うらしまたろう' },
    { id: 'kaguya', name: 'かぐやひめ' }, { id: 'issun', name: 'いっすんぼうし' }, { id: 'akaoni', name: 'あかおに' },
    { id: 'aooni', name: 'あおおに' }, { id: 'inu', name: 'いぬ' }, { id: 'saru', name: 'さる' },
    { id: 'kiji', name: 'きじ' }, { id: 'kappa', name: 'かっぱ' }, { id: 'binbo', name: 'びんぼうがみ' },
  ];
  const CHAR_NAME = Object.fromEntries(CHARACTERS.map((c) => [c.id, c.name]));
  const validChar = (id) => typeof id === 'string' && Object.hasOwn(CHAR_NAME, id) && Object.hasOwn(SugorokuArt.CHAR_ART, id);
  const charArt = (id) => (validChar(id) ? SugorokuArt.CHAR_ART[id]() : SugorokuArt.CHAR_ART.binbo());
  const charName = (id) => (validChar(id) ? CHAR_NAME[id] : '');
  const COLORS = ['#ff4d4d', '#3b8cff', '#2ec27e', '#ffd93d', '#b56cff', '#ff9f1c', '#4dd4e8', '#ff7bd2'];
  const MODE_LABEL = { points: { label: '点数', hint: '持ち点から増減' }, drink: { label: '飲み', hint: '負けたら飲む' }, both: { label: '両方', hint: '点数も飲みも' } };
  const startPts = (settings) => L.startPoints(settings); // 部屋の持ち点(古い部屋は 100)

  const store = {
    get(k) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 保存できなくても動く */ } },
    del(k) { try { localStorage.removeItem(k); } catch { /* 同上 */ } },
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const safeName = (s) => String(s ?? '').trim().slice(0, 12);

  // 役名のコール: voice/<キー>.mp3(または .m4a)があればその声、無ければ端末の読み上げ。
  // ファイルは起動時に一度だけ調べ、あったものだけ登録する(同じオブジェクトを渡すので後から増やせる)。
  const voiceFiles = {};
  const voiceReady = (async () => {
    if (typeof fetch !== 'function' || location.protocol === 'file:') return;
    await Promise.all(Object.keys(ChinchiroAnim.VOICE_LINES).map(async (key) => {
      const found = await Promise.all(['mp3', 'm4a'].map(async (ext) => {
        const u = `voice/${key}.${ext}`;
        try { return (await fetch(u, { method: 'HEAD' })).ok ? u : null; } catch { return null; }
      }));
      const url = found.find(Boolean);
      if (url) voiceFiles[key] = url;
    }));
  })();
  const sounds = ChinchiroAnim.createSounds({ voiceFiles, voiceReady });
  // 消音は覚えない: 開き直したら必ず音が出る(前に消音にしたのを忘れて「最初から鳴らない」にならないように)。前の版が保存した値は消す
  store.del(KEY_MUTED);
  const stage = ChinchiroAnim.createDiceStage($('stage'), sounds);

  function show(id) {
    for (const s of document.querySelectorAll('#app > .screen')) s.hidden = s.id !== id;
    window.scrollTo(0, 0);
  }
  function setAvatar(el, charId, color) {
    const art = charArt(charId);
    el.dataset.char = validChar(charId) ? charId : '';
    el.style.setProperty('--c', color || '#2b2d5c');
    el.innerHTML = art;
  }
  function colorFor(uid) { let h = 0; for (const ch of String(uid)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return COLORS[h % COLORS.length]; }

  // ---------- デモ(演出の確認用): ?demo=1&dice=4,5,6&seed=7[&shonben=1][&remaining=2][&skip=1] ----------
  if (params.get('demo') === '1') {
    show('__none__');
    $('stage-overlay').hidden = false;
    const dice = (params.get('dice') || '1,2,3').split(',').map((x) => (x === '' ? NaN : Number(x)));
    const seed = Number(params.get('seed') || 1);
    const shonben = params.get('shonben') === '1';
    const remaining = Number(params.get('remaining') ?? 2);
    let hand = null;
    try { hand = shonben ? { ...L.SHONBEN } : L.evaluate(dice); } catch { hand = null; }
    if (!hand && !shonben && remaining === 0) hand = { ...L.NONE };
    if (params.get('intro') === '1') { // 対決スタートの演出だけ見る
      stage.playIntro({ name: '配信者', char: 'momotaro', color: '#ff4d4d' }, { name: 'リスナー', char: 'kappa', color: '#3b8cff' }, { reduced: QUICK });
      window.ChinchiroDemo = { stage };
      return;
    }
    const reach = params.get('reach'); // デモだけ: リーチの強さを固定(0〜3)
    stage.play({ dice, seed, shonben, hand }, { thrower: { name: 'デモ', char: 'momotaro', color: '#ff4d4d' }, remaining, reduced: QUICK, forceReach: reach === null ? undefined : Number(reach) });
    if (params.get('skip') === '1') stage.skip();
    window.ChinchiroDemo = { stage }; // デモ画面のコンソールから投げ直せる
    return;
  }

  // ---------- 接続 ----------
  let backend = null;
  let code = null;       // いまの部屋コード
  let room = null;       // 同期された部屋データ(rooms/{code})。親機の進行はこれを使う
  let shown = null;      // 画面に出している部屋データ。サイコロが止まるまで古いまま(先バレ防止)
  let role = null;       // 'host' | 'stage' | 'listener'
  let unsubRoom = null;

  async function connect() {
    if (MOCK) return SY.createBackend({ kind: 'mock', storage: localStorage, uidStorage: SHARED_UID ? localStorage : sessionStorage });
    return SY.createBackend({ kind: 'firebase', config: window.FIREBASE_CONFIG });
  }

  function subscribe(c) {
    if (unsubRoom) unsubRoom();
    code = c;
    unsubRoom = backend.watch(`rooms/${c}`, (r) => {
      room = r ? { ...r, state: L.normalizeState(r.state) } : r;
      const intro = room ? maybePlayIntro() : false;     // 対決スタートの登場シーン
      const started = room ? maybePlayThrow() : false; // 新しい投げは演出が終わるまで画面を更新しない
      const result = room ? maybePlayResult() : false; // 決着・引き分けの結果シーン
      if (!intro && !started && !result && !playing) shown = room;
      render();
    });
  }

  // ---------- キャラ選択画面(共通) ----------
  let pickCb = null;
  function openPick(current, title, cb) {
    pickCb = cb;
    setAvatar($('pick-avatar'), current, '#ff4d4d');
    $('pick-title').textContent = title;
    $('pick-hint').textContent = `いまは「${charName(current)}」。好きなキャラをタップしてね`;
    const grid = $('picks');
    grid.innerHTML = '';
    for (const c of CHARACTERS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'pick' + (current === c.id ? ' selected' : '');
      b.dataset.char = c.id;
      b.innerHTML = `${SugorokuArt.CHAR_ART[c.id]()}<span>${c.name}</span>`;
      b.addEventListener('click', () => { const f = pickCb; pickCb = null; f(c.id); });
      grid.appendChild(b);
    }
    show('screen-pick');
  }

  // ---------- 親機: 入口 ----------
  let setup = { name: '', char: 'momotaro', mode: 'points', unit: 10, drinkUnit: 'sip', startPoints: 100, customStart: '', table: L.DEFAULT_TABLE };
  const TABLES = Array.from({ length: L.MAX_TABLE }, (_, i) => i + 1); // 一度に対決する人数の選択肢(1〜4)
  /** 設定画面の持ち点(自由入力は 1〜99999 の整数だけ採用、それ以外は 100)。 */
  function chosenStart() {
    if (setup.startPoints !== 'custom') return L.startPoints({ startPoints: setup.startPoints });
    const raw = String($('start-custom').value ?? '').trim();
    return L.startPoints({ startPoints: /^\d+$/.test(raw) ? Number(raw) : NaN });
  }

  function renderChoices(el, items, current, onPick) {
    el.innerHTML = '';
    for (const it of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'choice';
      b.dataset[it.attr] = it.value;
      b.setAttribute('aria-pressed', String(String(it.value) === String(current)));
      b.innerHTML = `<span class="big">${esc(it.label)}</span><span class="hint">${esc(it.hint || '')}</span>`;
      b.addEventListener('click', () => { onPick(it.value); renderEntry(); });
      el.appendChild(b);
    }
  }

  function renderEntry() {
    setAvatar($('host-avatar'), setup.char, '#ff4d4d');
    if ($('host-name').value !== setup.name) $('host-name').value = setup.name;
    renderChoices($('table-choices'), TABLES.map((n) => ({ attr: 'table', value: n, label: `${n}人`, hint: n === 1 ? '1対1' : `${n}人まで同時` })), setup.table, (v) => { setup.table = Number(v); });
    renderChoices($('mode-choices'), Object.entries(MODE_LABEL).map(([k, v]) => ({ attr: 'mode', value: k, label: v.label, hint: k === 'points' ? `持ち点${chosenStart()}から` : v.hint })), setup.mode, (v) => { setup.mode = v; });
    renderChoices($('start-choices'), L.START_POINTS.map((p) => ({ attr: 'start', value: p, label: `${p}点`, hint: 'みんなこの点から' })).concat([{ attr: 'start', value: 'custom', label: '自由', hint: '好きな点' }]), setup.startPoints, (v) => { setup.startPoints = v === 'custom' ? 'custom' : Number(v); });
    $('start-custom-row').hidden = setup.startPoints !== 'custom';
    renderChoices($('unit-choices'), L.POINT_UNITS.map((u) => ({ attr: 'unit', value: u, label: `${u}点`, hint: '×倍率' })), setup.unit, (v) => { setup.unit = Number(v); });
    renderChoices($('drink-choices'), Object.entries(L.DRINK_UNITS).map(([k, v]) => ({ attr: 'drink', value: k, label: v.label, hint: '×倍率' })), setup.drinkUnit, (v) => { setup.drinkUnit = v; });
  }

  function enterHostEntry() {
    const saved = store.get(KEY_SETUP);
    if (saved && typeof saved === 'object') {
      if (typeof saved.name === 'string') setup.name = safeName(saved.name);
      if (validChar(saved.char)) setup.char = saved.char;
      if (MODE_LABEL[saved.mode]) setup.mode = saved.mode;
      if (L.POINT_UNITS.includes(saved.unit)) setup.unit = saved.unit;
      if (L.DRINK_UNITS[saved.drinkUnit]) setup.drinkUnit = saved.drinkUnit;
      if (TABLES.includes(saved.table)) setup.table = saved.table;
      if (L.START_POINTS.includes(saved.startPoints) || saved.startPoints === 'custom') setup.startPoints = saved.startPoints;
      if (typeof saved.customStart === 'string') { setup.customStart = saved.customStart; $('start-custom').value = saved.customStart; }
    }
    renderEntry();
    $('start-custom').addEventListener('input', () => { setup.customStart = $('start-custom').value; renderEntry(); });
    const prev = store.get(KEY_HOST);
    $('resume-banner').hidden = !(prev && prev.code && prev.uid === backend.uid);
    show('screen-host-entry');
  }

  async function createRoom() {
    setup.name = safeName($('host-name').value) || '配信者';
    const c = await SY.allocateRoomCode(backend);
    const start = chosenStart();
    const settings = { mode: setup.mode, unit: setup.unit, drinkUnit: setup.drinkUnit, hostName: setup.name, hostChar: setup.char, startPoints: start, table: L.tableSize({ table: setup.table }) };
    await backend.set(`rooms/${c}`, { hostUid: backend.uid, createdAt: backend.serverTimestamp(), settings, state: L.createState(start) });
    store.set(KEY_SETUP, setup);
    store.set(KEY_HOST, { code: c, uid: backend.uid });
    await enterHost(c);
  }

  // ---------- 親機: 本体 ----------
  const hostView = { root: null, refs: {} };
  const stageView = { root: null, refs: {} };
  function bind(view, root) {
    view.root = root;
    view.refs = {};
    for (const el of root.querySelectorAll('[data-ref]')) view.refs[el.dataset.ref] = el;
  }

  /** 親機は1タブだけ(同じブラウザで2つ開くと出目が食い違う)。Web Locks でロックを持ち続ける。 */
  function acquireHostLock(c) {
    if (!navigator.locks) return Promise.resolve(true);
    return new Promise((resolve) => {
      navigator.locks.request(`chinchiro-host-${c}`, { ifAvailable: true }, (lock) => {
        if (!lock) { resolve(false); return undefined; }
        resolve(true);
        return new Promise(() => {}); // ページが閉じるまで保持
      }).catch(() => resolve(true));
    });
  }

  /** ミュートでないのに効果音を鳴らせない(AudioContext が起きていない)間だけ「タップで音をオン」を出す。 */
  function updateAudioBadge() {
    const el = $('audio-badge'); if (!el) return;
    el.hidden = sounds.muted || sounds.ready || !(role === 'host' || role === 'listener');
  }
  sounds.onReadyChange(updateAudioBadge);

  async function enterHost(c) {
    if (!(await acquireHostLock(c))) {
      $('busy-code').textContent = c;
      show('screen-host-busy');
      return;
    }
    role = 'host';
    sounds.setKeepAlive(true);
    bind(hostView, $('screen-host'));
    $('match-setup').hidden = false; // 対戦の形・先に振る人を選ぶ箱(親機だけ)
    subscribe(c);
    show('screen-host');
    renderMute();
  }

  function enterStage(c) {
    role = 'stage';
    sounds.setMuted(true); // 表示専用は音なし(配信ソースで二重に鳴らさない)
    renderMute();
    const clone = $('screen-host').cloneNode(true);
    clone.id = 'screen-stage';
    for (const b of clone.querySelectorAll('button')) b.remove();
    for (const el of clone.querySelectorAll('[id]')) el.removeAttribute('id');
    $('app').appendChild(clone);
    bind(stageView, clone);
    subscribe(c);
    show('screen-stage');
  }

  function joinUrl(c) {
    const u = new URL(location.href);
    u.search = '';
    u.searchParams.set('room', c);
    if (MOCK) u.searchParams.set('mock', '1');
    return u.toString();
  }

  let qrDrawnFor = null;
  let qrLoading = false;
  function loadQrLib() {
    if (qrLoading || MOCK || window.QRCode) return;
    qrLoading = true;
    const sc = document.createElement('script');
    sc.src = 'https://cdn.jsdelivr.net/npm/qrcode@1.5.4/build/qrcode.min.js';
    sc.onload = () => render();
    sc.onerror = () => { qrLoading = false; };
    document.head.appendChild(sc);
  }
  function drawQr(view, text) {
    const canvas = view.refs.qr;
    const urlEl = view.refs.url;
    if (!canvas) return;
    if (!window.QRCode || typeof window.QRCode.toCanvas !== 'function') {
      loadQrLib();
      canvas.hidden = true;
      if (urlEl) urlEl.classList.add('big'); // QR が無いときは URL を大きく
      return;
    }
    if (qrDrawnFor === text) return;
    qrDrawnFor = text;
    canvas.hidden = false;
    if (urlEl) urlEl.classList.remove('big');
    window.QRCode.toCanvas(canvas, text, { width: 84, margin: 1 }, (err) => { if (err) { canvas.hidden = true; if (urlEl) urlEl.classList.add('big'); } });
  }

  const HOST = L.HOST; // 配信者を表す参加者の id(リスナーは自分の uid)
  /** 参加者(配信者かリスナー)の表示用の情報: 名前(非表示の人は ？？？)・キャラ・色。 */
  function card(id, rm) {
    const settings = (rm && rm.settings) || {};
    if (id === HOST) return { name: settings.hostName || '配信者', char: settings.hostChar, color: '#ff4d4d' };
    const p = ((rm && rm.players) || {})[id];
    return { name: p ? (p.hidden ? '？？？' : (p.name || 'リスナー')) : '挑戦者', char: p && validChar(p.char) ? p.char : 'binbo', color: colorFor(id) };
  }
  /** その参加者がいま部屋にいるか(配信者はいつもいる。リスナーは参加情報があってブロックされていない)。 */
  function present(id, rm) {
    if (id === HOST) return true;
    const p = ((rm && rm.players) || {})[id];
    return !!(p && !p.banned);
  }

  /** 順番待ちの並び(早く並んだ順の uid)。参加情報が無い人・ブロックした人は入れない。 */
  function queueOrder(rm) {
    const players = (rm && rm.players) || {};
    return Object.entries((rm && rm.queue) || {}).filter(([uid]) => players[uid] && !players[uid].banned)
      .sort((a, b) => (a[1].joinedAt || 0) - (b[1].joinedAt || 0)).map(([uid]) => uid);
  }

  function unitLabel(settings) { return (L.DRINK_UNITS[settings.drinkUnit] || L.DRINK_UNITS.sip).label; }

  function fighterHtml(cls, char, color, name, sub, handText, handSub, turn, extraCls = '', throwsHtml = '') {
    return `<div class="fighter ${cls} ${turn ? 'turn' : ''} ${extraCls}">
      <span class="avatar" data-char="${validChar(char) ? char : ''}" style="--c:${esc(color)}">${charArt(char)}</span>
      <div class="fname">${esc(name)}</div><div class="fsub">${esc(sub)}</div>
      <div class="fhand">${esc(handText)}${handSub ? `<small>${esc(handSub)}</small>` : ''}</div>${throwsHtml}</div>`;
  }

  function sideText(side) {
    if (!side) return ['', ''];
    if (side.hand) return [side.hand.label + (side.hand.lose || side.hand.type === 'none' ? '' : ` (×${side.hand.mult})`), `${side.throws.length}投目`];
    if (side.throws.length) return [Number.isFinite(L.MAX_THROWS) ? `目なし… あと${L.MAX_THROWS - side.throws.length}投` : '目なし… 振り直し', `${side.throws.length}投目`];
    return ['', ''];
  }

  /** トーナメントに出る人(順番待ちの先頭から。「配信者も出る」なら配信者も)。 */
  function tourEntrants(rm) {
    const hostIn = !!((rm && rm.settings) || {}).tourHost;
    const ids = queueOrder(rm).slice(0, L.MAX_TOUR - (hostIn ? 1 : 0));
    return hostIn ? [HOST, ...ids] : ids;
  }

  /**
   * 「対決スタート」で始まる対戦の顔ぶれ。無ければ null。
   * { kind: 'host'|'guest'|'tour', ids: 出る人, def: 何も選ばなければ親(先に振る人)になる人, r, i(トーナメントの試合) }
   */
  function nextPlan(rm) {
    const st = rm.state;
    const settings = rm.settings || {};
    if (st.tour) { // トーナメント中: 表の次の試合
      const nx = st.tour.champ ? null : L.tourNext(st.tour);
      if (!nx) return null;
      const c = st.tour.rounds[nx.r][nx.i];
      return { kind: 'tour', ids: [c.a, c.b], def: c.a, r: nx.r, i: nx.i };
    }
    const mode = L.vsMode(settings);
    if (mode === 'tour') return null; // 「トーナメント開始」を待っている
    const q = queueOrder(rm);
    if (mode === 'guest') { // リスナー同士: 親1人 + 相手(卓の人数まで)
      const ids = q.slice(0, L.tableSize(settings) + 1);
      return ids.length >= 2 ? { kind: 'guest', ids, def: ids[0] } : null;
    }
    const kids = q.slice(0, L.tableSize(settings));
    if (!kids.length) return null;
    return { kind: 'host', ids: [HOST, ...kids], def: settings.first === 'guest' ? kids[0] : HOST };
  }
  /** 「もう一回」の顔ぶれ(いまの対戦と同じ人たち。いなくなった人・ブロックした人は外す)。トーナメントの試合はもう一回できない。 */
  function rematchPlan(rm) {
    const m = rm.state.match;
    if (!m || m.tour || rm.state.tour) return null;
    const pu = L.parentOf(m);
    const ids = [pu, ...m.uids].filter((id) => present(id, rm));
    if (ids.length < 2) return null;
    return { kind: 'again', ids, def: ids.includes(pu) ? pu : ids[0] };
  }
  /**
   * その顔ぶれで親(先に振る人)になる人。親機で名前をタップして選んだ人(settings.pick)がいればその人、いなければ決まりどおり。
   * 選んだ人は settings に入れてあるので、スマホや表示専用の画面の「次の対決」にも同じ人が出る。対戦を始めたら消す。
   */
  function planParent(plan, rm) {
    const pick = ((rm && rm.settings) || {}).pick;
    return typeof pick === 'string' && plan.ids.includes(pick) ? pick : plan.def;
  }

  /** ロビーの対戦の場: 次に対決する人(左 = 先に振る人、右 = 相手)と案内の文。left/right は参加者の id、null は「まだいない」。 */
  function lobbyView(rm, readonly) {
    const st = rm.state;
    const settings = rm.settings || {};
    const q = queueOrder(rm);
    if (st.tour && st.tour.champ) return { left: st.tour.champ, right: undefined, leftSub: '🏆 優勝', center: '🏆', status: `${card(st.tour.champ, rm).name} の優勝!` };
    const plan = nextPlan(rm); // 次に始まる対戦の顔ぶれ(無ければ null)
    const first = plan ? planParent(plan, rm) : null; // 先に振る人(親機で選んだ人がいればその人)
    const other = plan ? plan.ids.find((id) => id !== first) : null;
    if (st.tour) {
      if (!plan) return { left: null, right: null, status: 'トーナメント中' };
      return { left: first, right: other, leftSub: '次の試合・先に振る', rightSub: '次の試合', status: `次の試合: ${L.tourRoundName(st.tour, plan.r)}` };
    }
    const mode = L.vsMode(settings);
    if (mode === 'tour') {
      const n = tourEntrants(rm).length;
      const hostIn = !!settings.tourHost;
      return { left: hostIn ? HOST : null, right: null, leftSub: hostIn ? '出場' : '順番待ちから', rightSub: '順番待ちから',
        status: n >= 2 ? (readonly ? `トーナメントの受付中(いま${n}人)` : `「トーナメント開始」で ${n}人の勝ち抜き戦`) : 'トーナメント: 2人そろうと始められます' };
    }
    if (mode === 'guest') {
      const n = Math.min(q.length, L.tableSize(settings) + 1);
      return { left: plan ? first : q[0] || null, right: plan ? other : null, leftSub: plan ? '親(先に振る)' : '次の対決', rightSub: plan ? '子' : '順番待ちから',
        status: n >= 2 ? (readonly ? '次の対決を待っています' : n > 2 ? `「対決スタート」でリスナー${n}人の対決` : '「対決スタート」でリスナー同士の対決') : q.length ? 'リスナー同士: あと1人並ぶと始められます' : '挑戦者を待っています' };
    }
    const n = Math.min(q.length, L.tableSize(settings));
    const status = Object.keys(rm.queue || {}).length ? (readonly ? '次の対決を待っています' : n > 1 ? `「対決スタート」で先頭の${n}人と同時に対決` : '「対決スタート」で先頭の人と対決') : '挑戦者を待っています';
    // 挑戦者が先に振る(親)とき: 左 = その挑戦者、右 = 配信者。ふだん(配信者が親)は今までどおり
    if (plan && first !== HOST) return { left: first, right: HOST, leftSub: '親(先に振る)', rightSub: '子', status };
    return { left: HOST, right: null, leftSub: '親', rightSub: '順番待ちから', status };
  }

  /** 複数人対戦の、子1人ぶんの行(キャラ・名前・役・投げた目・勝ち負け)。 */
  function kidRowHtml(uid, rm) {
    const st = rm.state;
    const m = st.match;
    const settings = rm.settings || {};
    const c = card(uid, rm);
    const side = m.kids[uid];
    const row = L.rowFor(m, uid, settings); // 勝負が決まっていれば結果
    const out = row ? W.kidOutcome(row, settings) : null;
    const turn = L.currentChild(st) === uid;
    const hand = sideText(side)[0] || (row ? '(振らずに勝ち)' : '');
    const badge = out ? `<b>${esc(out.label)}</b>${out.detail ? `<small>${esc(out.detail)}</small>` : ''}` : turn ? '<b>振る番</b>' : '<small>待ち</small>';
    return `<div class="kid${turn ? ' turn' : ''}${out ? ` ${out.cls}` : ''}${uid === backend.uid ? ' me' : ''}">` +
      `<span class="avatar" data-char="${validChar(c.char) ? c.char : ''}" style="--c:${esc(c.color)}">${charArt(c.char)}</span>` +
      `<div class="kmain"><div class="kname">${esc(c.name)}</div><div class="khand">${esc(hand)}</div>${W.throwsHtml(side.throws)}</div>` +
      `<div class="kout">${badge}</div></div>`;
  }

  let confettiSeq = null;
  function showConfetti() {
    const box = $('confetti');
    box.innerHTML = '';
    const colors = ['#ff4d4d', '#3b8cff', '#2ec27e', '#ffd93d', '#b56cff', '#ff9f1c', '#fff'];
    for (let i = 0; i < 50; i++) {
      const piece = document.createElement('i');
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = `${Math.random() * 1.2}s`;
      piece.style.animationDuration = `${2.2 + Math.random() * 1.4}s`;
      piece.style.transform = `rotate(${Math.random() * 360}deg)`;
      box.appendChild(piece);
    }
    box.hidden = false;
  }

  // 点数のカウントアップ(前回の値から動かす。QUICK や動きを減らす設定では即表示)
  const lastNums = new WeakMap();
  function animateNums(root) {
    for (const el of root.querySelectorAll('.num[data-v]')) {
      const to = Number(el.dataset.v);
      const key = root.id || root.dataset.ref || 'x';
      const prev = lastNums.get(root) || {};
      const from = prev[key + el.dataset.k] ?? to;
      prev[key + el.dataset.k] = to;
      lastNums.set(root, prev);
      if (QUICK || matchMedia('(prefers-reduced-motion: reduce)').matches || from === to) el.textContent = String(to);
      else ChinchiroAnim.countUp(el, from, to, 700);
    }
  }

  function renderBoard(view, readonly) {
    if (!view.root || !shown) return;
    const room = shown; // 画面用(演出が終わるまで古い状態)
    const r = view.refs;
    const st = room.state || L.createState();
    const settings = room.settings || {};
    const players = room.players || {};
    if (r.code) r.code.textContent = code;
    if (r.url) r.url.textContent = joinUrl(code);
    if (r.qr) drawQr(view, joinUrl(code));
    // 配信者の成績
    if (r.record) {
      const h = st.host || {};
      const parts = [];
      if (settings.mode !== 'drink') parts.push(`<span class="num" data-v="${h.points ?? startPts(settings)}">${h.points ?? startPts(settings)}</span>点`);
      parts.push(`${h.wins ?? 0}勝${h.losses ?? 0}敗`);
      if (settings.mode !== 'points') parts.push(`飲んだ ${esc(unitLabel(settings))} × ${h.drinks ?? 0}`);
      r.record.innerHTML = `${esc(settings.hostName || '配信者')}<small>${parts.join(' ・ ')}</small>`;
      animateNums(r.record);
    }
    // 対戦の場(左 = 親・先に振る人、右 = 子)
    if (r.arena) {
      const m = st.match;
      const tour = st.tour || null;
      const pu = m ? L.parentOf(m) : HOST;
      const uids = m ? m.uids : [];
      const multi = uids.length > 1; // 2人以上で同時に対決
      const turn = L.turnOf(st);
      const P = card(pu, room);
      const kidId = uids.length ? uids[0] : null;
      const K = kidId && (kidId === HOST || players[kidId]) ? card(kidId, room) : null; // 1対1のときの相手
      const childName = K ? K.name : '挑戦者';
      const kid = m && kidId ? m.kids[kidId] : null;
      const [ph, phs] = sideText(m && m.parent);
      const [ch, chs] = sideText(kid);
      let center = '<div class="vs">VS</div>';
      let status = '';
      let drink = '';
      let note = '';
      let parentWon = false;
      const lobby = st.phase === 'lobby' ? lobbyView(room, readonly) : null;
      if (lobby) { status = lobby.status; if (lobby.center) center = `<div class="vs">${esc(lobby.center)}</div>`; }
      else if (st.phase === 'parent') status = (m.round > 1 && m.parent.throws.length === 0 ? `引き分け → もう一度! (${m.round}${m.tour ? '回目' : '回戦'}) ` : '') + (pu === HOST ? '親' : `${P.name} さん(親)`) + `の番(${m.parent.throws.length + 1}/${L.MAX_THROWS}投)`;
      else if (st.phase === 'child') status = `${turn ? card(turn.uid, room).name : childName} さんの番(${(turn ? m.kids[turn.uid].throws.length : 0) + 1}/${L.MAX_THROWS}投)`;
      else if (st.phase === 'result' && st.result && m) {
        const res = st.result;
        const sum = multi ? W.multiSummary(res, P.name, settings, { kidsLabel: pu === HOST ? '挑戦者' : '子' }) : W.resultSummary(res, { host: P.name, child: childName }, settings);
        center = `<div class="win-name">${esc(sum.headline)}</div><div class="why">${esc(sum.why)}</div>`;
        status = '';
        drink = sum.pay;
        parentWon = multi ? sum.kind === 'parent' : res.winner === 'parent';
        if (m.tour && tour && !multi) { // トーナメントの試合: 勝った人がどこへ進むか
          const w = res.winner === 'parent' ? pu : kidId;
          note = tour.champ ? `🏆 ${card(tour.champ, room).name} 優勝!` : `${card(w, room).name} が ${L.tourRoundName(tour, m.tour.r + 1)}へ`;
        }
      } else if (st.phase === 'closed') status = '部屋は閉じました';
      const res = st.phase === 'result' ? st.result : null;
      // この2人のこれまでの戦歴(親から見た勝ち負け)。複数人のときは右の「戦歴」で見る
      let h2h = '';
      if (K && !multi) {
        const rec = W.pairRecord(st.vs, players, pu, kidId);
        h2h = rec.w + rec.l > 0 ? `<span class="h2h">これまで ${esc(P.name)} の <b>${rec.w}勝${rec.l}敗</b></span>` : '<span class="h2h">はじめての対戦</span>';
      }
      const empty = (cls, sub) => fighterHtml(`${cls} empty`, 'binbo', '#ccc', '挑戦者', sub || '順番待ちから', '', '', false);
      const seat = (cls, id, sub) => { if (!id) return empty(cls, sub); const c = card(id, room); return fighterHtml(cls, c.char, c.color, c.name, sub || '', '', '', false); };
      let left;
      let right;
      if (lobby) { // 次に対決する人
        left = seat('host', lobby.left, lobby.leftSub);
        right = lobby.right === undefined ? '<div class="fighter child none"></div>' : seat('child', lobby.right, lobby.rightSub);
      } else {
        left = fighterHtml('host', P.char, P.color, P.name, '親', ph, phs, st.phase === 'parent', parentWon ? 'winner' : '', W.throwsHtml(m && m.parent.throws));
        const again = m && m.round > 1 ? (m.tour ? `(${m.round}回目)` : `(${m.round}回戦)`) : '';
        right = multi
          ? `<div class="kids">${uids.map((uid) => kidRowHtml(uid, room)).join('')}</div>`
          : K
            ? fighterHtml('child', K.char, K.color, childName, `${pu === HOST ? '挑戦者' : '子'} ${again}`, ch, chs, st.phase === 'child', res && res.winner === 'child' ? 'winner' : '', W.throwsHtml(kid && kid.throws))
            : empty('child');
      }
      const arenaHtml = left +
        `<div class="center">${center}<span class="status">${esc(status)}</span>${drink ? `<span class="drink">${esc(drink)}</span>` : ''}${note ? `<span class="tnote">${esc(note)}</span>` : ''}${h2h}</div>` + right;
      r.arena.classList.toggle('multi', multi);
      if (r.arena.dataset.last !== arenaHtml) { r.arena.innerHTML = arenaHtml; r.arena.dataset.last = arenaHtml; }
    }
    // トーナメント表
    if (r.bracket) {
      const tour = st.tour || null;
      const inPlay = st.match && st.match.tour && st.phase !== 'lobby';
      const html = tour ? W.bracketHtml(tour, (id) => card(id, room).name, { now: inPlay ? st.match.tour : L.tourNext(tour), me: role === 'host' ? HOST : role === 'listener' ? backend.uid : undefined }) : '';
      r.bracket.hidden = !html;
      if (r.bracket.dataset.last !== html) { r.bracket.innerHTML = html; r.bracket.dataset.last = html; }
    }
    if (r.legend && !r.legend.innerHTML) r.legend.innerHTML = W.legendHtml();
    if (r.log) {
      const logHtml = W.logHtml(st.log, { meUid: backend.uid, players, settings });
      if (r.log.dataset.last !== logHtml) { r.log.innerHTML = logHtml; r.log.dataset.last = logHtml; }
    }
    // 結果の紙吹雪(全端末。結果ごとに1回)
    if (st.phase === 'result' && st.result && L.resultRows(st.result).some((x) => x.winner !== 'draw')) {
      if (confettiSeq !== st.seq) { confettiSeq = st.seq; showConfetti(); }
    } else if (!$('confetti').hidden) {
      $('confetti').hidden = true;
      $('confetti').innerHTML = '';
    }
    // 順番待ち
    if (r.queue) {
      const q = queueOrder(room);
      const table = L.tableSize(settings);
      const vsMode = L.vsMode(settings);
      // 次の対決に入る人数(順番待ちの先頭から)と、その説明
      const nextN = st.tour ? 0 : vsMode === 'tour' ? L.MAX_TOUR - (settings.tourHost ? 1 : 0) : vsMode === 'guest' ? table + 1 : table;
      const noteText = st.tour ? 'トーナメント中(並ぶと次の回に出られます)' : vsMode === 'tour' ? 'トーナメント: 並んでいる人が出ます' : vsMode === 'guest' ? `リスナー同士: 親1人 対 ${table}人まで` : table > 1 ? `一度に${table}人まで対決` : '1人ずつ対決';
      if (r['table-note']) r['table-note'].textContent = noteText;
      r.queue.innerHTML = q.length ? '' : '<div class="empty-note">まだ誰もいません。QR か URL から参加してもらおう</div>';
      q.forEach((uid, i) => {
        const p = players[uid];
        const row = document.createElement('div');
        row.className = 'queue-row' + (i < nextN ? ' next' : ''); // 次の対決に入る人
        row.dataset.uid = uid;
        const pts = settings.mode !== 'drink' ? `${p.points ?? startPts(settings)}点` : `${p.wins ?? 0}勝${p.losses ?? 0}敗`;
        row.innerHTML = `<span class="rno">${i + 1}</span><span class="avatar sm" style="--c:${colorFor(uid)}">${charArt(p.char)}</span>` +
          `<span class="qname">${p.hidden ? '？？？' : esc(p.name || 'リスナー')}${p.online === false ? ' <span class="offline">オフライン</span>' : ''}</span><span class="qpts">${esc(pts)}</span>`;
        if (!readonly) row.insertAdjacentHTML('beforeend', `<span class="qacts"><button class="btn skip" data-act="skip">飛ばす</button><button class="btn hide" data-act="hide">${p.hidden ? '表示' : '非表示'}</button><button class="btn ban" data-act="ban">ブロック</button></span>`);
        r.queue.appendChild(row);
      });
    }
    // 戦歴(誰が誰に何勝何敗か。配信者の組は配信者から見た勝ち負け。いま対戦している組は色を付ける)
    if (r.versus) {
      const live = st.match && (st.phase === 'parent' || st.phase === 'child' || st.phase === 'result');
      const pu = live ? L.parentOf(st.match) : null;
      const kids = live ? st.match.uids : [];
      const now = (v) => !!live && ((v.a === pu && kids.includes(v.b)) || (v.b === pu && kids.includes(v.a)));
      const list = W.versusRows(st.vs, players, { name: settings.hostName || '配信者', char: settings.hostChar });
      const firstPair = list.findIndex((v) => !v.host); // リスナー同士の組はここから(配信者の組が先に並ぶ)
      const html = list.length
        ? list.map((v, i) => (v.host
          ? `<div class="rank-row2${now(v) ? ' now' : ''}"><span class="avatar sm" style="--c:${colorFor(v.b)}">${charArt(v.bChar)}</span><span class="qname">${esc(v.bName)}</span><span class="vrec">${v.w}勝${v.l}敗</span></div>`
          : `${i === firstPair ? '<div class="vsub">リスナー同士</div>' : ''}<div class="rank-row2 pair${now(v) ? ' now' : ''}"><span class="avatar sm" style="--c:${colorFor(v.a)}">${charArt(v.aChar)}</span><span class="qname">${esc(v.aName)} <small>対</small> ${esc(v.bName)}</span><span class="vrec">${esc(v.aName)} の ${v.w}勝${v.l}敗</span></div>`)).join('')
        : '<div class="empty-note">まだ対戦がありません</div>';
      if (r.versus.dataset.last !== html) { r.versus.innerHTML = html; r.versus.dataset.last = html; }
    }
    // ランキング(点数モード)
    if (r['ranking-box']) r['ranking-box'].hidden = settings.mode === 'drink';
    if (r.ranking && settings.mode !== 'drink') {
      const rows = Object.entries(players).filter(([, p]) => !p.hidden && !p.banned && p.points !== undefined)
        .map(([uid, p]) => ({ uid, name: p.name, points: p.points, char: p.char }));
      rows.sort((a, b) => b.points - a.points);
      const hostRow = { uid: 'host', name: settings.hostName || '配信者', points: (st.host || {}).points ?? startPts(settings), char: settings.hostChar, host: true };
      const top = rows.slice(0, 10);
      const all = rows.concat([hostRow]).sort((a, b) => b.points - a.points);
      const hostRank = all.findIndex((p) => p.host) + 1;
      const shown = top.concat([{ ...hostRow, rankNo: hostRank }]).sort((a, b) => b.points - a.points);
      r.ranking.innerHTML = shown.map((p, i) => `<div class="rank-row2"><span class="rno">${p.rankNo || i + 1}</span><span class="avatar sm" style="--c:${p.host ? '#ff4d4d' : colorFor(p.uid)}">${charArt(p.char)}</span><span class="qname">${esc(p.name || 'リスナー')}${p.host ? ' (配信者)' : ''}</span><span class="qpts">${p.points}点</span></div>`).join('');
    }
  }

  let childTurnKey = null;
  let childTurnSince = 0;
  let proxyTimer = null;
  const VS_LABEL = { host: '配信者 対 リスナー', guest: 'リスナー同士', tour: 'トーナメント' };
  function setHtml(el, html) { if (el.dataset.last !== html) { el.innerHTML = html; el.dataset.last = html; } }
  function renderHostControls() {
    if (role !== 'host' || !shown) return;
    const room = shown;
    const st = room.state || {};
    const settings = room.settings || {};
    const players = room.players || {};
    const mode = L.vsMode(settings);
    const table = L.tableSize(settings);
    const tour = st.tour || null;
    const m = st.match;
    const turn = L.turnOf(st);
    const lobby = st.phase === 'lobby';
    const result = st.phase === 'result';
    const inPlay = st.phase === 'parent' || st.phase === 'child';
    const plan = lobby ? nextPlan(room) : result ? rematchPlan(room) : null; // 次に始められる対戦の顔ぶれ
    const kidsN = plan ? plan.ids.length - 1 : 0;
    // 対決スタート(トーナメント中は「試合スタート」)
    $('start-match').hidden = playing || !(lobby && plan);
    $('start-match').textContent = !plan ? '対決スタート'
      : plan.kind === 'tour' ? `試合スタート(${L.tourRoundName(tour, plan.r)})`
        : plan.kind === 'guest' ? (kidsN > 1 ? `対決スタート(親1人 対 ${kidsN}人)` : '対決スタート')
          : kidsN > 1 ? `対決スタート(${kidsN}人と同時に)` : '対決スタート';
    // トーナメント開始・終える
    const entrants = mode === 'tour' && !tour ? tourEntrants(room) : [];
    $('tour-start').hidden = playing || !(lobby && mode === 'tour' && !tour && entrants.length >= 2);
    $('tour-start').textContent = `トーナメント開始(${entrants.length}人)`;
    $('tour-end').hidden = playing || !(tour && (lobby || result));
    $('tour-end').textContent = tour && tour.champ ? 'トーナメントを終える' : 'トーナメントを中止';
    $('tour-end').classList.toggle('btn-primary', !!(tour && tour.champ && lobby));
    // 対戦の形(対戦中・トーナメント中は変えられない)
    setHtml($('mode-pick'), '<span>対戦の形</span>' + L.VS_MODES.map((k) => `<button type="button" class="btn tbtn" data-vs="${k}" aria-pressed="${k === mode}"${inPlay || tour ? ' disabled' : ''}>${VS_LABEL[k]}</button>`).join(''));
    // トーナメントの受付: 配信者も出るか
    const tourSetup = lobby && mode === 'tour' && !tour;
    $('tour-setup').hidden = !tourSetup;
    if (tourSetup) setHtml($('tour-setup'), '<span>配信者も出る?</span>' + [[true, '出る'], [false, '出ない(進行だけ)']].map(([v, label]) => `<button type="button" class="btn tbtn" data-tourhost="${v ? 1 : 0}" aria-pressed="${!!settings.tourHost === v}">${label}</button>`).join(''));
    // 先に振る人(親)を選ぶ: 次の対戦(ロビー)と、もう一回(結果)の顔ぶれ
    $('lineup').hidden = playing || !plan;
    if (plan) {
      const first = planParent(plan, room);
      const label = plan.kind === 'again' ? 'もう一回するときに先に振る人(親)' : plan.kind === 'tour' ? `次の試合(${L.tourRoundName(tour, plan.r)})で先に振る人(親)` : '先に振る人(親)';
      setHtml($('lineup'), `<span>${label} <small>名前をタップで変える</small></span>` + plan.ids.map((id) => `<button type="button" class="btn tbtn chip" data-first="${esc(id)}" aria-pressed="${id === first}">${id === first ? '🎲 ' : ''}${esc(card(id, room).name)}<small>${id === first ? '先攻(親)' : '後攻'}</small></button>`).join(''));
    }
    // 一度に対決する人数(いつでも変えられる。次の「対決スタート」から効く)。トーナメントは1対1なので出さない
    const tp = $('table-pick');
    tp.hidden = mode === 'tour';
    setHtml(tp, `<span>${mode === 'guest' ? '親の相手の人数(リスナー同士)' : '一度に対決する人数'}</span>` + TABLES.map((n) => `<button type="button" class="btn tbtn" data-table="${n}" aria-pressed="${n === table}">${n}人</button>`).join(''));
    // 振る(配信者の番)・代わりに振る(リスナーの番)
    $('host-roll').hidden = playing || !(turn && turn.uid === HOST);
    if (turn && turn.uid !== HOST) {
      const key = String(st.seq);
      if (childTurnKey !== key) {
        childTurnKey = key;
        childTurnSince = Date.now();
        clearTimeout(proxyTimer);
        proxyTimer = setTimeout(renderHostControls, PROXY_ROLL_MS + 50);
      }
      const gone = !!(players[turn.uid] && players[turn.uid].online === false); // 接続が切れている人は待たない
      $('roll-for-child').hidden = playing || (!gone && Date.now() - childTurnSince < PROXY_ROLL_MS);
    } else {
      childTurnKey = null;
      $('roll-for-child').hidden = true;
    }
    const tourMatch = !!(m && m.tour && tour);
    $('next-match').hidden = playing || !result;
    $('next-match').textContent = !tourMatch ? '次の挑戦者' : tour.champ ? '表にもどる' : '次の試合へ';
    $('rematch').hidden = playing || !result || !plan;
    $('rematch').textContent = kidsN > 1 ? '同じメンバーでもう一回' : '同じ人ともう一回';
    $('reset-scores').hidden = playing || !(lobby || result);
  }

  function renderMute() {
    const b = $('mute');
    b.textContent = sounds.muted ? '🔇 消音中' : '🔊'; // 消音中は文字と色ではっきり見せる(絵文字だけだと気づきにくい)
    b.classList.toggle('muted', sounds.muted);
    b.setAttribute('aria-pressed', String(sounds.muted));
    $('stage-overlay').dataset.muted = String(sounds.muted);
    updateAudioBadge();
  }

  function render() {
    if (!room) {
      if (role === 'stage' && stageView.refs.arena) stageView.refs.arena.innerHTML = '<div class="empty-note">この部屋は見つかりません</div>';
      return;
    }
    if (!shown) shown = room;
    // リスナーの「振る」要求は、親機が自分の演出を見終わってから処理する(演出の途中で相手の番にならない)
    if (role === 'host' && !playing) hostQueue = hostQueue.then(processActions).catch((e) => console.warn('要求の処理に失敗', e));
    if (role === 'host') { renderBoard(hostView, false); renderHostControls(); markWatched(); }
    if (role === 'stage') renderBoard(stageView, true);
    if (role === 'listener') { renderBoard(listenerView, true); renderListener(); }
  }

  // ---------- 親機: 荒らし対策(飛ばす・非表示・ブロック) ----------
  async function moderate(act, uid) {
    if (act === 'skip') await backend.remove(`rooms/${code}/queue/${uid}`);
    if (act === 'hide') { const p = (room.players || {})[uid] || {}; await backend.update(`rooms/${code}/players/${uid}`, { hidden: !p.hidden }); }
    if (act === 'ban') { await backend.update(`rooms/${code}/players/${uid}`, { banned: true }); await backend.remove(`rooms/${code}/queue/${uid}`); }
  }

  // ---------- リスナー ----------
  const listenerView = { root: null, refs: {} };
  let join = { name: '', char: 'momotaro' };
  let joined = false; // 列に並んだことがある(online を管理する)
  let lastTurnKey = null;
  const keyListener = () => `chinchiro.listener.${code}`;

  function renderJoin() {
    $('join-code').textContent = code;
    setAvatar($('join-avatar'), join.char, colorFor(backend.uid));
    if ($('join-name').value !== join.name) $('join-name').value = join.name;
  }

  let joinSettings = null; // 参加画面(まだ room を購読していない)でルール表に使う、その部屋の設定
  async function enterListenerEntry(c) {
    role = 'listener';
    code = c;
    const r = await backend.get(`rooms/${c}`);
    if (!r || !r.hostUid) { show('screen-notfound'); return; }
    joinSettings = r.settings || null;
    const joinTable = L.tableSize(joinSettings);
    const joinMode = L.vsMode(joinSettings);
    $('join-note').textContent = joinMode === 'tour' ? 'トーナメント(1対1の勝ち抜き戦)に出よう!'
      : joinMode === 'guest' ? (joinTable > 1 ? `リスナー同士でチンチロ対決!(親1人 対 ${joinTable}人まで)` : 'リスナー同士で1対1のチンチロ対決!')
        : joinTable > 1 ? `配信者(親)と、最大${joinTable}人で同時にチンチロ対決!` : '配信者と1対1でチンチロ対決!';
    const me = (r.players || {})[backend.uid];
    if (me && me.banned) { show('screen-banned'); return; }
    const presence = Object.keys(r.presence || {}).length;
    if (!me && presence > MAX_PRESENCE) { show('screen-full'); return; }
    // 接続のたび(初回と回線が戻ったとき)に presence/online を立て直し、切断時の後始末を登録し直す
    backend.onConnected(async (ok) => {
      if (!ok) return;
      try {
        await backend.set(`rooms/${c}/presence/${backend.uid}`, true);
        await backend.onDisconnectRemove(`rooms/${c}/presence/${backend.uid}`);
        if (joined) {
          await backend.update(`rooms/${c}/players/${backend.uid}`, { online: true });
          await backend.onDisconnectSet(`rooms/${c}/players/${backend.uid}/online`, false);
        }
      } catch (e) { console.warn('presence の更新に失敗', e); }
    });
    if (me) { // 再読み込み: 参加済みなら自分の画面へ直接戻る
      joined = true;
      await backend.update(`rooms/${c}/players/${backend.uid}`, { online: true });
      await backend.onDisconnectSet(`rooms/${c}/players/${backend.uid}/online`, false);
      enterListener(c);
      return;
    }
    const saved = store.get(keyListener());
    if (saved && typeof saved === 'object') { join.name = safeName(saved.name); if (validChar(saved.char)) join.char = saved.char; }
    renderJoin();
    show('screen-join');
  }

  async function challenge() {
    join.name = safeName($('join-name').value) || 'リスナー';
    const base = `rooms/${code}/players/${backend.uid}`;
    await backend.update(base, { name: join.name, char: join.char, joinedAt: backend.serverTimestamp(), online: true });
    await backend.set(`rooms/${code}/queue/${backend.uid}`, { joinedAt: backend.serverTimestamp() });
    await backend.onDisconnectSet(`${base}/online`, false);
    joined = true;
    store.set(keyListener(), join);
    enterListener(code);
  }

  async function requeue() {
    await backend.set(`rooms/${code}/queue/${backend.uid}`, { joinedAt: backend.serverTimestamp() });
  }

  function enterListener(c) {
    role = 'listener';
    bind(listenerView, $('screen-listener'));
    subscribe(c);
    show('screen-listener');
  }

  function renderListener() {
    if (!shown) return;
    const room = shown;
    const me = (room.players || {})[backend.uid] || null;
    const st = room.state || {};
    const settings = room.settings || {};
    if (me && me.banned) { show('screen-banned'); return; }
    if (st.phase === 'closed') { show('screen-closed'); return; }
    const queue = queueOrder(room);
    const pos = queue.indexOf(backend.uid);
    const m = st.match;
    const myId = backend.uid;
    const pu = m ? L.parentOf(m) : null;
    const amParent = !!(m && pu === myId); // 自分が親(先に振る人)
    const inMatch = !!(m && (amParent || m.uids.includes(myId)));
    const multi = !!(m && m.uids.length > 1);
    const turn = L.turnOf(st); // いま振る番の人
    const turnName = turn ? card(turn.uid, room).name : '';
    const table = L.tableSize(settings);
    const vsMode = L.vsMode(settings);
    const tourSt = st.tour ? L.tourStatus(st.tour, myId) : null; // トーナメントでの自分: 勝ち残り・敗退・優勝
    sounds.setKeepAlive(!!inMatch); // 自分の対戦中だけ無音ループ(見ているだけの人の音楽を止めない)
    updateAudioBadge();
    let status = '見るだけ';
    const myTurn = !!(inMatch && turn && turn.uid === myId);
    if (inMatch) {
      const again = m.round > 1 && m.parent.throws.length === 0 ? '引き分け! もう一度。' : '';
      const order = m.uids.indexOf(myId) + 1; // 子の中で何番目に振るか
      if (myTurn) status = amParent ? `${again}あなたの番!(親・先に振る)` : 'あなたの番!';
      else if (st.phase === 'parent') {
        const base = pu === HOST ? '親が振っています…' : `${card(pu, room).name} さん(親)が振っています…`;
        status = again ? again + base : multi ? `${base}(あなたは ${order}番目に振ります)` : base;
      } else if (st.phase === 'child') {
        const mine = amParent ? null : L.rowFor(m, myId, settings); // 自分の勝負がもう決まっていれば結果
        status = amParent ? `${turnName} さんが振っています…` : mine ? `${myResultText(mine, settings, true)} ほかの人が振っています…` : `${turnName} さんの番(あなたは ${order}番目)`;
      } else status = '結果';
    } else if (tourSt === 'champ') status = '🏆 優勝! おめでとう!';
    else if (tourSt === 'in') {
      const nx = L.tourNext(st.tour);
      const c = nx ? st.tour.rounds[nx.r][nx.i] : null;
      status = c && (c.a === myId || c.b === myId) ? `次はあなたの試合です!(${L.tourRoundName(st.tour, nx.r)})` : 'トーナメント: 自分の試合を待っています';
    } else if (pos >= 0) {
      const nextN = st.tour ? 0 : vsMode === 'tour' ? L.MAX_TOUR - (settings.tourHost ? 1 : 0) : vsMode === 'guest' ? table + 1 : table;
      status = `あなたは ${pos + 1} 番目` + (pos >= nextN ? '' : vsMode === 'tour' ? '(トーナメントに出ます)' : vsMode === 'guest' || table > 1 ? '(次の対決に入ります)' : '');
    } else if (tourSt === 'out') status = 'トーナメント敗退… おつかれさま!';
    else if (me) status = '順番待ちから抜けています';
    $('my-status').textContent = status;
    const box = document.querySelector('.mystatus');
    box.classList.toggle('turn', myTurn);
    const turnKey = myTurn ? `${st.seq}` : null;
    if (turnKey && turnKey !== lastTurnKey) { try { navigator.vibrate?.(200); } catch { /* 非対応 */ } sounds.roll(); }
    lastTurnKey = turnKey;
    if (me) {
      setAvatar($('my-avatar'), me.char, colorFor(backend.uid));
      $('my-avatar').hidden = false;
      const parts = [];
      if (settings.mode !== 'drink') parts.push(`<span class="num" data-v="${me.points ?? startPts(settings)}">${me.points ?? startPts(settings)}</span>点`);
      parts.push(`${me.wins ?? 0}勝${me.losses ?? 0}敗`);
      if (settings.mode !== 'points') parts.push(`飲んだ ${esc(unitLabel(settings))} × ${me.drinks ?? 0}`);
      $('my-record').innerHTML = `${esc(me.name || 'リスナー')} ・ ${parts.join(' ・ ')}`;
      animateNums($('my-record'));
    } else {
      $('my-avatar').hidden = true;
      $('my-record').textContent = '';
    }
    if (inMatch && st.phase === 'result' && st.result) {
      const rows = L.resultRows(st.result);
      let text = '';
      if (amParent && multi) { // 親として複数人と勝負した: 何勝何敗か
        const w = rows.filter((x) => x.winner === 'parent').length;
        const l = rows.filter((x) => x.winner === 'child').length;
        text = `あなた(親)は ${w}勝${l}敗`;
      } else {
        const res = amParent ? rows[0] : rows.find((x) => x.childUid === myId);
        if (res) text = myResultText(res, settings, multi, amParent);
      }
      if (text && m.tour && st.tour && !multi) { // トーナメント: 勝ったら次へ、最後まで勝ったら優勝
        const won = L.tourStatus(st.tour, myId);
        text += won === 'champ' ? ' 🏆 優勝!' : won === 'in' ? ` ${L.tourRoundName(st.tour, m.tour.r + 1)}へ進みます` : '';
      }
      if (text) $('my-status').textContent = text;
    }
    $('requeue').hidden = !(me && pos < 0 && !inMatch && tourSt !== 'in');
    $('leave').hidden = !(pos >= 0);
    const lastSeq = (st.lastThrow && st.lastThrow.seq) || 0;
    if (rollRequested && lastSeq > rollReqSeq) rollRequested = false;
    if (hostAbsentSeq !== null && st.seq !== hostAbsentSeq) hostAbsentSeq = null;
    if (hostAbsentSeq !== null) $('my-status').textContent = '配信者の画面を待っています…';
    // 親機が演出を見終わる(state.watched が seq に追いつく)まで振れない。親機が落ちたときは WATCH_MS で諦める
    const hostDone = (st.watched || 0) >= st.seq || waitedTooLong(st.seq);
    const myTurnNow = myTurn && !playing;
    if (myTurnNow && !hostDone && hostAbsentSeq === null) $('my-status').textContent = '配信者の画面の演出中…';
    const canRoll = myTurnNow && hostDone;
    $('listener-roll').hidden = !canRoll;
    $('listener-roll').disabled = rollRequested;
    $('listener-roll').textContent = rollRequested ? '振っています…' : '🎲 振る';
  }

  /** 自分の勝負の結果(「あなたの勝ち!」など)。複数人のときの引き分けは振り直さない。asParent: 自分が親として戦った。 */
  function myResultText(res, settings, multi, asParent = false) {
    const mine = asParent ? 'parent' : 'child';
    const won = res.winner === mine;
    const lost = res.winner !== 'draw' && !won;
    let text = won ? 'あなたの勝ち!' : lost ? 'あなたの負け…' : multi ? '引き分け!' : '引き分け、もう一度!';
    if (lost && settings.mode !== 'points') text += ` ${unitLabel(settings)} × ${res.mult} 飲む!`;
    return text;
  }

  let seqSeen = { seq: null, at: 0 };
  function waitedTooLong(seq) {
    if (seqSeen.seq !== seq) { seqSeen = { seq, at: Date.now() }; setTimeout(() => { if (room && room.state.seq === seq) renderListener(); }, WATCH_MS + 50); }
    return Date.now() - seqSeen.at > WATCH_MS;
  }

  // ---------- リスナー: 振る要求 ----------
  let rollRequested = false;
  let rollReqSeq = 0;
  let hostAbsentSeq = null; // この seq のまま親機が応えない
  async function listenerRoll() {
    const turn = room ? L.turnOf(room.state) : null;
    if (rollRequested || !room || playing || !turn || turn.uid !== backend.uid) return; // 自分の番(親でも子でも)だけ
    rollRequested = true;
    rollReqSeq = (room.state.lastThrow && room.state.lastThrow.seq) || 0;
    const reqStateSeq = room.state.seq;
    renderListener();
    // 親機の返事が来るまで、手の中でサイコロを振っている演出
    const me = (room.players || {})[backend.uid] || {};
    stage.showWaiting({ name: me.hidden ? '？？？' : (me.name || 'あなた'), char: me.char, color: colorFor(backend.uid) });
    $('stage-overlay').hidden = false;
    // at には「押したときの場面の番号(state.seq)」を入れる。親機は、場面が進んだあとに届いた古い要求を捨てられる
    await backend.set(`rooms/${code}/actions/${backend.uid}`, { type: 'roll', at: reqStateSeq });
    setTimeout(() => {
      if (!rollRequested || !room || room.state.seq !== reqStateSeq) return; // もう処理された
      rollRequested = false;
      hostAbsentSeq = reqStateSeq;
      if (!playing) { stage.reset(); $('stage-overlay').hidden = true; }
      renderListener();
    }, WAIT_HOST_MS);
  }

  // ---------- 投げの再生(全端末で同じ映像) ----------
  let playedSeq = null;   // 再生済みの lastThrow.seq
  let playing = false;
  let pendingThrow = null;
  let pendingIntro = null;
  let pendingResults = []; // 結果シーン(複数人は「1人ぶん」→「まとめ」の順に並ぶ)
  let resultKey = null;   // 結果シーンを出した state.seq
  let introKey = null;    // 登場シーンを出した対戦(子の uid:開始時の seq)
  let introInit = false;
  /**
   * 結果シーンを予約する。途中から開いた端末は出さない。
   * 1対1: 決着(phase=result)か、引き分けの再戦開始。
   * 複数人: 子1人の勝負が決まるたびに短い結果、全員終わったらまとめ(親が負け役なら、まとめだけ)。
   */
  function maybePlayResult() {
    const st = room.state;
    const m = st && st.match;
    const settings = room.settings || {};
    const multi = !!(m && m.uids.length > 1);
    const lt = st.lastThrow;
    const finished = !!(st.phase === 'result' && st.result && m);
    const drawn = !!(m && !multi && st.phase === 'parent' && m.round > 1 && m.parent.throws.length === 0 && m.lastDraw);
    const kidDone = !!(multi && lt && lt.by === 'child' && lt.seq === st.seq && lt.throw && lt.throw.hand && m.uids.includes(lt.uid)); // この投げで1人決まった
    const key = finished || drawn || kidDone ? `${st.seq}` : null;
    if (resultKey === null) { resultKey = key || '0'; return false; }
    if (!key || key === resultKey) return false;
    resultKey = key;
    const pu = L.parentOf(m); // 親(ふだんは配信者)
    const parentName = card(pu, room).name;
    const side = (s, hand) => ({ handLabel: hand ? hand.label : (s.throws.length ? '目なし' : ''), diceHtml: s.throws.length ? W.diceHtml(s.throws[s.throws.length - 1].dice) : '' });
    const parentCard = (hand) => ({ ...card(pu, room), ...side(m.parent, hand) });
    /** 親 対 子1人 の結果シーン。 */
    const versus = (uid, result, extra = {}) => {
      const sum = W.resultSummary(result, { host: parentName, child: card(uid, room).name }, settings, { again: !multi });
      return { ...sum, winner: result.winner, ...extra, childLabel: pu === HOST ? '挑戦者' : '子', parent: parentCard(result.parentHand), child: { ...card(uid, room), ...side(m.kids[uid], result.childHand) } };
    };
    if (kidDone) { const row = L.rowFor(m, lt.uid, settings); if (row) pendingResults.push(versus(lt.uid, row, { brief: true })); }
    if (finished && multi) {
      const sum = W.multiSummary(st.result, parentName, settings, { kidsLabel: pu === HOST ? '挑戦者' : '子' });
      pendingResults.push({
        ...sum, parent: parentCard(st.result.parentHand),
        rows: L.resultRows(st.result).map((row) => {
          const s = m.kids[row.childUid] || { throws: [] };
          return { ...card(row.childUid, room), ...side(s, row.childHand), handLabel: row.childHand ? row.childHand.label : '(振らず)', ...W.kidOutcome(row, settings) };
        }),
      });
    } else if (finished) {
      const scene = versus(m.uids[0], st.result);
      if (m.tour && st.tour) { // トーナメント: 勝った人が次へ。最後まで勝ったら優勝の場面
        const w = st.result.winner === 'parent' ? pu : m.uids[0];
        if (!st.tour.champ) scene.note = `${card(w, room).name} が ${L.tourRoundName(st.tour, m.tour.r + 1)}へ!`;
        pendingResults.push(scene);
        if (st.tour.champ) pendingResults.push({ champion: card(st.tour.champ, room), sub: `${st.tour.ids.length}人のトーナメント` });
      } else pendingResults.push(scene);
    } else if (drawn) {
      const result = { winner: 'draw', mult: 0, parentHand: m.lastDraw.parent, childHand: m.lastDraw.child };
      const scene = versus(m.uids[0], result);
      scene.parent.diceHtml = ''; scene.child.diceHtml = '';
      scene.parent.handLabel = result.parentHand ? result.parentHand.label : ''; scene.child.handLabel = result.childHand ? result.childHand.label : '';
      pendingResults.push(scene);
    }
    runPlayback();
    return true;
  }
  /** 新しい対戦が始まった(親の1投目の前)なら登場シーンを予約する。途中から開いた端末は出さない。 */
  function maybePlayIntro() {
    const st = room.state;
    const m = st && st.match;
    const fresh = !!(m && st.phase === 'parent' && m.round === 1 && m.parent.throws.length === 0);
    const key = fresh ? `${L.parentOf(m)}>${m.uids.join(',')}:${st.seq}` : null;
    if (!introInit) { introInit = true; introKey = key; return false; }
    if (!fresh || key === introKey) return false;
    introKey = key;
    const kids = m.uids.map((uid) => card(uid, room));
    pendingResults = []; // 前の対戦の結果シーンが残っていたら捨てる
    pendingIntro = {
      parent: card(L.parentOf(m), room), // 左 = 親(先に振る人)
      child: kids.length > 1 ? kids : kids[0], // 2人以上なら全員を並べる
      startText: m.tour && st.tour ? `${L.tourRoundName(st.tour, m.tour.r)} スタート!` : undefined,
      childLabel: L.parentOf(m) === HOST ? '挑戦者' : '子',
    };
    runPlayback(true);
    return true;
  }
  function maybePlayThrow() {
    const st = room.state;
    const lt = st && st.lastThrow;
    const seq = (lt && lt.seq) || 0;
    if (playedSeq === null) { playedSeq = seq; return false; } // 途中から開いた端末は最後の投げを再生しない
    if (!lt || seq <= playedSeq) return false;
    playedSeq = seq;
    const settings = room.settings || {};
    const m = st.match;
    // 始まったばかりの対戦(まだ誰も振っていない)に残っている投げは、前の対戦のもの。間の更新を取りこぼした端末でも再生しない
    if (m && st.phase === 'parent' && m.round === 1 && m.parent.throws.length === 0) return false;
    const uid = lt.by === 'child' && m ? (lt.uid && m.uids.includes(lt.uid) ? lt.uid : m.uids[0]) : null; // 振った子
    const thrower = lt.by === 'parent'
      ? card(m ? L.parentOf(m) : HOST, room) // 親(ふだんは配信者)
      : uid ? card(uid, room) : { name: '挑戦者', char: 'binbo', color: colorFor('') };
    const side = m && (lt.by === 'parent' ? m.parent : uid ? m.kids[uid] : null);
    const remaining = side && side.throws.length ? (Number.isFinite(L.MAX_THROWS) ? L.MAX_THROWS - side.throws.length : Infinity) : 0;
    pendingResults = []; // 前の投げの結果シーンが残っていたら捨てる(古い場面を新しい投げの後に出さない)
    pendingThrow = { throwObj: lt.throw, thrower, remaining };
    runPlayback(true);
    return true;
  }
  /**
   * 予約した場面(登場・投げ・結果)を順に再生する。
   * skipCurrent: 再生中の場面を飛ばして次へ進むか。新しい投げ・新しい対戦が来たときだけ true。
   * 結果シーンは、勝負を決めた投げと同じ更新で届く。ここで飛ばすと、その投げの演出(振る・跳ねる・音)が丸ごと消えるので、飛ばさず後ろに並べる。
   */
  async function runPlayback(skipCurrent = false) {
    if (playing) { if (skipCurrent) stage.skip(); return; }
    playing = true;
    renderControlsOnly();
    while (pendingIntro || pendingThrow || pendingResults.length) {
      $('stage-overlay').hidden = false;
      if (pendingIntro) {
        const i = pendingIntro;
        pendingIntro = null;
        try { await stage.playIntro(i.parent, i.child, { reduced: QUICK, startText: i.startText, childLabel: i.childLabel }); } catch (e) { console.warn('登場シーンに失敗', e); }
        continue;
      }
      if (pendingThrow) {
        const t = pendingThrow;
        pendingThrow = null;
        try { await stage.play(t.throwObj, { thrower: t.thrower, remaining: t.remaining, reduced: QUICK }); } catch (e) { console.warn('演出に失敗', e); }
        continue;
      }
      const r = pendingResults.shift();
      try { await (r.champion ? stage.playChampion(r, { reduced: QUICK }) : stage.playResult(r, { reduced: QUICK })); } catch (e) { console.warn('結果シーンに失敗', e); }
    }
    $('stage-overlay').hidden = true;
    playing = false;
    shown = room; // 止まったので最新を見せる
    render();
  }
  /** 親機: 今の state(seq)まで演出を見終わったことを書く。リスナーはこれを待ってから振れる。 */
  let watchedSent = null;
  function markWatched() {
    if (role !== 'host' || !room || !room.state || playing || pendingIntro || pendingThrow || pendingResults.length) return;
    const seq = room.state.seq;
    if ((room.state.watched || 0) >= seq || watchedSent === seq) return;
    watchedSent = seq;
    backend.update(`rooms/${code}/state`, { watched: seq }).catch((e) => { watchedSent = null; console.warn('watched の書き込みに失敗', e); });
  }
  function renderControlsOnly() {
    if (role === 'host') renderHostControls();
    if (role === 'listener' && room) renderListener();
  }

  // ---------- 親機: 対戦の進行(state を書けるのは親機だけ) ----------
  let hostQueue = Promise.resolve();
  const hostDo = (fn) => { hostQueue = hostQueue.then(fn).catch((e) => { console.warn(e); alert('進行に失敗しました: ' + SY.explainError(e)); }); return hostQueue; };
  const writeState = (st) => backend.set(`rooms/${code}/state`, st);

  /** 対戦を始める。plan: 顔ぶれ(nextPlan / rematchPlan の返り値)。parent: 親(先に振る人)の id。 */
  async function hostStartMatch(plan, parent) {
    const cur = room.state;
    if (cur.phase !== 'lobby' && cur.phase !== 'result') return; // 二度押し・遅れて届いた要求は無視
    if (!plan || plan.ids.length < 2 || !plan.ids.includes(parent)) return;
    const st = plan.kind === 'tour' ? L.startTourMatch(cur, parent) : L.startMatch(cur, plan.ids.filter((id) => id !== parent), { parent });
    const upd = { state: st };
    for (const id of plan.ids) if (id !== HOST) upd[`queue/${id}`] = null; // 列からの削除と対戦開始を1回で
    upd['settings/pick'] = null; // 選んだ「先に振る人」は、この対戦だけ
    await backend.update(`rooms/${code}`, upd);
  }
  /** トーナメントを始める: 並んでいる人(と、出るなら配信者)の並びを混ぜて表を作る。出る人は列から外す。 */
  async function hostStartTour() {
    const cur = room.state;
    if (cur.phase !== 'lobby' || cur.tour || L.vsMode(room.settings) !== 'tour') return;
    const ids = tourEntrants(room);
    if (ids.length < 2) return;
    const upd = { state: L.startTour(cur, ids, Math.random) };
    for (const id of ids) if (id !== HOST) upd[`queue/${id}`] = null;
    upd['settings/pick'] = null;
    await backend.update(`rooms/${code}`, upd);
  }
  /** トーナメントを終える(途中でやめるときも同じ)。点数や勝敗は残る。 */
  async function hostEndTour() {
    const cur = room.state;
    if (!cur.tour || cur.phase === 'parent' || cur.phase === 'child') return;
    await backend.update(`rooms/${code}`, { state: L.endTour(cur), 'settings/pick': null });
  }
  /** 全員の点数を持ち点に戻し、勝敗・飲みを 0 にする(1 回の書き込みで)。 */
  async function hostResetScores() {
    const cur = room.state;
    if (cur.phase === 'parent' || cur.phase === 'child') return;
    const start = startPts(room.settings);
    const upd = { state: L.resetScores(cur, start), 'settings/pick': null };
    for (const uid of Object.keys(room.players || {})) {
      upd[`players/${uid}/points`] = start;
      upd[`players/${uid}/wins`] = 0;
      upd[`players/${uid}/losses`] = 0;
      upd[`players/${uid}/drinks`] = 0;
    }
    await backend.update(`rooms/${code}`, upd);
  }
  /**
   * いま番の人の1投を進めて、結果を書く。uid: 誰の投げか(配信者は HOST)。番の人が変わっていたら何もしない(次の人の投げにしない)。
   * atSeq: 押したときの state.seq。その後に場面が進んでいたら何もしない(「代わりに振る」と本人の「振る」が重なったとき用)。
   */
  async function hostThrow(uid, atSeq) {
    const st = room.state;
    const turn = L.turnOf(st);
    if (!turn || turn.uid !== uid) return;
    if (atSeq !== undefined && st.seq !== atSeq) return;
    const roll = L.rollDice(Math.random);
    const players = room.players || {};
    const names = { [HOST]: (room.settings || {}).hostName || '配信者' };
    for (const id of [L.parentOf(st.match), ...st.match.uids]) if (id !== HOST) names[id] = (players[id] || {}).name || '';
    // 前の版の部屋の戦歴(配信者から見た勝ち負け)。新しい形の戦歴がまだ無いときだけ、最初の決着で引き継がれる
    const legacyVs = st.vs ? undefined : Object.fromEntries(W.versusList(players).map((v) => [v.uid, { w: v.wins, l: v.losses }]));
    const { state, settled } = L.applyThrow(st, turn.by, roll, room.settings, Date.now(), { names, legacyVs });
    if (!settled.length) { await writeState(state); return; }
    // 結果の書き込みと、勝負が決まったリスナーの点数の更新を1回で(途中で親機が落ちても食い違わない)。
    // 配信者ぶんは state.host に入っている。リスナーが親のときは、複数人との勝負ぶんをその人にまとめて足す
    const delta = {};
    const add = (id, d) => {
      if (id === HOST) return;
      const x = delta[id] || (delta[id] = { points: 0, wins: 0, losses: 0, drinks: 0 });
      for (const k of Object.keys(x)) x[k] += d[k];
    };
    for (const row of settled) { add(row.parentUid || HOST, row.deltas.parent); add(row.childUid, row.deltas.child); }
    const upd = { state };
    for (const [id, d] of Object.entries(delta)) {
      const p = players[id] || {};
      upd[`players/${id}/points`] = (p.points ?? startPts(room.settings)) + d.points;
      upd[`players/${id}/wins`] = (p.wins ?? 0) + d.wins;
      upd[`players/${id}/losses`] = (p.losses ?? 0) + d.losses;
      upd[`players/${id}/drinks`] = (p.drinks ?? 0) + d.drinks;
    }
    await backend.update(`rooms/${code}`, upd);
  }
  /**
   * リスナーの「振る」要求を処理する。いま番の人(親でも子でも)の要求だけ受け付け、それ以外は捨てる。
   * 1回に進めるのは1投だけ: 投げたあとに残っている要求は、その人の番が来る前に書かれたものなので捨てる
   * (続けて処理すると、前の人の演出が終わる前に次の人の投げが始まってしまう)。
   */
  async function processActions() {
    if (!room || !room.actions) return;
    let threw = false;
    for (const [uid, a] of Object.entries(room.actions)) {
      const turn = L.turnOf(room.state);
      // at が小さい数なら「押したときの場面の番号」。いまの場面と違えば、押したあとに場面が進んでいる(例: 「代わりに振る」が先に入った)ので捨てる。
      // 前の版のスマホは時刻(大きい数)を入れてくるので、そのまま受け付ける
      const stale = !!a && Number.isFinite(a.at) && a.at < 1e9 && a.at !== room.state.seq;
      const isTurn = !threw && uid !== HOST && a && a.type === 'roll' && !stale && !!turn && turn.uid === uid;
      await backend.remove(`rooms/${code}/actions/${uid}`);
      if (isTurn) { await hostThrow(uid); threw = true; }
    }
  }

  // ---------- 初期化 ----------
  async function main() {
    try {
      backend = await connect();
    } catch (e) {
      console.warn('接続できません', e);
      if (ROOM_PARAM) { $('connect-error').textContent = SY.explainError(e); show('screen-connect-failed'); } // リスナーには設定の話はしない
      else { $('setup-error').textContent = SY.explainError(e); $('setup-headline').textContent = window.FIREBASE_CONFIG ? 'Firebase に接続できませんでした。' : 'まだ Firebase の設定がありません。'; show('screen-setup-needed'); }
      return;
    }
    if (ROOM_PARAM && !ROOM_OK) { show('screen-notfound'); return; }
    if (ROOM_PARAM && IS_STAGE) { enterStage(ROOM_PARAM); return; }
    if (ROOM_PARAM) {
      try { await enterListenerEntry(ROOM_PARAM); } catch (e) { console.warn(e); $('connect-error').textContent = SY.explainError(e); show('screen-connect-failed'); }
      return;
    }
    const prev = store.get(KEY_HOST);
    if (prev && prev.code && prev.uid === backend.uid) { // 再読み込み: 前回の部屋へ直接戻る
      const r = await backend.get(`rooms/${prev.code}`);
      if (r && r.hostUid === backend.uid && (!r.state || r.state.phase !== 'closed')) { await enterHost(prev.code); return; }
      store.del(KEY_HOST);
    }
    enterHostEntry();
  }

  $('host-avatar').addEventListener('click', () => openPick(setup.char, '配信者のキャラクター', (id) => { setup.char = id; renderEntry(); show('screen-host-entry'); }));
  $('pick-back').addEventListener('click', () => { pickCb = null; show(role === 'listener' ? 'screen-join' : 'screen-host-entry'); });
  $('join-avatar').addEventListener('click', () => openPick(join.char, 'あなたのキャラクター', (id) => { join.char = id; renderJoin(); show('screen-join'); }));
  $('join-name').addEventListener('input', () => { join.name = $('join-name').value; });
  $('join-challenge').addEventListener('click', () => challenge().catch((e) => alert('参加できませんでした: ' + SY.explainError(e))));
  $('join-watch').addEventListener('click', () => enterListener(code));
  $('requeue').addEventListener('click', () => requeue().catch((e) => alert('並べませんでした: ' + e.message)));
  $('leave').addEventListener('click', () => backend.remove(`rooms/${code}/queue/${backend.uid}`));
  $('queue').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-act]'); if (!btn) return;
    const uid = btn.closest('.queue-row').dataset.uid;
    moderate(btn.dataset.act, uid).catch((e) => alert('操作できませんでした: ' + e.message));
  });
  $('host-name').addEventListener('input', () => { setup.name = $('host-name').value; });
  $('create-room').addEventListener('click', () => createRoom().catch((e) => alert('部屋を作れませんでした: ' + SY.explainError(e))));
  // ルール表(オーバーレイ)。部屋があればその設定、無ければ設定画面の値で作る
  function openRules() {
    const settings = room && room.settings ? room.settings : joinSettings || { mode: setup.mode, unit: setup.unit, drinkUnit: setup.drinkUnit, startPoints: chosenStart() };
    $('rules-body').innerHTML = W.rulesHtml(settings);
    $('rules').hidden = false;
  }
  function closeRules() { $('rules').hidden = true; }
  for (const id of ['rules-btn', 'rules-btn-l', 'rules-link']) $(id).addEventListener('click', (ev) => { ev.preventDefault(); openRules(); });
  $('rules-close').addEventListener('click', closeRules);
  $('rules').addEventListener('click', (ev) => { if (ev.target === $('rules')) closeRules(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('rules').hidden) closeRules(); });
  $('resume-room').addEventListener('click', () => { const prev = store.get(KEY_HOST); if (prev && prev.code) enterHost(prev.code); });
  // 音の解錠と再開: 最初のタップ(iOS)、キー操作、タブに戻ったとき(電話などの割り込み後)
  document.addEventListener('pointerdown', () => sounds.unlock());
  document.addEventListener('touchend', () => sounds.unlock());
  document.addEventListener('keydown', () => sounds.unlock());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sounds.unlock(false); });
  renderMute();
  $('start-match').addEventListener('click', () => { // 次の顔ぶれで始める(トーナメント中は表の次の試合)
    $('start-match').hidden = true;
    hostDo(() => { const plan = room.state.phase === 'lobby' ? nextPlan(room) : null; if (plan) return hostStartMatch(plan, planParent(plan, room)); });
  });
  $('host-roll').addEventListener('click', () => { $('host-roll').hidden = true; hostDo(() => hostThrow(HOST)); });
  $('roll-for-child').addEventListener('click', () => { // 押した時点の「番の人」と場面を覚えておき、その人のその投げにだけ使う
    $('roll-for-child').hidden = true;
    const turn = room ? L.turnOf(room.state) : null;
    const atSeq = room ? room.state.seq : undefined;
    if (turn && turn.uid !== HOST) hostDo(() => hostThrow(turn.uid, atSeq));
  });
  $('next-match').addEventListener('click', () => hostDo(() => backend.update(`rooms/${code}`, { state: L.nextMatch(room.state), 'settings/pick': null }))); // 選んでいた「先に振る人」も忘れる
  $('reset-scores').addEventListener('click', () => {
    if (!confirm('全員の点数を持ち点に戻し、勝敗と飲んだ数も 0 にします。よろしいですか?(対戦の記録は残ります)')) return;
    hostDo(hostResetScores);
  });
  $('rematch').addEventListener('click', () => hostDo(() => { // 同じ人(同じメンバー)ともう一回。いなくなった人・ブロックした人は外す
    const plan = room.state.phase === 'result' ? rematchPlan(room) : null;
    if (plan) return hostStartMatch(plan, planParent(plan, room));
  }));
  const saveSettings = (obj) => backend.update(`rooms/${code}/settings`, obj).catch((e) => alert('変更できませんでした: ' + SY.explainError(e)));
  $('table-pick').addEventListener('click', (ev) => { // 一度に対決する人数を変える(次の「対決スタート」から)。リスナー同士の人数は別に覚える
    const btn = ev.target.closest('[data-table]'); if (!btn || !code || !room) return;
    const n = Number(btn.dataset.table);
    if (!TABLES.includes(n)) return;
    saveSettings(L.vsMode(room.settings) === 'guest' ? { gtable: n } : { table: n });
  });
  $('mode-pick').addEventListener('click', (ev) => { // 対戦の形を変える(対戦中・トーナメント中は変えない)
    const btn = ev.target.closest('[data-vs]'); if (!btn || !code || !room) return;
    const st = room.state;
    if (st.phase === 'parent' || st.phase === 'child' || st.tour || !L.VS_MODES.includes(btn.dataset.vs)) return;
    saveSettings({ vs: btn.dataset.vs, pick: null });
  });
  $('tour-setup').addEventListener('click', (ev) => { // トーナメントに配信者も出るか
    const btn = ev.target.closest('[data-tourhost]'); if (!btn || !code) return;
    saveSettings({ tourHost: btn.dataset.tourhost === '1' });
  });
  $('lineup').addEventListener('click', (ev) => { // 先に振る人(親)を選ぶ
    const btn = ev.target.closest('[data-first]'); if (!btn || !room) return;
    const st = room.state;
    const plan = st.phase === 'lobby' ? nextPlan(room) : st.phase === 'result' ? rematchPlan(room) : null;
    if (!plan || !plan.ids.includes(btn.dataset.first)) return;
    const id = btn.dataset.first;
    // 選んだ人は settings.pick に入れる(みんなの画面の「次の対決」にも出る)。
    // 配信者 対 リスナーでは「配信者が先か、挑戦者が先か」を次からの既定としても覚える
    saveSettings(plan.kind === 'host' ? { pick: id, first: id === HOST ? 'host' : 'guest' } : { pick: id });
  });
  $('tour-start').addEventListener('click', () => { $('tour-start').hidden = true; hostDo(hostStartTour); });
  $('tour-end').addEventListener('click', () => {
    const tour = room && room.state.tour;
    if (!tour) return;
    if (!tour.champ && !confirm('トーナメントを途中でやめますか?(ここまでの点数と勝敗は残ります)')) return;
    hostDo(hostEndTour);
  });
  $('listener-roll').addEventListener('click', () => listenerRoll().catch((e) => alert('振れませんでした: ' + e.message)));
  $('mute').addEventListener('click', () => {
    sounds.setMuted(!sounds.muted);
    renderMute();
    if (!sounds.muted) { sounds.unlock(); sounds.chime(); } // 戻したときは確認の音を鳴らす(鳴らなければパソコン側の音量・消音が原因)
  });
  $('close-room').addEventListener('click', async () => {
    if (!confirm('部屋を閉じますか? リスナーには「終了しました」と表示されます')) return;
    await backend.update(`rooms/${code}/state`, { phase: 'closed' });
    store.del(KEY_HOST);
    location.search = MOCK ? '?mock=1' : '';
  });

  main();
})();
