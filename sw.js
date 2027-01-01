// 오프라인: 처음 열 때 앱 파일을 전부 휴대폰에 저장하고, 그 뒤로는 저장한 것만 쓴다. 새 버전이 올라오면 뒤에서 받아 두었다가 다음에 열 때 바꾼다.
const NAME = "mahjong-486af5d65d", FILES = [["THIRD_PARTY.txt", 379], ["common.css", 17133], ["common.js", 42836], ["engine.worker.js", 3264], ["engine.zip", 190080], ["home.html", 13007], ["icons/icon-180.png", 25974], ["icons/icon-192.png", 28267], ["icons/icon-512.png", 101683], ["index.html", 2662], ["manifest.webmanifest", 378], ["mobile.js", 4688], ["playclock.js", 6515], ["pyodide/pyodide-lock.json", 112205], ["pyodide/pyodide.asm.js", 1255688], ["pyodide/pyodide.asm.wasm", 10105545], ["pyodide/pyodide.mjs", 13931], ["pyodide/python_stdlib.zip", 2360737], ["ranking.html", 52856], ["records.html", 94117], ["sfx.js", 7516], ["shell.js", 6406], ["sticks.js", 4887], ["table.html", 54039], ["table.js", 111610], ["table3d.js", 41727]];
self.addEventListener("install", (e) => e.waitUntil((async () => {
  const c = await caches.open(NAME), total = FILES.reduce((a, [, n]) => a + n, 0); let done = 0;
  const tell = async () => { for (const w of await self.clients.matchAll({ includeUncontrolled: true })) w.postMessage({ progress: done / total }); };
  for (const [f, n] of FILES) {
    const r = await fetch(f, { cache: "reload" }); if (!r.ok) throw new Error(f + " " + r.status);
    await c.put(f, r); done += n; await tell();
  }
  await c.put("./", (await c.match("index.html")).clone());
})()));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("mahjong-") && k !== NAME) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener("message", (e) => { if (e.data === "skip") self.skipWaiting(); });
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => (await (await caches.open(NAME)).match(e.request, { ignoreSearch: true })) || fetch(e.request))());
});
