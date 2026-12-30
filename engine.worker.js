// 파이썬(대국 규칙·기준봇·패보)을 화면과 따로 돌리는 워커. 화면은 {id, url, method, body} 를 보내고 {id, status, headers, body} 를 받는다.
import { loadPyodide } from "./pyodide/pyodide.mjs";

let py, handle, flushPy, exportPy, timer = null, syncing = Promise.resolve();
const say = (stage) => postMessage({ stage });
const syncfs = (load) => new Promise((res, rej) => py.FS.syncfs(load, (e) => (e ? rej(e) : res())));

const ready = (async () => {
  say("파이썬을 켜는 중");
  py = await loadPyodide({ indexURL: new URL("./pyodide/", import.meta.url).href });
  say("저장된 대국을 읽는 중");
  py.FS.mkdirTree("/data");
  try { py.FS.mount(py.FS.filesystems.IDBFS, {}, "/data"); await syncfs(true); }
  catch (e) { postMessage({ warn: "이 브라우저 창에서는 저장이 안 됩니다 (개인정보 보호 모드일 수 있어요). 닫으면 대국이 사라집니다." }); }
  say("마작 엔진을 여는 중");
  const zip = await (await fetch(new URL("./engine.zip", import.meta.url))).arrayBuffer();
  py.FS.mkdirTree("/app"); py.unpackArchive(zip, "zip", { extractDir: "/app" });
  // 기기의 시간대로 패보 날짜가 찍히게 (파이썬은 브라우저의 시간대를 모른다)
  const off = -new Date().getTimezoneOffset(), a = Math.abs(off);
  py.runPython(`import os, sys, time\nos.environ["TZ"] = "UTC${off >= 0 ? "-" : "+"}${Math.floor(a / 60)}:${String(a % 60).padStart(2, "0")}"\ntime.tzset() if hasattr(time, "tzset") else None\nsys.path.insert(0, "/app")\nimport boot`);
  const boot = py.pyimport("boot");
  handle = boot.handle; flushPy = boot.flush; exportPy = boot.export_records;
  postMessage({ ready: true });
})();
ready.catch((e) => postMessage({ fail: String((e && e.message) || e) }));

// 저장: 수를 둘 때마다가 아니라 잠깐 쉴 때, 그리고 앱이 뒤로 갈 때 바로
function save() {
  clearTimeout(timer); timer = null;
  syncing = syncing.then(async () => { if (flushPy()) await syncfs(false); }).catch((e) => postMessage({ warn: "저장하지 못했습니다: " + ((e && e.message) || e) }));
  return syncing;
}
const saveSoon = () => { clearTimeout(timer); timer = setTimeout(save, 1200); };

onmessage = async ({ data }) => {
  try { await ready; } catch (e) { if (data.id) postMessage({ id: data.id, status: 503, headers: {}, body: '{"detail":"엔진을 켜지 못했습니다"}' }); return; }
  if (data.flush) { await save(); if (data.id) postMessage({ id: data.id, status: 200, headers: {}, body: "{}" }); return; }
  if (data.export !== undefined) {
    const ids = data.export ? py.toPy(data.export) : undefined, r = ids ? exportPy(ids) : exportPy();
    let buf = null; if (r) { buf = r.toJs().slice().buffer; r.destroy(); }
    postMessage({ id: data.id, status: 200, headers: {}, body: buf }, buf ? [buf] : []); return;
  }
  const body = data.body == null ? undefined : typeof data.body === "string" ? data.body : py.toPy(new Uint8Array(data.body));
  const r = handle(data.method || "GET", data.url, body), [status, h, b] = r;
  const out = b.toJs().slice().buffer, headers = Object.fromEntries(h.toJs());
  h.destroy(); b.destroy(); r.destroy();
  postMessage({ id: data.id, status, headers, body: out }, [out]);
  saveSoon();
};
