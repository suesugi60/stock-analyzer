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

  /** 部屋設定の「一度に対決する人数」。1〜MAX_TABLE の整数だけ採用し、それ以外は DEFAULT_TABLE。 */
  function tableSize(settings) {
    const v = settings && settings.table;
    return Number.isInteger(v) && v >= 1 && v <= MAX_TABLE ? v : DEFAULT_TABLE;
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
      uids = [...new Set(uids.filter((u) => typeof u === 'string' && u))].slice(0, MAX_TABLE);
      const kidsIn = m.kids && typeof m.kids === 'object' ? m.kids : {};
      const kids = {};
      for (const u of uids) kids[u] = fixSide(Object.hasOwn(kidsIn, u) ? kidsIn[u] : u === m.childUid ? m.child : null);
      st.match = {
        uids, turn: Number.isInteger(m.turn) && m.turn >= 0 && m.turn < uids.length ? m.turn : 0, round: m.round,
        parent: fixSide(m.parent), kids,
        ...(m.lastDraw && typeof m.lastDraw === 'object' ? { lastDraw: m.lastDraw } : {}),
      };
    }
    if (st.result && st.result.rows && !Array.isArray(st.result.rows)) st.result.rows = Object.values(st.result.rows);
    return st;
  }

  function fixSide(side) {
    const x = side && typeof side === 'object' ? side : {};
    return { throws: Array.isArray(x.throws) ? x.throws : [], hand: x.hand || null, done: !!x.done };
  }

  function bump(state) { const s = normalizeState(state); s.seq += 1; return s; }

  /** 対戦を始める。who は子の uid(1人)か、その並び(振る順。最大 MAX_TABLE 人)。 */
  function startMatch(state, who) {
    const cur = normalizeState(state);
    if (cur.phase === 'parent' || cur.phase === 'child') throw new Error('対戦中は始められません');
    const uids = [...new Set((Array.isArray(who) ? who : [who]).filter((u) => typeof u === 'string' && u))].slice(0, MAX_TABLE);
    if (!uids.length) throw new Error('対戦する相手がいません');
    const s = bump(state);
    s.phase = 'parent';
    s.result = null;
    s.match = { uids, turn: 0, round: 1, parent: emptySide(), kids: Object.fromEntries(uids.map((u) => [u, emptySide()])) };
    return s;
  }

  /** いま振る番の子の uid(子の番でなければ null)。 */
  function currentChild(raw) {
    const state = normalizeState(raw);
    const m = state.match;
    return m && state.phase === 'child' && m.uids.length ? m.uids[m.turn] : null;
  }

  /** by が今振れるか。子は uid を渡すと「その人の番か」まで確かめる。 */
  function canThrow(raw, by, uid) {
    const state = normalizeState(raw);
    const m = state.match;
    if (!m) return false;
    if (by === 'parent') return state.phase === 'parent' && !m.parent.done;
    if (by === 'child') {
      const cur = state.phase === 'child' && m.uids.length ? m.uids[m.turn] : null;
      return !!cur && !m.kids[cur].done && (uid === undefined || uid === cur);
    }
    return false;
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
    return { winner: verdict.winner, mult: verdict.mult, parentHand: match.parent.hand, childHand: (kid && kid.hand) || null, deltas: resultDeltas(verdict, settings), childUid: uid };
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
    const uid = by === 'child' ? m.uids[m.turn] : null;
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
        m.kids[uid] = emptySide();
        s.phase = 'parent';
      } else {
        settled = [settle(s, uid, settings, meta, now)];
        if (m.turn + 1 < m.uids.length) m.turn += 1;
        else result = finish(s, settings);
      }
    }
    return { state: s, result, settled };
  }

  /** 子1人との勝負を確定する: 親の成績に足し、対戦の記録に1件入れる。 */
  function settle(s, uid, settings, meta = {}, now = Date.now()) {
    const row = rowFor(s.match, uid, settings);
    const d = row.deltas.parent;
    s.host.points += d.points;
    s.host.wins += d.wins;
    s.host.losses += d.losses;
    s.host.drinks += d.drinks;
    s.log = [logEntry(s, row, meta, now), ...(s.log || [])].slice(0, LOG_MAX);
    return row;
  }

  /** 全員の勝負が決まった: 結果を state.result に入れて結果の場面へ。 */
  function finish(s, settings) {
    const rows = s.match.uids.map((u) => rowFor(s.match, u, settings));
    let result;
    if (rows.length === 1) result = rows[0];
    else {
      const parent = { points: 0, drinks: 0, wins: 0, losses: 0 };
      for (const r of rows) for (const k of Object.keys(parent)) parent[k] += r.deltas.parent[k];
      result = { multi: true, parentHand: s.match.parent.hand, rows, deltas: { parent } };
    }
    s.result = result;
    s.phase = 'result';
    return result;
  }

  /** 対戦の記録 1 件(小さく保つ: 役は type/value/label だけ、出目は各側の最後の投げ)。 */
  function logEntry(s, row, meta, now) {
    const small = (h) => (h ? { type: h.type, value: h.value, label: h.label } : null);
    const last = (side) => (side && side.throws.length ? { dice: side.throws[side.throws.length - 1].dice.slice(), hand: small(side.hand) } : null);
    const loser = row.winner === 'parent' ? row.deltas.child : row.deltas.parent;
    const names = meta && meta.names && typeof meta.names === 'object' ? meta.names : null;
    const name = names && typeof names[row.childUid] === 'string' ? names[row.childUid] : meta && typeof meta.childName === 'string' ? meta.childName : '';
    return {
      n: (s.log && s.log[0] ? s.log[0].n : 0) + 1,
      at: now,
      uid: row.childUid,
      name,
      round: s.match.round,
      p: last(s.match.parent),
      c: last(s.match.kids[row.childUid]),
      w: row.winner,
      m: row.mult,
      pt: row.deltas.parent.points,
      dr: loser.drinks,
    };
  }

  /** 点数リセット: 親の点数を持ち点に戻し、勝敗・飲みを 0 に。ロビーに戻す(記録は残す)。対戦中は不可。 */
  function resetScores(state, start = DEFAULT_START_POINTS) {
    const cur = normalizeState(state);
    if (cur.phase === 'parent' || cur.phase === 'child') throw new Error('対戦中はリセットできません');
    const s = bump(cur);
    s.host = { points: start, wins: 0, losses: 0, drinks: 0 };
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
    evaluate, penaltyMult, judge, resultDeltas, rollDice, startPoints, tableSize,
    createState, normalizeState, startMatch, canThrow, currentChild, verdictFor, rowFor, resultRows, applyThrow, nextMatch, resetScores,
  };
})();
if (typeof module !== 'undefined') module.exports = ChinchiroLogic;
