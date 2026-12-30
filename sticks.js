// 점봉 계산 (화면과 무관한 순수 계산). 탁 위의 점봉은 늘지도 줄지도 않는다: 사람마다의 상자 + 가운데 공탁을 모두 더하면 종류별 개수가 항상 같다.
// 잔돈이 필요하면 탁 밖에서 바꿔 오지 않고, 반드시 탁에 있는 사람끼리 바꾼다.
const Sticks = (() => {
  const V = [100, 500, 1000, 5000, 10000], RATIO = [5, 2, 5, 2, 0];
  const zero = () => ({ 10000: 0, 5000: 0, 1000: 0, 500: 0, 100: 0 });
  const total = (t) => V.reduce((a, v) => a + v * t[v], 0);
  // 한 사람의 시작 구성: 25,000 = 1만×1 · 5천×2 · 1천×4 · 500×1 · 100×5 (4인이면 1만 4 · 5천 8 · 1천 16 · 500 4 · 100 20)
  //                   35,000 = 1만×2 · 5천×2 · 1천×4 · 500×1 · 100×5
  function start(base) {
    const t = zero(); let a = base;
    if (a >= 5000) { t[100] = 5; t[500] = 1; t[1000] = 4; a -= 5000; }
    if (a >= 10000 && a % 10000 < 5000) { t[5000] = 2; a -= 10000; }
    for (const v of [...V].reverse()) while (a >= v) { t[v]++; a -= v; }
    return t;
  }
  const count = (cur) => cur.reduce((a, t) => { V.forEach((v) => (a[v] += t[v])); return a; }, zero());

  // 지금 구성 cur 에서 각자의 액수가 amt 가 되도록 나눠 갖는 방법 중 점봉이 가장 적게 움직이는 것.
  // 종류별 총개수는 그대로. weight = 사람별 비용(상관없는 사람은 비싸게), min = 최소한 갖고 있어야 할 개수. 불가능하면 null
  function solve(cur, amt, weight, min) {
    const n = cur.length, N = count(cur), memo = new Map();
    if (amt.some((a) => a < 0 || a % 100) || amt.reduce((a, b) => a + b, 0) !== total(N)) return null;
    function level(l, u) {
      const key = l + ":" + u.join();
      if (memo.has(key)) return memo.get(key);
      const v = V[l], r = RATIO[l]; let best = null;
      const lo = (i) => (min && min[i] && min[i][v]) || 0;
      const x = Array(n).fill(0);
      const base = u.map((a, i) => { let b = r ? a % r : a; while (b < lo(i)) b += r || 1e9; return b; });
      const tail = Array(n + 1).fill(0); for (let i = n - 1; i >= 0; i--) tail[i] = tail[i + 1] + base[i];
      const go = (i, left, c) => {
        if (best && c >= best.cost) return;
        if (i === n) {
          if (left) return;
          if (l === V.length - 1) { best = { cost: c, x: [x.slice()] }; return; }
          const sub = level(l + 1, u.map((a, j) => (a - x[j]) / r));
          if (sub && (!best || c + sub.cost < best.cost)) best = { cost: c + sub.cost, x: [x.slice(), ...sub.x] };
          return;
        }
        // 지금 가진 개수에 가까운 것부터 봐야 빨리 좁혀진다
        const opts = []; for (let k = base[i]; k <= u[i] && k + tail[i + 1] <= left; k += r || 1e9) opts.push(k);
        opts.sort((a, b) => Math.abs(a - cur[i][v]) - Math.abs(b - cur[i][v]));
        for (const k of opts) { x[i] = k; go(i + 1, left - k, c + Math.abs(k - cur[i][v]) * (weight ? weight[i] : 1)); }
      };
      go(0, N[v], 0);
      memo.set(key, best);
      return best;
    }
    const b = level(0, amt.map((a) => a / 100));
    return b && cur.map((_, i) => Object.fromEntries(V.map((v, l) => [v, b.x[l][i]])));
  }

  // cur → next 로 가려면 누가 누구에게 무엇을 줘야 하나: [from, to, v]. pairs 에 있는 사이(내는 사람–받는 사람)끼리 먼저 잇는다
  function moves(cur, next, pairs = []) {
    const out = [], near = (a, b) => pairs.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
    for (const v of [...V].reverse()) {
      const d = cur.map((t, i) => next[i][v] - t[v]);
      for (const first of [true, false]) for (let a = 0; a < d.length; a++) for (let b = 0; b < d.length; b++) {
        if (first && !near(a, b)) continue;
        while (d[a] < 0 && d[b] > 0) { out.push([a, b, v]); d[a]++; d[b]--; }
      }
    }
    return out;
  }

  // 점수가 마이너스인 사람은 1만 점씩 빌린다(흑봉). 점봉은 가장 많이 가진 사람에게서 온다. score 는 앞으로 지나갈 점수들의 최솟값
  const need = (s) => (s < 0 ? Math.ceil(-s / 10000) : 0);
  function lenders(score, black, lent) {
    const out = lent.slice(), room = (i) => score[i] + 10000 * (black[i] - out[i]);
    const sum = (a) => a.reduce((x, y) => x + y, 0);
    const pick = (list, f) => list.reduce((a, b) => (a == null || f(b) > f(a) ? b : a), null);
    const all = score.map((_, i) => i);
    for (const i of all) while (out[i] > 0 && (room(i) < 0 || black[i])) out[i]--;
    while (sum(out) > sum(black)) out[pick(all.filter((i) => out[i]), (i) => -room(i))]--;
    while (sum(out) < sum(black)) { const j = pick(all.filter((i) => !black[i]), room); if (j == null) return null; out[j]++; }
    return out;
  }
  return { V, zero, total, start, count, solve, moves, need, lenders };
})();
if (typeof module !== "undefined") module.exports = Sticks;
