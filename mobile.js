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
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[href]"); if (!a) return;
    const href = a.getAttribute("href") || a.getAttribute("xlink:href") || "";
    if (href.startsWith("/")) { e.preventDefault(); e.stopPropagation(); MJ.go(href); }
  }, true);
  window.mobileInset = () => {
    const i = MJ.inset, s = document.documentElement.style;
    for (const [k, v] of Object.entries(i)) s.setProperty("--s" + k, v + "px");
    window.dispatchEvent(new Event("resize"));
  };
  mobileInset();
  document.addEventListener("gesturestart", (e) => e.preventDefault());
  document.addEventListener("contextmenu", (e) => e.preventDefault());
})();
