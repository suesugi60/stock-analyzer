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

  /** ロビーで親機に出す案内(何人と始まるか)。 */
  function multiHint(rm) {
    const n = Math.min(queueOrder(rm).length, L.tableSize(rm.settings));
    return n > 1 ? `「対決スタート」で先頭の${n}人と同時に対決` : '「対決スタート」で先頭の人と対決';
  }

  /** 複数人対戦の、子1人ぶんの行(キャラ・名前・役・投げた目・勝ち負け)。 */
  function kidRowHtml(uid, st, players, settings) {
    const m = st.match;
    const p = players[uid];
    const side = m.kids[uid];
    const row = L.rowFor(m, uid, settings); // 勝負が決まっていれば結果
    const out = row ? W.kidOutcome(row, settings) : null;
    const turn = L.currentChild(st) === uid;
    const hand = sideText(side)[0] || (row ? '(振らずに勝ち)' : '');
    const badge = out ? `<b>${esc(out.label)}</b>${out.detail ? `<small>${esc(out.detail)}</small>` : ''}` : turn ? '<b>振る番</b>' : '<small>待ち</small>';
    return `<div class="kid${turn ? ' turn' : ''}${out ? ` ${out.cls}` : ''}${uid === backend.uid ? ' me' : ''}">` +
      `<span class="avatar" data-char="${p && validChar(p.char) ? p.char : ''}" style="--c:${colorFor(uid)}">${charArt(p && p.char)}</span>` +
      `<div class="kmain"><div class="kname">${esc(displayName(uid, players, 'リスナー'))}</div><div class="khand">${esc(hand)}</div>${W.throwsHtml(side.throws)}</div>` +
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
    // 対戦の場
    if (r.arena) {
      const m = st.match;
      const uids = m ? m.uids : [];
      const multi = uids.length > 1; // 2人以上で同時に対決
      const cur = L.currentChild(st);
      const child = m ? players[uids[0]] : null; // 1対1のときの相手
      const childName = child ? (child.hidden ? '？？？' : (child.name || 'リスナー')) : '挑戦者';
      const kid = m && uids.length ? m.kids[uids[0]] : null;
      const hostName = settings.hostName || '配信者';
      const [ph, phs] = sideText(m && m.parent);
      const [ch, chs] = sideText(kid);
      let center = '<div class="vs">VS</div>';
      let status = '';
      let drink = '';
      let hostWon = false;
      if (st.phase === 'lobby') status = Object.keys(room.queue || {}).length ? (readonly ? '次の対決を待っています' : multiHint(room)) : '挑戦者を待っています';
      else if (st.phase === 'parent') status = (m.round > 1 && m.parent.throws.length === 0 ? `引き分け → もう一度! (${m.round}回戦) ` : '') + `親の番(${m.parent.throws.length + 1}/${L.MAX_THROWS}投)`;
      else if (st.phase === 'child') status = `${multi ? displayName(cur, players, 'リスナー') : childName} さんの番(${(cur ? m.kids[cur].throws.length : 0) + 1}/${L.MAX_THROWS}投)`;
      else if (st.phase === 'result' && st.result) {
        const res = st.result;
        const sum = multi ? W.multiSummary(res, hostName, settings) : W.resultSummary(res, { host: hostName, child: childName }, settings);
        center = `<div class="win-name">${esc(sum.headline)}</div><div class="why">${esc(sum.why)}</div>`;
        status = '';
        drink = sum.pay;
        hostWon = multi ? sum.kind === 'parent' : res.winner === 'parent';
      } else if (st.phase === 'closed') status = '部屋は閉じました';
      const res = st.phase === 'result' ? st.result : null;
      // この相手とのこれまでの戦歴(配信者から見た勝ち負け)。複数人のときは右の「戦歴」で見る
      const rec = child && !multi ? W.versusText(child) : '';
      const h2h = !child || multi ? '' : rec ? `<span class="h2h">これまで ${esc(hostName)} の <b>${esc(rec)}</b></span>` : '<span class="h2h">はじめての対戦</span>';
      const right = multi
        ? `<div class="kids">${uids.map((uid) => kidRowHtml(uid, st, players, settings)).join('')}</div>`
        : child
          ? fighterHtml('child', child.char, colorFor(uids[0]), childName, `挑戦者 ${m.round > 1 ? `(${m.round}回戦)` : ''}`, ch, chs, st.phase === 'child', res && res.winner === 'child' ? 'winner' : '', W.throwsHtml(kid && kid.throws))
          : fighterHtml('child empty', 'binbo', '#ccc', '挑戦者', '順番待ちから', '', '', false);
      const arenaHtml =
        fighterHtml('host', settings.hostChar, '#ff4d4d', hostName, '親', ph, phs, st.phase === 'parent', hostWon ? 'winner' : '', W.throwsHtml(m && m.parent.throws)) +
        `<div class="center">${center}<span class="status">${esc(status)}</span>${drink ? `<span class="drink">${esc(drink)}</span>` : ''}${h2h}</div>` + right;
      r.arena.classList.toggle('multi', multi);
      if (r.arena.dataset.last !== arenaHtml) { r.arena.innerHTML = arenaHtml; r.arena.dataset.last = arenaHtml; }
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
      if (r['table-note']) r['table-note'].textContent = table > 1 ? `一度に${table}人まで対決` : '1人ずつ対決';
      r.queue.innerHTML = q.length ? '' : '<div class="empty-note">まだ誰もいません。QR か URL から参加してもらおう</div>';
      q.forEach((uid, i) => {
        const p = players[uid];
        const row = document.createElement('div');
        row.className = 'queue-row' + (i < table ? ' next' : ''); // 次の対決に入る人
        row.dataset.uid = uid;
        const pts = settings.mode !== 'drink' ? `${p.points ?? startPts(settings)}点` : `${p.wins ?? 0}勝${p.losses ?? 0}敗`;
        row.innerHTML = `<span class="rno">${i + 1}</span><span class="avatar sm" style="--c:${colorFor(uid)}">${charArt(p.char)}</span>` +
          `<span class="qname">${p.hidden ? '？？？' : esc(p.name || 'リスナー')}${p.online === false ? ' <span class="offline">オフライン</span>' : ''}</span><span class="qpts">${esc(pts)}</span>`;
        if (!readonly) row.insertAdjacentHTML('beforeend', `<span class="qacts"><button class="btn skip" data-act="skip">飛ばす</button><button class="btn hide" data-act="hide">${p.hidden ? '表示' : '非表示'}</button><button class="btn ban" data-act="ban">ブロック</button></span>`);
        r.queue.appendChild(row);
      });
    }
    // 戦歴(相手ごと。配信者から見た勝ち負け。いま対戦している相手は色を付ける)
    if (r.versus) {
      const nowUids = st.match && (st.phase === 'parent' || st.phase === 'child' || st.phase === 'result') ? st.match.uids : [];
      const list = W.versusList(players);
      const html = list.length
        ? list.map((v) => `<div class="rank-row2${nowUids.includes(v.uid) ? ' now' : ''}"><span class="avatar sm" style="--c:${colorFor(v.uid)}">${charArt(v.char)}</span><span class="qname">${esc(v.name)}</span><span class="vrec">${v.wins}勝${v.losses}敗</span></div>`).join('')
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
  function renderHostControls() {
    if (role !== 'host' || !shown) return;
    const room = shown;
    const st = room.state || {};
    const players = room.players || {};
    const table = L.tableSize(room.settings);
    const startN = Math.min(queueOrder(room).length, table); // 「対決スタート」で卓に着く人数
    const again = st.match ? st.match.uids.filter((u) => players[u] && !players[u].banned) : []; // もう一回できる人
    $('start-match').hidden = playing || !(st.phase === 'lobby' && startN > 0);
    $('start-match').textContent = startN > 1 ? `対決スタート(${startN}人と同時に)` : '対決スタート';
    // 一度に対決する人数(いつでも変えられる。次の「対決スタート」から効く)
    const tp = $('table-pick');
    const tpHtml = '<span>一度に対決する人数</span>' + TABLES.map((n) => `<button type="button" class="btn tbtn" data-table="${n}" aria-pressed="${n === table}">${n}人</button>`).join('');
    if (tp.dataset.last !== tpHtml) { tp.innerHTML = tpHtml; tp.dataset.last = tpHtml; }
    tp.hidden = false;
    $('host-roll').hidden = playing || st.phase !== 'parent';
    if (st.phase === 'child' && st.match) {
      const key = String(st.seq);
      if (childTurnKey !== key) {
        childTurnKey = key;
        childTurnSince = Date.now();
        clearTimeout(proxyTimer);
        proxyTimer = setTimeout(renderHostControls, PROXY_ROLL_MS + 50);
      }
      const cur = L.currentChild(st);
      const gone = !!(cur && players[cur] && players[cur].online === false); // 接続が切れている人は待たない
      $('roll-for-child').hidden = playing || (!gone && Date.now() - childTurnSince < PROXY_ROLL_MS);
    } else {
      childTurnKey = null;
      $('roll-for-child').hidden = true;
    }
    $('next-match').hidden = playing || st.phase !== 'result';
    $('rematch').hidden = playing || st.phase !== 'result' || again.length === 0;
    $('rematch').textContent = again.length > 1 ? '同じメンバーでもう一回' : '同じ人ともう一回';
    $('reset-scores').hidden = playing || !(st.phase === 'lobby' || st.phase === 'result');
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
    $('join-note').textContent = joinTable > 1 ? `配信者(親)と、最大${joinTable}人で同時にチンチロ対決!` : '配信者と1対1でチンチロ対決!';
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
    const inMatch = !!(m && m.uids.includes(backend.uid));
    const multi = !!(m && m.uids.length > 1);
    const cur = L.currentChild(st); // いま振る番の人
    const table = L.tableSize(settings);
    sounds.setKeepAlive(!!inMatch); // 自分の対戦中だけ無音ループ(見ているだけの人の音楽を止めない)
    updateAudioBadge();
    let status = '見るだけ';
    if (inMatch) {
      if (st.phase === 'parent') status = m.round > 1 && m.parent.throws.length === 0 ? '引き分け! もう一度。親が振っています…' : multi ? `親が振っています…(あなたは ${m.uids.indexOf(backend.uid) + 1}番目に振ります)` : '親が振っています…';
      else if (st.phase === 'child' && cur === backend.uid) status = 'あなたの番!';
      else if (st.phase === 'child') {
        const mine = L.rowFor(m, backend.uid, settings); // 自分の勝負がもう決まっていれば結果
        status = mine ? `${myResultText(mine, settings, true)} ほかの人が振っています…` : `${displayName(cur, room.players, 'リスナー')} さんの番(あなたは ${m.uids.indexOf(backend.uid) + 1}番目)`;
      } else status = '結果';
    } else if (pos >= 0) status = `あなたは ${pos + 1} 番目` + (table > 1 && pos < table ? '(次の対決に入ります)' : '');
    else if (me) status = '順番待ちから抜けています';
    $('my-status').textContent = status;
    const box = document.querySelector('.mystatus');
    const myTurn = !!(inMatch && st.phase === 'child' && cur === backend.uid);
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
      const res = L.resultRows(st.result).find((x) => x.childUid === backend.uid);
      if (res) $('my-status').textContent = myResultText(res, settings, multi);
    }
    $('requeue').hidden = !(me && pos < 0 && !inMatch);
    $('leave').hidden = !(pos >= 0);
    const lastSeq = (st.lastThrow && st.lastThrow.seq) || 0;
    if (rollRequested && lastSeq > rollReqSeq) rollRequested = false;
    if (hostAbsentSeq !== null && st.seq !== hostAbsentSeq) hostAbsentSeq = null;
    if (hostAbsentSeq !== null) $('my-status').textContent = '配信者の画面を待っています…';
    // 親機が演出を見終わる(state.watched が seq に追いつく)まで振れない。親機が落ちたときは WATCH_MS で諦める
    const hostDone = (st.watched || 0) >= st.seq || waitedTooLong(st.seq);
    const myTurnNow = inMatch && L.canThrow(st, 'child', backend.uid) && !playing;
    if (myTurnNow && !hostDone && hostAbsentSeq === null) $('my-status').textContent = '配信者の画面の演出中…';
    const canRoll = myTurnNow && hostDone;
    $('listener-roll').hidden = !canRoll;
    $('listener-roll').disabled = rollRequested;
    $('listener-roll').textContent = rollRequested ? '振っています…' : '🎲 振る';
  }

  /** 自分の勝負の結果(「あなたの勝ち!」など)。複数人のときの引き分けは振り直さない。 */
  function myResultText(res, settings, multi) {
    let text = res.winner === 'child' ? 'あなたの勝ち!' : res.winner === 'parent' ? 'あなたの負け…' : multi ? '引き分け!' : '引き分け、もう一度!';
    if (res.winner === 'parent' && settings.mode !== 'points') text += ` ${unitLabel(settings)} × ${res.mult} 飲む!`;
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
    if (rollRequested || !room || playing || !L.canThrow(room.state, 'child', backend.uid)) return;
    rollRequested = true;
    rollReqSeq = (room.state.lastThrow && room.state.lastThrow.seq) || 0;
    const reqStateSeq = room.state.seq;
    renderListener();
    // 親機の返事が来るまで、手の中でサイコロを振っている演出
    const me = (room.players || {})[backend.uid] || {};
    stage.showWaiting({ name: me.hidden ? '？？？' : (me.name || 'あなた'), char: me.char, color: colorFor(backend.uid) });
    $('stage-overlay').hidden = false;
    await backend.set(`rooms/${code}/actions/${backend.uid}`, { type: 'roll', at: backend.serverTimestamp() });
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
  /** 表示用の名前(非表示の人は ？？？)。 */
  function displayName(uid, players, fallback) {
    const p = (players || {})[uid];
    return p ? (p.hidden ? '？？？' : (p.name || fallback)) : fallback;
  }
  /** 登場・結果シーンに出す1人ぶん(名前・キャラ・色)。 */
  function kidCard(uid, players, fallback = 'リスナー') {
    const p = (players || {})[uid];
    return { name: p ? (p.hidden ? '？？？' : (p.name || fallback)) : '挑戦者', char: p && validChar(p.char) ? p.char : 'binbo', color: colorFor(uid) };
  }
  /**
   * 結果シーンを予約する。途中から開いた端末は出さない。
   * 1対1: 決着(phase=result)か、引き分けの再戦開始。
   * 複数人: 子1人の勝負が決まるたびに短い結果、全員終わったらまとめ(親が負け役なら、まとめだけ)。
   */
  function maybePlayResult() {
    const st = room.state;
    const m = st && st.match;
    const settings = room.settings || {};
    const players = room.players || {};
    const multi = !!(m && m.uids.length > 1);
    const lt = st.lastThrow;
    const finished = !!(st.phase === 'result' && st.result && m);
    const drawn = !!(m && !multi && st.phase === 'parent' && m.round > 1 && m.parent.throws.length === 0 && m.lastDraw);
    const kidDone = !!(multi && lt && lt.by === 'child' && lt.seq === st.seq && lt.throw && lt.throw.hand && m.uids.includes(lt.uid)); // この投げで1人決まった
    const key = finished || drawn || kidDone ? `${st.seq}` : null;
    if (resultKey === null) { resultKey = key || '0'; return false; }
    if (!key || key === resultKey) return false;
    resultKey = key;
    const hostName = settings.hostName || '配信者';
    const side = (s, hand) => ({ handLabel: hand ? hand.label : (s.throws.length ? '目なし' : ''), diceHtml: s.throws.length ? W.diceHtml(s.throws[s.throws.length - 1].dice) : '' });
    const parentCard = (hand) => ({ name: hostName, char: settings.hostChar, color: '#ff4d4d', ...side(m.parent, hand) });
    /** 親 対 子1人 の結果シーン。 */
    const versus = (uid, result, extra = {}) => {
      const sum = W.resultSummary(result, { host: hostName, child: displayName(uid, players, 'リスナー') }, settings, { again: !multi });
      return { ...sum, winner: result.winner, ...extra, parent: parentCard(result.parentHand), child: { ...kidCard(uid, players), ...side(m.kids[uid], result.childHand) } };
    };
    if (kidDone) { const row = L.rowFor(m, lt.uid, settings); if (row) pendingResults.push(versus(lt.uid, row, { brief: true })); }
    if (finished && multi) {
      const sum = W.multiSummary(st.result, hostName, settings);
      pendingResults.push({
        ...sum, parent: parentCard(st.result.parentHand),
        rows: L.resultRows(st.result).map((row) => {
          const s = m.kids[row.childUid] || { throws: [] };
          return { ...kidCard(row.childUid, players), ...side(s, row.childHand), handLabel: row.childHand ? row.childHand.label : '(振らず)', ...W.kidOutcome(row, settings) };
        }),
      });
    } else if (finished) {
      pendingResults.push(versus(m.uids[0], st.result));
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
    const key = fresh ? `${m.uids.join(',')}:${st.seq}` : null;
    if (!introInit) { introInit = true; introKey = key; return false; }
    if (!fresh || key === introKey) return false;
    introKey = key;
    const settings = room.settings || {};
    const kids = m.uids.map((uid) => kidCard(uid, room.players));
    pendingResults = []; // 前の対戦の結果シーンが残っていたら捨てる
    pendingIntro = {
      parent: { name: settings.hostName || '配信者', char: settings.hostChar, color: '#ff4d4d' },
      child: kids.length > 1 ? kids : kids[0], // 2人以上なら全員を並べる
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
      ? { name: settings.hostName || '配信者', char: settings.hostChar, color: '#ff4d4d' }
      : uid ? kidCard(uid, room.players) : { name: '挑戦者', char: 'binbo', color: colorFor('') };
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
        try { await stage.playIntro(i.parent, i.child, { reduced: QUICK }); } catch (e) { console.warn('登場シーンに失敗', e); }
        continue;
      }
      if (pendingThrow) {
        const t = pendingThrow;
        pendingThrow = null;
        try { await stage.play(t.throwObj, { thrower: t.thrower, remaining: t.remaining, reduced: QUICK }); } catch (e) { console.warn('演出に失敗', e); }
        continue;
      }
      const r = pendingResults.shift();
      try { await stage.playResult(r, { reduced: QUICK }); } catch (e) { console.warn('結果シーンに失敗', e); }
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

  /** 対戦を始める。uids は卓に着く子(振る順)。 */
  async function hostStartMatch(uids) {
    const cur = room.state;
    if (cur.phase !== 'lobby' && cur.phase !== 'result') return; // 二度押し・遅れて届いた要求は無視
    if (!Array.isArray(uids) || !uids.length) return;
    const st = L.startMatch(cur, uids);
    const upd = { state: st };
    for (const uid of st.match.uids) upd[`queue/${uid}`] = null; // 列からの削除と対戦開始を1回で
    await backend.update(`rooms/${code}`, upd);
  }
  /** 全員の点数を持ち点に戻し、勝敗・飲みを 0 にする(1 回の書き込みで)。 */
  async function hostResetScores() {
    const cur = room.state;
    if (cur.phase === 'parent' || cur.phase === 'child') return;
    const start = startPts(room.settings);
    const upd = { state: L.resetScores(cur, start) };
    for (const uid of Object.keys(room.players || {})) {
      upd[`players/${uid}/points`] = start;
      upd[`players/${uid}/wins`] = 0;
      upd[`players/${uid}/losses`] = 0;
      upd[`players/${uid}/drinks`] = 0;
    }
    await backend.update(`rooms/${code}`, upd);
  }
  /**
   * 1投して結果を書く。uid: 子の投げなら「誰の投げか」。番の人が変わっていたら何もしない(次の人の投げにしない)。
   * atSeq: 押したときの state.seq。その後に場面が進んでいたら何もしない(「代わりに振る」と本人の「振る」が重なったとき用)。
   */
  async function hostThrowAndSettle(by, uid, atSeq) {
    const st = room.state;
    if (!L.canThrow(st, by, by === 'child' ? uid : undefined)) return;
    if (atSeq !== undefined && st.seq !== atSeq) return;
    const roll = L.rollDice(Math.random);
    const players = room.players || {};
    const names = {};
    for (const uid of st.match ? st.match.uids : []) names[uid] = (players[uid] || {}).name || '';
    const { state, settled } = L.applyThrow(st, by, roll, room.settings, Date.now(), { names });
    if (!settled.length) { await writeState(state); return; }
    // 結果の書き込みと、勝負が決まった子の点数の更新を1回で(途中で親機が落ちても食い違わない)
    const upd = { state };
    for (const row of settled) {
      const p = players[row.childUid] || {};
      const d = row.deltas.child;
      upd[`players/${row.childUid}/points`] = (p.points ?? startPts(room.settings)) + d.points;
      upd[`players/${row.childUid}/wins`] = (p.wins ?? 0) + d.wins;
      upd[`players/${row.childUid}/losses`] = (p.losses ?? 0) + d.losses;
      upd[`players/${row.childUid}/drinks`] = (p.drinks ?? 0) + d.drinks;
    }
    await backend.update(`rooms/${code}`, upd);
  }
  /**
   * リスナーの「振る」要求を処理する。手番の子の要求だけ受け付け、それ以外は捨てる。
   * 1回に進めるのは1投だけ: 投げたあとに残っている要求は、その人の番が来る前に書かれたものなので捨てる
   * (続けて処理すると、前の人の演出が終わる前に次の人の投げが始まってしまう)。
   */
  async function processActions() {
    if (!room || !room.actions) return;
    let threw = false;
    for (const [uid, a] of Object.entries(room.actions)) {
      const st = room.state;
      const isTurn = !threw && a && a.type === 'roll' && L.canThrow(st, 'child', uid);
      await backend.remove(`rooms/${code}/actions/${uid}`);
      if (isTurn) { await hostThrowAndSettle('child', uid); threw = true; }
    }
  }
  /** 「対決スタート」で卓に着く人(列の先頭から、一度に対決する人数まで)。 */
  function nextTable() { return queueOrder(room).slice(0, L.tableSize(room.settings)); }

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
  $('start-match').addEventListener('click', () => { $('start-match').hidden = true; hostDo(() => hostStartMatch(nextTable())); });
  $('host-roll').addEventListener('click', () => { $('host-roll').hidden = true; hostDo(() => hostThrowAndSettle('parent')); });
  $('roll-for-child').addEventListener('click', () => { // 押した時点の「番の人」と場面を覚えておき、その人のその投げにだけ使う
    $('roll-for-child').hidden = true;
    const uid = room ? L.currentChild(room.state) : null;
    const atSeq = room ? room.state.seq : undefined;
    if (uid) hostDo(() => hostThrowAndSettle('child', uid, atSeq));
  });
  $('next-match').addEventListener('click', () => hostDo(() => writeState(L.nextMatch(room.state))));
  $('reset-scores').addEventListener('click', () => {
    if (!confirm('全員の点数を持ち点に戻し、勝敗と飲んだ数も 0 にします。よろしいですか?(対戦の記録は残ります)')) return;
    hostDo(hostResetScores);
  });
  $('rematch').addEventListener('click', () => hostDo(() => { // 同じ人(同じメンバー)ともう一回。ブロックした人は外す
    const players = room.players || {};
    return hostStartMatch(room.state.match ? room.state.match.uids.filter((u) => players[u] && !players[u].banned) : []);
  }));
  $('table-pick').addEventListener('click', (ev) => { // 一度に対決する人数を変える(次の「対決スタート」から)
    const btn = ev.target.closest('[data-table]'); if (!btn || !code) return;
    backend.update(`rooms/${code}/settings`, { table: L.tableSize({ table: Number(btn.dataset.table) }) }).catch((e) => alert('変更できませんでした: ' + SY.explainError(e)));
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
