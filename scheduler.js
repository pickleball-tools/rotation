/*
 * 組み合わせ生成ロジック
 *
 * 優先順位（高い順）
 *   1. 休憩の公平さ … 途中参加・復帰した人は優先して出場、直前に休んだ人は続けて休ませない、
 *                       それ以外は「出場率（出場数 ÷ 参加した試合数）」が高い人から休む
 *   2. ペアの重複回避 … 直前の試合と同じペアは強く避け、過去に組んだ回数が多いペアも避ける
 *   3. コートの重複回避 … 直前の試合と同じコートの同じ側は避ける（反対側ならOK）
 *   おまけ：対戦相手の重複も軽く避ける
 *
 * データ形式
 *   players: [{ id: 番号, active: 参加中か, joinedAt: 参加（復帰）した試合のインデックス }]
 *   round:   { courts: [{ top: [id, id], bottom: [id, id] }], rest: [id, ...] }
 */
(function (global) {
  'use strict';

  const W = {
    pairLast: 1000, // 直前の試合と同じペア
    sideLast: 100,  // 直前の試合と同じコートの同じ側
    pairHist: 30,   // 過去に組んだ回数（2乗で効かせる）
    oppLast: 8,     // 直前の試合と同じ相手
    oppHist: 3,     // 過去に対戦した回数
  };

  const key = (a, b) => (a < b ? a + '-' + b : b + '-' + a);

  function usableCourts(activeCount, courts) {
    return Math.max(0, Math.min(courts, Math.floor(activeCount / 4)));
  }

  function buildHistory(rounds) {
    const pair = new Map();
    const opp = new Map();
    const inc = (m, k) => m.set(k, (m.get(k) || 0) + 1);
    for (const r of rounds) {
      for (const c of r.courts) {
        inc(pair, key(c.top[0], c.top[1]));
        inc(pair, key(c.bottom[0], c.bottom[1]));
        for (const a of c.top) for (const b of c.bottom) inc(opp, key(a, b));
      }
    }
    const lastPair = new Set();
    const lastOpp = new Set();
    const lastSide = new Map();
    const lastRest = new Set();
    const last = rounds[rounds.length - 1];
    if (last) {
      last.courts.forEach((c, ci) => {
        lastPair.add(key(c.top[0], c.top[1]));
        lastPair.add(key(c.bottom[0], c.bottom[1]));
        for (const a of c.top) for (const b of c.bottom) lastOpp.add(key(a, b));
        c.top.forEach((id) => lastSide.set(id, ci * 2));
        c.bottom.forEach((id) => lastSide.set(id, ci * 2 + 1));
      });
      last.rest.forEach((id) => lastRest.add(id));
    }
    return { pair, opp, lastPair, lastOpp, lastSide, lastRest };
  }

  function pairCost(a, b, h) {
    const k = key(a, b);
    const n = h.pair.get(k) || 0;
    return (h.lastPair.has(k) ? W.pairLast : 0) + W.pairHist * n * n;
  }

  function oppCost(a, b, h) {
    const k = key(a, b);
    const n = h.opp.get(k) || 0;
    return (h.lastOpp.has(k) ? W.oppLast : 0) + W.oppHist * n;
  }

  // pos: 長さ 4×コート数。コート c の [4c, 4c+1] が上側ペア、[4c+2, 4c+3] が下側ペア
  function courtCost(pos, c, h) {
    const a = pos[4 * c], b = pos[4 * c + 1], x = pos[4 * c + 2], y = pos[4 * c + 3];
    let cost = pairCost(a, b, h) + pairCost(x, y, h);
    cost += oppCost(a, x, h) + oppCost(a, y, h) + oppCost(b, x, h) + oppCost(b, y, h);
    const top = c * 2, bottom = c * 2 + 1;
    if (h.lastSide.get(a) === top) cost += W.sideLast;
    if (h.lastSide.get(b) === top) cost += W.sideLast;
    if (h.lastSide.get(x) === bottom) cost += W.sideLast;
    if (h.lastSide.get(y) === bottom) cost += W.sideLast;
    return cost;
  }

  function swap(arr, i, j) {
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) swap(arr, i, Math.floor(Math.random() * (i + 1)));
    return arr;
  }

  // 局所探索：2人の入れ替え・コート内の上下入れ替え・コートごとの入れ替えで改善がなくなるまで続ける
  function improve(pos, C, h) {
    const cc = [];
    for (let c = 0; c < C; c++) cc.push(courtCost(pos, c, h));
    const n = pos.length;
    let improved = true;
    let guard = 0;
    while (improved && guard++ < 50) {
      improved = false;
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          if ((i >> 1) === (j >> 1)) continue; // 同じペア内の左右入れ替えは意味がない
          const ci = i >> 2, cj = j >> 2;
          const before = cc[ci] + (ci === cj ? 0 : cc[cj]);
          swap(pos, i, j);
          const ni = courtCost(pos, ci, h);
          const nj = ci === cj ? 0 : courtCost(pos, cj, h);
          if (ni + nj < before) {
            cc[ci] = ni;
            if (ci !== cj) cc[cj] = nj;
            improved = true;
          } else {
            swap(pos, i, j);
          }
        }
      }
      // 上下ペアの入れ替え
      for (let c = 0; c < C; c++) {
        swap(pos, 4 * c, 4 * c + 2); swap(pos, 4 * c + 1, 4 * c + 3);
        const nc = courtCost(pos, c, h);
        if (nc < cc[c]) { cc[c] = nc; improved = true; }
        else { swap(pos, 4 * c, 4 * c + 2); swap(pos, 4 * c + 1, 4 * c + 3); }
      }
      // コートの丸ごと入れ替え
      for (let c1 = 0; c1 < C; c1++) {
        for (let c2 = c1 + 1; c2 < C; c2++) {
          for (let k = 0; k < 4; k++) swap(pos, 4 * c1 + k, 4 * c2 + k);
          const n1 = courtCost(pos, c1, h), n2 = courtCost(pos, c2, h);
          if (n1 + n2 < cc[c1] + cc[c2]) { cc[c1] = n1; cc[c2] = n2; improved = true; }
          else for (let k = 0; k < 4; k++) swap(pos, 4 * c1 + k, 4 * c2 + k);
        }
      }
    }
    return cc.reduce((s, v) => s + v, 0);
  }

  /**
   * 次の試合の組み合わせを作る
   * @param players 参加者一覧（離脱者を含む）
   * @param rounds  これまでの試合（表示中の試合を含む）
   * @param courts  設定されているコート数
   * @returns round または null（4人未満）
   */
  function generateRound(players, rounds, courts, opts) {
    const restarts = (opts && opts.restarts) || 80;
    const active = players.filter((p) => p.active);
    const C = usableCourts(active.length, courts);
    if (C < 1) return null;

    // 第1試合は番号順にそのまま並べる（A: 1・2 対 3・4、B: 5・6 対 7・8 …、残りは休憩）
    if (rounds.length === 0) {
      const ids = active.map((p) => p.id).sort((a, b) => a - b);
      const first = [];
      for (let c = 0; c < C; c++) {
        first.push({ top: [ids[4 * c], ids[4 * c + 1]], bottom: [ids[4 * c + 2], ids[4 * c + 3]] });
      }
      return { courts: first, rest: ids.slice(C * 4) };
    }

    const h = buildHistory(rounds);

    // 一人ひとりの出場状況
    const st = new Map();
    active.forEach((p) => st.set(p.id, { played: 0, seen: 0, fresh: true, joinedAt: p.joinedAt || 0 }));
    rounds.forEach((r, ri) => {
      const mark = (id, played) => {
        const s = st.get(id);
        if (!s) return;
        s.seen++;
        if (played) s.played++;
        if (ri >= s.joinedAt) s.fresh = false;
      };
      r.courts.forEach((c) => { c.top.forEach((id) => mark(id, true)); c.bottom.forEach((id) => mark(id, true)); });
      r.rest.forEach((id) => mark(id, false));
    });

    // 出場の優先度：0 = 途中参加・復帰後まだ出ていない、1 = 直前に休憩、2 = その他（出場率が低い順）
    const base = active.map((p) => {
      const s = st.get(p.id);
      const tier = s.fresh ? 0 : h.lastRest.has(p.id) ? 1 : 2;
      const ratio = s.seen ? Math.round((s.played / s.seen) * 1e6) : 0;
      return { id: p.id, tier, ratio };
    });

    const need = C * 4;
    let best = null;
    let bestCost = Infinity;
    for (let t = 0; t < restarts; t++) {
      const order = base
        .map((b) => ({ id: b.id, tier: b.tier, ratio: b.ratio, r: Math.random() }))
        .sort((a, b) => a.tier - b.tier || a.ratio - b.ratio || a.r - b.r);
      const play = shuffle(order.slice(0, need).map((o) => o.id));
      const rest = order.slice(need).map((o) => o.id);
      const cost = improve(play, C, h);
      if (cost < bestCost) {
        bestCost = cost;
        best = { play: play.slice(), rest };
        if (cost === 0) break;
      }
    }

    const courtsOut = [];
    for (let c = 0; c < C; c++) {
      courtsOut.push({
        top: [best.play[4 * c], best.play[4 * c + 1]],
        bottom: [best.play[4 * c + 2], best.play[4 * c + 3]],
      });
    }
    return { courts: courtsOut, rest: best.rest.slice().sort((a, b) => a - b) };
  }

  const api = { generateRound, usableCourts };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.Scheduler = api;
})(typeof window !== 'undefined' ? window : globalThis);
