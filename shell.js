// 앱의 껍데기. 파이썬 엔진(워커)을 하나만 켜 두고, 화면(iframe)이 바뀌어도 계속 쓴다.
// 화면들은 parent.MJ.request() 로 엔진에 묻는다 (mobile.js 가 fetch("/api/...") 를 여기로 돌린다).
(() => {
  const $ = (s) => document.querySelector(s), page = $("#page"), st = $("#boot .st"), bar = $("#boot .bar i");
  const STAGES = ["파이썬을 켜는 중", "저장된 대국을 읽는 중", "마작 엔진을 여는 중"];
  let seq = 0, worker = null, resolveReady; const waiting = new Map();
  const ready = new Promise((r) => (resolveReady = r));
  const warn = (t) => { const w = $("#warn"); w.textContent = t; w.style.display = "block"; w.onclick = () => (w.style.display = "none"); setTimeout(() => (w.style.display = "none"), 12000); };
  const fail = (t) => { st.textContent = "앱을 열지 못했습니다. " + t; if (!$("#boot button")) { const b = document.createElement("button"); b.textContent = "다시 열기"; b.onclick = () => location.reload(); $("#boot").append(b); } };

  function start() {
    try { worker = new Worker("engine.worker.js", { type: "module" }); } catch (e) { return fail("iOS 16.4 이상이 필요합니다."); }
    worker.onmessage = ({ data: d }) => {
      if (d.stage) { st.textContent = d.stage + "…"; bar.style.width = 15 + 28 * STAGES.indexOf(d.stage) + "%"; }
      else if (d.warn) warn(d.warn);
      else if (d.fail) fail(d.fail);
      else if (d.ready) { bar.style.width = "100%"; resolveReady(); }
      else if (d.id) { const f = waiting.get(d.id); waiting.delete(d.id); if (f) f(d); }
    };
    worker.onerror = (e) => { if (!MJ.up) fail(e.message || "엔진 파일을 읽지 못했습니다."); };
  }
  const send = (msg, transfer) => new Promise((res) => { const id = ++seq; waiting.set(id, res); worker.postMessage({ id, ...msg }, transfer || []); });

  // ---------- 화면 크기와 방향 ----------
  // 손탁은 늘 가로로 보여 준다: 휴대폰을 세로로 들고 있거나 화면 회전이 잠겨 있으면 화면 자체를 90도 돌린다
  function fit() {
    const W = innerWidth, H = innerHeight, cs = getComputedStyle($("#probe")), px = (k) => parseFloat(cs[k]) || 0;
    const top = px("paddingTop"), right = px("paddingRight"), left = px("paddingLeft");
    // iOS 26 의 홈 화면 앱은 세로일 때 화면 높이를 상태 막대만큼 짧게 알려 준다 (WebKit 버그 313800). 화면 아래 끝에는 아무것도 그릴 수 없는 띠가 남는다.
    // 홈 막대는 그 띠 안에 있으므로 아래 여백은 따로 둘 필요가 없고, 띠는 지금 화면의 끝 색으로 칠해 이어져 보이게 한다
    const gap = screen.height - H, short = H > W && top >= 20 && Math.abs(gap - top) <= 4, bottom = short ? Math.max(0, px("paddingBottom") - gap) : px("paddingBottom");
    document.documentElement.style.background = document.body.style.background = !MJ.up ? "" : MJ.landscape ? "#14231c" : short ? "#fff" : "";
    const turn = MJ.landscape && H > W, s = page.style;
    s.width = (turn ? H : W) + "px"; s.height = (turn ? W : H) + "px"; s.transform = turn ? `translateX(${W}px) rotate(90deg)` : "none";
    MJ.turned = turn;
    MJ.inset = turn ? { l: top, t: right, r: bottom, b: left } : { l: left, t: top, r: right, b: bottom };
    try { page.contentWindow.mobileInset && page.contentWindow.mobileInset(); } catch (e) { /* 아직 안 열린 화면 */ }
  }
  const PAGES = { "": "home.html", "home": "home.html", "table": "table.html", "records": "records.html", "ranking": "ranking.html" };

  const MJ = window.MJ = {
    up: false, landscape: false, turned: false, inset: { l: 0, t: 0, r: 0, b: 0 }, ready, warn,
    request: (method, url, body) => ready.then(() => send({ method, url, body })),
    flush: () => ready.then(() => send({ flush: true })),
    exportZip: (ids) => ready.then(() => send({ export: ids || null })).then((r) => r.body),
    importFile: (buf) => ready.then(() => send({ method: "POST", url: "/api/phone/import", body: buf }, [buf])),
    go(path) { const [p, hash] = path.split("#"), k = p.split("?")[0].replace(/^\//, "").replace(/\.html$/, ""); page.contentWindow.location.replace(new URL((PAGES[k] || "home.html") + (hash ? "#" + hash : ""), location.href).href); },      // replace: 이동 기록을 안 남겨야 화면 가장자리에서 민 손가락이 iOS 의 '뒤로 가기' 가 되지 않는다
    offline: "none",          // none → saving → ready
    onoffline: null,
  };
  page.addEventListener("load", () => { try { MJ.landscape = page.contentDocument.body.dataset.landscape === "1"; } catch (e) { MJ.landscape = false; } fit(); });
  addEventListener("resize", fit); addEventListener("orientationchange", () => setTimeout(fit, 250));
  // 앱이 뒤로 갈 때 바로 저장 (iOS 는 뒤에 있는 앱을 언제든 끌 수 있다)
  const flush = () => { if (MJ.up) worker.postMessage({ flush: true }); };
  document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); }); addEventListener("pagehide", flush);
  document.addEventListener("gesturestart", (e) => e.preventDefault());        // 두 손가락 확대 막기

  start();
  ready.then(async () => {
    MJ.up = true;
    const r = await MJ.request("GET", "/api/game"); let g = null; try { g = JSON.parse(new TextDecoder().decode(r.body)); } catch (e) { /* 처음 */ }
    page.src = g && !g.over ? "table.html" : "home.html"; MJ.landscape = !!(g && !g.over); fit();
    page.addEventListener("load", () => setTimeout(() => $("#boot").classList.add("done"), 60), { once: true });
  });

  // ---------- 오프라인 저장 ----------
  const setOff = (v, info) => { MJ.offline = v; MJ.offlineInfo = info || ""; if (MJ.onoffline) try { MJ.onoffline(); } catch (e) { /* 화면이 바뀜 */ } };
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ("serviceWorker" in navigator && isSecureContext) {
    navigator.serviceWorker.addEventListener("message", ({ data }) => { if (data.progress != null) setOff("saving", Math.round(data.progress * 100) + "%"); });
    setOff("saving");
    navigator.serviceWorker.register("sw.js").then(async (reg) => {
      const check = async () => { const n = await caches.keys(), sw = reg.active; if (sw && n.length) setOff("ready"); };
      const watch = (w) => w && w.addEventListener("statechange", () => {
        if (w.state === "activated") setOff("ready");
        if (w.state === "installed" && reg.active) { MJ.update = () => { navigator.serviceWorker.addEventListener("controllerchange", () => location.reload()); reg.waiting.postMessage("skip"); }; setOff("ready"); }
        if (w.state === "redundant" && MJ.offline === "saving") setOff("none", "저장이 끊겼습니다. 인터넷이 될 때 앱을 다시 열어 주세요");
      });
      watch(reg.installing); reg.addEventListener("updatefound", () => watch(reg.installing));
      if (reg.active) check();
    }).catch(() => setOff("none", "오프라인 저장을 할 수 없는 주소입니다"));
  }
})();
