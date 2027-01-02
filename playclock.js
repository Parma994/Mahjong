/* 플레이 시간 시계 (손탁·목록 화면 공용).
   멈추는 때 — 쉬러 가도 시간에 들어가지 않는다:
     · 내 상가가 버린 뒤 내가 패를 뽑기 전
     · 국이 끝나 결과가 나온 뒤부터 다음 국의 배패가 끝날 때까지 (내가 친이면 첫 패를 뽑을 때까지)
   잰 시간은 10초마다 서버로 보내 대국(패보)에 쌓는다. */
const PlayClock = (() => {
  const GAP = 90;                  // 이보다 오래 끊겼다 이어지면 PC 절전 등으로 보고 세지 않는다 (초)
  let get = () => null, drawPending = () => false, blocked = () => false, resultShown = () => true, dealing = () => false, el = null;
  let rid = null, ks = null, base = 0, acc = 0, last = Date.now(), sent = Date.now(), flying = false;

  const me = (G) => { const i = G.players.findIndex((p) => p.kind === "human"); return i >= 0 ? i : null; };
  // 멈춰 있는 이유 (재는 중이면 null)
  const WHY = { edit: "시간을 고치는 중 — 멈춰 있습니다", result: "국이 끝났습니다 — 다음 국의 배패가 끝날 때까지 시간이 멈춥니다. 쉬어도 됩니다",
    deal: "배패 중 — 시간이 멈춰 있습니다. 쉬어도 됩니다", draw: "내가 뽑기 전 — 시간이 멈춰 있습니다. 쉬어도 됩니다" };
  const editing = () => !!document.getElementById("ptEdit");       // 시간 고치기 창이 열려 있다
  function paused(G) {
    if (editing()) return "edit";
    if (G.result) return resultShown() ? "result" : null;        // 화료 연출·점봉 주고받기까지는 잰다
    if (dealing()) return "deal";
    const p = me(G);
    if (p == null) return null;
    const evs = (G.events || []).filter((e) => ["draw", "discard", "call", "kan", "kita"].includes(e.t));
    let i = evs.length - 1;
    // 서버는 이미 뽑아 두었지만 화면에서는 아직 산에서 안 가져온 상태
    if (i >= 0 && evs[i].t === "draw" && evs[i].p === p && drawPending()) { if (i === 0) return "draw"; i--; }      // i === 0: 친의 첫 쯔모
    return i >= 0 && evs[i].t === "discard" && evs[i].p === (p - 1 + G.mode) % G.mode ? "draw" : null;
  }
  const running = (G) => !!G && !G.over && !blocked() && !paused(G);
  const total = () => base + acc;
  function fmt(s) {
    s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, "0");
    return h ? `${h}:${String(m).padStart(2, "0")}:${x}` : `${m}:${x}`;
  }
  function paint(G) {
    if (!el) return;
    el.style.display = G && !blocked() ? "" : "none";
    if (!G) return;
    const p = !G.over && paused(G);
    el.textContent = `${G.over ? "🏁" : p ? "⏸\uFE0E" : "⏱\uFE0E"} ${fmt(total())}`;
    el.classList.toggle("paused", !!p);
    el.title = (G.over ? "이 대국의 플레이 시간" : p ? WHY[p]
      : "플레이 시간 (상가가 버린 뒤 내가 패를 뽑기 전, 국과 국 사이 시간은 빼고 잽니다)") + " · 누르면 국별 시간을 고칠 수 있습니다";
  }
  async function flush(beacon) {
    if (!rid || acc < 0.2 || flying) return;
    const body = JSON.stringify({ record_id: rid, seconds: Math.round(acc * 10) / 10, kyoku: ks }), took = acc, id = rid;
    sent = Date.now();
    if (beacon) { if (navigator.sendBeacon("/api/game/clock", new Blob([body], { type: "application/json" }))) { base += took; acc = 0; } return; }
    flying = true;
    try {
      const r = await fetch("/api/game/clock", { method: "POST", headers: { "Content-Type": "application/json" }, body });
      const j = await r.json();
      if (id === rid && r.ok) { acc = Math.max(0, acc - took); if (j.ok) base = j.play_seconds; }
    } catch (e) { /* 서버가 잠깐 안 되면 다음에 다시 보낸다 */ } finally { flying = false; }
  }
  // ---- 내 고민 시간: 쯔모패가 손에 들어온 순간(또는 울은 직후)부터 그 차례의 행동을 고를 때까지 ----
  const TK = "mahjong-ai-think";
  let tkey = null, tsec = 0, tlast = 0;
  function thinkKey(G) {
    if (!G || G.over || G.result || blocked() || !G.waiting || G.waiting.kind !== "human_turn" || drawPending()) return null;
    const n = (G.events || []).filter((e) => ["draw", "discard", "call", "kan", "kita"].includes(e.t)).length;
    return `${G.record_id}:${G.kyoku_serial}:${n}:${G.waiting.player}`;
  }
  function thinkSync() {
    const key = thinkKey(get()), now = Date.now(), dt = (now - tlast) / 1000; tlast = now;
    if (key !== tkey) {
      tkey = key; tsec = 0;
      try { const v = JSON.parse(sessionStorage.getItem(TK) || "null"); if (key && v && v.key === key) tsec = +v.sec || 0; } catch (e) {}      // 고민하다 새로고침해도 이어서 잰다
    } else if (key && dt > 0 && dt < GAP && !editing()) tsec += dt;
  }
  function think() { thinkSync(); return tkey ? Math.round(tsec * 10) / 10 : null; }
  let was = false;                 // 직전까지 재고 있었는지
  function tick() {
    const G = get(), now = Date.now(), dt = (now - last) / 1000; last = now;
    thinkSync();
    if (was && dt > 0 && dt < GAP) acc += dt;
    if (G && G.record_id !== rid) { flush(true); rid = G.record_id; ks = G.kyoku_serial; base = G.play_seconds || 0; acc = 0; }
    if (G && G.kyoku_serial !== ks) { flush(); ks = G.kyoku_serial; }        // 국이 바뀌면 지난 국 몫을 먼저 보낸다
    const run = running(G);
    if (was && !run) flush();                    // 멈추거나 끝날 때 바로 저장
    else if (now - sent > 10000) flush();
    was = run;
    paint(G);
  }
  function init(o) {
    get = o.get; drawPending = o.drawPending || drawPending; blocked = o.blocked || blocked; resultShown = o.resultShown || resultShown; dealing = o.dealing || dealing; el = o.el;
    if (el) {
      el.setAttribute("role", "button"); el.tabIndex = 0;
      el.onclick = async () => { const G = get(); if (!G) return; tick(); await flush(); playTimeDialog(G.record_id, (r) => { if (rid === G.record_id) { base = r.play_seconds; const g = get(); if (g && g.record_id === rid) g.play_seconds = r.play_seconds; paint(g); o.edited && o.edited(); } }); };
      el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); el.click(); } };
    }
    tick(); setInterval(tick, 500);
    addEventListener("pagehide", () => { tick(); flush(true); if (tkey) try { sessionStorage.setItem(TK, JSON.stringify({ key: tkey, sec: tsec })); } catch (e) {} });
  }
  return { init, fmt, total, paused, think, thinkSync };
})();
