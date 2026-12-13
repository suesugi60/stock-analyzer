// ===== サイコロの場面(器に3つ投げる)と音 =====
// 演出の乱数は throwObj.seed だけから作るので、全端末で同じ映像になる。
const ChinchiroAnim = (() => {
  'use strict';

  const PIPS = { 1: [[2, 2]], 2: [[1, 3], [3, 1]], 3: [[1, 3], [2, 2], [3, 1]], 4: [[1, 1], [1, 3], [3, 1], [3, 3]],
    5: [[1, 1], [1, 3], [2, 2], [3, 1], [3, 3]], 6: [[1, 1], [1, 3], [2, 1], [2, 3], [3, 1], [3, 3]] };
  // 面 F を正面に向ける回転(度)。面の配置: 1=前 6=後 2=右 5=左 3=上 4=下
  const FINAL_ROT = { 1: [0, 0], 6: [0, 180], 2: [0, -90], 5: [0, 90], 3: [-90, 0], 4: [90, 0] };
  const FLOOR = { cx: 240, cy: 160, rx: 150, ry: 42 }; // 器の底(テーブル座標)

  function mulberry32(seed) {
    let a = (Number(seed) || 0) >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function validDice(d) {
    return Array.isArray(d) && d.length === 3 && d.every((x) => Number.isInteger(x) && x >= 1 && x <= 6);
  }

  // ---------- 声 ----------
  /** 役ごとの読み上げ文言。キーはそのまま音声ファイル名(voice/<キー>.mp3 / .m4a)になる。 */
  const VOICE_LINES = {
    pinzoro: 'ピンゾロ！',
    zoro2: '2ゾロ！', zoro3: '3ゾロ！', zoro4: '4ゾロ！', zoro5: '5ゾロ！', zoro6: '6ゾロ！',
    shigoro: 'シゴロ！',
    me1: '1の目', me2: '2の目', me3: '3の目', me4: '4の目', me5: '5の目', me6: '6の目',
    none: '目なし',
    hifumi: 'ヒフミ…',
    shonben: 'ションベン！',
    win_parent: '親の勝ち！', win_child: '挑戦者の勝ち！', draw: '引き分け！',
  };
  /** 役(logic の hand。ションベンは {type:'shonben'})→ VOICE_LINES のキー。 */
  function voiceKeyFor(hand) {
    if (!hand || !hand.type) return 'none';
    if (hand.type === 'zoro' || hand.type === 'me') {
      const k = `${hand.type}${hand.value}`;
      return Object.hasOwn(VOICE_LINES, k) ? k : 'none';
    }
    return Object.hasOwn(VOICE_LINES, hand.type) ? hand.type : 'none';
  }
  /** 自然に聞こえる順の既知の日本語音声名(前にあるほど優先)。 */
  const VOICE_PREFERENCE = ['Google 日本語', 'Nanami', 'Keita', 'Kyoko', 'O-ren', 'O-Ren', 'Hattori', 'Ayumi', 'Haruka', 'Ichiro', 'Sayaka', 'Otoya'];
  /**
   * speechSynthesis.getVoices() の中から、いちばん人間らしい日本語の声を選ぶ。
   * 拡張/プレミアム/ニューラル系(iOS の「拡張」、Edge の「Natural」など)> 知られた自然な声 > その他の日本語。無ければ null。
   */
  function pickVoice(voices) {
    const ja = (voices || []).filter((v) => v && /^ja/i.test(String(v.lang || '')));
    if (!ja.length) return null;
    const score = (v) => {
      const uri = String(v.voiceURI || '').toLowerCase();
      const name = String(v.name || '');
      let s = 0;
      if (/premium|enhanced|natural|neural|wavenet|siri/.test(uri) || /natural|enhanced|premium|拡張/i.test(name)) s += 100;
      const i = VOICE_PREFERENCE.findIndex((p) => name.includes(p));
      if (i >= 0) s += 50 - i;
      return s;
    };
    return ja.map((v, i) => ({ v, i, s: score(v) })).sort((a, b) => b.s - a.s || a.i - b.i)[0].v;
  }

  // ---------- リーチ(最後の1個をどれにするか・演出の強さ) ----------
  /** レベル 0〜3(なし/ノーマル/スーパー/激アツ)の重み。結果ごとに引くので「強い役ほど激アツが出やすいが確定ではない」。 */
  const REACH_WEIGHTS = { pinzoro: [0, 5, 25, 70], zoro: [0, 20, 45, 35], shigoro: [0, 25, 45, 30], me: [70, 22, 6, 2], noneShigoro: [75, 18, 5, 2], hifumi: [10, 30, 60, 0], nonePinch: [80, 15, 5, 0] };
  /** 溜めの長さ(2 個目が止まってから最後の 1 個を落とすまで)。レベル別の基本値。 */
  const REACH_HOLD_MS = { 1: 1400, 2: 2400, 3: 5500 }; // 激アツはたっぷり溜める
  /** 見えている形(狙える役)が強いほど長く溜める。 */
  const KIND_FACTOR = { pinzoro: 1.5, zoro: 1.25, shigoro: 1, pinch: 1 };
  function holdMs(level, kind) { return level > 0 ? Math.round((REACH_HOLD_MS[level] || REACH_HOLD_MS[1]) * (KIND_FACTOR[kind] || 1)) : 0; }
  const NO_REACH = () => ({ lastIdx: 2, kind: null, level: 0, pinch: false, need: null, target: null });
  /** 見えている 2 個から「何が出れば何の役か」。 */
  function needFor(kind, a, b) {
    if (kind === 'pinzoro') return { need: 1, target: 'ピンゾロ ×5' };
    if (kind === 'zoro') return { need: a, target: `${a}ゾロ ×3` };
    if (kind === 'shigoro') return { need: [4, 5, 6].find((x) => x !== a && x !== b), target: 'シゴロ ×2' };
    if (kind === 'pinch') return { need: [1, 2, 3].find((x) => x !== a && x !== b), target: 'ヒフミ(2倍払い)' };
    return { need: null, target: null };
  }
  const hi = (x) => x >= 4;
  const lo = (x) => x <= 3;
  /** 先に止まる 2 個だけから見える形(結果は見ない)。 */
  function visibleKind(a, b) {
    if (a === b) return a === 1 ? 'pinzoro' : 'zoro';
    if (hi(a) && hi(b)) return 'shigoro';
    if (lo(a) && lo(b)) return 'pinch';
    return null;
  }
  function outcomeOf(d) {
    const s = d.slice().sort((x, y) => x - y);
    if (s[0] === s[1] && s[1] === s[2]) return s[0] === 1 ? 'pinzoro' : 'zoro';
    if (s[0] === 4 && s[1] === 5 && s[2] === 6) return 'shigoro';
    if (s[0] === 1 && s[1] === 2 && s[2] === 3) return 'hifumi';
    if (s[0] === s[1] || s[1] === s[2]) return 'me';
    return 'none';
  }
  /**
   * 最後に止めるサイコロとリーチの強さを seed から決める(全端末で同じ)。
   * 止まる順は「形が見える順」と「見えない順」を混ぜ、順番そのものが結果を確定させないようにする。
   * @returns {{ lastIdx: number, kind: 'pinzoro'|'zoro'|'shigoro'|'pinch'|null, level: 0|1|2|3, pinch: boolean }}
   */
  function reachPlan(dice, shonben, seed, force) {
    if (shonben || !validDice(dice)) return NO_REACH();
    const rnd = mulberry32(((Number(seed) || 0) ^ 0x9e3779b9) >>> 0);
    const flip = rnd() < 0.5; // 順番の表裏
    const pick = rnd();       // 候補からの選択
    const roll = rnd();       // レベル
    const out = outcomeOf(dice);
    let candidates;
    if (out === 'me') {
      const odd = dice[0] === dice[1] ? 2 : dice[0] === dice[2] ? 1 : 0;
      candidates = flip ? [odd] : [0, 1, 2].filter((i) => i !== odd); // 表: 違う1つが最後(ゾロ目リーチ) / 裏: ペアの片方が最後
    } else if (out === 'none') {
      const his = [0, 1, 2].filter((i) => hi(dice[i]));
      const majority = his.length === 2 ? his : [0, 1, 2].filter((i) => lo(dice[i]));
      const minority = [0, 1, 2].filter((i) => !majority.includes(i));
      candidates = flip ? minority : majority; // 表: 多数派が先(シゴロリーチ/ピンチ) / 裏: 混ざった2つが先
    } else {
      candidates = [0, 1, 2];
    }
    const lastIdx = candidates[Math.min(candidates.length - 1, Math.floor(pick * candidates.length))];
    const [a, b] = [0, 1, 2].filter((i) => i !== lastIdx).map((i) => dice[i]);
    const kind = visibleKind(a, b);
    let level = 0;
    if (kind) {
      const w = REACH_WEIGHTS[out === 'none' ? (kind === 'pinch' ? 'nonePinch' : 'noneShigoro') : out];
      const total = w.reduce((t, x) => t + x, 0);
      let acc = 0;
      level = 3;
      for (let i = 0; i < 4; i++) { acc += w[i]; if (roll * total < acc) { level = i; break; } }
    }
    if (Number.isInteger(force) && force >= 0 && force <= 3) level = force;
    if (kind === 'pinch') level = Math.min(level, 2);
    return { lastIdx, kind, level, pinch: kind === 'pinch', ...needFor(kind, a, b) };
  }

  /** 動いているアニメだけ止めて、その配列を返す(終わったものを play() すると巻き戻るため触らない)。 */
  function freezeAnims(anims) {
    const frozen = [];
    for (const a of anims || []) { if (a && a.playState === 'running') { try { a.pause(); frozen.push(a); } catch { /* 無視 */ } } }
    return frozen;
  }
  /** freezeAnims で止めたものだけ再開する。 */
  function thawAnims(frozen) { for (const a of frozen || []) { if (a && a.playState === 'paused') { try { a.play(); } catch { /* 無視 */ } } } }

  // ---------- 音(その場で合成) ----------
  /** 0.5 秒の無音 WAV。ループ再生して iOS にページを「再生中」と思わせ、消音スイッチでも Web Audio を鳴らす。 */
  const SILENT_LOOP = 'data:audio/wav;base64,UklGRsQPAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YaAPAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA';
  /** 約50msの無音 WAV。iOS で <audio> をユーザー操作中に一度鳴らして「解錠」するために使う。 */
  const SILENT_WAV = 'data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA';

  /**
   * @param {{voiceFiles?: Record<string,string>, voiceReady?: Promise<any>}} [opts]
   *   voiceFiles: VOICE_LINES のキー → 音声ファイルURL。あればそれを再生し、無いキーは端末の読み上げに切り替える。
   *   (後から同じオブジェクトに追加しても反映される)
   *   voiceReady: voiceFiles の調査が終わる Promise。最初のコールがこれより早いときは最大 400ms 待つ(ファイルがあるのに読み上げない)。
   */
  function createSounds(opts = {}) {
    const voiceFiles = (opts && opts.voiceFiles) || {};
    let voiceReady = opts && opts.voiceReady && typeof opts.voiceReady.then === 'function' ? opts.voiceReady : null;
    if (voiceReady) voiceReady.then(() => { voiceReady = null; }, () => { voiceReady = null; });
    const voiceMissing = new Set();
    let voiceEl = null;      // 音声ファイル再生用に使い回す <audio>(iOS の解錠を保つため1つだけ)
    let voiceText = null;    // 再生に失敗したとき読み上げに切り替える文言
    let voiceCache = null;   // pickVoice の結果
    const synth = () => (typeof window !== 'undefined' && window.speechSynthesis) || null;
    if (synth() && typeof synth().addEventListener === 'function') synth().addEventListener('voiceschanged', () => { voiceCache = null; });
    function chosenVoice() {
      if (voiceCache) return voiceCache;
      try { voiceCache = pickVoice(synth().getVoices()); } catch { voiceCache = null; }
      return voiceCache;
    }
    function speak(text) {
      const s = synth();
      if (muted || !text || !s || typeof SpeechSynthesisUtterance === 'undefined') return;
      try {
        s.cancel();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'ja-JP'; u.rate = 1.0; u.pitch = 1.0; u.volume = 1;
        const v = chosenVoice();
        if (v) u.voice = v;
        s.speak(u);
      } catch { /* 読み上げ不可 */ }
    }
    function audioEl() {
      if (voiceEl || typeof window === 'undefined' || typeof window.Audio !== 'function') return voiceEl;
      try {
        voiceEl = new window.Audio();
        voiceEl.preload = 'auto';
        if (typeof voiceEl.addEventListener === 'function') {
          voiceEl.addEventListener('error', () => {
            // ファイルが無い/壊れている → このキーは以後読み上げに回す
            const k = voiceEl.dataset && voiceEl.dataset.key;
            if (k) voiceMissing.add(k);
            const t = voiceText; voiceText = null;
            speak(t);
          });
        }
      } catch { voiceEl = null; }
      return voiceEl;
    }
    function playFile(url, key, text) {
      const a = audioEl(); if (!a) return false;
      try {
        voiceText = text;
        if (a.dataset) a.dataset.key = key;
        a.src = url;
        try { a.currentTime = 0; } catch { /* 読み込み前 */ }
        const p = a.play();
        if (p && typeof p.then === 'function') {
          p.then(() => { voiceText = null; }, () => { const t = voiceText; voiceText = null; speak(t); });
        }
        return true;
      } catch { voiceText = null; return false; }
    }

    let ctx = null;
    let muted = false;
    let unlocked = false;
    // 音の揺らぎ用の乱数。Math.random を使うと出目の乱数(テストでは固定する)を乱すので専用に持つ
    const jitter = mulberry32((Date.now() ^ 0x5bd1e995) >>> 0);
    let keepAlive = false;   // 無音ループを回すか(親機は常時、スマホは自分の対戦中だけ)
    let loopEl = null;
    let speechWarm = false;
    const readyCbs = [];
    const isReady = () => !!ctx && ctx.state === 'running';
    const notify = () => { const r = isReady(); for (const f of readyCbs) { try { f(r); } catch { /* 画面側の都合 */ } } };
    const ac = () => {
      try {
        if (!ctx) {
          ctx = new (window.AudioContext || window.webkitAudioContext)();
          if (typeof ctx.addEventListener === 'function') ctx.addEventListener('statechange', notify);
        }
        return ctx;
      } catch { return null; }
    };
    const tryResume = (c) => { let p; try { p = c.resume(); } catch { p = null; } return Promise.resolve(p); };
    /**
     * 鳴らす直前の保険。running ならすぐ鳴らす。違えば resume() を試し、300ms 以内に起きたら鳴らす。
     * 起きなければその音は捨てる(あとでまとめて鳴らない)。resume() はユーザー操作の外では拒まれることがある。
     */
    function ensure(fn) {
      if (muted) return;
      const c = ac(); if (!c) return;
      if (c.state === 'running') { fn(c); return; }
      let late = false;
      const timer = setTimeout(() => { late = true; }, 300);
      tryResume(c).then(() => { clearTimeout(timer); if (!late && c.state === 'running' && !muted) fn(c); notify(); }, () => {});
    }
    function startLoop() {
      if (typeof window === 'undefined' || typeof window.Audio !== 'function') return;
      try {
        if (!loopEl) {
          loopEl = new window.Audio();
          loopEl.loop = true;
          if (typeof loopEl.setAttribute === 'function') loopEl.setAttribute('playsinline', '');
          loopEl.src = SILENT_LOOP;
        }
        if (loopEl.paused !== false) { const p = loopEl.play(); if (p && p.catch) p.catch(() => {}); }
      } catch { /* 再生できなければ次の操作で */ }
    }
    function stopLoop() { if (loopEl) { try { loopEl.pause(); } catch { /* 無視 */ } } }
    /** iOS は最初の読み上げもユーザー操作が要るので、操作の中で無音の発話を 1 回流しておく。 */
    function warmSpeech() {
      if (speechWarm) return;
      const s = synth(); if (!s || typeof SpeechSynthesisUtterance === 'undefined') return;
      speechWarm = true;
      try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; s.speak(u); } catch { /* 読み上げ不可 */ }
    }
    // 振る音・転がる音の大きさ(出口で 1.0 を超えると音が割れるので、着地音より控えめにする)
    const RATTLE_NOISE = 0.95, RATTLE_TONE = 0.2, ROLL_NOISE = 0.3;
    function noise(dur, freq, q, vol) { ensure((c) => noiseAt(c, dur, freq, q, vol)); }
    function noiseAt(c, dur, freq, q, vol) {
      const len = Math.floor(c.sampleRate * dur);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (jitter() * 2 - 1) * Math.pow(1 - i / len, 2.5);
      const src = c.createBufferSource(); src.buffer = buf;
      const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = q;
      const g = c.createGain(); g.gain.value = vol;
      src.connect(bp).connect(g).connect(c.destination); src.start();
    }
    function tone(freq, dur, vol, type = 'triangle') { ensure((c) => toneAt(c, freq, dur, vol, type)); }
    function toneAt(c, freq, dur, vol, type) {
      const t = c.currentTime;
      const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
      const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
    }
    function lowNoise(dur, vol) { ensure((c) => lowNoiseAt(c, dur, vol)); }
    function lowNoiseAt(c, dur, vol) {
      const len = Math.floor(c.sampleRate * dur);
      const buf = c.createBuffer(1, len, c.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (jitter() * 2 - 1) * Math.pow(1 - i / len, 1.5);
      const src = c.createBufferSource(); src.buffer = buf;
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 220;
      const g = c.createGain(); g.gain.value = vol;
      src.connect(lp).connect(g).connect(c.destination); src.start();
    }
    function sweep(from, to, dur, vol) { ensure((c) => sweepAt(c, from, to, dur, vol)); }
    function sweepAt(c, from, to, dur, vol) {
      const t = c.currentTime;
      const o = c.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + dur);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 900;
      const g = c.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(lp).connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
    }
    return {
      /** iOS Safari 対策: ユーザー操作の中で AudioContext を作って起こす。 */
      /**
       * 音を使えるようにする。gesture=true はユーザー操作の中(タップ・キー)、false はタブ復帰など操作の外。
       * 操作の外では AudioContext の再開だけを試し、読み上げの解錠は操作の中まで取っておく。
       */
      unlock(gesture = true) {
        const c = ac();
        if (c) {
          unlocked = true;
          if (c.state !== 'running') tryResume(c).then(notify, () => {});
        }
        // <audio> も同じ操作の中で一度鳴らしておく(iOS は操作外の play() を拒むため)。拒まれたら次の操作でやり直す
        const a = audioEl();
        if (a && !a.src) {
          try {
            a.src = SILENT_WAV;
            const p = a.play();
            if (p && p.catch) p.catch(() => { try { if (typeof a.removeAttribute === 'function') a.removeAttribute('src'); else a.src = ''; } catch { /* 無視 */ } });
          } catch { try { a.src = ''; } catch { /* 無視 */ } }
        }
        if (keepAlive) startLoop();
        if (gesture) warmSpeech();
      },
      /** 効果音を今すぐ鳴らせるか(AudioContext が running)。 */
      get ready() { return isReady(); },
      /** ready が変わったかもしれないときに呼ばれる(statechange と resume の後)。 */
      onReadyChange(cb) { if (typeof cb === 'function') readyCbs.push(cb); },
      /** 無音ループで iOS を「再生中」にするか。true にすると次の操作(と解錠済みなら今)から回り、false で止める。 */
      setKeepAlive(b) { keepAlive = !!b; if (keepAlive) { if (unlocked) startLoop(); } else stopLoop(); },
      get unlocked() { return unlocked; },
      /** 着地: 高い「カッ」+ 低い「ドッ」。 */
      clack(vol = 1) { noise(0.07, 1800 + jitter() * 900, 1.2, 0.8 * vol); tone(2400 + jitter() * 600, 0.1, 0.22 * vol); lowNoise(0.09, 0.7 * vol); },
      /**
       * 手の中でサイコロを振る「カラカラ」。ms の間、細かい間隔で鳴らし続ける。{ stop() } を返す。
       * 着地音を小さくした音(カッ+コッ)を、小さなスピーカー(ノートPC・スマホ)でも着地音に埋もれない大きさで出す。
       * alive を渡すと、2 回目以降は alive() が真の間だけ鳴らす(絵が消えたのに音だけ残らないように)。
       */
      rattle(ms = 600, vol = 1, alive = null) {
        const startedAt = Date.now();
        let timer = null; let stopped = false;
        const click = () => { noise(0.05, 1700 + jitter() * 1500, 0.9, RATTLE_NOISE * vol); tone(1900 + jitter() * 1300, 0.04, RATTLE_TONE * vol); };
        const next = () => {
          timer = setTimeout(() => {
            if (stopped || Date.now() - startedAt >= ms || (alive && !alive())) return;
            click(); next();
          }, 46 + jitter() * 28);
        };
        click(); next();
        return { stop() { stopped = true; clearTimeout(timer); } };
      },
      /** 投げ込みの風切り。 */
      whoosh() { sweep(180, 900, 0.35, 0.25); noise(0.3, 1200, 0.6, 0.25); },
      /** 転がっている間のゴロゴロ。 */
      rumble(ms = 900) {
        const n = Math.floor(ms / 45);
        // 低い音(220Hz 以下)だけだと小さなスピーカーでは聞こえないので、中くらいの高さの「コロコロ」も重ねる
        for (let i = 0; i < n; i++) setTimeout(() => { const v = 1 - i / n; lowNoise(0.05, 0.35 * v); noise(0.04, 800 + jitter() * 500, 1.2, ROLL_NOISE * v); }, i * 45);
      },
      /** 強い役の「ドン!」。 */
      boom() { lowNoise(0.5, 1.0); sweep(120, 40, 0.5, 0.5); noise(0.25, 600, 0.5, 0.5); },
      /** リーチの鼓動(レベルが高いほど速く・多く。激アツは上昇音つき)。{ stop() } を返す。 */
      heartbeat(level, ms = 2000) {
        const beat = () => { tone(60, 0.25, 0.9, 'sine'); lowNoise(0.08, 0.6); };
        const timers = [];
        // レベルが高いほど速く。激アツは終わりに向かって加速
        let t = 0; let gap = level >= 3 ? 520 : level === 2 ? 380 : 480;
        const end = Math.max(0, ms - (level >= 3 ? 400 : 0)); // 激アツの最後 400ms は無音の溜め
        while (t < end) { timers.push(setTimeout(beat, t)); t += gap; if (level >= 3) gap = Math.max(140, gap * 0.93); } // 激アツは長い溜めの間にじわじわ加速
        if (level >= 3 && ms > 1600) timers.push(setTimeout(() => sweep(200, 1800, 1.2, 0.35), end - 1200));
        return { stop() { for (const t2 of timers) clearTimeout(t2); } };
      },
      /** ピンチの低い唸り。{ stop() } を返す。 */
      drone() {
        const hum = () => tone(55, 1.2, 0.3, 'sawtooth');
        hum();
        const id = setInterval(hum, 600);
        return { stop() { clearInterval(id); } };
      },
      /** 着地のヒットストップの一撃。 */
      hit() { noise(0.09, 2000, 1.2, 1.2); tone(2600, 0.12, 0.3); lowNoise(0.25, 1.0); },
      /** リーチが外れたときの「ずっこけ」。 */
      sad() { sweep(400, 150, 0.6, 0.3); },
      /**
       * 役名をコールする。voiceFiles[key] があればその音声ファイル(人の声)を再生し、
       * 無ければ端末の読み上げ(いちばん自然な日本語の声を自動で選ぶ)。どちらも無ければ何もしない。
       */
      voice(text, key) {
        if (muted || typeof window === 'undefined') return;
        const go = () => {
          if (muted) return;
          const url = key && !voiceMissing.has(key) && Object.hasOwn(voiceFiles, key) ? voiceFiles[key] : null;
          if (url && playFile(url, key, text)) return;
          speak(text);
        };
        if (voiceReady) Promise.race([voiceReady, new Promise((r) => setTimeout(r, 400))]).then(go, go);
        else go();
      },
      /** 読み上げに使う声(テスト/設定表示用)。 */
      get voiceName() { const v = chosenVoice(); return v ? v.name : null; },
      chime(kind) {
        const seq = kind === 'gold' ? [880, 1108, 1318, 1760, 2217, 2637] : kind === 'rainbow' ? [659, 784, 988, 1175, 1568] : [523, 659, 784, 1047];
        seq.forEach((f, i) => { setTimeout(() => { tone(f, 0.6, 0.22, 'sine'); tone(f * 2, 0.3, 0.06, 'triangle'); }, i * 85); });
      },
      thud() { tone(110, 0.3, 0.35, 'sine'); noise(0.12, 300, 0.8, 0.35); },
      thunder() { noise(0.7, 140, 0.4, 0.8); tone(55, 0.7, 0.45, 'sawtooth'); },
      roll() { tone(520, 0.12, 0.12, 'square'); setTimeout(() => tone(660, 0.12, 0.12, 'square'), 90); },
      setMuted(b) { muted = !!b; },
      get muted() { return muted; },
    };
  }

  // ---------- 場面 ----------
  function createDiceStage(root, sounds) {
    root.classList.add('stage');
    root.innerHTML = `
      <div class="thrower"><span class="avatar lg" data-char=""></span><div class="bubble"></div><div class="hand"><i class="mini"></i><i class="mini"></i><i class="mini"></i></div></div>
      <div class="scaler"><div class="table">
        <div class="bowl-back"></div>
        <div class="dice-layer"></div>
        <div class="bowl-front"></div>
        <div class="fx-layer"></div>
        <div class="result-stamp" data-hand=""></div>
      </div><div class="hud"></div></div>
      <div class="hint">タップで飛ばす</div>`;
    const el = {
      avatar: root.querySelector('.avatar'), bubble: root.querySelector('.bubble'), hand: root.querySelector('.hand'),
      scaler: root.querySelector('.scaler'), table: root.querySelector('.table'), dice: root.querySelector('.dice-layer'),
      fx: root.querySelector('.fx-layer'), stamp: root.querySelector('.result-stamp'), hud: root.querySelector('.hud'),
    };
    let running = null; // { anims: Animation[], timers: number[], skipped, resolveSkip }
    let waitingShake = null; // 振るのを待っている間の「カラカラ」({ stop() })
    const WAITING_SHAKE_MS = 10000; // 待ちの音を鳴らし続ける上限(ふつうは reset()/play() が先に止める)
    /** 鳴り続ける音を、この演出が終わる・飛ばされるときに止められるように預かる。 */
    const keepStop = (run, handle) => { if (handle && typeof handle.stop === 'function') run.stops.push(handle); };
    const stopWaitingShake = () => { if (waitingShake) { try { waitingShake.stop(); } catch { /* 無視 */ } waitingShake = null; } };

    function fit() {
      const w = root.clientWidth || 480;
      const s = Math.min(1, w / 480);
      el.scaler.style.transform = `scale(${s})`;
      el.scaler.style.height = `${300 * s}px`;
    }
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(fit).observe(root);
    fit();

    function renderPips(face, n) {
      face.innerHTML = '';
      for (const [r, c] of PIPS[n]) {
        const pip = document.createElement('span');
        pip.className = 'pip';
        pip.style.gridArea = `${r} / ${c}`;
        face.appendChild(pip);
      }
    }
    function makeDie() {
      const wrap = document.createElement('div');
      wrap.className = 'die-wrap';
      wrap.innerHTML = '<div class="cube-tilt"><div class="cube"></div></div>';
      const cube = wrap.querySelector('.cube');
      for (let f = 1; f <= 6; f++) {
        const face = document.createElement('div');
        face.className = `face f${f}`;
        renderPips(face, f);
        cube.appendChild(face);
      }
      const shadow = document.createElement('div');
      shadow.className = 'cube-shadow';
      return { wrap, cube, shadow };
    }

    function reset() {
      stopWaitingShake();
      if (running) { for (const a of running.anims) a.cancel(); for (const t of running.timers) clearTimeout(t); stopAll(running); running = null; }
      el.dice.innerHTML = '';
      el.fx.innerHTML = '';
      el.hud.innerHTML = '';
      el.stamp.textContent = '';
      el.stamp.dataset.hand = '';
      delete el.stamp.dataset.fail;
      root.classList.remove('bigwin-gold');
      el.table.className = 'table';
      el.hand.classList.remove('rattle');
      root.classList.remove('playing', 'reaching', 'intro-on', 'l1', 'l2', 'l3', 'kind-pinzoro', 'kind-zoro', 'kind-shigoro', 'kind-pinch');
    }

    function setThrower(t) {
      if (t && t.char && typeof SugorokuArt !== 'undefined' && Object.hasOwn(SugorokuArt.CHAR_ART, t.char)) {
        el.avatar.innerHTML = SugorokuArt.CHAR_ART[t.char]();
        el.avatar.dataset.char = t.char;
        el.avatar.style.setProperty('--c', t.color || '#2b2d5c');
        el.avatar.hidden = false;
      } else {
        el.avatar.hidden = true;
      }
      el.bubble.textContent = t && t.name ? `${t.name} さんが振る!` : '';
    }

    // 待ち。skip() されたら即座に起こす
    const sleep = (ms) => new Promise((r) => {
      const run = running;
      const id = setTimeout(r, ms);
      if (run) { run.timers.push(id); run.wakers.push(r); }
    });
    const pointIn = (rnd, rmin, rmax) => {
      const a = rnd() * Math.PI * 2;
      const r = rmin + rnd() * (rmax - rmin);
      return { x: Math.cos(a) * FLOOR.rx * r, y: Math.sin(a) * FLOOR.ry * r };
    };
    function landingSpots(rnd) {
      const spots = [];
      for (let i = 0; i < 3; i++) {
        let p = pointIn(rnd, 0.15, 0.85);
        for (let k = 0; k < 60; k++) {
          if (spots.every((q) => Math.hypot(q.x - p.x, (q.y - p.y) * 2.0) >= 84)) break;
          p = pointIn(rnd, 0.15, 0.9);
        }
        spots.push(p);
      }
      return spots;
    }

    /** 1つのサイコロの軌道(テーブル座標。器の底中心が原点)。 */
    function pathFor(rnd, i, land, out) {
      const start = { x: -300 + i * 18, y: -250 - i * 10 };
      if (!out) {
        const p1 = pointIn(rnd, 0.5, 0.95);
        const p2 = pointIn(rnd, 0.3, 0.9);
        const p3 = { x: (p2.x + land.x) / 2 + (rnd() - 0.5) * 30, y: (p2.y + land.y) / 2 + (rnd() - 0.5) * 12 };
        return [
          { p: start, h: 0, off: 0 },
          { p: p1, h: 0, off: 0.26 }, { p: mid(p1, p2), h: 95, off: 0.37 },
          { p: p2, h: 0, off: 0.48 }, { p: mid(p2, p3), h: 50, off: 0.58 },
          { p: p3, h: 0, off: 0.68 }, { p: mid(p3, land), h: 22, off: 0.76 },
          { p: land, h: 0, off: 0.86 }, { p: land, h: 6, off: 0.92 }, { p: land, h: 0, off: 1 },
        ];
      }
      // ションベン: 縁で跳ねて外へ飛び出し、机を転がって画面外へ
      const rim = { x: 120 + rnd() * 30, y: -30 };
      return [
        { p: start, h: 0, off: 0 },
        { p: rim, h: 0, off: 0.26 }, { p: { x: 230, y: 40 }, h: 80, off: 0.40 },
        { p: { x: 300, y: 125 }, h: 0, off: 0.55 }, { p: { x: 360, y: 150 }, h: 26, off: 0.66 },
        { p: { x: 420, y: 175 }, h: 0, off: 0.78 }, { p: { x: 520, y: 200 }, h: 0, off: 1 },
      ];
    }
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

    function buildFrames(path, face, rnd, out) {
      const [fx, fy] = FINAL_ROT[face] || [0, 0];
      const wrapF = []; const cubeF = []; const shadowF = [];
      let rx = rnd() * 360; let ry = rnd() * 360;
      const n = path.length;
      path.forEach((k, idx) => {
        // 跳ねたあとは「上がりは減速・下りは加速」。投げ込み(最初の区間)だけは減速させず、器に当たる瞬間まで勢いを保つ
        // (減速して着くと、見た目が先に「着いて」着地音があとから鳴るように感じる)。
        const easing = idx === 0 ? 'linear' : k.h > 0 ? 'ease-in' : 'ease-out';
        wrapF.push({ transform: `translate(${k.p.x}px, ${k.p.y - k.h}px)`, offset: k.off, easing, opacity: out && idx === n - 1 ? 0 : 1 });
        const last = idx >= n - 2 && !out;
        if (!last) { rx += 120 + rnd() * 160; ry += 140 + rnd() * 200; }
        const rot = last ? `rotateX(${fx + 1080}deg) rotateY(${fy + 1440}deg)` : `rotateX(${rx}deg) rotateY(${ry}deg)`;
        cubeF.push({ transform: rot, offset: k.off, easing: 'linear' });
        const s = Math.max(0.35, 1 - k.h / 150);
        shadowF.push({ transform: `translate(${k.p.x}px, ${k.p.y}px) scale(${s})`, opacity: out && idx === n - 1 ? 0 : 0.12 + 0.28 * s, offset: k.off, easing });
      });
      return { wrapF, cubeF, shadowF };
    }

    /** 着地の砂煙。 */
    function fxDust(x, y, rnd, n = 5) {
      for (let i = 0; i < n; i++) {
        const d = document.createElement('i');
        d.className = 'dust';
        el.fx.appendChild(d);
        const a = Math.PI + rnd() * Math.PI; // 上方向へ
        const dist = 14 + rnd() * 26;
        d.style.left = `${240 + x}px`; d.style.top = `${160 + y + 14}px`;
        d.animate([
          { transform: 'translate(-50%,-50%) scale(.4)', opacity: .8 },
          { transform: `translate(calc(-50% + ${Math.cos(a) * dist}px), calc(-50% + ${Math.sin(a) * dist * 0.5 - 6}px)) scale(1.6)`, opacity: 0 },
        ], { duration: 420 + rnd() * 200, easing: 'ease-out', fill: 'forwards' });
      }
    }
    /** 回る光線(強い役の背景)。 */
    function fxRays(kind) {
      const r = document.createElement('div'); r.className = `rays ${kind}`; el.fx.appendChild(r);
      after(() => r.remove(), 1700);
    }
    /** 集中線(ドン!)。 */
    function fxImpact() {
      const im = document.createElement('div'); im.className = 'impact'; el.fx.appendChild(im);
      after(() => im.remove(), 700);
    }
    /** 投げ込みのとき器の上を走る光の筋。 */
    function fxStreak() {
      const st = document.createElement('div'); st.className = 'streak'; el.fx.appendChild(st);
      st.animate([{ transform: 'translateX(-160px) skewX(-20deg)', opacity: 0 }, { opacity: .9, offset: .4 }, { transform: 'translateX(520px) skewX(-20deg)', opacity: 0 }], { duration: 520, easing: 'ease-in-out', fill: 'forwards' });
      after(() => st.remove(), 700);
    }
    /** 演出中のあと処理(次の投げで reset されたら実行されない)。 */
    const after = (fn, ms) => { const id = setTimeout(fn, ms); if (running) running.timers.push(id); return id; };
    function fxShake(strong) {
      el.table.classList.remove('shake', 'shake2');
      void el.table.offsetWidth; // アニメを再始動
      el.table.classList.add(strong ? 'shake2' : 'shake');
      setTimeout(() => el.table.classList.remove('shake', 'shake2'), 260);
    }

    function fxFlash(kind, ms = 700) {
      const f = document.createElement('div'); f.className = `flash ${kind}`; el.fx.appendChild(f);
      f.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms, fill: 'forwards' });
    }
    function fxRing(kind) {
      const r = document.createElement('div'); r.className = `ring ${kind}`; el.fx.appendChild(r);
      r.animate([{ transform: 'scale(.2)', opacity: 1 }, { transform: 'scale(3.2)', opacity: 0 }], { duration: 900, easing: 'ease-out', fill: 'forwards' });
    }
    function fxParticles(rnd, n, colors, star) {
      for (let i = 0; i < n; i++) {
        const p = document.createElement('i');
        p.className = 'particle' + (star ? ' star' : '');
        p.style.background = colors[i % colors.length];
        el.fx.appendChild(p);
        const a = rnd() * Math.PI * 2; const d = 90 + rnd() * 160;
        p.animate([
          { transform: 'translate(0,0) rotate(0deg) scale(1)', opacity: 1 },
          { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d * 0.7 + 40}px) rotate(${rnd() * 720}deg) scale(.4)`, opacity: 0 },
        ], { duration: 800 + rnd() * 500, easing: 'cubic-bezier(.2,.8,.4,1)', fill: 'forwards' });
      }
    }

    function stampFor(hand, remaining) {
      const again = !Number.isFinite(remaining) ? '目なし… もう一回!' : remaining > 0 ? `目なし… あと${remaining}投` : '目なし…';
      if (!hand) return { text: again, key: 'none' };
      switch (hand.type) {
        case 'pinzoro': return { text: 'ピンゾロ!!', key: 'pinzoro' };
        case 'zoro': return { text: `${hand.value}ゾロ!`, key: 'zoro' };
        case 'shigoro': return { text: 'シゴロ!', key: 'shigoro' };
        case 'me': return { text: `${hand.value}の目`, key: 'me' };
        case 'hifumi': return { text: 'ヒフミ…', key: 'hifumi' };
        case 'shonben': return { text: 'ションベン!', key: 'shonben' };
        default: return { text: again, key: 'none' };
      }
    }

    function showResult(throwObj, opts, dies, rnd, skipped, plan = NO_REACH()) {
      const { text, key } = stampFor(throwObj.shonben ? { type: 'shonben' } : throwObj.hand, opts.remaining ?? 0);
      el.stamp.textContent = text;
      el.stamp.dataset.hand = key;
      const fail = plan.level >= 1 && !plan.pinch && (key === 'me' || key === 'none'); // リーチが外れた
      if (fail) el.stamp.dataset.fail = '1'; else delete el.stamp.dataset.fail;
      const vkey = voiceKeyFor(throwObj.shonben ? { type: 'shonben' } : throwObj.hand);
      setTimeout(() => sounds.voice(VOICE_LINES[vkey], vkey), skipped ? 0 : (key === 'pinzoro' || key === 'zoro' ? 250 : 120));
      if (skipped) return;
      const colors = ['#ffd93d', '#ff4d4d', '#2ec27e', '#3b8cff', '#b56cff', '#fff'];
      switch (key) {
        case 'pinzoro':
          fxRays('gold'); fxImpact(); fxFlash('gold', 1100); after(() => fxFlash('gold', 900), 350); fxRing('gold');
          fxParticles(rnd, 60, ['#ffd93d', '#ffe978', '#fff', '#ff9f1c'], true); fxShake(true);
          root.classList.add('bigwin-gold'); after(() => root.classList.remove('bigwin-gold'), 950);
          sounds.boom(); sounds.chime('gold'); after(() => sounds.chime('gold'), 400); break;
        case 'zoro': fxRays('rainbow'); fxImpact(); fxFlash('white', 500); fxRing('rainbow'); fxParticles(rnd, 36, colors, true); fxShake(true); sounds.boom(); sounds.chime('rainbow'); break;
        case 'shigoro': fxRays('blue'); fxFlash('blue', 700); fxRing('blue'); fxParticles(rnd, 24, ['#8ed0ff', '#fff', '#3b8cff'], false); fxShake(false); sounds.chime('blue'); break;
        case 'me': {
          const d = throwObj.dice; const odd = d[0] === d[1] ? 2 : d[0] === d[2] ? 1 : 0;
          if (dies[odd]) dies[odd].cube.classList.add('pulse');
          fxParticles(rnd, 8, ['#fff', '#ffd93d'], false);
          if (fail) sounds.sad(); else sounds.roll();
          break;
        }
        case 'none': if (fail) sounds.sad(); else sounds.thud(); break;
        case 'hifumi': el.table.classList.add('dark'); fxFlash('white', 120); fxShake(true); sounds.thunder(); break;
        case 'shonben': fxShake(false); sounds.thud(); break;
        default: break;
      }
    }

    /** 投げる。opts: { thrower:{name,char,color}, remaining, reduced }。タップで skip。 */
    // ---- リーチの飾り(カットイン・ランプ・ストライプ・稲妻・スポットライト) ----
    const BOLT = '<svg viewBox="0 0 60 160" xmlns="http://www.w3.org/2000/svg"><path d="M36 0 L6 78 L30 78 L18 160 L56 60 L32 60 Z" fill="#ffe978" stroke="#2b2d5c" stroke-width="5" stroke-linejoin="round"/></svg>';
    function cutinParts(plan, level) {
      const badge = plan.pinch ? (level >= 2 ? '大ピンチ!!' : 'ピンチ…') : level >= 3 ? '激アツ!!!' : level === 2 ? 'スーパーリーチ!!' : 'リーチ!';
      const main = plan.kind === 'pinzoro' ? 'ピンゾロリーチ!' : plan.kind === 'zoro' ? `${plan.need}ゾロリーチ!` : plan.kind === 'shigoro' ? 'シゴロリーチ!' : plan.kind === 'pinch' ? 'ヒフミのピンチ…' : 'リーチ!';
      const sub = plan.need == null ? '' : plan.pinch ? ` が出たら ${plan.target}` : ` が出れば ${plan.target}`;
      return { badge, main, sub };
    }
    function cdieHtml(n) {
      if (!PIPS[n]) return '';
      return `<span class="cdie" data-n="${n}">${PIPS[n].map(([r, c]) => `<i style="grid-area:${r}/${c}"></i>`).join('')}</span>`;
    }
    // ドアップ中もテーブルと一緒に拡大されないよう、文字・ランプ・ストライプ・稲妻は HUD 層(拡大の外)に置く。
    // スポットライトとスピードラインはサイコロの座標に付くので fx 層(拡大の中)。
    function fxReach(plan, level) {
      const spot = document.createElement('div'); spot.className = 'spot'; el.fx.appendChild(spot);
      if (level >= 2) { const sl = document.createElement('div'); sl.className = `speedlines${plan.pinch ? ' pinch' : ''}`; el.fx.appendChild(sl); }
      const { badge, main, sub } = cutinParts(plan, level);
      const c = document.createElement('div');
      c.className = `cutin l${level}${plan.pinch ? ' pinch' : ''}`;
      c.innerHTML = `<span class="badge"></span><b class="main"></b>${sub ? `<small class="sub">${plan.pinch ? '' : 'あと '}${cdieHtml(plan.need)}<span></span></small>` : ''}`;
      c.querySelector('.badge').textContent = badge;
      c.querySelector('.main').textContent = main;
      if (sub) c.querySelector('.sub span').textContent = sub;
      el.hud.appendChild(c);
      if (plan.kind) { el.table.classList.add(`kind-${plan.kind}`); root.classList.add(`kind-${plan.kind}`); }
      if (level >= 2 && (plan.kind === 'pinzoro' || plan.kind === 'zoro')) {
        const sp = document.createElement('div'); sp.className = 'sparks'; sp.innerHTML = '<i></i>'.repeat(8); el.fx.appendChild(sp);
      }
      if (level >= 2) { const l = document.createElement('div'); l.className = 'lamps'; l.innerHTML = '<i></i><i></i><i></i><i></i>'; el.hud.appendChild(l); }
      if (level >= 3) {
        for (const pos of ['top', 'bottom']) { const st = document.createElement('div'); st.className = `stripes ${pos}`; el.hud.appendChild(st); }
        for (const pos of ['left', 'right']) { const bolt = document.createElement('div'); bolt.className = `bolt ${pos}`; bolt.innerHTML = BOLT; el.hud.appendChild(bolt); }
      }
      root.classList.add(`l${level}`);
    }
    function clearReach() {
      for (const n of el.fx.querySelectorAll('.spot, .speedlines, .sparks')) n.remove();
      el.hud.innerHTML = '';
      el.table.classList.remove('reach', 'reach-l1', 'reach-l2', 'reach-l3', 'pinch', 'dark2', 'hit', 'kind-pinzoro', 'kind-zoro', 'kind-shigoro', 'kind-pinch');
      for (const n of el.dice.querySelectorAll('.hold')) n.classList.remove('hold');
      root.classList.remove('reaching', 'l1', 'l2', 'l3', 'kind-pinzoro', 'kind-zoro', 'kind-shigoro', 'kind-pinch');
    }
    function stopAll(run) { for (const st of run.stops) { try { st.stop(); } catch { /* 無視 */ } } run.stops = []; }

    /** 投げる。opts: { thrower:{name,char,color}, remaining, reduced, forceReach }。タップで skip。 */
    async function play(throwObj, opts = {}) {
      reset();
      setThrower(opts.thrower);
      root.classList.add('playing');
      const run = { anims: [], timers: [], wakers: [], stops: [], skipped: false };
      running = run;
      const dice = throwObj && throwObj.dice;
      if (!validDice(dice)) { // 壊れたデータ: 演出せず「?」を少し見せる
        el.stamp.textContent = '?';
        el.stamp.dataset.hand = 'invalid';
        await sleep(800);
        if (run !== running) return;
        root.classList.remove('playing');
        running = null;
        return;
      }
      const rnd = mulberry32(throwObj.seed);
      const reduced = !!opts.reduced; // 端末の「動きを減らす」設定は見ない(演出がこのゲームの中身なので)
      const outIdx = throwObj.shonben ? Math.floor(rnd() * 3) : -1;
      const spots = landingSpots(rnd);
      // リーチ: 最後に止める1個と強さ(seed から。quick/動きを減らす/ションベンでは無し)
      const plan = outIdx < 0 ? reachPlan(dice, false, throwObj.seed, opts.forceReach) : NO_REACH();
      const level = reduced ? 0 : plan.level;
      const decider = outIdx < 0 ? plan.lastIdx : -1;
      const dies = [];
      for (let i = 0; i < 3; i++) {
        const d = makeDie();
        el.dice.appendChild(d.shadow);
        el.dice.appendChild(d.wrap);
        d.wrap.style.transform = 'translate(-300px, -250px)';
        d.shadow.style.opacity = '0';
        dies.push(d);
      }
      // 構え(手の中でカラカラ)
      if (!reduced) {
        el.hand.classList.add('rattle');
        keepStop(run, sounds.rattle(550));
        await sleep(550);
        if (run !== running) return;
        el.hand.classList.remove('rattle');
      }
      // 投げ込み〜跳ねる〜止まる(飛ばされていたら一瞬で終える)
      const quick = reduced || run.skipped;
      const D = quick ? 1 : 1500;
      const finished = [];
      if (!quick) { sounds.whoosh(); fxStreak(); run.timers.push(setTimeout(() => sounds.rumble(900), 380)); }
      // 投げる順: 最後の1個(decider)以外を先に(0 / 90ms)、decider は 180ms
      const order = [0, 1, 2].filter((i) => i !== decider).concat(decider >= 0 ? [decider] : []);
      const delayOf = (i) => (quick ? 0 : order.indexOf(i) * 90);
      const HOLD_OFF = 0.58, REL_RATE = 0.6, SLOW_OFF = 0.76, SLOW_RATE = 0.5, LAND_OFF = 0.86;
      const secondLandAt = Math.max(...[0, 1, 2].filter((i) => i !== decider && i !== outIdx).map((i) => delayOf(i) + D * LAND_OFF), 0);
      const bounceFx = (k) => { sounds.clack(1 - k.off * 0.5); fxDust(k.p.x, k.p.y, rnd, k.off < 0.5 ? 8 : 5); fxShake(k.off < 0.5); };
      const later = (fn, ms) => run.timers.push(setTimeout(() => { if (!run.skipped && run === running) fn(); }, ms));
      dies.forEach((d, i) => {
        const out = i === outIdx;
        const path = pathFor(rnd, i, spots[i], out);
        const { wrapF, cubeF, shadowF } = buildFrames(path, dice[i], rnd, out);
        const delay = delayOf(i);
        const o = { duration: D, delay, fill: 'forwards' };
        const anims = [d.wrap.animate(wrapF, o), d.cube.animate(cubeF, o), d.shadow.animate(shadowF, o)];
        run.anims.push(...anims);
        finished.push(anims[0].finished.catch(() => {}));
        if (quick) return;
        if (out) later(() => { d.wrap.classList.add('out'); d.cube.classList.add('out'); el.fx.appendChild(d.wrap); }, delay + D * 0.42);
        const bounces = path.filter((k) => k.h === 0 && k.off > 0 && k.off < 1);
        if (i !== decider) { for (const k of bounces) later(() => bounceFx(k), delay + D * k.off); return; }
        if (level === 0) {
          // 軽いスロー+ズームで止まる
          for (const k of bounces) if (k.off <= SLOW_OFF) later(() => bounceFx(k), delay + D * k.off);
          later(() => {
            for (const a of anims) a.playbackRate = SLOW_RATE;
            el.table.classList.add('zoom');
            keepStop(run, sounds.rattle(500, 0.6));
            for (const k of bounces) if (k.off > SLOW_OFF) later(() => bounceFx(k), (k.off - SLOW_OFF) * D / SLOW_RATE);
          }, delay + D * SLOW_OFF);
          return;
        }
        // リーチ: 空中で止めて溜め、2個目が止まったらカットイン、溜めが明けたら落としてヒットストップ
        for (const k of bounces) if (k.off <= HOLD_OFF) later(() => bounceFx(k), delay + D * k.off);
        const holdPoint = path.find((k) => k.off === HOLD_OFF) || path[Math.floor(path.length / 2)];
        later(() => {
          for (const a of anims) a.pause();
          d.wrap.classList.add('hold'); d.cube.classList.add('hold');
          el.table.classList.add('reach', 'zoom', `reach-l${level}`);
          if (plan.pinch) el.table.classList.add('pinch');
          el.table.style.setProperty('--spot-x', `${240 + holdPoint.p.x}px`);
          el.table.style.setProperty('--spot-y', `${160 + holdPoint.p.y - holdPoint.h}px`);
          root.classList.add('reaching');
        }, delay + D * HOLD_OFF);
        const hold = holdMs(level, plan.kind);
        later(() => {
          fxReach(plan, level);
          run.stops.push(plan.pinch ? sounds.drone() : sounds.heartbeat(level, hold));
          if (level >= 3) later(() => { el.table.classList.add('dark2'); stopAll(run); }, hold - 400);
          later(() => {
            stopAll(run);
            el.table.classList.remove('dark2');
            d.wrap.classList.remove('hold'); d.cube.classList.remove('hold');
            for (const a of anims) { a.playbackRate = REL_RATE; a.play(); }
            for (const k of bounces) if (k.off > HOLD_OFF) {
              const at = (k.off - HOLD_OFF) * D / REL_RATE;
              if (k.off === LAND_OFF) later(() => {
                const frozen = freezeAnims(anims); // ヒットストップ(最後の1個だけ。終わっていれば止めない=巻き戻さない)
                el.table.classList.add('hit');
                fxFlash('white', 220); fxShake(true); sounds.hit(); fxDust(k.p.x, k.p.y, rnd, 10);
                later(() => { thawAnims(frozen); el.table.classList.remove('hit'); }, 120);
              }, at);
              else later(() => bounceFx(k), at);
            }
          }, hold);
        }, Math.max(secondLandAt, delay + D * HOLD_OFF) + 60);
      });
      await Promise.all(finished);
      if (run !== running) return;
      stopAll(run);
      el.table.classList.remove('zoom');
      clearReach();
      dies.forEach((d, i) => { d.cube.dataset.face = dice[i]; if (i === outIdx) { d.wrap.classList.add('out'); d.cube.classList.add('out'); } });
      showResult(throwObj, opts, dies, rnd, run.skipped || quick, { ...plan, level });
      const strong = throwObj.hand && ['pinzoro', 'zoro', 'shigoro'].includes(throwObj.hand.type);
      await sleep(run.skipped || quick ? 250 : strong ? 2600 : 1800); // 結果を見る時間(強い役は長め)
      if (run === running) { root.classList.remove('playing'); running = null; }
    }

    function skip() {
      if (!running) return;
      try { if (window.speechSynthesis) window.speechSynthesis.cancel(); } catch { /* なし */ }
      running.skipped = true;
      for (const t of running.timers) clearTimeout(t);
      running.timers = [];
      stopAll(running);
      for (const w of running.wakers) w();
      running.wakers = [];
      el.hand.classList.remove('rattle');
      el.table.classList.remove('zoom');
      clearReach();
      root.classList.remove('intro-on');
      for (const a of running.anims) { a.playbackRate = 1; try { if (a.playState === 'paused') a.play(); a.finish(); } catch { /* 未開始なら無視 */ } }
    }

    /** 「振る」を押してから親機の返事が来るまでの待ち: 手の中でカラカラ。 */
    function showWaiting(thrower) {
      reset();
      setThrower(thrower);
      el.bubble.textContent = `${thrower && thrower.name ? thrower.name + ' さんが' : ''}振っています…`;
      el.hand.classList.add('rattle');
      root.classList.add('playing');
      // 親機の返事が来るまで鳴らし続ける(reset()/play() で止まる。手の絵が消えていたら音も止める)
      const hand = el.hand;
      const handle = sounds.rattle(WAITING_SHAKE_MS, 1, () => hand.classList.contains('rattle') && hand.getClientRects().length > 0);
      waitingShake = handle && typeof handle.stop === 'function' ? handle : null;
    }

    /** 登場・結果シーンのカード(キャラ・名前・肩書き。結果では出目と役も)。名前は textContent なのでそのまま渡してよい。 */
    function fighterCard(f, side, label, extra) {
      const c = document.createElement('div'); c.className = `fighter-card ${side}`;
      const av = document.createElement('span'); av.className = 'avatar lg'; av.style.setProperty('--c', (f && f.color) || '#2b2d5c');
      if (f && f.char && typeof SugorokuArt !== 'undefined' && Object.hasOwn(SugorokuArt.CHAR_ART, f.char)) av.innerHTML = SugorokuArt.CHAR_ART[f.char]();
      const name = document.createElement('b'); name.textContent = (f && f.name) || (side === 'left' ? '配信者' : '挑戦者');
      const sub = document.createElement('small'); sub.textContent = label;
      c.append(av, name, sub);
      if (extra) {
        const dice = document.createElement('div'); dice.className = 'dice-row'; dice.innerHTML = extra.diceHtml || ''; c.appendChild(dice);
        const hand = document.createElement('em'); hand.className = 'hand-label'; hand.textContent = extra.handLabel || ''; c.appendChild(hand);
      }
      return c;
    }

    /**
     * 結果シーン: 両者の出目と役を並べ、勝った側に WIN、見出し(誰の勝ち)、理由、支払い。タップで飛ばせる。
     * info = { headline, why, pay, winner: 'parent'|'child'|'draw', parent: {name,char,color,handLabel,diceHtml}, child: {...}|null }
     * info.brief: 複数人対戦の1人ぶん(このあと次の人が振るので短く)。info.rows があれば複数人のまとめ(playResultMulti)。
     * info.childLabel: 右側の人の肩書き(既定は「挑戦者」。リスナーが親のときは「子」)。info.note: 下に出すひとこと。
     */
    async function playResult(info, opts = {}) {
      if (Array.isArray(info.rows)) return playResultMulti(info, opts);
      const brief = !!info.brief;
      reset();
      el.avatar.hidden = true;
      el.bubble.textContent = '';
      root.classList.add('playing', 'intro-on');
      const run = { anims: [], timers: [], wakers: [], stops: [], skipped: false };
      running = run;
      const quick = !!opts.reduced;
      const draw = info.winner === 'draw';
      const scene = document.createElement('div'); scene.className = `result-scene${draw ? ' draw' : ''}`;
      const left = fighterCard(info.parent, 'left', '親', info.parent);
      const right = fighterCard(info.child || { name: '挑戦者', char: 'binbo', color: '#ccc' }, 'right', info.childLabel || '挑戦者', info.child || { diceHtml: '', handLabel: '(振らず)' });
      const mid = document.createElement('div'); mid.className = 'judge'; mid.textContent = draw ? '＝' : info.winner === 'parent' ? '＞' : '＜';
      const head = document.createElement('div'); head.className = 'headline'; head.textContent = info.headline || '';
      const why = document.createElement('div'); why.className = 'why'; why.textContent = info.why || '';
      const pay = document.createElement('div'); pay.className = 'pay'; pay.textContent = info.pay || '';
      scene.append(head, left, mid, right, why, pay);
      if (info.note) { // 例: トーナメントで次へ進む人
        const note = document.createElement('div'); note.className = 'note'; note.textContent = info.note;
        scene.classList.add('has-note');
        scene.appendChild(note);
      }
      el.hud.appendChild(scene);
      const winCard = info.winner === 'parent' ? left : info.winner === 'child' ? right : null;
      const loseCard = info.winner === 'parent' ? right : info.winner === 'child' ? left : null;
      const badge = document.createElement('span'); badge.className = 'win-badge'; badge.textContent = 'WIN';
      const vkey = info.winner === 'parent' ? 'win_parent' : info.winner === 'child' ? 'win_child' : 'draw';
      if (quick) {
        if (winCard) { winCard.classList.add('win'); winCard.appendChild(badge); loseCard.classList.add('lose'); }
        scene.classList.add('show-head', 'show-pay');
        await sleep(60);
      } else {
        sounds.whoosh();
        await sleep(brief ? 400 : 600); if (run !== running) return;
        if (winCard) {
          winCard.classList.add('win'); winCard.appendChild(badge); loseCard.classList.add('lose');
          fxFlash('white', 300); fxShake(true); sounds.boom(); sounds.chime(info.winner === 'parent' ? 'gold' : 'rainbow');
          fxParticles(rnd0, 36, ['#ffd93d', '#ff4d4d', '#3b8cff', '#2ec27e', '#fff'], true);
        } else { sounds.thud(); }
        await sleep(brief ? 350 : 500); if (run !== running) return;
        scene.classList.add('show-head');
        sounds.voice(VOICE_LINES[vkey], vkey);
        await sleep(brief ? 450 : 700); if (run !== running) return;
        scene.classList.add('show-pay');
        await sleep(brief ? 1100 : draw ? 900 : 1800);
      }
      if (run !== running) return;
      el.hud.innerHTML = '';
      root.classList.remove('playing', 'intro-on');
      running = null;
    }

    /**
     * 複数人対戦のまとめ: 左に親の出目と役、右に子を1人1行(出目・役・勝ち/負け/引き分け)で並べ、見出しと合計。タップで飛ばせる。
     * info = { headline, why, pay, kind: 'parent'|'child'|'draw', parent: {name,char,color,handLabel,diceHtml},
     *          rows: [{ name, char, color, handLabel, diceHtml, cls: 'win'|'lose'|'draw', label, detail }] }
     * 名前や文言は textContent で入れる(diceHtml だけは呼び出し側が作った HTML)。
     */
    async function playResultMulti(info, opts = {}) {
      reset();
      el.avatar.hidden = true;
      el.bubble.textContent = '';
      root.classList.add('playing', 'intro-on');
      const run = { anims: [], timers: [], wakers: [], stops: [], skipped: false };
      running = run;
      const quick = !!opts.reduced;
      const scene = document.createElement('div'); scene.className = 'result-scene multi';
      const head = document.createElement('div'); head.className = 'headline'; head.textContent = info.headline || '';
      const left = fighterCard(info.parent, 'left', '親', info.parent);
      const list = document.createElement('div'); list.className = 'kid-results';
      const rowEls = (info.rows || []).map((k) => {
        const row = document.createElement('div'); row.className = `kid-result ${k.cls === 'win' || k.cls === 'lose' ? k.cls : 'draw'}`;
        const av = document.createElement('span'); av.className = 'avatar'; av.style.setProperty('--c', k.color || '#2b2d5c');
        if (k.char && typeof SugorokuArt !== 'undefined' && Object.hasOwn(SugorokuArt.CHAR_ART, k.char)) av.innerHTML = SugorokuArt.CHAR_ART[k.char]();
        const name = document.createElement('b'); name.className = 'kr-name'; name.textContent = k.name || '挑戦者';
        const dice = document.createElement('span'); dice.className = 'kr-dice'; dice.innerHTML = k.diceHtml || '';
        const hand = document.createElement('em'); hand.className = 'kr-hand'; hand.textContent = k.handLabel || '';
        const out = document.createElement('span'); out.className = 'kr-out';
        const label = document.createElement('b'); label.textContent = k.label || '';
        const detail = document.createElement('small'); detail.textContent = k.detail || '';
        out.append(label, detail);
        row.append(av, name, dice, hand, out);
        list.appendChild(row);
        return row;
      });
      const why = document.createElement('div'); why.className = 'why'; why.textContent = info.why || '';
      const pay = document.createElement('div'); pay.className = 'pay'; pay.textContent = info.pay || '';
      scene.append(head, left, list, why, pay);
      el.hud.appendChild(scene);
      const vkey = info.kind === 'parent' ? 'win_parent' : info.kind === 'child' ? 'win_child' : 'draw';
      if (quick) {
        for (const r of rowEls) r.classList.add('show');
        scene.classList.add('show-head', 'show-pay');
        await sleep(60);
      } else {
        sounds.whoosh();
        await sleep(450); if (run !== running) return;
        for (const r of rowEls) { // 1人ずつ結果を出す
          r.classList.add('show');
          if (r.classList.contains('win')) sounds.chime(); else sounds.thud();
          await sleep(380); if (run !== running) return;
        }
        scene.classList.add('show-head');
        fxFlash('white', 300); fxShake(true); sounds.boom();
        if (info.kind !== 'draw') { sounds.chime(info.kind === 'parent' ? 'gold' : 'rainbow'); fxParticles(rnd0, 36, ['#ffd93d', '#ff4d4d', '#3b8cff', '#2ec27e', '#fff'], true); }
        sounds.voice(VOICE_LINES[vkey], vkey);
        await sleep(800); if (run !== running) return;
        scene.classList.add('show-pay');
        await sleep(2400);
      }
      if (run !== running) return;
      el.hud.innerHTML = '';
      root.classList.remove('playing', 'intro-on');
      running = null;
    }

    /**
     * 対決スタートの登場シーン: 両者が左右から滑り込み、VS が叩き込まれ、「対決スタート!」。タップで飛ばせる。
     * child に並び(2人以上)を渡すと、右側に全員の小さいカードを並べる。
     */
    async function playIntro(parent, child, opts = {}) {
      reset();
      el.avatar.hidden = true;
      el.bubble.textContent = '';
      root.classList.add('playing', 'intro-on');
      const run = { anims: [], timers: [], wakers: [], stops: [], skipped: false };
      running = run;
      const quick = !!opts.reduced;
      const card = (f, side, label) => fighterCard(f, side, label);
      const intro = document.createElement('div'); intro.className = 'intro';
      const vs = document.createElement('div'); vs.className = 'vs-burst'; vs.innerHTML = '<span class="vs">VS</span>';
      const start = document.createElement('div'); start.className = 'start-text'; start.textContent = opts.startText || '対決スタート!';
      const kids = Array.isArray(child) ? child : [child];
      let right;
      if (kids.length > 1) {
        intro.classList.add('multi');
        right = document.createElement('div'); right.className = `fighter-group right n${Math.min(kids.length, 4)}`;
        kids.forEach((k, i) => { const c = card(k, 'mini', `${i + 1}番`); c.style.animationDelay = `${i * 0.08}s`; right.appendChild(c); });
      } else right = card(kids[0], 'right', opts.childLabel || '挑戦者');
      intro.append(card(parent, 'left', '親'), vs, right, start);
      el.hud.appendChild(intro);
      if (quick) { await sleep(60); }
      else {
        sounds.whoosh(); keepStop(run, sounds.rattle(300, 0.7));
        await sleep(520); if (run !== running) return;
        intro.classList.add('slam'); fxFlash('white', 400); fxShake(true); sounds.boom(); sounds.hit();
        await sleep(650); if (run !== running) return;
        intro.classList.add('go'); sounds.chime('rainbow'); fxParticles(rnd0, 30, ['#ffd93d', '#ff4d4d', '#3b8cff', '#2ec27e', '#fff'], true);
        await sleep(1200);
      }
      if (run !== running) return;
      el.hud.innerHTML = '';
      root.classList.remove('playing', 'intro-on');
      running = null;
    }
    /**
     * トーナメント優勝の場面: トロフィーと優勝者のカード、「優勝!」。タップで飛ばせる。
     * info = { champion: { name, char, color }, sub }
     */
    async function playChampion(info, opts = {}) {
      reset();
      el.avatar.hidden = true;
      el.bubble.textContent = '';
      root.classList.add('playing', 'intro-on');
      const run = { anims: [], timers: [], wakers: [], stops: [], skipped: false };
      running = run;
      const quick = !!opts.reduced;
      const scene = document.createElement('div'); scene.className = 'champ-scene';
      const cup = document.createElement('div'); cup.className = 'cup'; cup.textContent = '🏆';
      const c = fighterCard(info.champion, 'center', (info && info.sub) || 'トーナメント');
      const text = document.createElement('div'); text.className = 'champ-text'; text.textContent = '優勝!';
      scene.append(cup, c, text);
      el.hud.appendChild(scene);
      if (quick) { scene.classList.add('show'); await sleep(60); }
      else {
        sounds.whoosh();
        await sleep(450); if (run !== running) return;
        scene.classList.add('show');
        fxFlash('gold', 700); fxShake(true); sounds.boom(); sounds.chime('gold');
        fxParticles(rnd0, 60, ['#ffd93d', '#fff6c2', '#ff9f1c', '#fff'], true);
        await sleep(900); if (run !== running) return;
        sounds.chime('rainbow');
        fxParticles(rnd0, 40, ['#ffd93d', '#ff4d4d', '#3b8cff', '#2ec27e', '#fff'], true);
        await sleep(2600);
      }
      if (run !== running) return;
      el.hud.innerHTML = '';
      root.classList.remove('playing', 'intro-on');
      running = null;
    }
    const rnd0 = mulberry32(12345); // 登場シーンの粒子用(毎回同じでよい)

    root.addEventListener('click', skip);
    return { play, skip, reset, showWaiting, playIntro, playResult, playChampion, el };
  }

  /** 数字を from から to まで動かして見せる(点数のカウントアップ)。 */
  function countUp(el, from, to, ms = 600) {
    const start = performance.now();
    const f = Number(from) || 0;
    const t = Number(to) || 0;
    if (ms <= 0 || f === t) { el.textContent = String(t); return; }
    const step = (now) => {
      const k = Math.min(1, (now - start) / ms);
      const e = 1 - Math.pow(1 - k, 3);
      el.textContent = String(Math.round(f + (t - f) * e));
      if (k < 1) requestAnimationFrame(step);
      else el.textContent = String(t);
    };
    el.textContent = String(f);
    requestAnimationFrame(step);
  }

  return { createSounds, createDiceStage, countUp, mulberry32, pickVoice, voiceKeyFor, VOICE_LINES, reachPlan, REACH_WEIGHTS, REACH_HOLD_MS, holdMs, freezeAnims, thawAnims, FINAL_ROT, PIPS };
})();
if (typeof module !== 'undefined') module.exports = ChinchiroAnim;
