// ===== 画面の部品: ミニサイコロ・投げの履歴・役の順位・ルール表・対戦の記録(HTML 文字列を作る純粋関数) =====
// ブラウザでは globalThis.ChinchiroWidgets、Node では require で読める。DOM に触らない。
const ChinchiroWidgets = (() => {
  'use strict';
  const A = typeof ChinchiroAnim !== 'undefined' ? ChinchiroAnim : require('./anim.js');
  const L = typeof ChinchiroLogic !== 'undefined' ? ChinchiroLogic : require('./logic.js');

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const okDie = (n) => Number.isInteger(n) && n >= 1 && n <= 6;

  /** 1 つのミニサイコロ。出目が不正なら「?」。 */
  function dieHtml(n) {
    if (!okDie(n)) return '<span class="mdice bad" data-n="?">?</span>';
    return `<span class="mdice" data-n="${n}">${A.PIPS[n].map(([r, c]) => `<i style="grid-area:${r}/${c}"></i>`).join('')}</span>`;
  }
  /** 3 つのミニサイコロ。 */
  function diceHtml(dice) {
    const d = Array.isArray(dice) ? dice : [];
    return [0, 1, 2].map((i) => dieHtml(d[i])).join('');
  }

  const throwLabel = (t) => (t.shonben ? 'ションベン' : t.hand ? t.hand.label : '目なし');
  /** 対戦中の 1〜3 投目(投げた順)。 */
  function throwsHtml(throws) {
    if (!Array.isArray(throws) || !throws.length) return '';
    return `<div class="throws">${throws.map((t, i) => `<span class="throw"><b>${i + 1}</b>${diceHtml(t.dice)}<em>${esc(throwLabel(t))}</em></span>`).join('')}</div>`;
  }

  /** 役の一覧(倍率はロジックから取るので表とルールが食い違わない)。 */
  function hands() {
    const pay = L.penaltyMult(L.HIFUMI);
    return [
      { name: 'ピンゾロ', dice: [1, 1, 1], mult: L.evaluate([1, 1, 1]).mult, note: 'いちばん強い' },
      { name: 'ゾロ目', dice: [6, 6, 6], mult: L.evaluate([6, 6, 6]).mult, note: '2〜6 のゾロ目。大きい数が強い' },
      { name: 'シゴロ', dice: [4, 5, 6], mult: L.evaluate([4, 5, 6]).mult, note: '4・5・6' },
      { name: '目', dice: [2, 2, 5], mult: L.evaluate([2, 2, 5]).mult, note: '同じ数2つ + 別の数1つ(例は 5の目)。6が強く1が弱い' },
      { name: '目なし', dice: [2, 4, 6], weakest: true, mult: L.NONE.mult, note: `${L.MAX_THROWS}投しても役なし。いちばん弱い役(相手も目なしなら引き分け)` },
      { name: 'ヒフミ', dice: [1, 2, 3], lose: true, pay, note: `${pay}倍払う` },
      { name: 'ションベン', dice: null, lose: true, pay: 1, note: '器から飛び出し(たまに)' },
    ];
  }

  /** 1 行の順位表(配信画面用)。 */
  function legendHtml() {
    const parts = hands().filter((h) => h.name !== 'ションベン')
      .map((h) => (h.weakest ? h.name : h.lose ? (h.pay > 1 ? `${h.name} ×${h.pay}払い` : h.name) : `${h.name} ×${h.mult}`));
    return `<span class="legend-text">${parts.map(esc).join(' ＞ ')}</span>`;
  }

  const drinkLabel = (settings) => (L.DRINK_UNITS[settings.drinkUnit] || L.DRINK_UNITS.sip).label;
  /** ルール表(オーバーレイの中身)。部屋の設定で実際に動く点・飲みも書く。 */
  function rulesHtml(settings) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const mode = s.mode === 'drink' || s.mode === 'both' ? s.mode : 'points';
    const unit = L.POINT_UNITS.includes(s.unit) ? s.unit : L.POINT_UNITS[0];
    const usePts = mode !== 'drink';
    const useDr = mode !== 'points';
    const dl = drinkLabel(s);
    const rows = hands().map((h) => `<tr><td>${h.dice ? diceHtml(h.dice) : '<span class="mdice-out">🥣→</span>'}</td><th>${esc(h.name)}</th><td class="mult">${h.weakest ? '最弱' : h.lose ? '負け' : `×${h.mult}`}</td><td class="note">${esc(h.note)}</td></tr>`).join('');
    const table = L.tableSize(s);
    const vs = L.vsMode(s);
    const room = vs === 'tour' ? ['トーナメント(勝ち抜き戦・1対1)'] : vs === 'guest' ? [`リスナー同士(親1人 対 ${table}人まで)`] : [table > 1 ? `一度に ${table}人まで対決` : '1人ずつ対決'];
    if (usePts) room.push(`持ち点 ${L.startPoints(s)}`, `1戦 ${unit}点 × 倍率`);
    if (useDr) room.push(`飲みは ${dl} × 倍率`);
    const ex = [];
    if (usePts) ex.push(`${unit * 2}点払${useDr ? 'って' : 'う'}`);
    if (useDr) ex.push(`${dl} × 2 飲む`);
    return `<h3 class="rules-title">📖 ルール</h3>
<p class="rules-lead">強い順。勝った側の倍率(または負けた役の罰)ぶん、負けた側が払う。</p>
<table class="rules-table">${rows}</table>
<ul class="rules-flow">
<li>親が先に振って役を決める → 子が振る。各${L.MAX_THROWS}投まで。${L.MAX_THROWS}投で役が出なければ「目なし」(いちばん弱い)。</li>
<li>親(先に振る人)は、対決の前に配信者が選ぶ。ふだんは配信者が親。リスナーを親にしたり、リスナー同士で対決したりもできる。</li>
<li>親が負け役なら子は振らずに勝ち。同じ役は引き分けで、両方もう一度。</li>
<li>2人以上で同時に対決するとき: 親が役を決めたら、子が順番に振って、1人ずつ親と勝負する。同じ役は引き分け(点は動かない)。</li>
<li>トーナメント: 1対1の勝ち抜き戦。勝った人が次の試合に進み、最後まで勝った人が優勝。点や飲みはふだんと同じように動く。</li>
<li>払う倍率は、勝った役の倍率と負けた役の罰(ヒフミ=${L.penaltyMult(L.HIFUMI)})の大きい方。</li>
</ul>
<p class="rules-room">この部屋: ${esc(room.join(' ・ '))}</p>
<p class="rules-ex">例: 親がシゴロ(×2)で勝ち → 子は ${esc(ex.join(' '))}</p>`;
  }

  /** 対戦の記録(新しい順)。自分の行は .mine、非表示の人は ？？？。 */
  function logHtml(log, opts = {}) {
    if (!Array.isArray(log) || !log.length) return '<div class="empty-note">まだ対戦がありません</div>';
    const o = opts || {};
    const settings = o.settings || {};
    const players = o.players || {};
    const mode = settings.mode === 'drink' || settings.mode === 'both' ? settings.mode : 'points';
    const usePts = mode !== 'drink';
    const useDr = mode !== 'points';
    const side = (x) => (x ? `${diceHtml(x.dice)}<em>${esc(x.hand ? x.hand.label : '目なし')}</em>` : '<em>(振らず)</em>');
    return log.map((e) => {
      const p = Object.hasOwn(players, e.uid) ? players[e.uid] : null;
      const name = p && p.hidden ? '？？？' : (e.name || (e.uid === L.HOST ? '配信者' : 'リスナー'));
      // 親: ふだんは配信者(「親」と書く)。リスナーが親のときは、その人の名前
      const guestParent = typeof e.pu === 'string' && e.pu !== '';
      const pp = guestParent && Object.hasOwn(players, e.pu) ? players[e.pu] : null;
      const parent = !guestParent ? '親' : pp && pp.hidden ? '？？？' : (e.pn || 'リスナー');
      const draw = e.w === 'draw';
      const winner = draw ? '引き分け' : e.w === 'parent' ? `${parent}の勝ち` : `${name}の勝ち`;
      // 点: 配信者が親のときは配信者から見た増減(+/-)。リスナーが親のときは動いた点だけ
      const pts = !usePts ? '' : guestParent
        ? `<span class="lpt">${Math.abs(Number(e.pt) || 0)}点</span>`
        : `<span class="lpt ${e.pt > 0 ? 'plus' : e.pt < 0 ? 'minus' : ''}">${e.pt > 0 ? '+' : ''}${Number(e.pt) || 0}点</span>`;
      const mine = o.meUid !== undefined && (e.uid === o.meUid || (guestParent && e.pu === o.meUid));
      const dr = useDr && e.dr ? `<span class="ldr">🍺×${Number(e.dr)}</span>` : '';
      const round = e.round > 1 ? `<small>${Number(e.round)}回戦</small>` : '';
      return `<div class="log-row${mine ? ' mine' : ''}"><span class="ln">#${Number(e.n) || ''}</span><span class="lside"><b>${esc(parent)}</b>${side(e.p)}</span><span class="lvs">vs</span><span class="lside"><b>${esc(name)}</b>${side(e.c)}</span><span class="lres">→ ${esc(winner)}${draw ? '' : ` ×${Number(e.m) || 1}`}${round}</span>${pts}${dr}</div>`;
    }).join('');
  }

  /**
   * 誰がどうやって勝ったかを文にする。names = { host, child }(伏せる名前は呼び出し側で ？？？ にしておく)。
   * opts.again === false: 複数人対戦の1人ぶん(引き分けでも振り直さない)。
   * @returns {{ headline: string, why: string, pay: string }}
   */
  function resultSummary(result, names, settings, opts = {}) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const mode = s.mode === 'drink' || s.mode === 'both' ? s.mode : 'points';
    const unit = L.POINT_UNITS.includes(s.unit) ? s.unit : L.POINT_UNITS[0];
    const host = (names && names.host) || '配信者';
    const child = (names && names.child) || '挑戦者';
    const ph = result.parentHand || null;
    const ch = result.childHand || null;
    if (result.winner === 'draw') {
      const again = !(opts && opts.again === false); // 1対1は振り直し。複数人は点が動かないだけ
      return { headline: again ? '引き分け! もう一度' : `${child} は引き分け`, why: ph ? `${ph.label} 同士` : '', pay: again ? '' : '点は動かない' };
    }
    const parentWon = result.winner === 'parent';
    const winName = parentWon ? host : child;
    const loseName = parentWon ? child : host;
    const winHand = parentWon ? ph : ch;
    const loseHand = parentWon ? ch : ph;
    let why = '';
    if (loseHand && loseHand.lose) {
      const pen = L.penaltyMult(loseHand);
      why = `${loseName} は${loseHand.label}(負け${pen > 1 ? `・${pen}倍払い` : ''})${ch ? '' : `。${child} は振らずに勝ち`}`;
    } else if (winHand && loseHand) {
      why = `${winHand.label}(×${winHand.mult}) ＞ ${loseHand.label}${loseHand.type === 'none' ? '' : `(×${loseHand.mult})`}`;
    }
    const pay = [];
    if (mode !== 'drink') pay.push(`${loseName} → ${winName} に ${unit * result.mult}点`);
    if (mode !== 'points') pay.push(`${loseName} が ${drinkLabel(s)} × ${result.mult} 飲む`);
    return { headline: `${winName} の勝ち!`, why, pay: pay.join(' ・ ') };
  }

  /**
   * 複数人対戦で、子1人の勝ち負けを子から見た短い言葉にする。
   * @returns {{ cls: 'win'|'lose'|'draw', label: string, detail: string }}
   */
  function kidOutcome(row, settings) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const mode = s.mode === 'drink' || s.mode === 'both' ? s.mode : 'points';
    const d = (row && row.deltas && row.deltas.child) || {};
    const w = row && row.winner;
    if (w !== 'parent' && w !== 'child') return { cls: 'draw', label: '引き分け', detail: mode !== 'drink' ? '±0点' : '' };
    const parts = [];
    const pts = Number(d.points) || 0;
    if (mode !== 'drink') parts.push(`${pts > 0 ? '+' : ''}${pts}点`);
    if (mode !== 'points' && d.drinks) parts.push(`${drinkLabel(s)} × ${Number(d.drinks)} 飲む`);
    return { cls: w === 'child' ? 'win' : 'lose', label: w === 'child' ? '勝ち' : '負け', detail: parts.join(' ・ ') };
  }

  /**
   * 複数人対戦の全体の結果を文にする(親から見て何勝何敗、合計で何点動いたか)。hostName は親の名前(ふだんは配信者)。
   * opts.kidsLabel: 子の側の呼び名(既定は「挑戦者」。リスナーが親のときは「子」など)。
   * @returns {{ headline: string, why: string, pay: string, kind: 'parent'|'child'|'draw' }}
   */
  function multiSummary(result, hostName, settings, opts = {}) {
    const s = settings && typeof settings === 'object' ? settings : {};
    const mode = s.mode === 'drink' || s.mode === 'both' ? s.mode : 'points';
    const host = hostName || '配信者';
    const rows = L.resultRows(result);
    const wins = rows.filter((r) => r.winner === 'parent').length;
    const losses = rows.filter((r) => r.winner === 'child').length;
    const draws = rows.length - wins - losses;
    const ph = (result && result.parentHand) || null;
    let headline = `${host} ${wins}勝${losses}敗${draws ? `${draws}分け` : ''}`;
    if (rows.length && wins === rows.length) headline = `${host} の全勝!`;
    else if (rows.length && losses === rows.length) headline = `${(opts && opts.kidsLabel) || '挑戦者'} 全員の勝ち!`;
    else if (rows.length && draws === rows.length) headline = '全員 引き分け!';
    let why = '';
    if (ph && ph.lose) {
      const pen = L.penaltyMult(ph);
      why = `${host} は${ph.label}(負け${pen > 1 ? `・${pen}倍払い` : ''})。全員 振らずに勝ち`;
    } else if (ph) why = `親の役: ${ph.label}${ph.type === 'none' ? '' : `(×${ph.mult})`}`;
    const total = (result && result.deltas && result.deltas.parent) || rows.reduce((a, r) => ({ points: a.points + r.deltas.parent.points, drinks: a.drinks + r.deltas.parent.drinks }), { points: 0, drinks: 0 });
    const pay = [];
    const pts = Number(total.points) || 0;
    if (mode !== 'drink') pay.push(`${host} 合計 ${pts > 0 ? '+' : pts === 0 ? '±' : ''}${pts}点`);
    if (mode !== 'points' && total.drinks) pay.push(`${host} が ${drinkLabel(s)} × ${Number(total.drinks)} 飲む`);
    // 全体の勝ち負け(声と親の勝ちポーズ用): 勝ち数が同じなら、動いた点で決める(1勝1敗でも点が減っていれば挑戦者側の勝ち)
    const kind = wins > losses ? 'parent' : losses > wins ? 'child' : pts > 0 ? 'parent' : pts < 0 ? 'child' : 'draw';
    return { headline, why, pay: pay.join(' ・ '), kind };
  }

  /** 0 以上の整数だけ通す(壊れた値は 0)。 */
  const count = (v) => (Number.isInteger(v) && v > 0 ? v : 0);

  /**
   * 相手ごとの戦歴。勝負は(複数人で同時に対決するときも)必ず「配信者 対 リスナー1人」ずつなので、リスナーの勝ち負けを裏返すと配信者から見た勝ち負けになる。
   * 対戦した人だけを、対戦の多い順 → 名前順で返す。非表示の人は名前を ？？？ に、ブロックした人は出さない。
   * @returns {{ uid: string, name: string, char: string, hidden: boolean, wins: number, losses: number, games: number }[]}
   */
  function versusList(players) {
    if (!players || typeof players !== 'object') return [];
    const list = [];
    for (const [uid, p] of Object.entries(players)) {
      if (!p || typeof p !== 'object' || p.banned) continue;
      const wins = count(p.losses);
      const losses = count(p.wins);
      if (wins + losses === 0) continue;
      const name = p.hidden ? '？？？' : (typeof p.name === 'string' && p.name ? p.name : 'リスナー');
      list.push({ uid, name, char: p.char, hidden: !!p.hidden, wins, losses, games: wins + losses });
    }
    return list.sort((a, b) => b.games - a.games || a.name.localeCompare(b.name, 'ja') || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
  }

  /** リスナー1人との戦歴を「2勝1敗」(配信者から見て)にする。まだ対戦が無ければ空文字。 */
  function versusText(player) {
    if (!player || typeof player !== 'object') return '';
    const wins = count(player.losses);
    const losses = count(player.wins);
    return wins + losses === 0 ? '' : `${wins}勝${losses}敗`;
  }

  /**
   * a の b に対する勝ち負け { w, l }。vs(state.vs)があればそこから。
   * 無ければ前の版の部屋として、配信者が入る組だけ players の勝ち負けから出す(前の版は必ず「配信者 対 リスナー」だった)。
   */
  function pairRecord(vs, players, a, b) {
    if (vs && typeof vs === 'object') return L.versus(vs, a, b);
    const ps = players && typeof players === 'object' ? players : {};
    const of = (id) => (Object.hasOwn(ps, id) && ps[id] && typeof ps[id] === 'object' ? ps[id] : {});
    if (a === L.HOST) return { w: count(of(b).losses), l: count(of(b).wins) };
    if (b === L.HOST) return { w: count(of(a).wins), l: count(of(a).losses) };
    return { w: 0, l: 0 };
  }

  /**
   * 戦歴の一覧(誰が誰に何勝何敗か)。配信者の組が先、そのあとリスナー同士(それぞれ対戦の多い順 → 名前順)。
   * 配信者が入る組は必ず a が配信者(配信者から見た勝ち負け)。リスナー同士の組は a(左の人)から見た勝ち負け。
   * 非表示の人は ？？？、ブロックした人・もういない人が入る組は出さない。
   * host = { name, char }。
   * @returns {{ a: string, b: string, aName: string, bName: string, aChar: string, bChar: string, w: number, l: number, games: number, host: boolean }[]}
   */
  function versusRows(vs, players, host = {}) {
    const ps = players && typeof players === 'object' ? players : {};
    const hostName = (host && host.name) || '配信者';
    if (!vs || typeof vs !== 'object') { // 前の版の部屋
      return versusList(ps).map((v) => ({ a: L.HOST, b: v.uid, aName: hostName, bName: v.name, aChar: host && host.char, bChar: v.char, w: v.wins, l: v.losses, games: v.games, host: true }));
    }
    const who = (id) => {
      if (id === L.HOST) return { name: hostName, char: host && host.char };
      const p = Object.hasOwn(ps, id) ? ps[id] : null;
      if (!p || typeof p !== 'object' || p.banned) return null;
      return { name: p.hidden ? '？？？' : (typeof p.name === 'string' && p.name ? p.name : 'リスナー'), char: p.char };
    };
    const rows = [];
    for (const pair of L.versusPairs(vs)) {
      const flip = pair.b === L.HOST; // 配信者を左に
      const [a, b, w, l] = flip ? [pair.b, pair.a, pair.l, pair.w] : [pair.a, pair.b, pair.w, pair.l];
      const A = who(a); const B = who(b);
      if (!A || !B) continue;
      rows.push({ a, b, aName: A.name, bName: B.name, aChar: A.char, bChar: B.char, w, l, games: w + l, host: a === L.HOST });
    }
    // 配信者の組が先、そのあとリスナー同士。それぞれ対戦の多い順 → 名前順
    return rows.sort((x, y) => (x.host === y.host ? 0 : x.host ? -1 : 1) || y.games - x.games || x.aName.localeCompare(y.aName, 'ja') || x.bName.localeCompare(y.bName, 'ja') || (x.a + x.b < y.a + y.b ? -1 : 1));
  }

  /**
   * トーナメント表。回戦ごとに縦に並べ、右端に優勝。
   * nameOf(id) は表示する名前(伏せる名前は呼び出し側で ？？？ にしておく)。opts.now = { r, i }: いま・次の試合。opts.me: 自分の id。
   */
  function bracketHtml(tour, nameOf, opts = {}) {
    if (!tour || !Array.isArray(tour.rounds) || !tour.rounds.length) return '';
    const o = opts || {};
    const name = (id) => (id ? esc(typeof nameOf === 'function' ? nameOf(id) : id) : '');
    const slot = (id, cell) => {
      if (!id) return '<span class="bp tbd">(未定)</span>';
      const cls = (cell.w ? (cell.w === id ? ' win' : ' lose') : '') + (o.me !== undefined && id === o.me ? ' me' : '');
      return `<span class="bp${cls}">${name(id)}</span>`;
    };
    const cols = tour.rounds.map((round, r) => {
      const cells = round.map((c, i) => {
        const now = !!(o.now && o.now.r === r && o.now.i === i);
        if (c.bye) return `<div class="bmatch bye">${slot(c.a, c)}<span class="bp note">不戦勝</span></div>`;
        return `<div class="bmatch${now ? ' now' : ''}${c.w ? ' done' : ''}">${slot(c.a, c)}${slot(c.b, c)}</div>`;
      }).join('');
      return `<div class="bround"><h4>${esc(L.tourRoundName(tour, r))}</h4><div class="bcells">${cells}</div></div>`;
    }).join('');
    const champ = `<div class="bchamp${tour.champ ? ' decided' : ''}${tour.champ && o.me !== undefined && tour.champ === o.me ? ' me' : ''}"><small>優勝</small>${tour.champ ? `🏆 ${name(tour.champ)}` : '🏆 ?'}</div>`;
    return `<div class="bracket-title">🏆 トーナメント <small>${tour.ids.length}人・勝ち抜き戦</small></div><div class="bracket-rounds">${cols}</div>${champ}`;
  }

  return { esc, dieHtml, diceHtml, throwsHtml, legendHtml, rulesHtml, logHtml, hands, resultSummary, kidOutcome, multiSummary, versusList, versusText, pairRecord, versusRows, bracketHtml };
})();
if (typeof module !== 'undefined') module.exports = ChinchiroWidgets;
