// 모든 화면이 맨 먼저 읽는 파일: 엔진 연결, 화면 이동, 아이폰 손질
(() => {
  const MJ = parent !== window ? parent.MJ : null;
  if (!MJ) { location.replace("index.html"); return; }        // 화면 파일을 직접 열었으면 앱으로
  window.MJ = MJ;
  const real = window.fetch.bind(window);
  // fetch("/api/...") → 앱 안의 엔진으로
  window.fetch = (url, o = {}) => {
    if (typeof url !== "string" || !url.startsWith("/")) return real(url, o);
    if (url.startsWith("/sounds/")) return Promise.resolve(new Response("", { status: 404 }));
    const main = MJ.request(o.method || "GET", url, o.body == null ? null : o.body).then((r) => new Response(r.body, { status: r.status, headers: r.headers }));
    if (!o.signal) return main;
    return Promise.race([main, new Promise((_, no) => { const f = () => no(new DOMException("그만둠", "AbortError")); if (o.signal.aborted) f(); else o.signal.addEventListener("abort", f, { once: true }); })]);
  };
  window.go = (path) => MJ.go(path);
  // 앱 안의 주소("/records" 등)를 새 창으로 열면 앱 밖으로 나가 404 가 된다 → 앱 안에서 이동
  const realOpen = window.open.bind(window);
  window.open = (url, ...a) => (typeof url === "string" && url.startsWith("/") ? (MJ.go(url), null) : realOpen(url, ...a));
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[href]"); if (!a) return;
    const href = a.getAttribute("href") || a.getAttribute("xlink:href") || "";
    if (href.startsWith("/")) { e.preventDefault(); e.stopPropagation(); MJ.go(href); }
  }, true);
  window.mobileInset = () => {
    const s = document.documentElement.style, i = { ...MJ.inset }, b = document.body && document.body.dataset.tab, wide = innerWidth > innerHeight && innerWidth >= 560;
    for (const [k, v] of Object.entries(i)) s.setProperty("--o" + k, v + "px");        // 화면 가장자리 (노치·홈 막대)
    if (b) { document.body.classList.toggle("rail", wide); if (wide) i.l += 66; else i.b = Math.max(6, i.b * 0.7) + 56; }        // 탭 줄이 차지하는 자리
    for (const [k, v] of Object.entries(i)) s.setProperty("--s" + k, v + "px");
    window.dispatchEvent(new Event("resize"));
  };
  mobileInset();
  // 아래쪽 탭 줄 (휴대폰을 눕히면 왼쪽): 대국 · 패보 · 랭킹. 치던 대국이 있으면 '이어서' 도
  document.addEventListener("DOMContentLoaded", () => {
    const cur = document.body.dataset.tab; if (!cur) return;
    const css = document.createElement("style");
    css.textContent = `.tabs { position: fixed; z-index: 15; left: 0; right: 0; bottom: 0; height: calc(56px + max(6px, var(--ob, 0px) * .7)); padding: 0 calc(var(--or, 0px) + 8px) max(6px, calc(var(--ob, 0px) * .7)) calc(var(--ol, 0px) + 8px); box-sizing: border-box; display: flex; background: rgba(255,255,255,.96); border-top: 1px solid #ddd8ca; }
.tabs button { flex: 1; min-height: 0; border: 0; border-radius: 12px; background: none; padding: 5px 0 3px; font-size: 12px; font-weight: 700; color: #8b867a; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; } .tabs i { font-style: normal; font-size: 22px; line-height: 1.15; filter: grayscale(1); opacity: .6; }
.tabs .on { color: #c2410c; } .tabs .on i, .tabs .live i { filter: none; opacity: 1; } .tabs .live { color: #1f6f4f; }
.rail .tabs { right: auto; top: 0; height: auto; width: calc(66px + var(--ol, 0px)); flex-direction: column; justify-content: center; gap: 6px; padding: calc(var(--ot, 0px) + 6px) 4px 10px calc(var(--ol, 0px) + 4px); border-top: 0; border-right: 1px solid #ddd8ca; } .rail .tabs button { flex: 0 1 66px; }`;
    document.head.append(css);
    const nav = document.createElement("nav"); nav.className = "tabs";
    const add = (k, icon, label, path, first) => { const b = document.createElement("button"), i = document.createElement("i"); i.textContent = icon; b.append(i, label); b.className = k === cur ? "on" : k === "table" ? "live" : ""; b.onclick = () => (k === cur && k !== "records" ? scrollTo({ top: 0, behavior: "smooth" }) : MJ.go(path)); first ? nav.prepend(b) : nav.append(b); };
    add("home", "🀄", "새 대국", "/home"); add("records", "📜", "패보", "/records"); add("ranking", "🏆", "랭킹", "/ranking");
    document.body.append(nav); mobileInset();
    window.fetch("/api/game").then((r) => r.json()).then((g) => { if (g && !g.over) add("table", "▶️", "이어서", "/table", true); }).catch(() => {});
  });
  document.addEventListener("gesturestart", (e) => e.preventDefault());
  document.addEventListener("contextmenu", (e) => e.preventDefault());
})();
