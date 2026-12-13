// ===== チンチロの純粋ロジック(役の判定・勝敗・支払い・部屋の状態遷移) =====
// ブラウザでは globalThis.ChinchiroLogic、Node では require で読める。DOM・通信に依存しない。
const ChinchiroLogic = (() => {
  'use strict';

  const DRINK_UNITS = { sip: { label: '1口' }, half: { label: '半分' }, glass: { label: '1杯' } };
  const POINT_UNITS = [10, 20, 50];
  const START_POINTS = [50, 100, 300, 1000];
  const DEFAULT_START_POINTS = 100;
  const LOG_MAX = 30; // 対戦の記録(state.log)に残す件数
  const SHONBEN_RATE = 0.03;
  const MAX_TABLE = 4;     // 一度に対決できる子(リスナー)の人数の上限
  const DEFAULT_TABLE = 4; // 設定が無い部屋(前からある部屋)もこの人数まで同時に対決できる

  const HOST = 'host';      // 配信者を表す参加者の id(リスナーは自分の uid)
  const MAX_TOUR = 16;      // トーナメントに出られる人数の上限
  const VS_MODES = ['host', 'guest', 'tour']; // 対戦の形: 配信者 対 リスナー / リスナー同士 / トーナメント

  /** 部屋設定の「対戦の形」。知らない値・設定の無い部屋は 'host'(配信者 対 リスナー)。 */
  function vsMode(settings) {
    const v = settings && settings.vs;
    return VS_MODES.includes(v) ? v : 'host';
  }

  /**
   * 部屋設定の「一度に対決する人数」= 親の相手(子)の人数。1〜MAX_TABLE の整数だけ採用。
   * 配信者 対 リスナーは settings.table(無ければ DEFAULT_TABLE)、リスナー同士は settings.gtable(無ければ 1 = 1対1)。
   */
  function tableSize(settings) {
    const guest = vsMode(settings) === 'guest';
    const v = settings && (guest ? settings.gtable : settings.table);
    return Number.isInteger(v) && v >= 1 && v <= MAX_TABLE ? v : guest ? 1 : DEFAULT_TABLE;
  }

  /** 部屋設定の持ち点。1〜99999 の整数だけ採用し、それ以外(古い部屋など)は 100。 */
  function startPoints(settings) {
    const v = settings && settings.startPoints;
    return Number.isInteger(v) && v >= 1 && v <= 99999 ? v : DEFAULT_START_POINTS;
  }

  // 目なし: 3投で役が出なかったとき。負け確定ではなく「いちばん弱い役」(相手が役を作れば負け、相手も目なしなら引き分け)
  const NONE = Object.freeze({ type: 'none', value: 0, mult: 1, label: '目なし', lose: false, rank: 0 });
  // 負け役(出た瞬間に手番終了)
  const SHONBEN = Object.freeze({ type: 'shonben', value: 0, mult: 1, label: 'ションベン', lose: true, rank: -1 });
  const HIFUMI = Object.freeze({ type: 'hifumi', value: 0, mult: 1, label: 'ヒフミ', lose: true, rank: -2 });

  function checkDice(dice) {
    if (!Array.isArray(dice) || dice.length !== 3) throw new Error('サイコロは3つ');
    for (const d of dice) if (!Number.isInteger(d) || d < 1 || d > 6) throw new Error('出目が不正: ' + d);
  }

  /** 3つの出目から役を返す。役なしは null。 */
  function evaluate(dice) {
    checkDice(dice);
    const s = dice.slice().sort((a, b) => a - b);
    if (s[0] === s[1] && s[1] === s[2]) {
      if (s[0] === 1) return { type: 'pinzoro', value: 1, mult: 5, label: 'ピンゾロ', lose: false, rank: 1000 };
      return { type: 'zoro', value: s[0], mult: 3, label: `${s[0]}ゾロ`, lose: false, rank: 900 + s[0] };
    }
    if (s[0] === 4 && s[1] === 5 && s[2] === 6) return { type: 'shigoro', value: 0, mult: 2, label: 'シゴロ', lose: false, rank: 800 };
    if (s[0] === 1 && s[1] === 2 && s[2] === 3) return { ...HIFUMI };
    if (s[0] === s[1]) return me(s[2]);
    if (s[1] === s[2]) return me(s[0]);
    return null;
  }

  function me(x) { return { type: 'me', value: x, mult: 1, label: `${x}の目`, lose: false, rank: 100 + x }; }

  /** 負けた側が余計に払う倍率(ヒフミだけ2)。 */
  function penaltyMult(hand) { return hand && hand.type === 'hifumi' ? 2 : 1; }

  /** 親の役と子の役(子が振っていなければ null)から勝敗と支払い倍率を返す。 */
  function judge(parentHand, childHand) {
    if (parentHand.lose) return { winner: 'child', mult: penaltyMult(parentHand) };
    if (!childHand) throw new Error('子の役がありません');
    if (childHand.lose) return { winner: 'parent', mult: Math.max(parentHand.mult, penaltyMult(childHand)) };
    if (parentHand.rank === childHand.rank) return { winner: 'draw', mult: 0 };
    return parentHand.rank > childHand.rank
      ? { winner: 'parent', mult: Math.max(parentHand.mult, penaltyMult(childHand)) }
      : { winner: 'child', mult: Math.max(childHand.mult, penaltyMult(parentHand)) };
  }

  /** 結果と部屋設定から、親と子それぞれの増減を返す。 */
  function resultDeltas(result, settings) {
    const zero = () => ({ points: 0, drinks: 0, wins: 0, losses: 0 });
    const parent = zero();
    const child = zero();
    if (result.winner === 'draw') return { parent, child };
    const usePoints = settings.mode === 'points' || settings.mode === 'both';
    const useDrink = settings.mode === 'drink' || settings.mode === 'both';
    const pts = usePoints ? settings.unit * result.mult : 0;
    const drinks = useDrink ? result.mult : 0;
    const [win, lose] = result.winner === 'parent' ? [parent, child] : [child, parent];
    win.points = pts; win.wins = 1;
    lose.points = pts === 0 ? 0 : -pts; lose.losses = 1; lose.drinks = drinks; // 0 のとき -0 にしない
    return { parent, child };
  }

  /** 出目を決める。rng() は [0,1)。最初の rng でションベン判定、続く3つで出目、最後に演出用の seed。 */
  function rollDice(rng = Math.random) {
    const shonben = rng() < SHONBEN_RATE;
    const dice = [0, 0, 0].map(() => 1 + Math.floor(rng() * 6));
    const seed = Math.floor(rng() * 2 ** 31);
    return { dice, seed, shonben };
  }

  // ---------- 部屋の状態遷移(親機だけが実行し、結果を同期先に書く) ----------
  const MAX_THROWS = 3; // 3投で役が出なければ目なし(いちばん弱い役)
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const emptySide = () => ({ throws: [], hand: null, done: false });

  function createState(start = DEFAULT_START_POINTS) {
    return { seq: 0, phase: 'lobby', match: null, result: null, host: { points: start, wins: 0, losses: 0, drinks: 0 }, lastThrow: null, log: [] };
  }

  /** 同期先(Firebase)は空配列や null を保存しないので、読み戻した状態の欠けを補う。 */
  function normalizeState(state) {
    const st = state && typeof state === 'object' ? clone(state) : {};
    const base = createState();
    st.seq = Number.isInteger(st.seq) ? st.seq : base.seq;
    st.phase = st.phase || base.phase;
    st.match = st.match && typeof st.match === 'object' ? st.match : null;
    st.result = st.result && typeof st.result === 'object' ? st.result : null;
    st.host = { ...base.host, ...(st.host || {}) };
    st.lastThrow = st.lastThrow && typeof st.lastThrow === 'object' ? st.lastThrow : null;
    st.log = Array.isArray(st.log) ? st.log.slice(0, LOG_MAX) : [];
    if (st.match) {
      const m = st.match;
      m.round = Number.isInteger(m.round) ? m.round : 1;
      // 子の並び。前の版の形(childUid / child の1人だけ)も読める
      let uids = Array.isArray(m.uids) ? m.uids : m.uids && typeof m.uids === 'object' ? Object.values(m.uids) : null;
      if (!uids) uids = typeof m.childUid === 'string' ? [m.childUid] : [];
      const puid = typeof m.puid === 'string' && m.puid && m.puid !== HOST ? m.puid : HOST; // 親(省略時は配信者)
      uids = [...new Set(uids.filter((u) => typeof u === 'string' && u && u !== puid))].slice(0, MAX_TABLE);
      const kidsIn = m.kids && typeof m.kids === 'object' ? m.kids : {};
      const kids = {};
      for (const u of uids) kids[u] = fixSide(Object.hasOwn(kidsIn, u) ? kidsIn[u] : u === m.childUid ? m.child : null);
      if (!uids.length) { // 相手のいない対戦は進められない(壊れた状態)。ロビーに戻して、次の対戦を始められるようにする
        st.match = null;
        st.result = null;
        if (st.phase === 'parent' || st.phase === 'child' || st.phase === 'result') st.phase = 'lobby';
      } else st.match = {
        uids, turn: Number.isInteger(m.turn) && m.turn >= 0 && m.turn < uids.length ? m.turn : 0, round: m.round,
        parent: fixSide(m.parent), kids,
        ...(puid !== HOST ? { puid } : {}),
        ...(m.tour && Number.isInteger(m.tour.r) && Number.isInteger(m.tour.i) ? { tour: { r: m.tour.r, i: m.tour.i } } : {}),
        ...(m.lastDraw && typeof m.lastDraw === 'object' ? { lastDraw: m.lastDraw } : {}),
      };
    }
    if (st.result && st.result.rows && !Array.isArray(st.result.rows)) st.result.rows = Object.values(st.result.rows);
    const tour = fixTour(st.tour);
    if (tour) st.tour = tour; else delete st.tour;
    if (!st.vs || typeof st.vs !== 'object') delete st.vs;
    return st;
  }

  /** 対戦の親(先に振る人)の id。省略されていれば配信者。 */
  function parentOf(match) { return match && typeof match.puid === 'string' && match.puid ? match.puid : HOST; }

  function fixSide(side) {
    const x = side && typeof side === 'object' ? side : {};
    return { throws: Array.isArray(x.throws) ? x.throws : [], hand: x.hand || null, done: !!x.done };
  }

  function bump(state) { const s = normalizeState(state); s.seq += 1; return s; }

  /**
   * 対戦を始める。who は子の id(1人)か、その並び(振る順。最大 MAX_TABLE 人)。
   * opts.parent: 親(先に振る人)の id。省略時は配信者。リスナーを親にすると、配信者は who に 'host' として入れれば子になる。
   */
  function startMatch(state, who, opts = {}) {
    const cur = normalizeState(state);
    if (cur.tour && !cur.tour.champ) throw new Error('トーナメント中は、トーナメントの試合だけ始められます');
    return beginMatch(state, who, opts.parent, null);
  }

  function beginMatch(state, who, parent, tour) {
    const cur = normalizeState(state);
    if (cur.phase === 'parent' || cur.phase === 'child') throw new Error('対戦中は始められません');
    const puid = typeof parent === 'string' && parent && parent !== HOST ? parent : HOST;
    const uids = [...new Set((Array.isArray(who) ? who : [who]).filter((u) => typeof u === 'string' && u && u !== puid))].slice(0, MAX_TABLE);
    if (!uids.length) throw new Error('対戦する相手がいません');
    const s = bump(state);
    s.phase = 'parent';
    s.result = null;
    s.match = { uids, turn: 0, round: 1, parent: emptySide(), kids: Object.fromEntries(uids.map((u) => [u, emptySide()])) };
    if (puid !== HOST) s.match.puid = puid;
    if (tour) s.match.tour = tour;
    return s;
  }

  /** いま振る番の子の id(子の番でなければ null)。 */
  function currentChild(raw) {
    const state = normalizeState(raw);
    const m = state.match;
    return m && state.phase === 'child' && m.uids.length ? m.uids[m.turn] : null;
  }

  /** いま振る番の人。{ by: 'parent'|'child', uid: 参加者の id }。誰の番でもなければ null。 */
  function turnOf(raw) {
    const state = normalizeState(raw);
    const m = state.match;
    if (!m) return null;
    if (state.phase === 'parent' && !m.parent.done) return { by: 'parent', uid: parentOf(m) };
    if (state.phase === 'child' && m.uids.length && !m.kids[m.uids[m.turn]].done) return { by: 'child', uid: m.uids[m.turn] };
    return null;
  }

  /** by が今振れるか。uid を渡すと「その人の番か」まで確かめる。 */
  function canThrow(raw, by, uid) {
    const t = turnOf(raw);
    return !!t && t.by === by && (uid === undefined || uid === t.uid);
  }

  /**
   * 親と子1人の勝負がもう決まっていれば { winner, mult }、まだなら null。
   * 決まるのは、親が負け役を出したとき(子は振らずに勝ち)か、親も子も役が決まったとき。
   */
  function verdictFor(match, uid) {
    if (!match || !match.parent || !match.parent.hand) return null;
    if (match.parent.hand.lose) return judge(match.parent.hand, null);
    const kid = match.kids && Object.hasOwn(match.kids, uid) ? match.kids[uid] : null;
    return kid && kid.hand ? judge(match.parent.hand, kid.hand) : null;
  }

  /** 親と子1人の勝負の結果 1 件(まだ決まっていなければ null)。 */
  function rowFor(match, uid, settings) {
    const verdict = verdictFor(match, uid);
    if (!verdict) return null;
    const kid = match.kids[uid];
    const row = { winner: verdict.winner, mult: verdict.mult, parentHand: match.parent.hand, childHand: (kid && kid.hand) || null, deltas: resultDeltas(verdict, settings), childUid: uid };
    if (parentOf(match) !== HOST) row.parentUid = parentOf(match); // 親が配信者のときは省く(今までの形のまま)
    return row;
  }

  /** 結果を「子ごとの1件」の並びで返す(1対1の結果は1件だけの並びになる)。 */
  function resultRows(result) {
    if (!result || typeof result !== 'object') return [];
    if (Array.isArray(result.rows)) return result.rows;
    return result.winner ? [result] : [];
  }

  /**
   * 1投を反映する。
   * 返り値: state(新しい状態)、result(対戦がすべて終わったときだけ。state.result と同じ)、
   *         settled(この投げで勝負が決まった子の結果。親機はこれを各自の点数に反映する)。
   * 子が1人のとき: 同じ役は引き分けで両方もう一度。2人以上のとき: 引き分けは点が動かず、そのまま次の人へ。
   */
  function applyThrow(state, by, roll, settings, now = Date.now(), meta = {}) {
    if (!canThrow(state, by)) throw new Error(`${by} は今振れません`);
    const s = bump(state);
    const m = s.match;
    const uid = by === 'child' ? m.uids[m.turn] : parentOf(m) !== HOST ? parentOf(m) : null; // 振った人(配信者が親のときは省く)
    const side = by === 'parent' ? m.parent : m.kids[uid];
    let hand = roll.shonben ? { ...SHONBEN } : evaluate(roll.dice);
    if (!hand && side.throws.length + 1 >= MAX_THROWS) hand = { ...NONE };
    const thr = { dice: roll.dice.slice(), seed: roll.seed, shonben: !!roll.shonben, hand, at: now };
    side.throws.push(thr);
    s.lastThrow = uid ? { by, seq: s.seq, throw: thr, uid } : { by, seq: s.seq, throw: thr };
    let result = null;
    let settled = [];
    if (hand) {
      side.hand = hand;
      side.done = true;
      if (by === 'parent') {
        if (hand.lose) { // 親の負け役: 子は全員、振らずに勝ち
          settled = m.uids.map((u) => settle(s, u, settings, meta, now));
          result = finish(s, settings);
        } else {
          s.phase = 'child';
          m.turn = 0;
        }
      } else if (m.uids.length === 1 && judge(m.parent.hand, hand).winner === 'draw') {
        m.lastDraw = { parent: m.parent.hand, child: hand }; // 引き分けの結果シーン用
        m.round += 1;
        m.parent = emptySide();
        m.kids[m.uids[0]] = emptySide();
        s.phase = 'parent';
      } else {
        settled = [settle(s, uid, settings, meta, now)];
        if (m.turn + 1 < m.uids.length) m.turn += 1;
        else result = finish(s, settings);
      }
    }
    return { state: s, result, settled };
  }

  /**
   * 子1人との勝負を確定する: 配信者が親か子なら配信者の成績に足し、相手ごとの戦歴と対戦の記録に1件入れる。
   * (リスナーの点数は親機が players に書く。返り値の row の deltas.parent が親ぶん、deltas.child が子ぶん)
   */
  function settle(s, uid, settings, meta = {}, now = Date.now()) {
    const row = rowFor(s.match, uid, settings);
    const pu = parentOf(s.match);
    const add = (d) => { s.host.points += d.points; s.host.wins += d.wins; s.host.losses += d.losses; s.host.drinks += d.drinks; };
    if (pu === HOST) add(row.deltas.parent);
    if (uid === HOST) add(row.deltas.child);
    if (row.winner !== 'draw') {
      if (!s.vs) s.vs = seedVs(meta && meta.legacyVs);
      addVs(s.vs, pu, uid, row.winner === 'parent');
    }
    s.log = [logEntry(s, row, meta, now), ...(s.log || [])].slice(0, LOG_MAX);
    return row;
  }

  // ---------- 相手ごとの戦歴(誰が誰に何勝何敗か) ----------
  // state.vs[a][b] = { w, l }: a の b に対する勝ち負け(a < b の向きだけ持つ)。
  const count = (v) => (Number.isInteger(v) && v > 0 ? v : 0);
  function addVs(vs, a, b, aWon) {
    const [x, y, xWon] = a < b ? [a, b, aWon] : [b, a, !aWon];
    if (!vs[x] || typeof vs[x] !== 'object') vs[x] = {};
    const rec = vs[x][y] && typeof vs[x][y] === 'object' ? vs[x][y] : {};
    vs[x][y] = { w: count(rec.w) + (xWon ? 1 : 0), l: count(rec.l) + (xWon ? 0 : 1) };
  }
  /** 前の版の部屋の戦歴(配信者から見た { uid: { w, l } })を、新しい形の最初の中身にする。 */
  function seedVs(legacy) {
    const vs = {};
    if (!legacy || typeof legacy !== 'object') return vs;
    for (const [uid, r] of Object.entries(legacy)) {
      if (!uid || uid === HOST || !r || typeof r !== 'object' || count(r.w) + count(r.l) === 0) continue;
      const [x, y, w, l] = HOST < uid ? [HOST, uid, count(r.w), count(r.l)] : [uid, HOST, count(r.l), count(r.w)];
      if (!vs[x]) vs[x] = {};
      vs[x][y] = { w, l };
    }
    return vs;
  }
  /** a の b に対する勝ち負け { w, l }(まだ無ければ 0勝0敗)。vs は state.vs。 */
  function versus(vs, a, b) {
    const [x, y, flip] = a < b ? [a, b, false] : [b, a, true];
    const rec = vs && typeof vs === 'object' && vs[x] && typeof vs[x] === 'object' && vs[x][y] && typeof vs[x][y] === 'object' ? vs[x][y] : {};
    return flip ? { w: count(rec.l), l: count(rec.w) } : { w: count(rec.w), l: count(rec.l) };
  }
  /** 戦歴を1件ずつの並びにする: [{ a, b, w, l }](a の b に対する勝ち負け。0勝0敗は入れない)。 */
  function versusPairs(vs) {
    const out = [];
    if (!vs || typeof vs !== 'object') return out;
    for (const [a, row] of Object.entries(vs)) {
      if (!row || typeof row !== 'object') continue;
      for (const [b, rec] of Object.entries(row)) {
        if (!rec || typeof rec !== 'object') continue;
        const w = count(rec.w); const l = count(rec.l);
        if (w + l > 0) out.push({ a, b, w, l });
      }
    }
    return out;
  }

  /** 全員の勝負が決まった: 結果を state.result に入れて結果の場面へ。トーナメントの試合なら勝った人を表に書く。 */
  function finish(s, settings) {
    const m = s.match;
    const rows = m.uids.map((u) => rowFor(m, u, settings));
    let result;
    if (rows.length === 1) result = rows[0];
    else {
      const parent = { points: 0, drinks: 0, wins: 0, losses: 0 };
      for (const r of rows) for (const k of Object.keys(parent)) parent[k] += r.deltas.parent[k];
      result = { multi: true, parentHand: m.parent.hand, rows, deltas: { parent } };
      if (parentOf(m) !== HOST) result.parentUid = parentOf(m);
    }
    if (m.tour && s.tour && rows.length === 1) {
      const winner = rows[0].winner === 'parent' ? parentOf(m) : rows[0].winner === 'child' ? m.uids[0] : '';
      if (winner) tourReport(s.tour, m.tour.r, m.tour.i, winner);
    }
    s.result = result;
    s.phase = 'result';
    return result;
  }

  /** 対戦の記録 1 件(小さく保つ: 役は type/value/label だけ、出目は各側の最後の投げ)。親がリスナーのときだけ pu(親の id)と pn(親の名前)が付く。 */
  function logEntry(s, row, meta, now) {
    const small = (h) => (h ? { type: h.type, value: h.value, label: h.label } : null);
    const last = (side) => (side && side.throws.length ? { dice: side.throws[side.throws.length - 1].dice.slice(), hand: small(side.hand) } : null);
    const loser = row.winner === 'parent' ? row.deltas.child : row.deltas.parent;
    const names = meta && meta.names && typeof meta.names === 'object' ? meta.names : null;
    const nameOf = (id, fallback) => (names && typeof names[id] === 'string' ? names[id] : fallback);
    const pu = parentOf(s.match);
    const e = {
      n: (s.log && s.log[0] ? s.log[0].n : 0) + 1,
      at: now,
      uid: row.childUid,
      name: nameOf(row.childUid, meta && typeof meta.childName === 'string' ? meta.childName : ''),
      round: s.match.round,
      p: last(s.match.parent),
      c: last(s.match.kids[row.childUid]),
      w: row.winner,
      m: row.mult,
      pt: row.deltas.parent.points,
      dr: loser.drinks,
    };
    if (pu !== HOST) { e.pu = pu; e.pn = nameOf(pu, ''); }
    return e;
  }

  // ---------- トーナメント(勝ち抜き戦。1試合は1対1) ----------
  // state.tour = { ids: [出る人の id(表の並び順)], rounds: [[{ a, b, w, bye? }]], champ }
  // a・b は対戦する2人、w は勝った人。まだ決まっていないところは ''(同期先は null を保存しないので空文字にする)。
  const str = (v) => (typeof v === 'string' ? v : '');
  const list = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : []);

  /** 同期先から読み戻した表の欠けを補う。表として読めなければ null。 */
  function fixTour(t) {
    if (!t || typeof t !== 'object') return null;
    const rounds = list(t.rounds).map((r) => list(r).map((c) => {
      const x = c && typeof c === 'object' ? c : {};
      return x.bye ? { a: str(x.a), b: str(x.b), w: str(x.w), bye: true } : { a: str(x.a), b: str(x.b), w: str(x.w) };
    }));
    if (!rounds.length || !rounds[0].length) return null;
    // 回戦ごとに試合数が半分になり、最後が決勝の1試合になっていなければ、表として使えない
    for (let r = 0; r < rounds.length; r++) if (rounds[r].length !== rounds[0].length / 2 ** r) return null;
    if (rounds[rounds.length - 1].length !== 1) return null;
    return { ids: list(t.ids).filter((x) => typeof x === 'string' && x), rounds, champ: str(t.champ) };
  }

  /**
   * 出る人の並びからトーナメント表を作る(2〜MAX_TOUR 人)。rng を渡すと並びを混ぜる。
   * 人数が 2・4・8・16 でないときは、足りないぶんだけ1回戦が「不戦勝」になる(不戦勝同士は当たらない)。
   */
  function createTour(who, rng = null) {
    let ids = [...new Set((Array.isArray(who) ? who : []).filter((u) => typeof u === 'string' && u))].slice(0, MAX_TOUR);
    if (ids.length < 2) throw new Error('トーナメントは2人から');
    if (typeof rng === 'function') { // 並びを混ぜる(Fisher–Yates)
      ids = ids.slice();
      for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
    }
    let size = 2;
    while (size < ids.length) size *= 2;
    const half = size / 2;
    const rounds = [];
    rounds.push(Array.from({ length: half }, (_, i) => {
      const b = i < ids.length - half ? ids[half + i] : '';
      return b ? { a: ids[i], b, w: '' } : { a: ids[i], b: '', w: '', bye: true };
    }));
    for (let n = half / 2; n >= 1; n /= 2) rounds.push(Array.from({ length: n }, () => ({ a: '', b: '', w: '' })));
    const tour = { ids, rounds, champ: '' };
    rounds[0].forEach((c, i) => { if (c.bye) tourReport(tour, 0, i, c.a); });
    return tour;
  }

  /** r 回戦の i 試合目の勝者を書き、次の回戦の席(決勝なら優勝)に進める。 */
  function tourReport(tour, r, i, winner) {
    const cell = tour.rounds[r] && tour.rounds[r][i];
    if (!cell) return;
    cell.w = winner;
    if (r + 1 < tour.rounds.length) {
      const next = tour.rounds[r + 1][i >> 1];
      if (!next) return;
      if (i % 2 === 0) next.a = winner; else next.b = winner;
    } else tour.champ = winner;
  }

  /** 次に行う試合 { r, i }(早い回戦から順に、2人そろっていてまだ勝者のいない試合)。もう無ければ null。 */
  function tourNext(tour) {
    if (!tour || !Array.isArray(tour.rounds)) return null;
    for (let r = 0; r < tour.rounds.length; r++) {
      for (let i = 0; i < tour.rounds[r].length; i++) {
        const c = tour.rounds[r][i];
        if (c.a && c.b && !c.w) return { r, i };
      }
    }
    return null;
  }

  /** 回戦の名前(決勝・準決勝・N回戦)。 */
  function tourRoundName(tour, r) {
    const total = tour && Array.isArray(tour.rounds) ? tour.rounds.length : 0;
    if (r === total - 1) return '決勝';
    if (r === total - 2) return '準決勝';
    return `${r + 1}回戦`;
  }

  /** その人がトーナメントでどうなっているか: 'champ'(優勝)/ 'out'(敗退)/ 'in'(勝ち残り)/ null(出ていない)。 */
  function tourStatus(tour, id) {
    if (!tour || !Array.isArray(tour.ids) || !tour.ids.includes(id)) return null;
    if (tour.champ === id) return 'champ';
    for (const round of tour.rounds) for (const c of round) if (c.w && (c.a === id || c.b === id) && c.w !== id) return 'out';
    return 'in';
  }

  /** トーナメントを始める(表を作ってロビーへ)。対戦中は不可。 */
  function startTour(state, who, rng = null) {
    const cur = normalizeState(state);
    if (cur.phase === 'parent' || cur.phase === 'child') throw new Error('対戦中は始められません');
    if (cur.tour && !cur.tour.champ) throw new Error('トーナメントはもう始まっています');
    const tour = createTour(who, rng);
    const s = bump(cur);
    s.tour = tour;
    s.phase = 'lobby';
    s.match = null;
    s.result = null;
    return s;
  }

  /** トーナメントの次の試合を始める。first: 先に振る人(親)の id。2人のどちらでもなければ、表の上の人が先。 */
  function startTourMatch(state, first) {
    const cur = normalizeState(state);
    const next = cur.tour && !cur.tour.champ ? tourNext(cur.tour) : null;
    if (!next) throw new Error('次の試合がありません');
    const cell = cur.tour.rounds[next.r][next.i];
    const parent = first === cell.b ? cell.b : cell.a;
    const child = parent === cell.a ? cell.b : cell.a;
    return beginMatch(state, [child], parent, { r: next.r, i: next.i });
  }

  /** トーナメントを終える(表を消してロビーへ)。途中でやめるときも同じ。対戦中は不可。 */
  function endTour(state) {
    const cur = normalizeState(state);
    if (cur.phase === 'parent' || cur.phase === 'child') throw new Error('対戦中は終われません');
    const s = bump(cur);
    delete s.tour;
    s.phase = 'lobby';
    s.match = null;
    s.result = null;
    return s;
  }

  /** 点数リセット: 親の点数を持ち点に戻し、勝敗・飲みを 0 に。ロビーに戻す(記録は残す)。対戦中は不可。 */
  function resetScores(state, start = DEFAULT_START_POINTS) {
    const cur = normalizeState(state);
    if (cur.phase === 'parent' || cur.phase === 'child') throw new Error('対戦中はリセットできません');
    const s = bump(cur);
    s.host = { points: start, wins: 0, losses: 0, drinks: 0 };
    delete s.vs; // 相手ごとの戦歴も 0 から
    s.phase = 'lobby';
    s.match = null;
    s.result = null;
    return s;
  }

  function nextMatch(state) {
    const s = bump(state);
    s.phase = 'lobby';
    s.match = null;
    s.result = null;
    return s;
  }

  return {
    DRINK_UNITS, POINT_UNITS, START_POINTS, DEFAULT_START_POINTS, LOG_MAX, SHONBEN_RATE, MAX_THROWS, MAX_TABLE, DEFAULT_TABLE, NONE, SHONBEN, HIFUMI,
    HOST, MAX_TOUR, VS_MODES,
    evaluate, penaltyMult, judge, resultDeltas, rollDice, startPoints, tableSize, vsMode,
    createState, normalizeState, startMatch, canThrow, currentChild, turnOf, parentOf, verdictFor, rowFor, resultRows, applyThrow, nextMatch, resetScores,
    versus, versusPairs,
    createTour, tourNext, tourRoundName, tourStatus, startTour, startTourMatch, endTour,
  };
})();
if (typeof module !== 'undefined') module.exports = ChinchiroLogic;
