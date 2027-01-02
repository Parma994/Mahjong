"use strict";
// 손탁 화면 — 랜덤 패산 대국을 실제 탁처럼:
//   패산(산·왕패)에서 패를 가져오고, 리치하면 점봉을 꺼내 놓고, 화료·유국 때 점봉을 주고받고, 뒷도라를 깐다.
// 서버 상태(/api/game)의 이번 국 이벤트(events) 중 새로 생긴 것만 애니메이션한다.

let G = null;                    // 마지막 서버 상태
let SEEN = null;                 // {serial, n, result} 이미 보여 준 이벤트
let BUSY = false;                // 애니메이션·요청 중
let RIICHI = false;              // 리치할 패 고르는 중
let SPEED = 1;
let SCORE = null;                // 화면에 보이는 점수 (점봉이 오가는 동안 천천히 바뀜)
let HIDE = new Set();
let TAKENP = new Set();          // 이번 연출에서 울려 가는 강의 패 (날아갈 때까지 강에 둔다)            // 애니메이션이 도착하기 전까지 숨길 요소 id
let REVEAL_RESULT = false;       // 결과 창을 띄웠는가
let CLICK_FROM = null;           // 사람이 버린 패의 화면 위치
let LOOP_T = null;
let WALL_SEEN = null;            // 산을 몇 번째 이벤트까지 반영해 그릴지 (null = 전부). 아직 연출 안 한 쯔모의 패는 산에 그대로 둔다
let PEND_STACK = null;           // 사람이 끌어와야 할 산의 더미
let POOL_LEFT = null;            // 화료자가 공탁을 걷어 가는 중에 가운데 남은 개수
let PAYING = false;              // 점봉을 주고받는 중 (화면 점수가 점봉과 함께 한 개씩 바뀌는 중)
let TR = null;                   // 이 대국의 점봉 전부 {id, total, t: [자리별…, 공탁], black: 흑봉, lent: 빌려준 1만 점}. 종류별 총개수는 늘 같다
let MY_ORDER = null;
let D25 = true;                  // 2.5D(비스듬히 내려다보기) 보기             // 내 손패를 내가 놓은 순서
let HAND_DRAG_SYNC = null;
// 배패가 어디까지 진행됐나: 산에서 나간 장수 q, 자리마다 받은 장수 got, 주사위를 굴렸는지 diced.
// 배패 도중 화면이 다시 그려져도(2.5D 전환 등) 이 상태 그대로 그린다
let DEAL = { q: 0, got: [0, 0, 0, 0], diced: false };
// 화면에 보여 줄 남은 패: 아직 산에 있는 패(배패 중·쯔모패를 가져오기 전)는 남은 것으로 센다
function shownLeft() {
  const evs = G.events || [], draws = evs.filter((e) => e.t === "draw").length;
  if (DEALING) return G.live_left + draws + 13 * G.mode - DEAL.q;
  return G.live_left + G.players.filter((_, p) => HIDE.has("dr-" + p)).length;
}
function updLeft() { const e = document.querySelector(".ci.lf .led"); if (e) e.textContent = shownLeft(); }
let DEALING = false;             // 주사위·배패 연출 중 (도라 표시패는 아직 안 보이게)
// 배패 연출을 이미 본 국 (새로고침해도 다시 안 보이게)
const dealtKey = () => `mahjong-ai-dealt:${G.record_id}:${G.kyoku_serial}`;
const dealtSeen = () => { try { return localStorage.getItem(dealtKey()) === "1"; } catch (e) { return false; } };
const markDealt = () => { try { localStorage.setItem(dealtKey(), "1"); } catch (e) {} };
let TASK_SYNC = null;            // 끌기 과제(쯔모·리치봉·지불)가 진행 중일 때 다시 그린 뒤 표시를 되살리는 함수       // 손패를 끄는 도중 다시 그려질 때 부를 함수
let DRAW_AT = null;              // 끼워 넣은 쯔모패가 지금 몇 번째인지 (같은 패가 손에 있어도 구분)
let DROP_AT = null;              // 방금 손에서 버린 패의 자리 — 결과를 받으면 바로 그 자리를 비운다
let DRAW_IN = null;              // 쯔모패를 손패 사이에 끼워 넣었으면 그 쯔모의 키
const drawKey = (p) => `${G.kyoku_serial}:${(G.events || []).filter((e) => e.t === "draw" && e.p === p).length}`;

function shuffled(a) {
  const o = [...a];
  for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; }
  return o;
}
let AUTO_TG = false; try { AUTO_TG = localStorage.getItem("mj-phone-autotsumogiri") === "1"; } catch (e) {}      // '리치 후 쯔모기리'
let DRAW_QUIT = null;            // 쯔모패를 끌어오기를 기다리는 중일 때, 대신 저절로 가져오게 하는 함수
// 리치한 뒤 뽑은 패를 버리는 것밖에 할 수 없나 (쯔모·안깡·북이 되면 물어봐야 하므로 아니다)
function onlyTsumogiri(g) {
  const c = g && g.calc; if (!AUTO_TG || !c || g.waiting.kind !== "human_turn" || g.tile_mode !== "random" || c.player !== viewSeat()) return false;
  const P = g.players[c.player]; return !!P.riichi && !!P.draw && c.actions.length > 0 && c.actions.every((a) => a.id === "discard " + P.draw);
}
function setAutoTG(v) {
  AUTO_TG = v; try { localStorage.setItem("mj-phone-autotsumogiri", v ? "1" : "0"); } catch (e) {}
  if (!G) return;
  if (v && DRAW_QUIT && G.players[viewSeat()].riichi) DRAW_QUIT();
  if (!BUSY) { render(); schedule(); }
}
// 되돌린 자리가 저절로 쯔모기리할 차례면 또 지나가 버리므로, 내가 정말로 고른 곳이 나올 때까지 더 되돌린다
async function undoState() {
  let g = await api("/api/game/undo", {});
  while (g.can_undo && onlyTsumogiri(g)) g = await api("/api/game/undo", {});
  return g;
}
// 서버 손패(정렬됨)를 내가 놓은 순서에 맞춘다: 남아 있는 패는 그 자리 그대로, 새로 들어온 패는 오른쪽 끝에
let AUTO_SORT = false; try { AUTO_SORT = localStorage.getItem("mj-phone-autosort") === "1"; } catch (e) {}      // '항상 정리'
function myOrder(hand) {
  if (AUTO_SORT && !DEALING) { DRAW_IN = null; DRAW_AT = null; return (MY_ORDER = sortTiles(hand)); }
  const pool = {};
  hand.forEach((t) => (pool[t] = (pool[t] || 0) + 1));
  const out = [];
  for (const t of MY_ORDER || []) if (pool[t] > 0) { out.push(t); pool[t]--; }
  for (const t of hand) if (pool[t] > 0) { out.push(t); pool[t]--; }
  MY_ORDER = out;
  return out;
}

const SPEEDS = { slow: 1.7, normal: 1, fast: 0.4 };
const SIDE_ANGLE = [0, -90, 180, 90];   // 아래 · 오른쪽(하가) · 위(대면) · 왼쪽(상가)
// 창이 가려져 있으면(다른 탭·최소화·완전히 덮임) 브라우저가 화면 갱신을 멈춘다 → 연출은 기다리지 않고 건너뛰어 대국은 계속 진행한다
const away = () => document.hidden;
const sleep = (ms) => away() ? Promise.resolve() : new Promise((r) => { const end = () => { clearTimeout(t); document.removeEventListener("visibilitychange", end); r(); }; const t = setTimeout(end, ms * SPEED); document.addEventListener("visibilitychange", end); });
const orAway = (p, ms) => away() ? Promise.resolve() : Promise.race([p, new Promise((r) => { document.addEventListener("visibilitychange", r, { once: true }); setTimeout(r, ms); })]);
const frame = () => orAway(new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), 400);

function hash(s) { let x = 2166136261; for (const c of s) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619) >>> 0; } return x; }
function viewSeat() { const i = G.players.findIndex((p) => p.kind === "human"); return i >= 0 ? i : 0; }
function posOf(p) { const n = G.mode, rel = (p - viewSeat() + n) % n; return n === 3 && rel === 2 ? 3 : rel; }
const tableMeld = (m, p) => meldFacing(m, posOf(p), m.from != null ? posOf(m.from) : null);
function seatAtPos(pos) { for (let p = 0; p < G.mode; p++) if (posOf(p) === pos) return p; return null; }

// 탁 위의 패: 실제 탁처럼 자리 방향 그대로 놓인다 (맞은편 강은 거꾸로, 옆 사람은 90도, 가로로 눕힌 패는 글씨도 눕는다)
function bTile(t, size, extra) { return tileEl(t, size, extra); }
function backTile(size) { const e = tileEl("1z", size, "back"); e.innerHTML = ""; e.removeAttribute("title"); return e; }
// 2.5D: 남의 손패 — 세워 둔 패가 차지하는 바닥 자리 (패 너비 × 두께). 모양은 table3d.js 가 그린다
function standTile() { return h("div", "st3"); }

// ---------------------------------------------------------------- 패산
// 더미(2장 쌓음)를 시계방향 고리로 놓는다: 아래 → 왼쪽 → 위 → 오른쪽. 각 변은 주인 기준 오른쪽 끝부터.
// 주사위로 자를 곳을 정하고, 거기서 시계방향으로 쯔모, 반대쪽 7더미(3인 9더미)가 왕패.
// 왕패: 자른 곳(개문 위치)에서부터 영상패 → 3번째 더미 윗장이 도라표시패(3인은 5번째) → 깡도라는 그 안쪽(자른 곳 반대쪽)으로.
// 뒷도라는 표시패 아래 패. 영상패를 가져가면 산 끝(해저) 쪽 패가 왕패로 넘어가 왕패는 늘 14장(3인 18장).
function wallLayout(g) {
  const n = g.mode, N = n === 4 ? 136 : 108, DS = n === 4 ? 7 : 9, R = n === 4 ? 2 : 4;
  const S = N / 2, ringPos = [0, 3, 2, 1];
  const per = ringPos.map((_, j) => Math.floor(S / 4) + (j < S % 4 ? 1 : 0));
  const seg = {}; let acc = 0;
  ringPos.forEach((pos, j) => { seg[pos] = { start: acc, len: per[j] }; acc += per[j]; });
  const hs = hash(`${g.record_id}:${g.kyoku_serial}`);
  const d1 = 1 + (hs % 6), d2 = 1 + (Math.floor(hs / 7) % 6), dice = d1 + d2;
  // 이번 국 친의 산을 1로 하고 반시계(친 → 오른쪽 → 맞은편 → 왼쪽)로 주사위 눈만큼 센 산을 자른다.
  // 5·9 = 친, 2·6·10 = 오른쪽, 3·7·11 = 맞은편, 4·8·12 = 왼쪽. 3인은 빈 자리 앞 산도 한 변으로 센다
  const cutPos = (posOf(g.dealer) + dice - 1) % 4;
  const owner = seatAtPos(cutPos);                          // 빈 자리면 null
  const sg = seg[cutPos];
  const b = (sg.start + Math.min(dice, sg.len - 1)) % S;
  const L = S - DS;
  const live = Array.from({ length: L }, (_, j) => (b + j) % S);
  const dead = Array.from({ length: DS }, (_, i) => (b - 1 - i + S * 2) % S);     // dead[0] = 자른 곳 바로 옆
  // 영상패 q 번째가 놓인 더미 자리. 윗장(짝수 번째)은 집기 쉽게 자른 쪽 옆 빈자리 바닥에 내려놓는다
  // (첫 장은 배패로 빈 live[0] 자리, 그다음은 앞서 다 가져간 영상패 더미 자리)
  const rinAt = (q) => q % 2 ? dead[q >> 1] : q ? dead[(q >> 1) - 1] : live[0];
  return { n, S, DS, R, seg, live, dead, rinAt, L, dice: [d1, d2], owner, cutPos };
}

let LOWERING = null;             // 지금 막 내려놓는 중인 영상패 번호 (날아가는 동안은 아직 더미 위에 있는 것으로 그린다)
// 다음 영상패(윗장)를 더미에서 집어 옆 바닥에 내려놓는다
async function lowerRinshan(W, rc) {
  if (rc % 2 || rc >> 1 >= W.R) return;
  const a = document.getElementById("wk-" + W.dead[rc >> 1]), b = document.getElementById("wk-" + W.rinAt(rc));
  const t = a && a.querySelector(".lt");
  if (t && b) {
    t.remove(); b.classList.remove("gone");
    await flyTiles([null], rectC(a), rectC(b), 260, { src: a, dst: b, lv: [1], dlv: 0, size: "xs", seat: W.cutPos });
    if (!b.querySelector(".lb")) b.append(h("div", "lb")); b.classList.add("dead");
    SFX.tile();
  }
}

// 지금 상태에서 각 더미에 남은 패. full=true 면 배패 전(가득 찬 산)
function wallFill(g, W, full) {
  const top = Array(W.S).fill(true), bot = Array(W.S).fill(true), faceTop = {}, faceBot = {};
  const dead = new Set(W.dead);
  if (full) for (let i = 0; i < (DEALING ? DEAL.q : 0); i++) { const st = W.live[Math.floor(i / 2)]; if (i % 2 === 0) top[st] = false; else bot[st] = false; }
  if (!full) {
    const all = g.events || [], evs = WALL_SEEN == null ? all : all.slice(0, WALL_SEEN);
    const draws = (l) => l.filter((e) => e.t === "draw").length, left = g.live_left + draws(all) - draws(evs);
    const rc = evs.filter((e) => e.t === "draw" && e.rinshan).length;
    const cs = Math.max(0, 2 * W.L - left - rc);
    for (let q = 0; q < cs; q++) { const st = W.live[Math.floor(q / 2)]; if (q % 2 === 0) top[st] = false; else bot[st] = false; }
    for (let q = 0; q < rc; q++) { const st = W.dead[Math.floor(q / 2)]; if (q % 2 === 0) top[st] = false; else bot[st] = false; }       // 영상패
    for (let q = 0; q < rc; q++) dead.add(W.live[W.L - 1 - Math.floor(q / 2)]);   // 산 끝(해저 쪽) 패가 왕패가 됨 → 14장 유지
  }
  // 내려놓은 영상패: 다음에 뽑을 것이 윗장이면 그 더미에서 빼서 옆 바닥에
  if (!full || DEAL.low) {
    const evs = full ? [] : (WALL_SEEN == null ? g.events || [] : (g.events || []).slice(0, WALL_SEEN)), rc = evs.filter((e) => e.t === "draw" && e.rinshan).length;
    if (rc % 2 === 0 && rc >> 1 < W.R && LOWERING !== rc) { top[W.dead[rc >> 1]] = false; bot[W.rinAt(rc)] = true; dead.add(W.rinAt(rc)); }
  }
  g.dora.forEach((t, i) => { if (W.dead[W.R + i] != null) faceTop[W.dead[W.R + i]] = t; });
  (g.ura || []).forEach((t, i) => { if (W.dead[W.R + i] != null) faceBot[W.dead[W.R + i]] = t; });
  return { top, bot, faceTop, faceBot, dead };
}

// 이번 국 k 번째 이벤트(쯔모)가 어느 더미에서 왔나
function drawSourceStack(g, W, evIndex) {
  const evs = g.events;
  let normal = 0, rin = 0;
  for (let i = 0; i < evIndex; i++) if (evs[i].t === "draw") { if (evs[i].rinshan) rin++; else normal++; }
  if (evs[evIndex].rinshan) return W.rinAt(rin);
  const q = 13 * g.mode + normal;
  return W.live[Math.min(W.L - 1, Math.floor(q / 2))];
}

// 쯔모 한 장이 산을 떠나는 순간: 화면의 산에서 그 패만 뺀다. 돌려주는 값 = 윗장(1)이었나 아랫장(0)이었나 (날아가기 시작하는 높이)
function takeFromWall(idx, W) {
  const st = drawSourceStack(G, W, idx), e = document.getElementById("wk-" + st), rinshan = G.events[idx].rinshan;
  WALL_SEEN = idx + 1;
  if (rinshan) {                    // 영상패를 뽑으면 산 끝 더미가 왕패로 넘어간다
    const rc = G.events.slice(0, idx + 1).filter((x) => x.t === "draw" && x.rinshan).length;
    document.getElementById("wk-" + W.live[W.L - 1 - Math.floor((rc - 1) / 2)])?.classList.add("dead");
  }
  if (!e) return 1;
  const t = e.querySelector(".lt") || e.querySelector(".lb"), lv = e.querySelector(".lt") && e.querySelector(".lb") ? 1 : 0;
  t?.remove();
  if (!e.querySelector(".lt,.lb,.face")) e.classList.add("gone");
  return lv;
}

// 점봉 상자의 내용. 모든 자리가 실제 개수를 기억한다
function stickBox(p) {
  const t = trayOf(p), box = h("div", "sbox"); box.dataset.p = p;
  for (const v of STICKS) {          // 다섯 종류를 늘 같은 자리에 (없는 종류는 흐리게 ×0)
    const r = h("div", "tk" + (t[v] ? "" : " empty")), st = h("span", "pst v" + v); st.dataset.v = v;
    r.append(h("span", "vl", v.toLocaleString()), st, h("span", "cnt", "×" + t[v])); box.append(r);
  }
  loanRows(box, p);
  return box;
}
// 점봉이 오가는 곳: 내 점봉 판이 열려 있으면 그 판, 아니면 점봉 단추 / 상대는 이름 카드
const boxOf = (p) => (p === viewSeat() && document.getElementById("tray")) || document.getElementById("bx-" + p) || document.getElementById("sc-" + p);

// ---------------------------------------------------------------- 휴대폰 화면: 상대 카드 · 손패 줄 · 점봉 판 · 도라
let TRAY = null;                 // 내 점봉 판: null(닫힘) · "view"(구경) · "pay"(낼 차례)
let TRAY_AUTO = null;            // '알아서 내기' 를 눌렀을 때 부를 함수
const HAND_W = { s: 34, m: 38, l: 43 };
let HAND_SIZE = "m"; try { HAND_SIZE = localStorage.getItem("mj-phone-hand") || "m"; } catch (e) {}
let HTS = 1.1;                   // 내 손패의 패 배율 (--ts). 패 너비 = 34px × HTS
// 손패 한 장의 너비: 고른 크기로 하되, 14장과 양옆 단추가 화면에 다 들어가게
function sizeHand() {
  const W = innerWidth - MJ.inset.l - MJ.inset.r, w = Math.min(HAND_W[HAND_SIZE] || 38, (W - 144) / 14 - 1);
  HTS = w / 34; const D = document.documentElement.style;
  D.setProperty("--hts", HTS); 
  // 손패 줄 아래 여백. 화면 끝에서 시작한 손가락은 iOS 가 가져가므로(가로: 홈으로, 세로: 뒤로) 손패를 그 구역 위에 둔다
  const pad = MJ.turned ? 14 : Math.max(6, MJ.inset.b);
  D.setProperty("--pad", pad + "px"); D.setProperty("--dock", Math.round(46 * HTS + 8 + pad) + "px");
}
const faceOf = (name) => { const m = /^(\p{Extended_Pictographic}\uFE0F?)\s*(.*)$/u.exec(name); return m ? [m[1], m[2]] : [name.slice(0, 1), name]; };
// 리치가 통과됐고(선언패에 론이 없었고) 그 연출까지 지나갔나
const riShown = (P, p) => !!P.riichi && !HIDE.has("rst-" + p);
// 선언패는 나왔지만 아직 통과되지 않았나 (그 패를 부를지 고르는 동안 등)
function riDeclared(P, p) {
  if (riShown(P, p) || G.result) return false;
  const ds = (G.events || []).filter((e) => e.t === "discard" && e.p === p), i = ds.findIndex((e) => e.riichi);
  return i >= 0 && !HIDE.has(`rv-${p}-${i}`);
}
function seatCard(p, badges) {
  const P = G.players[p], [face, name] = faceOf(P.name), e = h("button", `pcard c${posOf(p)}` + (G.turn === p && !G.result && !DEALING ? " act" : "") + (riShown(P, p) ? " ri" : ""));
  e.id = "bx-" + p;
  const top = h("span", "pt"); top.append(h("i", null, face), h("b", null, name));
  const mid = h("span", "ps", (SCORE ? SCORE[p] : P.score).toLocaleString()); mid.id = "hs-" + p;
  const bot = h("span", "pb"); bot.append(h("span", "wd" + (P.dealer ? " on" : ""), WIND_KO[P.wind] + (P.dealer ? " 친" : "")));
  if (riShown(P, p)) bot.append(h("span", "badge", "리치")); else if (riDeclared(P, p)) bot.append(h("span", "badge dec", "리치 선언")); badges.forEach((x) => bot.append(x));
  e.append(top, mid, bot);
  e.onclick = () => { if (TASK_SYNC && TRAY === "pay") return; showDiff(p); DIFF_T = setTimeout(clearDiff, 3500); sticksPop(p, e); };
  return e;
}
// 상대 카드를 누르면: 그 사람 기준 점수 차이 + 가진 점봉
let POP_T = null;
function sticksPop(p, at) {
  closePop(); const b = stickBox(p); b.id = "spop"; b.classList.add("pop"); b.prepend(h("div", "poph", `${G.players[p].name} 의 점봉`)); document.body.append(b);
  const r = at.getBoundingClientRect(), L = MJ.inset.l + 6, w = b.offsetWidth;
  b.style.left = Math.max(L, Math.min(innerWidth - MJ.inset.r - 6 - w, r.left < innerWidth / 2 ? r.right + 8 : r.left - 8 - w)) + "px"; b.style.top = Math.max(6, Math.min(innerHeight - b.offsetHeight - 8, r.top)) + "px";
  POP_T = setTimeout(closePop, 3500);
}
function closePop() { clearTimeout(POP_T); document.getElementById("spop")?.remove(); }
window.addEventListener("pointerdown", (e) => { if (!(e.target.closest && e.target.closest("#spop"))) closePop(); }, true);
// 도라 표시패 (탁 위의 것은 작으니 왼쪽 위에 크게 한 번 더). 아직 안 뒤집은 것은 뺀다
function updDora() {
  const box = $("#dora"); if (!box) return; box.innerHTML = ""; if (!G || !G.dora) return;
  const W = wallLayout(G), l = DEALING && !DEAL.diced ? [] : G.dora.filter((_, i) => !HIDE.has("ind-" + W.dead[W.R + i]));
  box.classList.toggle("many", l.length > 3); if (!l.length) return;
  const row = h("div"); l.forEach((t) => row.append(tileEl(t, "sm"))); box.append(h("span", null, "도라 표시"), row);
}
// 내 점봉 판을 연다/닫는다 (탁을 다시 그리지 않고)
function setTray(mode) {
  TRAY = mode; document.getElementById("tray")?.remove(); document.getElementById("bx-" + viewSeat())?.classList.toggle("on", !!mode);
  if (!mode) return;
  const me = viewSeat(), b = stickBox(me); b.id = "tray"; b.classList.add("tray", mode);
  b.querySelectorAll(".pst[data-v]").forEach((e) => { e.parentElement.id = "tk-" + e.dataset.v; e.parentElement.dataset.v = e.dataset.v; });
  if (TRAY_AUTO) { const a = h("button", "auto", "알아서 내기"); a.onclick = () => TRAY_AUTO && TRAY_AUTO(); b.append(a); }
  $("#hud").append(b);
}

// ---------------------------------------------------------------- 그리기
function render(opts = {}) {
  if (DEALING) opts = { ...opts, fullWall: true, noBar: true, dealing: true, diceHidden: !DEAL.diced };
  const tb = $("#tb");
  tb.innerHTML = "";
  const hud = $("#hud"); hud.innerHTML = ""; sizeHand();
  document.querySelectorAll(".toverbox").forEach((e) => e.remove());
  tb.classList.toggle("d25", D25);
  if (!D25 || !G) T3D.detach();
  // 탁 바닥(펠트·패산·강·부로·점봉): 2.5D 에서는 이 판만 비스듬히 눕힌다. 결과 창·버튼·안내·내 손패는 판 밖(바로 선 채)
  const plane = h("div", "plane"); plane.id = "plane";
  tb.append(plane);
  if (!G) {
    tb.append(notice("진행 중인 대국이 없습니다", "새 대국을 만들 때 '패 진행: 🎲 랜덤 패산'을 고르면 바로 이 손탁 화면으로 옵니다.",
      [["새 대국 만들기", () => (go("/?setup=1"))]]));
    return;
  }
  $("#info").textContent = `${G.rules_name} ${G.mode}인`; updDora(); syncSticks();
  document.body.classList.toggle("setb", G.kyoku_serial % 2 === 0);   // 패 두 벌을 국마다 번갈아 (노랑 / 파랑)
  // 랜덤 패산 대국 중에는 AI 손패 보기를 잠근다 (실제 대국처럼)
  const sa = $("#showAI"), lock = G.tile_mode === "random" && !G.over;
  sa.checked = lock ? false : sa.checked; sa.disabled = lock;
  sa.parentElement.style.opacity = lock ? ".45" : ""; sa.parentElement.title = lock ? "랜덤 패산 대국 중에는 볼 수 없습니다" : "";
  const W = wallLayout(G), F = wallFill(G, W, opts.fullWall);
  const n = G.mode, me = viewSeat();
  const evs = G.events || [];
  const riichiThis = new Set(evs.filter((e) => e.t === "riichi").map((e) => e.p));
  const res = G.result;
  const reveal = new Set();
  if (res && res.type === "win") res.wins.forEach((w) => reveal.add(w.player));
  const folded = new Set();                       // 유국: 노텐이라 손패를 엎은 사람
  if (!DEALING) declList().slice(0, DECL_N).forEach((d) => (d.tenpai ? reveal : folded).add(d.p));

  // 가운데
  // 전자탁 가운데 판: 검은 유리 판에 LED 표시 — 국, 본장·공탁·남은 패 카운터, 주사위 돔. 자리마다 점수 창은 아래 자리 쪽에.
  const c = h("div", "tcenter");
  const [rw, rn] = [G.round_label.slice(0, 1), (G.round_label.match(/\d+/) || [""])[0]];
  const rl = h("div", "rl");
  rl.append(h("span", "rw", rw), h("span", "led big", rn), h("span", "rk", "국"));
  c.append(rl);
  // 화료 직후엔 서버의 공탁이 이미 0 이므로, 연출이 끝날 때까지는 걷어 가는 양에서 센다 (날아간 만큼 POOL_LEFT 가 준다)
  const onTable = res && res.type === "win" && REVEAL_RESULT !== true ? res.wins.reduce((a, w) => a + (w.sticks || 0), 0) / 1000 : G.sticks;
  const carried = POOL_LEFT != null ? POOL_LEFT : Math.max(0, onTable - [...riichiThis].filter((p) => G.players[p].riichi).length);
  const ctr = h("div", "ctr");
  const item = (lab, val, cls = "") => { const d = h("div", "ci " + cls); d.append(h("span", "led", String(val)), h("span", "lab", lab)); return d; };
  ctr.append(item("본장", G.honba, "hb"));
  const pi = item("공탁", carried, "kt"); pi.id = "pool";       // 공탁 리치봉이 모이는 곳 (점봉이 여기로 날아온다)
  ctr.append(pi, item("남은 패", shownLeft(), "lf"));
  c.append(ctr);
  // 자동탁처럼 가운데 둥근 투명 돔 안에 주사위 두 개
  const dome = h("div", "dome"); dome.id = "dome";
  const dv = opts.diceHidden ? [DOME_LAST[0], DOME_LAST[1]] : W.dice;
  dome.append(dieEl(dv[0]), dieEl(dv[1]));
  dome.children[0].style.transform = "rotate(-12deg)"; dome.children[1].style.transform = "rotate(18deg)";
  c.append(dome);
  plane.append(c);
  if (D25) T3D.setDice(dv);

  // 패산: 네 변 (3인도 네 변에 쌓는다)
  for (let pos = 0; pos < 4; pos++) {
    const side = h("div", `tside p${pos}`), ang = SIDE_ANGLE[pos];
    const wall = h("div", "twall");
    const sg = W.seg[pos];
    for (let s = sg.len - 1; s >= 0; s--) {
      const st = sg.start + s;
      const e = h("div", "stk"); e.id = "wk-" + st;
      const ft = F.faceTop[st], fb = F.faceBot[st];
      if (F.bot[st] || fb) {
        if (fb) {
          const u = bTile(fb, "xs", "face ura"); u.id = "ura-" + st;
          if (HIDE.has(u.id)) u.classList.add("hidden-until");
          e.append(h("div", "lb"), u);
        } else e.append(h("div", "lb"));
      }
      if (ft) {
        const f = bTile(ft, "xs", "face top"); f.id = "ind-" + st;
        if (HIDE.has(f.id) || opts.diceHidden) f.classList.add("hidden-until");
        e.append(f);
        if (opts.diceHidden) e.append(h("div", "lt pre"));     // 주사위 전: 도라 표시패도 아직 엎어 둔 채
      } else if (F.top[st]) e.append(h("div", "lt"));
      if (!F.top[st] && !F.bot[st] && !ft && !fb) e.classList.add("gone");
      if (F.dead.has(st) && !opts.diceHidden) e.classList.add("dead");   // 주사위 전엔 어디가 왕패인지 모른다
      wall.append(e);
    }
    side.append(wall);
    plane.append(side);
  }

  // 자리
  for (let p = 0; p < n; p++) {
    const P = G.players[p], pos = posOf(p), ang = SIDE_ANGLE[pos];
    const act = G.turn === p && !res && !DEALING;
    const side = h("div", `tside p${pos}` + (act ? " act" : "") + (riShown(P, p) && !res ? " ri" : "")); side.id = "sd-" + p;
    // 점수 · 리치봉
    const sc = h("div", "tscore" + (P.dealer ? " dealer" : ""));
    const rs = h("div", "rspot"); rs.id = "rs-" + p;
    if (P.riichi && !(res && res.type === "win" && REVEAL_RESULT)) { const st = h("span", "pst"); st.id = "rst-" + p; if (HIDE.has(st.id)) st.classList.add("hidden-until"); rs.append(st); }
    const sv = h("b"); sv.id = "sc-" + p; sv.textContent = (SCORE ? SCORE[p] : P.score).toLocaleString();
    // 전자탁 점수 창: 바람 램프(친이면 켜짐) + 차례 표시등 + LED 숫자
    const line = h("div", "line");
    const lamp = h("span", "lamp" + (P.dealer ? " on" : ""), WIND_KO[P.wind]); lamp.title = P.dealer ? "친" : "";
    const lcd = h("span", "lcd"); sv.classList.add("led"); lcd.append(sv);
    // 전자탁처럼 점수 창을 누르고 있으면 이 자리 기준 점수 차이가 다른 창에 뜬다 (톡 누르면 잠깐)
    lcd.title = "누르고 있으면 이 자리 기준 점수 차이";
    lcd.onpointerdown = (e) => { e.preventDefault(); showDiff(p); };
    line.append(lamp, lcd, h("span", "tled"));
    sc.append(rs, line);
    side.append(sc);
    // 자동탁의 자리별 주사위 버튼 (가운데 판의 내 쪽 오른쪽 모서리)
    const db = h("button", "dbtn"); db.id = "db-" + p; db.title = P.dealer ? "친: 주사위 굴리기" : "주사위 버튼 (친만 누를 수 있음)";
    db.tabIndex = -1;
    side.append(db);
    // 강
    const river = h("div", "triver"); river.id = "rvbox-" + p;
    // 실제 탁처럼 남이 울어 간 패는 강에 남기지 않는다. 막 울린 패만(연출 중) 잠깐 놓였다가 부른 사람 쪽으로 날아간다.
    // 리치 선언패를 울려 가면 그다음 버림패를 옆으로 눕힌다.
    let row = null, vis = 0, carrySide = false;
    P.discards.forEach((d, i) => {
      const id = `rv-${p}-${i}`;
      const pending = d.cl && (HIDE.has(id) || TAKENP.has(id));
      if (d.cl && !pending) { if (d.rc) carrySide = true; return; }
      const side = d.rc || (carrySide && !d.cl);
      if (side && !d.rc) carrySide = false;
      if (vis % 6 === 0) { row = h("div", "row"); river.append(row); }
      vis++;
      const e = bTile(d.t, "sm", `${side ? "side" : ""} ${d.ts ? "tg" : ""}`);
      e.id = id;
      if (pending) e.classList.add("takenpend");
      if (HIDE.has(e.id)) e.classList.add("hidden-until");
      row.append(e);
    });
    side.append(river);
    // 손패 · 부로 (이름은 탁 밖의 카드에)
    const hr = h("div", "thand"); hr.id = "th-" + p;
    const hand = h("div", "hand"); hand.id = "hd-" + p;
    const fold = folded.has(p);
    const open = !fold && p === me || reveal.has(p) || (G.tile_mode !== "random" && $("#showAI").checked);
    // 후리텐(버림패 · 동순 · 리치 후): 내 것은 늘, 다른 자리는 손패가 보일 때만. 유국 결과에서는 그때의 기록으로
    const fk = res && res.type === "draw" && reveal.has(p) ? (res.furiten || {})[String(p)] : P.furiten_kinds;
    const furi = fk && fk.length && open ? [furitenBadge(fk)] : [];
    const big = p === me;
    // 쯔모패가 아직 손에 안 들어왔으면(산에서 끌어오기 전·날아오는 중) 어떤 패를 낼 수 있는지 표시하지 않는다 — 뽑기 전 스포 방지
    const drawPending = HIDE.has("dr-" + p) || PEND_STACK != null;
    const acts = (!drawPending && G.calc && G.calc.player === p && G.waiting.kind === "human_turn") ? G.calc.actions.map((a) => a.id) : [];
    const mkTile = (t, isDraw, idx) => {
      if (fold && !open) {                        // 엎은 손패. 내 것은 막 엎기 직전(FOLDING) 탁 위에 세워 보인 뒤 넘긴다
        if (D25 && FOLDING && p === me) { const e = standTile(); e.dataset.t = t; if (FOLDING === "fly") e.classList.add("hidden-until"); return e; }
        const e = backTile(D25 ? "sm" : big ? "" : "xs"); delete e.dataset.t; if (D25 && p === me) e.dataset.t = t;
        e.classList.add("foldt"); if (FOLD_NOW === p) e.classList.add("now"); return e;
      }
      if (!open) return D25 ? standTile() : backTile("sm");
      const e = bTile(t, big ? "" : D25 ? "sm" : "xs", isDraw ? "hl" : "");
      if (isDraw) e.classList.add("sepdraw");
      if (p !== me) return e;
      const id = (RIICHI ? "riichi " : "discard ") + t;
      // 리치 후에는 방금 뽑은 패만 낼 수 있다 (손패의 같은 패는 낼 수 없음)
      const locked = P.riichi && !isDraw;
      const can = !locked && acts.includes(id);
      if (acts.length && !locked) e.classList.add(can ? "click" : "dim");
      // 끌기: 내 강에 놓으면 버림(버릴 수 있을 때), 손패 안에 놓으면 자리 옮기기. 누르기만 해서는 버리지 않는다 (실수 방지)
      e.onpointerdown = (ev) => handDrag(ev, e, p, can ? id : null, t, isDraw ? -1 : idx);
      return e;
    };
    // 배패 중(dealShown): 아직 산에서 안 온 패는 숨겨 두었다가 묶음이 도착할 때마다 그만큼 보인다 (모든 자리)
    const drawIn = p === me && !AUTO_SORT && P.draw && DRAW_IN === drawKey(p);
    const order = p === me ? myOrder(drawIn ? [...P.hand, P.draw] : P.hand) : P.hand;
    let drawMarked = false;
    const drawIdx = drawIn ? (order[DRAW_AT] === P.draw ? DRAW_AT : order.lastIndexOf(P.draw)) : -1;
    order.forEach((t, i) => {
      const e = mkTile(t, false, i);
      if (opts.dealing && i >= DEAL.got[p]) e.classList.add("hidden-until", "deal-pend");
      if (drawIn && !drawMarked && i === drawIdx) { e.id = "dr-" + p; e.classList.add("drawn"); drawMarked = true; }
      hand.append(e);
    });
    const mineDock = p === me && !fold;               // 내 손패는 탁이 아니라 화면 아래의 손패 줄에
    if (P.draw && !drawIn) {
      const d = mkTile(P.draw, true); d.id = "dr-" + p;
      if (HIDE.has(d.id)) d.classList.add("hidden-until");
      if (mineDock) { const sl = h("div", "tslot"); sl.id = "slot"; sl.append(d); hand.append(sl); } else hand.append(h("span", "gap"), d);
    } else if (mineDock && !drawIn && P.hand.length % 3 === 1) { const sl = h("div", "tslot"); sl.id = "slot"; hand.append(sl); }       // 쯔모패가 들어올 자리는 늘 비워 둔다
    hr.append(hand);
    if (!mineDock) side.append(hr);
    if (p !== me) hud.append(seatCard(p, furi));
    // 뽑은 북(북도라): 강 오른쪽 빈자리에 패를 따로 내놓는다
    const kb = DEALING ? null : kitaBox(P.kita, "sm", bTile);
    if (kb) {
      kb.classList.add("tkita");
      [...kb.querySelectorAll(".tile")].forEach((e, i) => { e.id = `kt-${p}-${i}`; if (HIDE.has(e.id)) e.classList.add("hidden-until"); });
      if (!kb.querySelector(".tile:not(.hidden-until)")) kb.classList.add("kwait");      // 첫 북이 날아오는 중이면 틀도 아직
      side.append(kb);
    }
    // 부로: 상대는 탁 구석에(첫 부로가 맨 아래, 다음은 그 위로), 내 것은 손패 줄의 쯔모 자리 오른쪽에
    const corner = h("div", mineDock ? "dmelds" : "tcorner"); corner.id = "cn-" + p;
    const ms = h("div", "melds" + (!mineDock && P.melds.length > 3 ? " four" : ""));      // 네 번째는 옆 칸에 (위로 더 쌓으면 패산을 덮음)
    P.melds.forEach((m) => ms.append(meldEl(tableMeld(m, p), "sm", { label: false, fromName: m.from != null ? G.players[m.from].name : null, tile: bTile })));
    corner.append(ms);
    if (!mineDock) side.append(corner);
    plane.append(side);
    if (p === me) {
      const dock = h("div", "dock" + (act ? " act" : "")); dock.id = "dock";
      if (mineDock) {
        const sb = h("button", "dbtnx sort", "정리"); sb.onclick = () => sortHand(p); sb.disabled = AUTO_SORT || !(open && P.hand.length > 1 && !DEALING && !declList().length);
        const tg = h("div", "mytag"); if (riShown(P, p)) tg.append(h("span", "badge rb", "리치")); furi.forEach((x) => tg.append(x));
        hr.append(corner); hr.prepend(tg); dock.append(sb, hr);
      }
      const bx = h("button", "dbtnx stick" + (TRAY ? " on" : "")); bx.id = "bx-" + p; bx.append(h("span", "pst v1000"), "점봉");
      bx.onclick = () => { if (TRAY !== "pay") setTray(TRAY ? null : "view"); };
      dock.append(bx); hud.append(dock);
    }
  }
  if (TRAY) setTray(TRAY);
  // 행동 버튼
  if (!opts.noBar) renderBar(hud);
  // 결과 / 종료 / 안내
  if (G.tile_mode !== "random") {
    tb.append(notice("손탁 화면은 랜덤 패산 전용입니다", "지금 대국은 '직접 입력'(오프라인 탁) 방식입니다. 랜덤 패산으로 바꾸면 여기서 계속 칠 수 있습니다.",
      [["🎲 랜덤 패산으로 바꾸기", () => post("/api/game/tile_mode", { mode: "random" })], ["목록 화면으로", () => (go("/?view=list"))]]));
  } else if (G.over && REVEAL_RESULT !== "hold") showOver(finalOverlay());
  else if (res && REVEAL_RESULT === true) showOver(resultOverlay());
  renderSide();
  fitBoard();
  placeWaits();
  if (D25) T3D.attach(tb);
  if (HINT && !document.querySelector(".taskhint")) setHint(HINT);
  if (TASK_SYNC) TASK_SYNC();
  if (DIFF_BASE != null) applyDiff(DIFF_BASE);      // 점수 차이 보는 중이면 다시 그려도 유지
  if (HAND_DRAG_SYNC) HAND_DRAG_SYNC();      // 끌고 있는 도중에 화면이 다시 그려졌으면 끌기를 새 화면에 다시 붙인다
}

function notice(title, text, buttons) {
  const w = h("div", "notice"), b = h("div");
  b.append(h("h3", null, title), h("p", null, text));
  const row = h("div", "row"); row.style.justifyContent = "center"; row.style.gap = "8px";
  buttons.forEach(([l, f]) => { const x = h("button", "primary", l); x.onclick = f; row.append(x); });
  b.append(row); w.append(b);
  return w;
}

function splitTiles(s) {
  const out = []; let digits = "";
  for (const ch of s) { if (/[0-9]/.test(ch)) digits += ch; else { for (const d of digits) out.push(d + ch); digits = ""; } }
  return out;
}
const ACT_KO = { tsumo: "쯔모", ron: "론", pass: "패스", kyuushu: "구종구패 (유국)", pon: "퐁", minkan: "명깡", chi: "치", ankan: "안깡", kakan: "가깡", kita: "북 뽑기" };

function renderBar(tb) {
  const w = G.waiting;
  if (w.kind === "human_declare" && !BUSY && w.player === viewSeat()) {        // 유국: 텐파이를 공개할지 엎을지 (M리그)
    const bar = h("div", "tbar"), go = (v) => post("/api/game/declare", { player: w.player, tenpai: v });
    bar.append(h("div", "ttl", w.ends ? "유국 · 텐파이입니다 — 노텐을 선언하면 이대로 대국이 끝납니다" : "유국 · 텐파이입니다 — 손패를 공개할까요?"));
    const a = h("button", "prim", "텐파이 (공개)"), b = h("button", "", "노텐 (엎기)");
    a.onclick = () => go(true); b.onclick = () => go(false); bar.append(a, b); tb.append(bar);
    return;
  }
  if (!G.calc || !(w.kind === "human_turn" || w.kind === "human_react") || BUSY) return;
  if (autoPass()) return;                          // 곧 저절로 패스하므로 버튼을 잠깐 비추지 않는다
  const p = G.calc.player, acts = G.calc.actions;
  const bar = h("div", "tbar");
  if (w.kind === "human_react") { const t = h("div", "ttl", `${G.players[G.react.from].name} 의 `); t.append(tileEl(G.react.tile, "sm")); if ((G.events || []).filter((e) => e.t === "discard").pop()?.riichi) t.append(h("span", "badge", "리치 선언패")); bar.append(t); }
  const add = (label, cls, f, tiles) => {
    const b = h("button", cls || "");
    b.append(label);
    (tiles || []).forEach((t) => b.append(tileEl(t, "sm")));
    b.onclick = f; bar.append(b);
  };
  const hasRiichi = acts.some((a) => a.id.startsWith("riichi "));
  if (w.kind === "human_turn") {
    if (RIICHI) add("리치 취소", "", () => { RIICHI = false; render(); });
    else if (hasRiichi) add("리치", "prim", () => { RIICHI = true; render(); setHint("<b>리치</b>: 선언하며 버릴 패를 위로 끌어 올리세요"); });
    for (const a of acts) {
      const [v, arg] = a.id.split(" ");
      if (v === "discard" || v === "riichi") continue;
      add(ACT_KO[v], v === "tsumo" ? "win" : "prim", () => doAct(p, a.id), arg ? splitTiles(arg) : null);
    }
    const P = G.players[p];             // 리치 후 쯔모기리: 고를 것이 있어 멈췄을 때, 그냥 버리는 것도 단추로
    if (AUTO_TG && P.riichi && P.draw && acts.some((a) => a.id === "discard " + P.draw) && acts.some((a) => !a.id.startsWith("discard "))) add("버리기 ", "", () => tsumogiri(), [P.draw]);
  } else {
    for (const a of acts) {
      if ($("#noCall").checked && isCall(a.id)) continue;
      const [v, arg] = a.id.split(" ");
      const tiles = (v === "chi" || v === "pon") && arg ? splitTiles(arg) : null;
      add((ACT_KO[v] || v) + " ", v === "ron" ? "win" : v === "pass" ? "" : "prim", () => doAct(p, a.id), tiles);
    }
  }
  if (bar.querySelector("button")) tb.append(bar);
}

function renderSide() {
  const c = $("#seatsCard"); c.innerHTML = "";
  c.append(h("h2", null, "자리"));
  G.players.forEach((P) => {
    const r = h("div"); r.style.cssText = "display:flex;gap:6px;align-items:center;font-size:13px;padding:2px 0";
    r.append(h("b", null, `${WIND_KO[P.wind]}`), h("span", null, P.name),
      h("span", "hint", P.kind === "ai" ? (P.model === P.name ? "" : P.model || "기준봇") : "사람"));
    const s = h("span", null, (SCORE ? SCORE[P.idx] : P.score).toLocaleString()); s.id = "ss-" + P.idx; s.style.marginLeft = "auto"; s.style.fontVariantNumeric = "tabular-nums";
    r.append(s); c.append(r);
  });
  const log = $("#log"); log.innerHTML = "";
  // 결과 연출(뒷도라 까기·점봉 주고받기)이 끝나 결과 창이 뜨기 전에는 이번 국의 결과 줄(화료·뒷도라)을 아직 보여 주지 않는다
  let lines = (G.log || []).slice(-120);
  if (G.result && REVEAL_RESULT !== true) {
    const start = lines.map((l) => /^== .+ 시작 ==$/.test(l)).lastIndexOf(true);
    lines = lines.filter((l, i) => i <= start || !(/^★ /.test(l) || /^뒷도라 표시패/.test(l) || /^유국\. /.test(l) || /쯔모!$|론!$/.test(l)));
  }
  // 내 쯔모패를 아직 산에서 안 가져왔으면(끌어오기 전·배패 중) 진행 기록에서도 그 패는 가린다
  const me = viewSeat();
  if (me != null && (PEND_STACK != null || HIDE.has("dr-" + me))) {
    const mine = G.players[me].name + "(";
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = lines[i].startsWith(mine) && lines[i].match(/^(.+\) (?:쯔모|영상패)) \S+ (\(남은 패산 \d+\))$/);
      if (m) { lines[i] = `${m[1]} ${m[2]}`; break; }
    }
  }
  if (DEALING) {                   // 배패 중에는 이번 국에 일어난 일을 아직 보여 주지 않는다 ("== 동1국 시작 ==" 까지만)
    const start = lines.map((l) => /^== .+ 시작 ==$/.test(l)).lastIndexOf(true);
    if (start >= 0) lines = lines.slice(0, start + 1);
  }
  lines.reverse().forEach((l) => log.append(h("div", logLineClass(l) || null, l)));
}

// 탁을 화면에 맞춘다. 배율은 transform 으로 (CSS zoom 은 Safari 와 Chrome 의 좌표 계산이 다르다)
function fitBoard() {
  sizeHand();
  const b = $("#tb"), wrap = b.parentElement, D = document.documentElement.style, dock = parseFloat(D.getPropertyValue("--dock")) || 60;
  // 보여 줄 위쪽 끝(맞은편에 세운 패의 꼭대기)과 아래쪽 끝(내 앞의 패산). 그 아래는 손패 줄 뒤로 들어간다
  const top = D25 ? T3D.project(400, 26, T3D.STAND)[1] : 6, low = D25 ? T3D.project(400, 694)[1] : 694;
  const W = wrap.clientWidth, H = innerHeight - dock - 5, z = Math.min(1.9, (W + 24) / b.offsetWidth, H / (low - top));
  b.dataset.z = String(z); b.style.transform = `scale(${z})`;
  b.style.marginTop = 3 - top * z + Math.max(0, H - (low - top) * z) / 2 + "px";
  D.setProperty("--z", z); D.setProperty("--iz", 1 / z);
  fitOver();
}
function showOver(o) { const box = h("div", "toverbox"); box.append(o); document.body.append(box); }
function fitOver() {
  const o = document.querySelector(".toverbox .tover"); if (!o) return;
  const wrap = o.parentElement, W = wrap.clientWidth - 16, H = wrap.clientHeight - 12;
  o.style.transform = ""; o.style.maxHeight = "none"; o.style.maxWidth = "";
  const z = Math.max(0.72, Math.min(1, W / o.offsetWidth, H / o.offsetHeight));
  o.style.maxHeight = H / z + "px"; o.style.maxWidth = Math.min(720, W / z) + "px"; o.style.transform = `scale(${z})`;
}
window.addEventListener("resize", () => { if (G) fitBoard(); });
const boardZoom = () => +($("#tb").dataset.z || 1);

// ---------------------------------------------------------------- 결과 창
function resultOverlay() {
  const r = G.result, o = h("div", "tover");
  if (r.type === "win") {
    for (const w of r.wins) {
      const who = G.players[w.player].name;
      const how = w.tsumo ? "쯔모" : `론 ← ${G.players[w.from].name}`;
      o.append(h("h3", null, `🀄 ${who} ${how}`));
      const yk = h("div", "yk");
      splitKita(w.yaku, G.players[w.player].kita).forEach(([nm, hn]) => yk.append(h("span", null, `${nm} ${hn >= 13 ? "역만" : hn + "판"}`)));
      o.append(yk);
      const hand = h("div", "hand");
      w.hand.forEach((t) => hand.append(tileEl(t, "sm")));
      hand.append(h("span", null, " "), tileEl(w.win_tile, "sm", "hl"));
      (w.melds || []).forEach((m) => hand.append(meldEl(tableMeld(m, w.player), "xs", { label: false })));
      o.append(hand);
      o.append(h("div", "ptl", winLine(w)));
    }
    const ind = h("div", "ura"); ind.append("도라 표시 ");
    G.dora.forEach((t) => ind.append(tileEl(t, "xs")));
    if (r.ura && r.ura.length) { ind.append(" · 뒷도라 표시 "); r.ura.forEach((t) => ind.append(tileEl(t, "xs"))); }
    o.append(ind);
  } else {
    o.append(h("h3", null, r.type === "draw" ? "유국" : `유국 (${r.reason})`));
    if (r.type === "draw") {
      const box = h("div", "tps");
      declList().forEach((d) => {
        const tp = h("div", "tprow"); box.append(tp);
        tp.append(h("span", "tn", G.players[d.p].name), h("b", d.tenpai ? "pos" : "", d.tenpai ? "텐파이" : d.folded ? "노텐 선언" : "노텐"));
        if (d.tenpai && (d.waits || []).length) { const w = h("span", "tw"); d.waits.forEach((t) => w.append(tileEl(t, "sm"))); tp.append(w); }
        const fk = d.tenpai && (r.furiten || {})[String(d.p)];
        if (fk) { tp.append(" "); tp.append(furitenBadge(fk)); }
      });
      o.append(box);
    }
  }
  const t = h("table");
  G.players.forEach((P, i) => {
    const tr = h("tr"), d = r.deltas[i];
    tr.append(h("td", null, `${WIND_KO[P.wind]} ${P.name}`), h("td", "r " + (d > 0 ? "pos" : d < 0 ? "neg" : ""), d ? (d > 0 ? "+" : "") + d.toLocaleString() : "0"),
      h("td", "r", P.score.toLocaleString()));
    t.append(tr);
  });
  const L = h("div", "ol"), Rt = h("div", "or"); L.append(...o.childNodes); o.classList.add("cols2"); Rt.append(t); o.append(L, Rt);
  const btns = h("div", "btns");
  const nx = h("button", "primary", G.over ? "최종 결과" : "다음 국 ▶");
  nx.onclick = async () => { if (G.waiting.kind === "result") { if (BUSY || nx.disabled) return; nx.disabled = true; const go = await aiFailGate(G.record_id); nx.disabled = false; if (go) post("/api/game/next"); } else { REVEAL_RESULT = false; render(); } };
  btns.append(nx); Rt.append(btns);
  return o;
}

function finalOverlay() {
  const o = h("div", "tover");
  o.append(h("h3", null, "🏁 대국 종료" + (G.end_reason ? ` — ${G.end_reason}` : "")));
  const t = h("table");
  (G.final || []).forEach((f) => {
    const tr = h("tr");
    tr.append(h("td", null, `${f.rank}위`), h("td", null, f.name), h("td", "r", f.score.toLocaleString()));
    if (f.pt != null) tr.append(h("td", "r " + (f.pt >= 0 ? "pos" : "neg"), (f.pt >= 0 ? "+" : "") + f.pt.toFixed(1) + "pt"));
    t.append(tr);
  });
  o.append(t);
  const sec = Math.max(G.play_seconds || 0, PlayClock.total());
  if (sec) o.append(h("div", "hint", `⏱ 플레이 시간 ${PlayClock.fmt(sec)}`));
  const btns = h("div", "btns");
  const a = h("button", null, "패보 보기"); a.onclick = () => go(`/records#id=${encodeURIComponent(G.record_id)}`);
  const b = h("button", "primary", "새 대국"); b.onclick = () => (go("/?setup=1"));
  btns.append(a, b); o.append(btns);
  return o;
}

// ---------------------------------------------------------------- 애니메이션
const rectC = (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; };

// 날아가는 패·점봉: 크기를 재지 않고(무거운 탁 전체를 다시 계산하지 않게) 가운데 기준으로 놓은 뒤,
// left/top 대신 transform 으로만 움직인다 — 그래픽 카드가 처리해서 배패처럼 한꺼번에 날아도 버벅이지 않는다
// 패를 날린다. 2.5D 면 입체로(o.src/o.dst: 출발·도착 요소, 있으면 그 자세에서 그 자세로), 아니면 평면 요소로
async function flyTiles(tiles, from, to, ms, o = {}) {
  if (away()) return;
  const j = D25 && T3D.fly({ tiles, from, to, ...o }, ms * SPEED);
  if (j) return orAway(j, ms * SPEED + 600);
  const el = (t) => t ? tileEl(t, "sm") : backTile(o.size || "sm");
  let g = el(tiles[0]);
  if (tiles.length > 1) { g = h("div"); g.style.display = "flex"; g.style.gap = "1px"; tiles.forEach((t) => g.append(el(t))); }
  return fly(g, from, to, ms);
}
async function fly(el, from, to, ms, scale) {
  if (away()) return;
  el.classList.add("fly");
  const z = boardZoom();
  el.style.transitionDuration = "0ms";
  el.style.left = from.x + "px"; el.style.top = from.y + "px";
  el.style.transform = `translate(-50%, -50%) scale(${z})`;
  document.body.append(el);
  await frame();
  el.style.transitionDuration = ms * SPEED + "ms";
  el.style.transform = `translate(calc(-50% + ${to.x - from.x}px), calc(-50% + ${to.y - from.y}px)) scale(${z * (scale || 1)})`;
  await sleep(ms);
  el.remove();
}
function show(id) { const e = document.getElementById(id); if (e) e.classList.remove("hidden-until"); if (HIDE.delete(id)) { if (id.startsWith("dr-")) updLeft(); else if (id.startsWith("ind-")) updDora(); } }

// ---------------------------------------------------------------- 주사위
// 주사위 하나: 3×3 칸에 눈을 찍는다 (1은 빨간 큰 눈)
const PIPS = { 1: [4], 2: [2, 6], 3: [2, 4, 6], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
function dieEl(v) {
  const d = h("div", "die");
  for (let i = 0; i < 9; i++) d.append(h("i"));
  setDieFace(d, v);
  return d;
}
function setDieFace(d, v) {
  d.classList.toggle("one", v === 1);
  [...d.children].forEach((c, i) => c.classList.toggle("on", PIPS[v].includes(i)));
}
// 친이 주사위를 굴린다: 내가 친이면(직접 조작일 때) 내 자리의 주사위 버튼(또는 Space)을, AI 친이면 그 자리 버튼이 저절로 눌린다.
// 가운데 돔 안의 주사위가 튀며 구르다 멈추고, 자를 산(왕패 쪽)이 빛난 뒤 도라 표시패가 뒤집힌다.
let DOME_LAST = [3, 4];          // 돔 안에 놓여 있는 (지난) 주사위 눈
async function rollDice(W) {
  const me = viewSeat(), dealer = G.dealer;
  const dname = G.players[dealer].name;
  const btn = document.getElementById("db-" + dealer);
  if (btn) btn.classList.add("lit");
  if (dealer === me && manual()) {
    if (btn) btn.classList.add("rollbtn");
    setHint(`<b>친</b>입니다 — 주사위를 굴려 주세요`);
    await new Promise((res) => {
      const go = () => { window.removeEventListener("keydown", key); res(); };
      const key = (e) => { if (e.code === "Space" || e.key === "Enter") { e.preventDefault(); go(); } };
      if (btn) btn.onclick = go;
      const big = () => { if (document.getElementById("rollBig")) return; const b = h("div", "tbar"), x = h("button", "win", "🎲 주사위 굴리기"); b.id = "rollBig"; x.onclick = go; b.append(x); $("#hud").append(b); };
      big();
      window.addEventListener("keydown", key);
      TASK_SYNC = () => { const b = document.getElementById("db-" + dealer); if (b) { b.classList.add("lit", "rollbtn"); b.onclick = go; } big(); };
    });
    TASK_SYNC = null; document.getElementById("rollBig")?.remove();
    setHint(null);
  } else {
    setHint(`<b>${dname}</b>(친)이 주사위 버튼을 누릅니다`);
    await sleep(550);
  }
  const b2 = document.getElementById("db-" + dealer);
  if (b2) { b2.classList.add("press"); setTimeout(() => b2.classList.remove("press"), 220); }
  // 돔 안에서 빙글빙글: 두 주사위가 돔 가장자리를 따라 돌며 굴러가다, 점점 느려지며 가운데로 모여 멈춘다
  const dome = document.getElementById("dome");
  let lastRattle = 0, stopped = false;
  const roll3d = D25 && dome && T3D.rollDice(W.dice, 1900 * SPEED, (t, now) => {
    if (t < 0.86 && now - lastRattle > 35 + 260 * t * t) { SFX.rattle(1 - t * 0.7); lastRattle = now; }
    else if (t >= 0.9 && !stopped) { stopped = true; SFX.diceStop(); }
  });
  if (roll3d) await orAway(roll3d, 1900 * SPEED + 1500);
  else if (dome) {
    dome.innerHTML = "";
    const A = dieEl(1 + Math.floor(Math.random() * 6)), B = dieEl(1 + Math.floor(Math.random() * 6));
    dome.classList.add("rolling"); dome.append(A, B);
    const T = 1900 * SPEED, t0 = performance.now(), a0 = Math.random() * Math.PI * 2;
    const turns = 3.2 + Math.random() * 0.8;                // 몇 바퀴 도는지
    const restA = [-11, 1, -12], restB = [11, -1, 17];       // 멈춘 자리 [x, y, 각도] — 나란히
    let lastFace = 0, done = false;
    await orAway(new Promise((res) => {
      const frame = (now) => {
        const t = Math.min(1, (now - t0) / T), e = 1 - Math.pow(1 - t, 3);
        const ang = a0 + e * turns * Math.PI * 2;
        const r = 13 * (1 - Math.pow(t, 2.2));              // 처음엔 벽을 따라, 끝으로 갈수록 가운데로
        const wob = Math.sin(now / 45) * (1 - t) * 2;        // 통통 튀는 흔들림
        const k = Math.min(1, Math.max(0, (t - 0.7) / 0.3)); // 마지막 30%: 멈출 자리로 스르르
        const pos = (off, rest, spin) => {
          const x = Math.cos(ang + off) * r, y = Math.sin(ang + off) * r * 0.8 + wob;
          const rot = spin * (1 - e) * 1440 + rest[2] * k;
          return `translate(${x * (1 - k) + rest[0] * k}px, ${y * (1 - k) + rest[1] * k}px) rotate(${rot}deg)`;
        };
        A.style.transform = pos(0, restA, 1);
        B.style.transform = pos(Math.PI, restB, -1.3);
        // 눈은 처음엔 빠르게, 끝으로 갈수록 드물게 바뀌다가 마지막에 정해진 눈으로
        if (t < 0.88 && now - lastFace > 35 + 260 * t * t) {
          setDieFace(A, 1 + Math.floor(Math.random() * 6)); setDieFace(B, 1 + Math.floor(Math.random() * 6)); lastFace = now;
          SFX.rattle(1 - t * 0.7);                           // 달그락
        } else if (t >= 0.88 && !done) { setDieFace(A, W.dice[0]); setDieFace(B, W.dice[1]); done = true; SFX.diceStop(); }
        if (t < 1) requestAnimationFrame(frame); else res();
      };
      requestAnimationFrame(frame);
    }), 1900 * SPEED + 1500);
  }
  DOME_LAST = [...W.dice];
  if (btn) btn.classList.remove("lit", "rollbtn");
  const sum = W.dice[0] + W.dice[1];
  const owner = W.owner, whose = owner == null ? "빈 자리" : G.players[owner].name;
  setHint(`🎲 ${W.dice[0]} + ${W.dice[1]} = <b>${sum}</b> → ${whose}${owner == null ? "" : `(${WIND_KO[G.players[owner].wind] || ""})`}의 산을 오른쪽 끝에서 ${sum}더미 남기고 자릅니다`);
  // 자르는 곳: 왕패 쪽 더미가 잠깐 빛난다
  const cut = W.dead.map((st) => document.getElementById("wk-" + st)).filter(Boolean);
  cut.forEach((e) => e.classList.add("cutglow", "dead"));
  await sleep(900);
  // 도라 표시패를 뒤집는다
  DEAL.diced = true; updDora();
  document.querySelectorAll(".stk .lt.pre").forEach((e) => e.remove());
  document.querySelectorAll('[id^="ind-"].hidden-until').forEach((e) => { e.classList.remove("hidden-until"); e.classList.add("flipin", "glow"); });
  await sleep(800);
  cut.forEach((e) => e.classList.remove("cutglow"));
  setHint(null);
}

async function animDeal() {
  // 가득 찬 산에서 4장씩 3번, 1장씩 1번. 친부터 반시계 순. 내 차례 묶음은 직접 끌어온다(직접 조작일 때).
  const W = wallLayout(G), n = G.mode, me = viewSeat();
  await rollDice(W);
  let q = 0;
  const take = (cnt) => { const sts = []; for (let i = 0; i < cnt; i++, q++) sts.push(W.live[Math.floor(q / 2)]); return sts; };
  const strip = (sts) => { DEAL.q = q; updLeft(); sts.forEach((st, i) => {
    const e = document.getElementById("wk-" + st); if (!e) return;
    const layer = e.querySelector(".lt") || e.querySelector(".lb"); if (layer) layer.remove();
    if (!e.querySelector(".lt,.lb,.face")) e.classList.add("gone");
    else if (e.classList.contains("h2") && !e.querySelector(".lt")) e.classList.replace("h2", "h1");   // 입체 더미 높이도 한 장으로
  }); };
  const reveal = (p, cnt) => { DEAL.got[p] = Math.min(13, DEAL.got[p] + cnt); [...document.querySelectorAll(`#hd-${p} .deal-pend`)].slice(0, cnt)
    .forEach((x) => x.classList.remove("hidden-until", "deal-pend")); };
  const revealMine = (cnt) => reveal(me, cnt);
  for (let round = 0; round < 4; round++) {
    for (let k = 0; k < n; k++) {
      const p = (G.dealer + k) % n, cnt = round < 3 ? 4 : 1;
      const sts = take(cnt);
      const uniq = [...new Set(sts)];
      const src = document.getElementById("wk-" + sts[0]), dst = document.getElementById("hd-" + p);
      if (!src || !dst) continue;
      const block = () => { const b = h("div"); b.style.display = "flex"; b.style.gap = "1px"; for (let i = 0; i < cnt; i++) b.append(backTile("sm")); return b; };
      if (p === me && manual()) {
        setHint(`<b>배패</b> ${round + 1}/4 — 빛나는 산의 ${cnt}장을 누르거나 손패로 끌어오세요`);
        const srcs = uniq.map((st) => document.getElementById("wk-" + st)).filter(Boolean);
        const { at } = await dragTask(srcs, [dst.parentElement], block, { tap: true, also: [".dock .thand"] });
        setHint(null);
        strip(sts);
        await flyTiles(Array(cnt).fill(null), at, rectC(document.getElementById("hd-" + p) || dst), 160, { mine: true });
        revealMine(cnt);
        continue;
      }
      const from = rectC(src), pend = [...dst.querySelectorAll(".deal-pend")].slice(0, cnt);
      strip(sts);
      flyTiles(Array(cnt).fill(null), from, rectC(dst), 260, { src: sts.map((st) => document.getElementById("wk-" + st)), lv: sts.map((_, i) => 1 - (q - cnt + i) % 2),
        dst: p === me ? dst : pend, mine: p === me, seat: posOf(p) }).then(() => reveal(p, cnt));
      await sleep(90);
    }
  }
  await sleep(300);
  for (let p = 0; p < n; p++) reveal(p, 99);
  await lowerRinshan(W, 0); DEAL.low = true;        // 왕패의 첫 영상패를 바닥에 내려놓는다
  // 다 받은 뒤 잠깐 두었다가 정렬
  await sleep(350);
  await animSort();
  MY_ORDER = sortTiles(G.players[me].hand);
  await sleep(150);
}

// 내 손패가 종류·숫자 순으로 제자리를 찾아 미끄러진다 (자리를 바꾼 뒤, 옛 자리에서 새 자리로 움직이는 방식)
async function animSort() {
  const hand = document.getElementById("hd-" + viewSeat());
  if (!hand) return;
  const els = [...hand.children].filter((e) => e.classList.contains("tile") && !e.classList.contains("sepdraw") && !e.classList.contains("hidden-until"));
  const goal = sortTiles(els.map((e) => e.dataset.t));
  if (goal.every((t, i) => els[i].dataset.t === t)) return;       // 이미 정렬됨
  const pool = [...els], order = goal.map((t) => pool.splice(pool.findIndex((e) => e.dataset.t === t), 1)[0]);
  const x0 = new Map(els.map((e) => [e, e.getBoundingClientRect().left]));
  const mark = els[els.length - 1].nextSibling;
  order.forEach((e) => hand.insertBefore(e, mark));
  await slideFrom(order, order.map((e) => x0.get(e)));
  SFX.tile();
}
// 예전 x 자리(x0)에서 지금 자리로 미끄러지게
function slideFrom(els, x0) {
  const ms = 480 * SPEED;
  return orAway(Promise.all(els.map((e, i) => {
    const dx = (x0[i] - e.getBoundingClientRect().left);
    if (!(Math.abs(dx) >= 1)) return null;
    const lift = dx < 0 ? -12 : -4;                               // 오른쪽으로 가는 패가 위로 살짝 넘어간다
    return e.animate([{ transform: `translate(${dx}px, 0)` }, { transform: `translate(${dx / 2}px, ${lift}px)` }, { transform: "translate(0, 0)" }],
      { duration: ms, delay: i * 14 * SPEED, easing: "ease-in-out", fill: "backwards" }).finished.catch(() => {});
  })), ms * 2 + 400);
}
// '항상 정리' 로 순서가 바뀔 때: 다시 그리기 전의 자리를 적어 두었다가, 그린 뒤 새 자리로 미끄러지게
const handXs = () => [...document.querySelectorAll(".dock .hand .tile")].filter((e) => !e.classList.contains("hidden-until")).map((e) => ({ t: e.dataset.t, x: e.getBoundingClientRect().left }));
function slideHand(old) {
  const els = [...document.querySelectorAll(".dock .hand > .tile")];
  return slideFrom(els, els.map((e) => { let b = -1, d = 1e9; const x = e.getBoundingClientRect().left; old.forEach((o, i) => { if (o.t === e.dataset.t && Math.abs(o.x - x) < d) { d = Math.abs(o.x - x); b = i; } }); return b < 0 ? NaN : old.splice(b, 1)[0].x; }));
}
function setAutoSort(v) {
  AUTO_SORT = v; try { localStorage.setItem("mj-phone-autosort", v ? "1" : "0"); } catch (e) {}
  if (!G || DEALING || HAND_DRAG_SYNC || !document.querySelector(".dock .hand")) return;
  const old = handXs(); render(BUSY ? { noBar: true } : {}); if (TASK_SYNC) TASK_SYNC(); if (v) slideHand(old);
}
// 정리 버튼: 내 손패만 다시 놓으므로 AI 가 생각하는 중이든 내가 패를 뽑기 전이든 언제나 된다.
// 순서를 먼저 바꿔 그린 뒤 움직임을 입힌다 (움직이는 사이에 눌러도 새 순서의 패가 눌리게)
async function sortHand(p) {
  if (DEALING || HAND_DRAG_SYNC) return;
  const P = G.players[p], tiles = () => [...document.querySelectorAll(`#hd-${p} > .tile`)].filter((e) => !e.classList.contains("sepdraw"));
  const drawIn = P.draw && DRAW_IN === drawKey(p);                 // 쯔모패를 손패 사이에 끼워 넣어 둔 상태면 그 패도 함께
  const old = tiles().map((e) => ({ t: e.dataset.t, id: e.id, x: e.getBoundingClientRect().left }));
  const next = sortTiles(drawIn ? [...P.hand, P.draw] : P.hand);
  if (old.length === next.length && next.every((t, i) => old[i].t === t)) { toast("이미 정리돼 있습니다"); return; }
  MY_ORDER = next;
  if (drawIn) DRAW_AT = MY_ORDER.lastIndexOf(P.draw);
  render(BUSY ? { noBar: true } : {});
  const els = tiles(), from = els.map((e) => {
    let k = old.findIndex((o) => o.t === e.dataset.t && o.id === e.id); if (k < 0) k = old.findIndex((o) => o.t === e.dataset.t);
    return k < 0 ? NaN : old.splice(k, 1)[0].x;
  });
  await slideFrom(els, from);
  SFX.tile();
}

// 리치 연출 (통과된 뒤): 선언한 사람 쪽에서 띠가 들어와 얼굴·이름과 함께 '리치' 를 크게 보여 주고 지나간다 (소리와 같은 순간).
// 글자를 다 읽을 만큼 지나면 돌려주고, 나가는 움직임은 뒤에서 마저 한다
function riichiFx(p) {
  document.querySelectorAll(".rifx").forEach((e) => e.remove());
  const ms = Math.max(750, 1300 * SPEED), [face, name] = faceOf(G.players[p].name), n = G.players.filter((P, q) => q !== p && riShown(P, q)).length + 1;
  const fx = h("div", `rifx c${posOf(p)}` + (p === viewSeat() ? " me" : "")), band = h("div", "band"), txt = h("div", "tx");
  txt.append(h("b", null, "리치"), h("span", null, name + (n > 1 ? ` · ${n}명째` : "")));
  band.append(h("i", null, face), txt); fx.append(band); fx.style.setProperty("--ms", ms + "ms"); document.body.append(fx);
  setTimeout(() => fx.remove(), ms + 60);
  return new Promise((r) => setTimeout(() => { markRiichi(p); r(); }, ms * 0.72));
}
// 연출이 지나간 뒤부터 계속: 카드와 가운데 점수 창이 붉게 빛난다 (다시 그리지 않고 바로 붙인다)
function markRiichi(p) {
  const c = document.getElementById("bx-" + p), bot = c && c.querySelector(".pb"); document.getElementById("sd-" + p)?.classList.add("ri");
  c?.querySelector(".badge.dec")?.remove();
  if (bot && !c.classList.contains("ri")) { c.classList.add("ri", "pop"); bot.append(h("span", "badge", "리치")); }
  const tg = p === viewSeat() && document.querySelector(".mytag"); if (tg && !tg.querySelector(".badge.rb")) { const b = h("span", "badge rb", "리치"); tg.prepend(b); }
}
// 역만 연출: 손패(와 뒷도라)를 다 본 뒤, 점수를 주고받기 전에. 누르면 바로 넘어간다
function yakumanFx(w) {
  const kz = isKazoe(w), ys = (w.yaku || []).filter(([, hn]) => hn >= 13), k = kz ? 1 : Math.max(1, Math.round(ys.reduce((a, [, hn]) => a + hn, 0) / 13));
  const [face, name] = faceOf(G.players[w.player].name), ms = Math.max(2200, 3800 * SPEED);
  const fx = h("div", "ymfx" + (w.player === viewSeat() ? " me" : "")), box = h("div", "ymb");
  fx.append(h("div", "rays"), h("div", "ring"));
  for (let i = 0; i < 26; i++) { const s = h("i", "sp"), a = Math.random() * 6.283, d = 150 + Math.random() * 330; s.style.cssText = `--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d * 0.6}px;animation-delay:${0.3 + Math.random() * 0.9}s;width:${5 + Math.random() * 9}px`; fx.append(s); }
  box.append(h("div", "who", `${face} ${name}`), h("b", null, kz ? "헤아림 역만" : ({ 1: "역만", 2: "더블 역만", 3: "트리플 역만" }[k] || `${k}배 역만`)), h("div", "nm", kz ? `${w.han}판` : ys.map(([y]) => y).join(" · ")));
  const hand = h("div", "hd"); (w.hand || []).forEach((t) => hand.append(tileEl(t, "sm"))); const wt = w.win_tile && tileEl(w.win_tile, "sm"); if (wt) { wt.classList.add("wt"); hand.append(wt); }
  (w.melds || []).forEach((m) => hand.append(meldEl(m, "sm", { label: false })));
  box.append(hand); fx.append(box); fx.style.setProperty("--ms", ms + "ms"); document.body.append(fx); SFX.yakuman();
  return new Promise((resolve) => {
    let t = null; const end = () => { clearTimeout(t); if (!fx.isConnected || fx.classList.contains("out")) return; fx.classList.add("out"); setTimeout(() => { fx.remove(); resolve(); }, 260); };
    t = setTimeout(end, ms); setTimeout(() => (fx.onclick = end), 500);        // 직전에 누르던 손가락에 넘어가지 않게 잠깐 뒤부터
  });
}
async function animEvent(ev, idx, W) {
  const p = ev.p;
  if (ev.t === "draw") {
    const st = drawSourceStack(G, W, idx);
    const src = document.getElementById("wk-" + st);
    const target = document.getElementById("dr-" + p);
    const dst = target && target.classList.contains("hidden-until") ? target : document.getElementById("hd-" + p);
    if (!src || !dst) { takeFromWall(idx, W); return show("dr-" + p); }
    const from = rectC(src), lv = takeFromWall(idx, W);          // 떠나는 바로 그 순간에 산에서 빠진다 (미리 지우면 깜빡인다)
    await flyTiles([null], from, rectC(dst), 300, { src, dst, lv: [lv], size: "xs", mine: p === viewSeat(), seat: posOf(p) });
    show("dr-" + p);
  } else if (ev.t === "discard") {
    const i = G.events.slice(0, idx + 1).filter((e) => e.t === "discard" && e.p === p).length - 1;
    const id = `rv-${p}-${i}`, dst = document.getElementById(id);
    const srcEl = document.getElementById("hd-" + p);
    const from = p === viewSeat() && CLICK_FROM ? CLICK_FROM : srcEl ? rectC(srcEl) : null;
    CLICK_FROM = null;
    if (!dst || !from) return show(id);
    await flyTiles([ev.tile], from, rectC(dst), 280, { src: p === viewSeat() ? null : srcEl, dst, mine: p === viewSeat(), seat: posOf(p) });
    SFX.tile();
    show(id);
  } else if (ev.t === "riichi") {
    const id = "rst-" + p, dst = document.getElementById(id), src = boxOf(p);
    SFX.riichi(); await riichiFx(p);                // 선언패에 론이 없어 리치가 통과된 순간: 소리와 띠 → 1,000점봉
    await ensure1000(p);
    moveStick(p, 1000, -1);                         // 상자에서 나가는 순간 개수와 점수가 준다
    moveStick(poolIdx(), 1000, 1);
    if (dst && src) await fly(h("span", "pst"), rectC(src), rectC(dst), 450);
    SFX.stick();
    show(id);
    await sleep(120);
  } else if (ev.t === "dora") {
    const ids = [...document.querySelectorAll(".face.top.hidden-until")].map((e) => e.id);
    for (const id of ids) { show(id); const e = document.getElementById(id); if (e) e.classList.add("flipin"); }
    await sleep(450);
  } else if (ev.t === "call") {
    // 울린 패가 강에서 부른 사람의 부로 자리로 날아간다
    const from = ev.from, cnt = (G.events || []).slice(0, idx).filter((e) => e.t === "discard" && e.p === from).length;
    const rv = from != null ? document.getElementById(`rv-${from}-${cnt - 1}`) : null;
    const melds = document.querySelector(`#cn-${p} .melds`);
    const dst = melds && melds.lastElementChild;
    if (rv && dst) {
      const a = rectC(rv); rv.style.visibility = "hidden";
      const seat = dst.querySelector(".tile.side") || dst.querySelector(".tile");      // 울어 온 패가 놓일 자리 (도착할 때까지 비워 둔다)
      if (seat) seat.classList.add("hidden-until");
      await flyTiles([ev.tile || rv.dataset.t], a, rectC(seat || dst), 320, { src: rv, dst: seat || dst, seat: posOf(p) });
      if (seat) seat.classList.remove("hidden-until");
      rv.remove();
    } else await sleep(250);
  } else if (ev.t === "kita") {
    // 북이 손에서 나와 강 오른쪽의 북도라 자리로 간다
    const id = `kt-${p}-${ev.count - 1}`, dst = document.getElementById(id), src = document.getElementById("hd-" + p);
    if (dst && src) {
      SFX.tile();
      await flyTiles(["4z"], rectC(src), rectC(dst), 320, { src: p === viewSeat() ? null : src, dst, mine: p === viewSeat(), seat: posOf(p) });
    }
    show(id);
    if (dst) dst.parentElement.parentElement.classList.remove("kwait");
    await sleep(160);
  } else if (ev.t === "kan") {
    await sleep(250);
  }
}

// 점봉 주고받기: [from, to, amount] (from 은 자리 번호, "pool"(가운데 공탁) 또는 "rs:자리"(탁 위 리치봉))
// 낼 사람이 실제로 가진 점봉으로 낸다. 떠날 때 보낸 쪽 개수·점수가 줄고, 도착할 때 받는 쪽이 는다.
// 딱 맞게 못 내면 큰 점봉을 내고, 받은 사람이 자기 점봉으로 거슬러 준다.
async function animPay(flows) {
  if (!flows.length) return;
  const target = [...SCORE];
  for (const [from, to, amt] of flows) {
    if (typeof from === "number") target[from] -= amt;
    target[to] += amt;
    const dst = boxOf(to); if (!dst || amt <= 0) continue;
    const b = rectC(dst), lab = h("div", "amt", `+${amt.toLocaleString()}`);      // 금액 표시
    lab.style.left = b.x - 30 + "px"; lab.style.top = b.y - 30 + "px";
    document.body.append(lab);
    setTimeout(() => { lab.style.transform = "translateY(-26px)"; lab.style.opacity = "0"; }, 700 * SPEED);
    setTimeout(() => lab.remove(), 1700 * SPEED);
  }
  await settleTo(target, flows);
}
function flowsOf(r) {
  const flows = [];
  if (r.type === "win") {
    r.wins.forEach((w) => {
      (w.pay_idx || []).forEach(([j, a]) => flows.push([j, w.player, a]));
      if (w.sticks) {   // 탁 위 리치봉(이번 국)은 각자 놓은 자리에서, 남은 공탁은 가운데에서
        let rest = w.sticks;
        G.players.forEach((P, p) => { if (P.riichi && rest >= 1000 && document.getElementById("rst-" + p)) { flows.push(["rs:" + p, w.player, 1000]); rest -= 1000; } });
        if (rest > 0) flows.push(["pool", w.player, rest]);
      }
    });
  } else {
    const d = [...r.deltas], pay = [], get = [];
    d.forEach((x, i) => (x < 0 ? pay : x > 0 ? get : []).push([i, Math.abs(x)]));
    for (const g of get) for (const pp of pay) {
      const m = Math.min(g[1], pp[1]); if (m > 0) { flows.push([pp[0], g[0], m]); g[1] -= m; pp[1] -= m; }
    }
  }
  return flows;
}
// 점수 차이 보기: base 자리 기준으로 다른 자리 점수 창에 +/− 차이를 띄운다. 손을 떼고 조금 뒤 원래대로.
let DIFF_T = null, DIFF_BASE = null;
function showDiff(base) {
  clearTimeout(DIFF_T);
  applyDiff(base);
  const up = () => { window.removeEventListener("pointerup", up); DIFF_T = setTimeout(clearDiff, 2500); };
  window.addEventListener("pointerup", up);
}
function applyDiff(base) {
  DIFF_BASE = base;
  const sc = SCORE || G.players.map((q) => q.score);
  G.players.forEach((_, q) => {
    const e = document.getElementById("sc-" + q); if (!e) return;
    const box = e.closest(".lcd"), hs = document.getElementById("hs-" + q);
    box.classList.remove("dpos", "dneg", "dbase");
    if (hs) { const d = sc[q] - sc[base]; hs.className = "ps " + (q === base ? "" : d > 0 ? "dpos" : d < 0 ? "dneg" : ""); hs.textContent = q === base ? sc[q].toLocaleString() : (d > 0 ? "+" : d < 0 ? "−" : "±") + Math.abs(d).toLocaleString(); }
    if (q === base) { e.textContent = sc[q].toLocaleString(); box.classList.add("dbase"); return; }
    const d = sc[q] - sc[base];
    e.textContent = (d > 0 ? "+" : d < 0 ? "−" : "±") + Math.abs(d).toLocaleString();
    box.classList.add(d > 0 ? "dpos" : d < 0 ? "dneg" : "dbase");
  });
}
function clearDiff() {
  clearTimeout(DIFF_T); DIFF_BASE = null;
  const sc = SCORE || (G ? G.players.map((q) => q.score) : []);
  sc.forEach((v, q) => {
    const e = document.getElementById("sc-" + q), hs = document.getElementById("hs-" + q); if (hs) { hs.className = "ps"; hs.textContent = v.toLocaleString(); } if (!e) return;
    e.textContent = v.toLocaleString();
    e.closest(".lcd")?.classList.remove("dpos", "dneg", "dbase");
  });
}

// 점수 창과 오른쪽 자리 목록의 점수를 지금 화면 점수로
function setSc(p) {
  for (const k of ["ss-", "hs-"]) { const s = document.getElementById(k + p); if (s) s.textContent = SCORE[p].toLocaleString(); }
  if (DIFF_BASE != null) return applyDiff(DIFF_BASE);         // 점수 차이를 보는 중이면 차이도 새로
  const e = document.getElementById("sc-" + p); if (e) e.textContent = SCORE[p].toLocaleString();
}
async function tweenScores(to) {
  clearDiff();
  const from = [...SCORE], steps = 14;
  for (let s = 1; s <= steps; s++) {
    to.forEach((v, i) => {
      SCORE[i] = Math.round(from[i] + (v - from[i]) * s / steps);
      setSc(i);
    });
    await sleep(30);
  }
  SCORE = [...to];
}

// 유국: 친부터 반시계 순서로 텐파이면 손패를 펴고, 노텐이면 엎는다
let DECL_N = 99;                 // 화면에 보여 준 선언 수
let FOLDING = null, FOLD_NOW = null;      // 내 손패를 엎는 중: "fly"(탁 위로 옮기는 중) → "stand"(세워 둠) → 넘긴다. FOLD_NOW = 지금 엎는 사람 (평면 화면의 뒤집기)
// 2.5D: 들고 있던 내 손패를 탁 위에 세워 놓은 뒤 엎는다
async function foldMine(p) {
  const hd = document.getElementById("hd-" + p), from = hd && rectC(hd), tiles = [...(hd ? hd.children : [])].map((e) => e.dataset.t).filter(Boolean);
  if (!from || !tiles.length || away()) return;
  FOLDING = "fly"; render({ noBar: true });
  const dst = [...document.querySelectorAll(`#hd-${p} .st3`)];
  await flyTiles(tiles, from, from, 240, { dst, mine: true, seat: 0, lift: 6 });
  FOLDING = "stand"; render({ noBar: true });
  await frame(); await sleep(90);
}
function declList() {
  const r = G && G.result;
  if (r) {
    if (r.type !== "draw") return [];
    if (r.declare) return r.declare;
    return G.players.map((_, k) => { const p = (G.dealer + k) % G.mode; return { p, tenpai: (r.tenpai_players || []).includes(p) }; });      // 예전 버전에서 끝난 국
  }
  return (G && G.declare) || [];
}
// 유국: 텐파이로 손패를 공개한 사람의 대기패를 그 사람 앞에 (선언한 순서대로 하나씩 나타난다)
function placeWaits() {
  document.querySelectorAll(".wtag").forEach((e) => e.remove());
  if (!G || DEALING) return;
  const tb = $("#tb").getBoundingClientRect(), z = boardZoom();
  for (const d of declList().slice(0, DECL_N)) {
    if (!d.tenpai || !(d.waits || []).length) continue;
    const pos = posOf(d.p), [bx, by] = [[400, 668], [672, 400], [400, 128], [128, 400]][pos], [x, y] = D25 ? T3D.project(bx, by) : [bx, by];
    const e = h("div", `wtag w${pos}`), ts = h("span", "wl");
    if (d.waits.length > 7) ts.append(h("b", null, `${d.waits.length}면`)); else d.waits.forEach((t) => ts.append(tileEl(t, "sm")));
    e.append(h("span", "wh", "대기"), ts); e.style.left = tb.left + x * z + "px"; e.style.top = tb.top + y * z + "px"; $("#hud").append(e);
  }
}
async function animDeclares() {
  const L = declList(); if (DECL_N >= L.length) return;
  if (DECL_N === 0) { setHint("<b>유국</b> — 친부터 차례로 손패를 확인합니다"); await sleep(700); }
  while (DECL_N < L.length) {
    const d = L[DECL_N], mine = D25 && !d.tenpai && d.p === viewSeat();
    if (mine) { DECL_N++; try { await foldMine(d.p); } finally { FOLDING = null; } } else DECL_N++;
    FOLD_NOW = d.tenpai ? null : d.p;
    render({ noBar: true });
    FOLD_NOW = null;
    const hd = document.getElementById("hd-" + d.p), b = hd ? rectC(hd) : null;
    if (b && !away()) {
      const lab = h("div", "decl " + (d.tenpai ? "ten" : "no"), d.tenpai ? "텐파이" : "노텐");
      lab.style.left = b.x + "px"; lab.style.top = b.y + "px"; document.body.append(lab);
      setTimeout(() => lab.classList.add("out"), 900 * SPEED); setTimeout(() => lab.remove(), 1300 * SPEED + 100);
    }
    if (d.tenpai) SFX.knock(G.players[d.p].hand.length); else SFX.tile();
    await sleep(850);
  }
  setHint(null);
}

async function animResult() {
  const r = G.result;
  // 리치봉: 화료면 탁 위 리치봉을 모두 걷어 간다 (pool 흐름에 포함). 화면의 리치봉은 남겨 두고 결과 뒤에 지운다.
  const me = viewSeat();
  if (r.type === "win") {                         // 화료자가 손패를 넘어뜨린다
    SFX.knock(Math.max(...r.wins.map((w) => (w.hand || []).length + 1)));
    await sleep(500);
  }
  if (r.type === "win" && r.ura && r.ura.length) {
    await sleep(300);
    // 내가 리치로 화료했으면 뒷도라는 내가 직접 깐다 (직접 조작일 때). 아니면 화료한 AI 가 자동으로
    const iFlip = manual() && r.wins.some((w) => w.player === me) && G.players[me].riichi;
    await uraPanel(iFlip);
  }
  if (r.type === "win") for (const w of r.wins) if (isYakuman(w) || isKazoe(w)) await yakumanFx(w);
  const flows = flowsOf(r);
  const mine = manual() ? flows.filter((f) => f[0] === me) : [];
  POOL_LEFT = r.type === "win" ? flows.filter((f) => f[0] === "pool").reduce((a, f) => a + f[2], 0) / 1000 : null;
  syncSticks(); PAYING = true;
  try {
    await animPay(flows.filter((f) => !mine.includes(f)));
    for (const [, to, amt] of mine) await manualPay(to, amt);
  } finally { PAYING = false; POOL_LEFT = null; }
  const last = G.players.map((p) => p.score);
  if (last.some((v, i) => v !== SCORE[i])) await tweenScores(last);     // 보통은 점봉과 함께 이미 다 바뀌어 있다
  await sleep(250);
}

// 뒷도라: 왕패가 맞은편이나 옆에 있으면 산에 가려 안 보인다 → 어느 자리에 있든 표시패와 그 밑의 패를 내 앞으로 크게 가져와서 깐다.
// mine 이면 내가 눌러서 한 장씩, 아니면 차례로 저절로 뒤집힌다. 위 = 도라 표시패, 아래 = 뒷도라 표시패
function uraPanel(mine) {
  const W = wallLayout(G), n = G.ura.length, box = h("div", "urap" + (mine ? " mine" : "")), row = h("div", "ucols"), ttl = h("div", "ut"), done = new Set(), cols = [];
  const who = G.result.wins.filter((w) => G.players[w.player].riichi).map((w) => G.players[w.player].name).join(" · ");
  const say = () => { ttl.innerHTML = ""; ttl.append(h("b", null, "뒷도라"), mine ? (done.size < n ? ` 눌러서 까세요${n > 1 ? ` (남은 ${n - done.size}장)` : ""}` : "") : ` ${who}`); };
  G.ura.forEach((t, i) => {
    const c = h("button", "ucol" + (mine ? " pick" : "")), d = tileEl(G.dora[i], ""), u = tileEl(t, ""), f = h("div", "uflip"), bk = h("div", "uback");
    f.append(bk, u); c.append(d, f); row.append(c); cols.push(c);
  });
  box.append(ttl, row); say(); document.body.append(box);
  // 왕패에서 내 앞으로 날아온다
  const ms = 420 * SPEED;
  cols.forEach((c, i) => {
    const src = document.getElementById("ura-" + W.dead[W.R + i]), a = src && rectC(src), b = c.getBoundingClientRect();
    if (a) c.animate([{ transform: `translate(${a.x - b.left - b.width / 2}px, ${a.y - b.top - b.height / 2}px) scale(.35)`, opacity: .5 }, { transform: "none", opacity: 1 }], { duration: ms, easing: "cubic-bezier(.2,.8,.3,1)", delay: i * 60 * SPEED, fill: "backwards" });
  });
  SFX.tile();
  return new Promise((resolve) => {
    const finish = async () => {
      await sleep(1100);                       // 다 깐 것을 볼 시간
      document.querySelectorAll(".face.ura").forEach((e) => e.classList.remove("hidden-until"));      // 산에도 깐 채로 둔다
      box.classList.add("out"); setTimeout(() => box.remove(), 220); resolve();
    };
    const flip = (i) => {
      if (done.has(i)) return;
      done.add(i); cols[i].classList.remove("pick"); cols[i].classList.add("open"); SFX.tile(); say();
      if (done.size === n) finish();
    };
    if (mine) cols.forEach((c, i) => (c.onclick = () => flip(i)));
    else (async () => { await sleep(600); for (let i = 0; i < n; i++) { flip(i); await sleep(420); } })();
  });
}

// ---------------------------------------------------------------- 직접 조작 (드래그)
// 내 손패 끌기: 내 강에 놓으면 버림(id 가 있을 때), 손패 위에 놓으면 그 자리에 끼워 넣기, 누르기만 하면 안내만.
// 손패 위를 지나는 동안 들어갈 자리가 점선 칸으로 미리 벌어진다. idx = 내 손패 순서 번호(-1 = 따로 놓인 쯔모패)
function handDrag(ev, el, p, id, t, idx) {
  ev.preventDefault();
  if (!ev.isPrimary) return;
  grab(ev);
  if (DEALING) return;                 // 배패 받는 중·정렬 중에는 손패를 옮기지 않는다
  const x0 = ev.clientX, y0 = ev.clientY;
  let zone = id ? document.getElementById("rvbox-" + p) : null;
  let handBox = document.getElementById("hd-" + p);
  const w = el.offsetWidth, hgt = el.offsetHeight;
  let g = null, ph = null, slot = null, lastX = x0, lost = false;
  const slots = () => [...handBox.children].filter((x) => x.classList.contains("tile") && x !== el && x !== ph && !x.classList.contains("sepdraw"));
  const showSlot = (x) => {
    const ts = slots();
    let k = ts.filter((x2) => { const r = x2.getBoundingClientRect(); return r.left + r.width / 2 < x; }).length;
    if (k === slot && ph && ph.isConnected) return;
    slot = k;
    if (!ph) { ph = h("span", "ins-slot"); ph.style.width = w + "px"; ph.style.height = hgt + "px"; }
    if (k < ts.length) handBox.insertBefore(ph, ts[k]);
    else if (ts.length) ts[ts.length - 1].after(ph);
    else handBox.prepend(ph);
  };
  const hideSlot = () => { if (ph) ph.remove(); slot = null; };
  // 다른 사람이 버리거나 울어서 화면이 새로 그려지면: 새 손패에서 같은 패를 다시 찾아 숨기고 점선 칸도 다시 연다
  const resync = () => {
    handBox = document.getElementById("hd-" + p);
    zone = id ? document.getElementById("rvbox-" + p) : null;
    const fresh = !handBox ? null : idx >= 0
      ? [...handBox.children].filter((x) => x.classList.contains("tile") && !x.classList.contains("sepdraw"))[idx]
      : handBox.querySelector(".sepdraw");
    if (!fresh || fresh.dataset.t !== t) { lost = true; hideSlot(); return; }   // 손패가 바뀌었으면 이번 끌기는 취소
    el = fresh;
    if (!g) return;
    el.style.display = "none";
    if (zone) zone.classList.add("dropzone");
    const had = slot != null; slot = null;
    if (had) showSlot(lastX);
  };
  HAND_DRAG_SYNC = resync;
  const place = (x, y) => { g.style.left = x - g.offsetWidth / 2 + "px"; g.style.top = y - g.offsetHeight / 2 - LIFT + "px"; };
  // 버리기: 강까지 안 가도 손패 줄보다 30px 넘게 위로 끌어 올려 놓으면 된다. 손패 줄로 되돌리면 취소
  const onTable = (e) => !!zone && !!handBox && e.clientY < handBox.getBoundingClientRect().top - 30;
  const move = (e) => {
    lastX = e.clientX;
    if (!g && Math.hypot(e.clientX - x0, e.clientY - y0) > 6) {
      g = tileEl(t, ""); g.classList.add("drag-ghost"); g.style.setProperty("--ts", HTS * 1.15); document.body.append(g);
      el.style.display = "none";                       // 빠진 자리는 닫히고
      if (idx >= 0) showSlot(e.clientX);               // 원래 자리에 점선 칸이 남는다
      if (zone) zone.classList.add("dropzone");
    }
    if (!g) return;
    place(e.clientX, e.clientY);
    if (lost) return;
    if (zone) { const on = onTable(e); zone.classList.toggle("over", on); g.classList.toggle("go", on); }
    const noInsert = AUTO_SORT || idx < 0 && G.players[p].riichi;        // 리치 후 쯔모패는 손에 넣을 수 없다
    if (!noInsert && handBox && inside(handBox, e.clientX, e.clientY, 24) && !onTable(e)) showSlot(e.clientX);
    else hideSlot();
  };
  const up = async (e) => {
    window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
    HAND_DRAG_SYNC = null;
    if (e.type === "pointercancel") lost = true;        // 브라우저가 끌기를 끊었으면 버리지 않고 제자리로
    if (zone) zone.classList.remove("dropzone", "over");
    if (lost) { if (g) g.remove(); hideSlot(); render(BUSY ? { noBar: true } : {}); return; }
    const drop = () => doAct(p, id, el.id === "dr-" + p ? { at: idx } : { fromHand: true, at: idx });     // 쯔모패인지 손에 있던 패인지
    if (!g) { if (id) toast(RIICHI ? "리치할 패를 위로 끌어 올리세요" : "버리려면 패를 위로 끌어 올리세요"); return; }     // 누르기만 하면 버리지 않고 안내만
    g.remove();
    const k = slot; hideSlot();
    if (onTable(e)) { el.style.display = ""; CLICK_FROM = { x: e.clientX, y: e.clientY }; drop(); return; }
    if (k != null) {                                    // 손패 위 → 그 자리에 끼워 넣기
      if (idx >= 0) {
        const [m] = MY_ORDER.splice(idx, 1); MY_ORDER.splice(k, 0, m);
        if (DRAW_AT != null) DRAW_AT = DRAW_AT === idx ? k : DRAW_AT - (idx < DRAW_AT ? 1 : 0) + (k <= DRAW_AT - (idx < DRAW_AT ? 1 : 0) ? 1 : 0);
      } else if (!G.players[p].riichi) { MY_ORDER.splice(k, 0, t); DRAW_IN = drawKey(p); DRAW_AT = k; }    // 쯔모패를 손패 사이로 (리치 후엔 안 됨)
      render(BUSY ? { noBar: true } : {});
      return;
    }
    // 엉뚱한 곳 → 제자리로 (지금 화면의 그 패 자리로)
    el.style.display = ""; el.style.visibility = "hidden";
    const home = el.isConnected ? rectC(el) : null;
    if (home) { const b = tileEl(t, ""); b.style.setProperty("--ts", HTS / boardZoom()); await fly(b, { x: e.clientX, y: e.clientY }, home, 200); }
    el.style.visibility = "";
  };
  window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
}

const manual = () => $("#manual").checked;

let LIFT = 0;                    // 끄는 패를 손가락보다 얼마나 위에 그릴지 (손가락에 가리지 않게)
function grab(e) {
  LIFT = e.pointerType === "touch" ? 26 : 0;
  try { if (e.target.hasPointerCapture && e.target.hasPointerCapture(e.pointerId)) e.target.releasePointerCapture(e.pointerId); document.documentElement.setPointerCapture(e.pointerId); } catch (x) { /* 마우스 등 */ }
}

let HINT = null;                 // 지금 띄운 안내 (다시 그려도 유지)
function setHint(html) {
  HINT = html || null;
  document.querySelectorAll(".taskhint").forEach((e) => e.remove());
  if (!html) return;
  const d = h("div", "taskhint"); d.innerHTML = html; document.body.append(d);
}
function inside(el, x, y, pad = 18) {
  const r = el.getBoundingClientRect();
  return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
}
// src 를 끌어서 zones 중 하나에 놓을 때까지 기다린다. 놓은 위치와 유령 요소를 돌려준다.
// 끌기 과제: srcs 중 하나를 집어 zones 중 하나에 놓을 때까지 기다린다.
// 요소 자체가 아니라 id 로 기억해서, 기다리는 사이 화면이 다시 그려져도(손패 정리·자리 옮기기 등) 새 요소로 이어진다.
// o.tap: 누르기만 해도 놓은 것으로. o.also: 여기를 눌러도 첫 번째 src 를 고른 것으로. o.quit(fn): 바깥에서 그만두게 하는 함수를 받아 간다
function dragTask(srcs, zones, makeGhost, o = {}) {
  const srcIds = srcs.map((e) => e.id).filter(Boolean), zoneIds = zones.map((e) => e.id).filter(Boolean);
  const curSrcs = () => srcIds.map((id) => document.getElementById(id)).filter(Boolean);
  const curZones = () => zoneIds.map((id) => document.getElementById(id)).filter(Boolean);
  // 산에서 집어 든 패는 끄는 동안 산에 안 보이게 (놓치면 되돌아온다). 한 더미에서 두 장을 함께 집으면 두 장 다
  let held = false;
  const lift = () => { if (held && srcs[0].classList.contains("stk") && srcs.length === 1) curSrcs().forEach((x) => (x.querySelector(".lt") || x.querySelector(".lb"))?.classList.add("away")); };
  const mark = () => { lift(); curSrcs().forEach((x) => x.classList.add("dragme")); curZones().forEach((x) => x.classList.add("dropzone")); };
  return new Promise((resolve) => {
    let busy = false;
    const cleanup = () => {
      document.removeEventListener("pointerdown", down, true);
      TASK_SYNC = null;
      curSrcs().forEach((x) => x.classList.remove("dragme"));
      curZones().forEach((x) => x.classList.remove("dropzone", "over"));
    };
    const done = (src) => { cleanup(); const s0 = document.getElementById(src.id) || src; resolve({ zone: curZones()[0], at: rectC(s0), src: s0 }); };
    if (o.quit) o.quit(() => { if (busy) return; busy = true; cleanup(); resolve({ quit: true }); });
    const down = (e) => {
      if (busy) return;
      if (o.also && e.isPrimary && e.target.closest && o.also.some((q) => e.target.closest(q)) && curSrcs()[0]) { e.preventDefault(); e.stopPropagation(); busy = true; return done(curSrcs()[0]); }
      // 입체(2.5D) 패산은 옆 더미가 살짝 겹쳐 보이므로, 정확히 그 요소가 아니어도 그 자리 안을 누르면 집은 것으로
      if (!e.isPrimary) return;
      const near = (x) => { const r = x.getBoundingClientRect(); return Math.hypot(Math.max(r.left - e.clientX, 0, e.clientX - r.right), Math.max(r.top - e.clientY, 0, e.clientY - r.bottom)); };
      const src = curSrcs().find((x) => x === e.target || x.contains(e.target)) || curSrcs().map((x) => [near(x), x]).filter(([d]) => d <= (e.pointerType === "touch" ? 30 : 12)).sort((a, b) => a[0] - b[0]).map(([, x]) => x)[0];
      if (!src) return;
      e.preventDefault(); e.stopPropagation(); grab(e);
      busy = true;
      const z = boardZoom(), g = makeGhost(src);
      g.classList.add("drag-ghost"); g.style.transform = `scale(${Math.max(1, z * 1.5)})`;
      document.body.append(g);
      const place = (x, y) => { g.style.left = x - g.offsetWidth / 2 + "px"; g.style.top = y - g.offsetHeight / 2 - LIFT + "px"; };
      place(e.clientX, e.clientY);
      held = true; lift();
      const move = (ev) => { place(ev.clientX, ev.clientY); curZones().forEach((zn) => zn.classList.toggle("over", inside(zn, ev.clientX, ev.clientY, 26))); };
      const up = async (ev) => {
        window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); window.removeEventListener("pointercancel", up);
        if (o.tap && ev.type === "pointerup" && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 9) { g.remove(); return done(src); }
        const hit = ev.type === "pointercancel" ? null : curZones().find((zn) => inside(zn, ev.clientX, ev.clientY, 26));
        g.classList.remove("drag-ghost"); g.remove();
        if (hit) { const now = document.getElementById(src.id) || src; cleanup(); resolve({ zone: hit, at: { x: ev.clientX, y: ev.clientY }, src: now }); return; }
        // 놓친 곳 → 제자리로
        const home = document.getElementById(src.id) || src;
        await fly(makeGhost(home), { x: ev.clientX, y: ev.clientY }, rectC(home), 220);
        held = false; curSrcs().forEach((x) => x.querySelectorAll(".away").forEach((t) => t.classList.remove("away")));
        curZones().forEach((zn) => zn.classList.remove("over"));
        busy = false;
      };
      window.addEventListener("pointermove", move); window.addEventListener("pointerup", up); window.addEventListener("pointercancel", up);
    };
    document.addEventListener("pointerdown", down, true);
    TASK_SYNC = mark;
    mark();
  });
}

async function manualDraw(ev, idx, W) {
  const p = ev.p, st = drawSourceStack(G, W, idx);
  PEND_STACK = st;
  render({ noBar: true });
  const src = document.getElementById("wk-" + st), hand = document.getElementById("hd-" + p);
  if (!src || !hand) { PEND_STACK = null; takeFromWall(idx, W); return show("dr-" + p); }
  // 안내는 처음 몇 번만 (맞은편 손패를 가리므로). 그 뒤로는 빛나는 쯔모 자리와 패산이 안내다
  let seen = 9; try { seen = +(localStorage.getItem("mj-phone-drawhint") || 0); localStorage.setItem("mj-phone-drawhint", seen + 1); } catch (e) {}
  if (ev.rinshan) setHint("<b>영상패</b> — 빛나는 왕패나 쯔모 자리를 누르세요"); else if (seen < 3) setHint("빛나는 <b>쯔모 자리</b>를 누르거나, 산에서 끌어오세요");
  document.getElementById("slot")?.classList.add("want");
  const job = dragTask([src], [hand], () => backTile("sm"), { tap: true, also: ["#slot"], quit: (f) => (DRAW_QUIT = f) }), mark = TASK_SYNC;
  TASK_SYNC = () => { mark(); document.getElementById("slot")?.classList.add("want"); };
  const got = await job; DRAW_QUIT = null; const at = got.at || rectC(document.getElementById(src.id) || src);
  document.getElementById("slot")?.classList.remove("want");
  setHint(null);
  PEND_STACK = null;
  takeFromWall(idx, W);
  const dst = document.getElementById("dr-" + p) || hand;
  await flyTiles([null], at, rectC(dst), 160, { mine: true });
  show("dr-" + p);
}

async function manualRiichi(p) {
  SFX.riichi(); await riichiFx(p);                  // 내 리치가 통과된 순간
  await ensure1000(p);
  TRAY = "pay"; render({ noBar: true });
  const tk = document.getElementById("tk-1000"), spot = document.getElementById("rs-" + p);
  if (!tk || !spot) { setTray(null); return show("rst-" + p); }
  setHint("<b>리치!</b> 1,000점봉을 누르거나 탁 가운데로 끌어 놓으세요");
  const { at } = await dragTask([tk], [spot], () => h("span", "pst"), { tap: true });
  setHint(null); setTray(null);
  const dst = document.getElementById("rst-" + p) || spot;
  moveStick(p, 1000, -1); moveStick(poolIdx(), 1000, 1);
  await fly(h("span", "pst"), at, rectC(dst), 140);
  SFX.stick();
  show("rst-" + p);
}
// 리치 직전: 점수는 이미 서버에서 1,000 빠졌지만 화면 점수(SCORE)는 아직 이전 값 — 그 값으로 맞춘 뒤 1,000점봉을 준비
// ---------------------------------------------------------------- 점봉 (계산은 sticks.js)
// 원칙: 탁 위의 점봉은 늘지도 줄지도 않는다. 4인이면 1만 4 · 5천 8 · 1천 16 · 500 4 · 100 20 개가 네 상자와 공탁에 나뉘어 있다.
const STICKS = [10000, 5000, 1000, 500, 100];
const poolIdx = () => G.players.length;
const TR_KEY = () => "mahjong-ai-sticks:" + G.record_id;
function saveTR() { try { localStorage.setItem(TR_KEY(), JSON.stringify(TR)); } catch (e) {} }
function initTR() {
  const n = G.players.length, total = G.players.reduce((a, P) => a + P.score, 0) + 1000 * G.sticks, st = Sticks.start(total / n);
  const fresh = { id: G.record_id, total, t: [...G.players.map(() => ({ ...st })), Sticks.zero()], black: Array(n).fill(0), lent: Array(n).fill(0) };
  if (!TR) try {                    // 새로고침: 저장해 둔 구성을 이어받는다 (총개수가 맞을 때만)
    const o = JSON.parse(localStorage.getItem(TR_KEY()) || "null");
    if (o && o.id === fresh.id && o.total === total && o.t.length === n + 1) { const a = Sticks.count(o.t), b = Sticks.count(fresh.t); if (STICKS.every((v) => a[v] === b[v]) && o.t.every((t) => STICKS.every((v) => t[v] >= 0))) { TR = o; return; } }
  } catch (e) {}
  TR = fresh;
}
const stickAmt = (score, black, lent) => [...score.map((x, i) => x + 10000 * (black[i] - lent[i])), TR.total - score.reduce((a, b) => a + b, 0)];
const loanFor = (now, target, atLeast) => {
  const black = target.map((x, i) => Math.max(atLeast ? TR.black[i] : 0, Sticks.need(x)));
  return { black, lent: Sticks.lenders(target.map((x, i) => Math.min(x, now[i])), black, TR.lent) || TR.lent };
};
// 연출 없이: 화면 점수와 점봉이 어긋나 있으면(처음 열었을 때, 목록 화면에서 진행하고 왔을 때 등) 가장 적게 움직여 맞춘다
function syncSticks() {
  const score = SCORE ? SCORE : G.players.map((P) => P.score);
  if (!TR || TR.id !== G.record_id) { TR = null; initTR(); }
  if (PAYING || score.some((x) => x % 100)) return;
  const L = loanFor(score, score), amt = stickAmt(score, L.black, L.lent);
  if (TR.t.every((t, i) => Sticks.total(t) === amt[i]) && L.black.every((b, i) => b === TR.black[i]) && L.lent.every((b, i) => b === TR.lent[i])) return;
  const min = { [poolIdx()]: { 1000: G.players.filter((P) => P.riichi).length } };      // 탁 위 리치봉은 1천점봉
  const next = Sticks.solve(TR.t, amt, null, min) || Sticks.solve(TR.t, amt);
  if (next) { TR.t = next; Object.assign(TR, L); saveTR(); }
  else if (G.players.reduce((a, P) => a + P.score, 0) + 1000 * G.sticks !== TR.total) { localStorage.removeItem(TR_KEY()); TR = null; initTR(); }      // 총점이 바뀐 대국
}
function trayOf(p) { syncSticks(); return TR.t[p]; }
// 점봉 v 한 개가 상자(또는 공탁)에 들어오거나(+1) 나간다(−1). 자리면 화면 점수도 같이 (빌리고 갚을 때는 점수가 그대로)
function moveStick(p, v, dir, loan) {
  TR.t[p][v] += dir;
  if (p !== poolIdx()) { if (!loan) SCORE[p] += dir * v; refreshBox(p, v); setSc(p); }
  saveTR();
}
// 지금 구성 → next 로: 점봉이 실제로 한 개씩 오간다. pairs = 원래 주고받는 사이, 그 밖은 잔돈을 바꿔 주는 것
async function playMoves(next, { pairs = [], payers = [], ms = 600, loan = false } = {}) {
  const pool = poolIdx(), list = Sticks.moves(TR.t, next, pairs);
  const onTable = G.players.map((_, p) => p).filter((p) => document.getElementById("rst-" + p) && !HIDE.has("rst-" + p));
  for (const phase of [true, false]) {               // 낼 사람이 먼저 내고, 거스름은 그다음
    const now = list.filter(([a, b]) => (a === pool || (payers.includes(a) && !payers.includes(b))) === phase);
    const gap = Math.min(70, 900 / Math.max(1, now.length));
    await Promise.all(now.map(async ([from, to, v], i) => {
      await sleep(i * gap);
      let src = boxOf(from);
      if (from === pool) {                             // 탁 위 리치봉부터, 남은 것은 가운데 공탁에서
        const r = v === 1000 && onTable.length ? onTable.shift() : null;
        if (r != null) { src = document.getElementById("rst-" + r); HIDE.add("rst-" + r); src?.classList.add("hidden-until"); }
        else { src = $("#pool"); POOL_LEFT = Math.max(0, (POOL_LEFT || 0) - v / 1000); const e = document.querySelector("#pool .led"); if (e) e.textContent = POOL_LEFT; }
      }
      const dst = to === pool ? $("#pool") : boxOf(to), a = src && rectC(src), b = dst && rectC(dst);
      moveStick(from, v, -1, loan);
      if (a && b) await fly(h("span", "pst v" + v), { x: a.x, y: a.y + (i % 4) * 3 }, b, ms);
      moveStick(to, v, 1, loan);
      SFX.stick();
    }));
  }
}
// 화면 점수를 target 으로: 필요하면 먼저 빌리고(흑봉), 주고받고, 갚을 수 있으면 갚는다
async function settleTo(target, flows = [], min) {
  const pool = poolIdx(), pairs = flows.map(([a, b]) => [typeof a === "string" ? pool : a, b]), payers = [...new Set(pairs.map(([a]) => a))];
  const near = new Set(pairs.flat()), weight = TR.t.map((_, i) => (near.has(i) ? 1 : 4));       // 상관없는 사람과는 꼭 필요할 때만 바꾼다
  const plan = (amt, mn) => Sticks.solve(TR.t, amt, weight, mn) || Sticks.solve(TR.t, amt, weight);
  const loan = async (L) => {
    if (L.black.every((b, i) => b === TR.black[i]) && L.lent.every((b, i) => b === TR.lent[i])) return;
    const next = plan(stickAmt(SCORE, L.black, L.lent)); if (!next) return;
    const inc = L.black.some((b, i) => b > TR.black[i]);
    TR.black = L.black; TR.lent = L.lent;
    if (inc) toast(`${L.black.map((b, i) => (b ? G.players[i].name : null)).filter(Boolean).join(", ")}: 흑봉을 받고 10,000점을 빌립니다`);
    await playMoves(next, { ms: 450, loan: true });
    G.players.forEach((_, i) => refreshBox(i));
  };
  await loan(loanFor(SCORE, target, true));
  const next = plan(stickAmt(target, TR.black, TR.lent), min);
  if (next) await playMoves(next, { pairs, payers });
  if (SCORE.every((x, i) => x === target[i])) await loan(loanFor(target, target));
}
// p 가 낼 1천점봉이 없으면 다른 사람과 잔돈을 바꾼다 (점수는 그대로)
async function ensure1000(p) {
  if (trayOf(p)[1000] > 0) return;
  const next = Sticks.solve(TR.t, TR.t.map(Sticks.total), TR.t.map((_, i) => (i === poolIdx() ? 6 : 1)), { [p]: { 1000: 1 } });
  if (!next) return;
  if (p === viewSeat()) toast("1,000점봉이 없어 다른 사람과 잔돈을 바꿨습니다");
  PAYING = true;
  try { await playMoves(next, { ms: 400 }); } finally { PAYING = false; }
}
// 흑봉(빌린 1만 점)·빌려준 1만 점 줄
function loanRows(box, p) {
  for (const [cls, n, tip] of [["black", TR.black[p], "흑봉: 1개 = 빌린 10,000점 (점봉 합에서 빼야 내 점수)"], ["lent", TR.lent[p], "빌려준 점봉: 1개 = 10,000점 (점봉 합에 더해야 내 점수)"]]) {
    let r = box.querySelector(".tk." + cls);
    if (!n) { if (r) r.remove(); continue; }
    if (!r) { r = h("div", "tk " + cls); r.append(h("span", "vl", cls === "black" ? "흑봉" : "빌려줌"), h("span", "pst " + cls), h("span", "cnt")); box.append(r); }
    r.title = tip; r.querySelector(".cnt").textContent = "×" + n;
  }
}
// 보이는 점봉 상자의 개수만 고친다. v: 방금 바뀐 종류 → 숫자를 잠깐 밝게
function refreshBox(p, v) {
  const t = TR && TR.t[p]; if (!t) return;
  document.querySelectorAll(`.sbox[data-p="${p}"]`).forEach((box) => {
    for (const st of box.querySelectorAll(".pst[data-v]")) {
      const r = st.parentElement, x = +st.dataset.v, c = r.querySelector(".cnt");
      r.classList.toggle("empty", !t[x]); c.textContent = "×" + t[x];
      if (x === v) { c.classList.remove("chg"); void c.offsetWidth; c.classList.add("chg"); }
    }
    loanRows(box, p);
  });
}

// 내가 to 에게 amt 를 낸다: 점봉을 하나씩 끌어서. 더 냈으면 거스름돈이 돌아온다.
async function manualPay(to, amt) {
  const me = viewSeat(), target = [...SCORE]; target[me] -= amt; target[to] += amt;
  let paid = 0;
  let quit = null, auto = false; TRAY_AUTO = () => { auto = true; if (quit) quit(); };
  setTray("pay");
  if (Sticks.total(TR.t[me]) < amt) {              // 가진 점봉으로 모자라면 먼저 빌린다 (흑봉)
    const L = loanFor(SCORE, target, true), next = Sticks.solve(TR.t, stickAmt(SCORE, L.black, L.lent));
    if (next) { Object.assign(TR, L); toast("점봉이 모자라 흑봉을 받고 10,000점을 빌립니다"); await playMoves(next, { ms: 450, loan: true }); G.players.forEach((_, i) => refreshBox(i)); }
  }
  while (paid < amt && !auto) {
    setHint(`<b>${G.players[to].name}</b> 에게 <b>${amt.toLocaleString()}점</b> 내기 · 남은 금액 <b>${(amt - paid).toLocaleString()}</b>`);
    const toks = STICKS.filter((v) => TR.t[me][v] > 0).map((v) => document.getElementById("tk-" + v)).filter(Boolean);
    const { at, src, quit: q } = await dragTask(toks, [boxOf(to), document.getElementById("sc-" + to)].filter(Boolean), (s) => h("span", "pst v" + s.dataset.v), { tap: true, quit: (f) => (quit = f) });
    quit = null; if (q) break;
    const v = +src.dataset.v;
    moveStick(me, v, -1);
    await fly(h("span", "pst v" + v), at, rectC(boxOf(to)), 160);
    moveStick(to, v, 1);
    SFX.stick();
    paid += v;
  }
  setHint(null); TRAY_AUTO = null; setTimeout(() => { if (TRAY === "pay") setTray(null); }, 900 * SPEED);
  if (paid > amt) {   // 거스름돈
    const lab = h("div", "amt", `거스름 ${(paid - amt).toLocaleString()}`);
    const b = rectC(boxOf(me)); lab.style.left = b.x - 40 + "px"; lab.style.top = b.y - 50 + "px"; document.body.append(lab);
    setTimeout(() => lab.remove(), 1400 * SPEED);
  }
  await settleTo(target, paid < amt ? [[me, to]] : [[to, me]]);              // 거스름. 상대에게 잔돈이 없으면 다른 사람이 바꿔 준다
}

// ---------------------------------------------------------------- 상태 적용
async function apply(ng, first) {
  const old = G;
  G = ng;
  if (DROP_AT != null) {           // 버린 바로 그 패의 자리를 비운다 (같은 패가 더 있어도 남은 패는 제자리, 쯔모패는 오른쪽 끝에)
    if (MY_ORDER && MY_ORDER[DROP_AT.at] === DROP_AT.t) MY_ORDER.splice(DROP_AT.at, 1);
    DROP_AT = null; DRAW_AT = null;
  }
  const evs = G.events || [];
  if (first || !old || !SEEN) {
    // 막 시작한 국(아직 아무도 안 버림)을 처음 여는 거면 — 새 대국 시작(동1국) 포함 — 배패 연출부터 보여 준다
    const justDealt = G.tile_mode === "random" && !G.result && !G.over &&
      !evs.some((e) => e.t === "discard" || e.t === "call" || e.t === "kita") && !dealtSeen();
    SCORE = G.players.map((p) => p.score);
    if (!justDealt) {
      SEEN = { serial: G.kyoku_serial, n: evs.length, result: !!G.result };
      REVEAL_RESULT = !!G.result; DECL_N = declList().length;
      markDealt();
      syncRoundToggles();
      render();
      return;
    }
    SEEN = { serial: null, n: 0, result: false };   // 아래에서 새 국처럼 처리
  }
  const newKyoku = G.kyoku_serial !== SEEN.serial;
  if (!newKyoku) DECL_N = Math.min(DECL_N, declList().length);        // 되돌리기로 선언이 줄었을 수 있다
  const fresh = newKyoku ? evs : evs.slice(SEEN.n);
  const W = wallLayout(G);
  BUSY = true;
  try {
    if (newKyoku) {
      REVEAL_RESULT = false; DECL_N = 0;
      syncRoundToggles();
      SCORE = G.players.map((p) => p.score);
      HIDE = new Set(fresh.filter((e) => e.t === "draw").map((e) => "dr-" + e.p));
      MY_ORDER = shuffled(G.players[viewSeat()].hand);       // 받을 때는 뒤섞인 순서로 들어온다
      DEALING = true;
      DEAL = { q: 0, got: Array(G.mode).fill(0), diced: false };
      render();
      try { await animDeal(); } finally { DEALING = false; }
      markDealt();
    }
    // 새 이벤트의 도착 지점을 숨긴 채로 최종 상태를 그린 뒤, 하나씩 날려 보낸다. 산은 각 쯔모 차례가 될 때까지 그대로
    WALL_SEEN = evs.length - fresh.length;
    HIDE = new Set();
    const cnt = {};
    fresh.forEach((e, k) => {
      const idx = evs.length - fresh.length + k;
      if (e.t === "draw") HIDE.add("dr-" + e.p);
      if (e.t === "discard") {
        const i = evs.slice(0, idx + 1).filter((x) => x.t === "discard" && x.p === e.p).length - 1;
        HIDE.add(`rv-${e.p}-${i}`); HIDE.delete("dr-" + e.p);
      }
      if (e.t === "kita") HIDE.add(`kt-${e.p}-${e.count - 1}`);
      if (e.t === "riichi") HIDE.add("rst-" + e.p);
      if (e.t === "call" && e.from != null) {
        const n = evs.slice(0, idx).filter((x) => x.t === "discard" && x.p === e.from).length;
        TAKENP.add(`rv-${e.from}-${n - 1}`);
      }
      cnt[e.t] = (cnt[e.t] || 0) + 1;
    });
    // 깡도라: 새 표시패는 뒤집으며 등장
    if (cnt.dora) {
      const W2 = wallLayout(G);
      const newDoras = G.dora.slice(G.dora.length - cnt.dora);
      newDoras.forEach((_, i) => HIDE.add("ind-" + W2.dead[W2.R + G.dora.length - cnt.dora + i]));
    }
    const hasResult = !!G.result && !SEEN.result;
    if (hasResult && G.ura && G.ura.length) G.ura.forEach((_, i) => HIDE.add("ura-" + W.dead[W.R + i]));
    const scoresBefore = SCORE ? [...SCORE] : G.players.map((p) => p.score);
    // 리치봉 점수는 애니메이션 때 빠지게: 화면 점수는 이전 값에서 시작
    SCORE = scoresBefore;
    const xs = AUTO_SORT && !newKyoku ? handXs() : null;
    render({ noBar: true });
    if (xs) slideHand(xs);
    for (let k = 0; k < fresh.length; k++) {
      const e = fresh[k];
      if (e.t === "result") continue;
      const idx = evs.length - fresh.length + k;
      if (manual() && e.p === viewSeat() && e.t === "draw" && !(AUTO_TG && G.players[e.p].riichi)) await manualDraw(e, idx, W);
      else if (manual() && e.p === viewSeat() && e.t === "riichi") await manualRiichi(e.p);
      else await animEvent(e, idx, W);
      if (e.t === "draw" && e.rinshan) {
        const rc = evs.slice(0, idx + 1).filter((x) => x.t === "draw" && x.rinshan).length;
        if (rc % 2 === 0) { LOWERING = rc; try { await lowerRinshan(W, rc); } finally { LOWERING = null; } }
      }
    }
    await animDeclares();
    if (hasResult) {
      await animResult();
      REVEAL_RESULT = true;
    } else {
      SCORE = G.players.map((p) => p.score);
    }
    SEEN = { serial: G.kyoku_serial, n: evs.length, result: !!G.result };
  } catch (e) {                         // 연출이 실패해도 대국은 멈추지 않게 결과로 건너뛴다
    console.error("연출 중 오류 — 건너뜁니다", e); setHint(null);
    if (G.result) REVEAL_RESULT = true;
    SEEN = { serial: G.kyoku_serial, n: evs.length, result: !!G.result }; SCORE = G.players.map((p) => p.score); PEND_STACK = null; markDealt();
  } finally {
    DECL_N = declList().length;
    BUSY = false;
    HIDE = new Set(); TAKENP = new Set(); WALL_SEEN = null;
    syncRoundToggles();                 // 국이 끝났으면 끈다 (화료 연출이 다 끝난 뒤라 결과를 미리 알려 주지 않는다)
    render();
    PlayClock.thinkSync();              // 쯔모패가 손에 들어왔다 → 여기서부터 고민 시간
  }
  schedule();
}

// '후로 안 함'·'자동 화료' 는 켠 그 국에서만 유효하다 (작혼처럼 국이 끝나면 꺼짐). 켤 때 어느 국인지 함께 기억해서
// 새로고침해도 같은 국이면 유지된다. 결과 화면에서 켜면 다음 국에 적용된다.
const ROUND_TOGGLES = { noCall: "mahjong-ai-table-nocall", autoWin: "mahjong-ai-table-autowin" };
const roundKey = () => (G ? `${G.record_id}:${G.kyoku_serial + (G.result ? 1 : 0)}` : "");
function saveRoundToggle(id) {
  try { if ($("#" + id).checked) localStorage.setItem(ROUND_TOGGLES[id], roundKey()); else localStorage.removeItem(ROUND_TOGGLES[id]); } catch (e) {}
}
function syncRoundToggles() {
  for (const id in ROUND_TOGGLES) {
    let on = false;
    try { on = localStorage.getItem(ROUND_TOGGLES[id]) === roundKey(); if (!on) localStorage.removeItem(ROUND_TOGGLES[id]); } catch (e) {}
    $("#" + id).checked = on;
  }
}

// '후로 안 함': 남의 패에 할 수 있는 것이 울기(퐁·치·깡)뿐이면 저절로 패스. 론할 수 있으면 묻되 울기 버튼은 빼고 보여 준다
const isCall = (id) => /^(pon|chi|minkan)\b/.test(id);
function autoPass() {
  return $("#noCall").checked && G && G.calc && G.waiting.kind === "human_react" && G.calc.player === viewSeat() && G.tile_mode === "random"
    && G.calc.actions.some((a) => a.id === "pass") && G.calc.actions.every((a) => a.id === "pass" || isCall(a.id));
}
function schedule() {
  clearTimeout(LOOP_T);
  if (!G || G.over || BUSY || G.tile_mode !== "random") return;
  if (G.waiting.kind === "ai" && $("#auto").checked) {
    if (away()) Promise.resolve().then(() => post("/api/game/advance"));        // 가려진 창은 타이머가 1초~1분까지 늦어지므로 바로
    else LOOP_T = setTimeout(() => post("/api/game/advance"), 260 * SPEED);
  }
  else if (autoPass()) LOOP_T = setTimeout(() => { if (!BUSY && autoPass()) doAct(G.calc.player, "pass"); else schedule(); }, 60);
  // 리치 후 쯔모기리: 다른 것을 할 수 없으면 뽑은 패를 잠깐 보여 준 뒤 그대로 버린다
  else if (onlyTsumogiri(G)) LOOP_T = setTimeout(() => {
    if (HAND_DRAG_SYNC || BUSY || !onlyTsumogiri(G)) return void (LOOP_T = setTimeout(schedule, 150));       // 손패를 옮기는 중이면 끝난 뒤에
    tsumogiri(true);
  }, 420 * SPEED);
  // 자동 화료: 내 차례에 쯔모, 남의 패에 론이 가능하면 잠깐 뒤 저절로 화료한다
  else if ($("#autoWin").checked && G.calc && (G.waiting.kind === "human_turn" || G.waiting.kind === "human_react")
           && G.calc.player === viewSeat()) {
    const win = G.calc.actions.find((a) => a.id === "tsumo" || a.id === "ron");
    if (win) LOOP_T = setTimeout(() => {
      if (BUSY || !G.calc || !G.calc.actions.some((a) => a.id === win.id)) return;
      toast(`⚡ 자동 화료: ${win.id === "tsumo" ? "쯔모" : "론"}`);
      doAct(G.calc.player, win.id, null, true);
    }, 450 * SPEED);
  }
}

async function post(path, body) {
  if (BUSY) return;
  BUSY = true;
  let ng;
  try { ng = await gamePost(path, body, G); }
  catch (e) { BUSY = false; DROP_AT = null; toast(e.message); render(); schedule(); return; }
  BUSY = false;
  await apply(ng, !!(ng && G && ng.record_id !== G.record_id));      // 다른 창에서 새 대국을 시작했으면 처음부터
}
function tsumogiri(auto) {
  const p = viewSeat(), d = document.getElementById("dr-" + p);
  if (d) CLICK_FROM = rectC(d);
  doAct(p, "discard " + G.players[p].draw, null, auto);
}
function doAct(p, id, tile, auto) {
  RIICHI = false;
  setHint(null);
  const kind = G.waiting.kind === "human_react" ? "/api/game/react" : "/api/game/act";
  DROP_AT = tile && tile.at >= 0 ? { at: tile.at, t: id.split(" ")[1] } : null;
  post(kind, { player: p, action: id, ...(tile && tile.fromHand ? { from_hand: true } : {}),
    ...(kind.endsWith("/act") && !auto ? { think: PlayClock.think() } : {}) });         // 고민한 시간 (패보의 시간 탭)
}

// 창이 다시 보이거나 인터넷이 돌아오면, 쉬고 있던 진행을 이어 간다
document.addEventListener("visibilitychange", () => { if (!document.hidden && !BUSY) schedule(); });

// 우클릭 잠금: 메뉴가 뜨지 않고, 오른쪽·가운데 버튼으로는 패나 점봉이 집히지도 않는다
window.addEventListener("contextmenu", (e) => e.preventDefault(), true);
window.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse" && e.button !== 0) e.stopImmediatePropagation(); }, true);

// ---------------------------------------------------------------- 시작
(() => {
  let sp = "normal";
  try { sp = localStorage.getItem("mahjong-ai-table-speed") || "normal"; } catch (e) {}
  const setSpeed = (v) => {
    SPEED = SPEEDS[v] || 1;
    document.querySelectorAll("#speed button").forEach((b) => b.classList.toggle("on", b.dataset.v === v));
    try { localStorage.setItem("mahjong-ai-table-speed", v); } catch (e) {}
  };
  document.querySelectorAll("#speed button").forEach((b) => (b.onclick = () => setSpeed(b.dataset.v)));
  setSpeed(sp);
  try { $("#showAI").checked = localStorage.getItem("mahjong-ai-table-showai") === "1"; } catch (e) {}
  $("#showAI").onchange = () => { try { localStorage.setItem("mahjong-ai-table-showai", $("#showAI").checked ? "1" : "0"); } catch (e) {} if (G && !BUSY) render(); };
  $("#auto").onchange = () => schedule();
  $("#sfxOn").checked = SFX.on; $("#sfxVol").value = SFX.vol;
  $("#sfxOn").onchange = () => { SFX.on = $("#sfxOn").checked; };
  $("#sfxVol").oninput = () => { SFX.vol = +$("#sfxVol").value; };
  $("#sfxVol").onchange = () => SFX.tile();          // 크기를 바꾸면 한 번 들려 준다
  try { D25 = localStorage.getItem("mahjong-ai-table-25d") !== "0"; } catch (e) {}
  if (D25 && !T3D.available()) D25 = false;            // 3D(WebGL2)를 못 쓰는 브라우저면 평면으로
  $("#d25").checked = D25;
  $("#d25").onchange = () => { D25 = $("#d25").checked; if (D25 && !T3D.available()) { D25 = $("#d25").checked = false; toast("이 브라우저에서는 3D(WebGL2)를 쓸 수 없어 평면으로 보여 줍니다"); return; } try { localStorage.setItem("mahjong-ai-table-25d", D25 ? "1" : "0"); } catch (e) {} if (G) render(BUSY ? { noBar: true } : {}); };
  $("#autoTG").checked = AUTO_TG; $("#autoTG").onchange = () => setAutoTG($("#autoTG").checked);
  $("#autoSort").checked = AUTO_SORT; $("#autoSort").onchange = () => setAutoSort($("#autoSort").checked);
  $("#autoWin").onchange = () => { saveRoundToggle("autoWin"); schedule(); };
  $("#noCall").onchange = () => { saveRoundToggle("noCall"); if (G && !BUSY) render(); schedule(); };
  try { $("#manual").checked = localStorage.getItem("mahjong-ai-table-manual") !== "0"; } catch (e) {}
  $("#manual").onchange = () => { try { localStorage.setItem("mahjong-ai-table-manual", $("#manual").checked ? "1" : "0"); } catch (e) {} if (G && !BUSY) render(); };
  // 플레이 시간: 상가가 버린 뒤 내가 산에서 패를 가져오기 전, 결과 창이 뜬 뒤부터 다음 배패가 끝날 때까지는 멈춘다
  PlayClock.init({ get: () => G, el: $("#clock"), drawPending: () => PEND_STACK != null || (G && HIDE.has("dr-" + viewSeat())), resultShown: () => REVEAL_RESULT, dealing: () => DEALING, edited: () => { if (!BUSY) render(); } });
  api("/api/game").then((g) => apply(g, true).then(schedule)).catch(() => { G = null; render(); });
})();
