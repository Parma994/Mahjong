"use strict";
// 분석 화면(index.html)과 대국 화면(game.html)이 같이 쓰는 코드

// ======================================================================
// 상수 · 패 유틸
// ======================================================================
const SEATS4 = ["E", "S", "W", "N"], SEATS3 = ["E", "S", "W"];
const SEAT_KO = { E: "동가", S: "남가", W: "서가", N: "북가" };
const WIND_KO = { E: "동", S: "남", W: "서", N: "북" };
const HONOR = ["東", "南", "西", "北", "白", "發", "中"];
const SUIT_CH = { m: "萬", p: "筒", s: "索" };
// 페이지(html)가 기대하는 common.js 버전. 함수를 새로 추가하면 올린다.
const COMMON_JS_VERSION = 12;   // 3: meldEl (부로 방향)

const MELD_KO = { chi: "치", pon: "퐁", minkan: "명깡", ankan: "안깡", kakan: "가깡" };
const MELD_N = { chi: 3, pon: 3, minkan: 4, ankan: 4, kakan: 4 };
const $ = (s) => document.querySelector(s);
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

const num = (t) => (t[0] === "0" ? 5 : +t[0]);
const kindKey = (t) => t[1] + num(t);                     // 적5와 일반5를 같은 종류로
const sortKey = (t) => "mpsz".indexOf(t[1]) * 20 + num(t) * 2 + (t[0] === "0" ? 0 : 1);
const sortTiles = (a) => [...a].sort((x, y) => sortKey(x) - sortKey(y));
const sanmaForbidden = (t) => t[1] === "m" && num(t) >= 2 && num(t) <= 8;

function parseTiles(text, allowMarks) {
  const out = []; let digits = [];
  for (const ch of String(text || "")) {
    if (/[\s,]/.test(ch)) { if (digits.length) throw new Error("수트 문자 누락"); continue; }
    if (/[0-9]/.test(ch)) digits.push(ch);
    else if ("mpsz".includes(ch)) {
      if (!digits.length) throw new Error(`'${ch}' 앞에 숫자가 없음`);
      for (const d of digits) {
        if (ch === "z" && (d === "0" || +d > 7)) throw new Error(`잘못된 자패 ${d}z`);
        out.push({ t: d + ch, marks: "" });
      }
      digits = [];
    } else if (allowMarks && "*'^".includes(ch) && out.length) out[out.length - 1].marks += ch;
    else throw new Error(`알 수 없는 문자 '${ch}'`);
  }
  if (digits.length) throw new Error("수트 문자 누락");
  return out;
}

// ---------------------------------------------------------------- 패 표시 설정
// style: "num" = 큰 숫자 + 수트 글자/색 (기본), "kanji" = 한자(萬筒索·東南西北)
const HONOR_KO = ["동", "남", "서", "북", "백", "발", "중"];
const TILE_SCALES = [0.85, 1, 1.15, 1.3, 1.5, 1.75];
const TILE_PREF = (() => {
  let v = {};
  try { v = JSON.parse(localStorage.getItem("mahjong-ai-tile-pref") || "{}") || {}; } catch (e) {}
  return { style: v.style === "kanji" ? "kanji" : "num", scale: TILE_SCALES.includes(v.scale) ? v.scale : 1 };
})();
function applyTilePref() { document.documentElement.style.setProperty("--ts", String(TILE_PREF.scale)); }
applyTilePref();

function mountTileControls(container, rerender) {
  const save = () => { try { localStorage.setItem("mahjong-ai-tile-pref", JSON.stringify(TILE_PREF)); } catch (e) {} };
  const draw = () => {
    container.innerHTML = "";
    const box = h("span", "tilectl");
    box.append(h("span", "hint", "패"));
    const seg = h("span", "seg");
    for (const [v, label, tip] of [["num", "숫자", "큰 숫자 + 수트 글자·색"], ["kanji", "한자", "萬筒索·東南西北"]]) {
      const b = h("button", TILE_PREF.style === v ? "on" : "", label); b.title = tip;
      b.onclick = () => { TILE_PREF.style = v; save(); draw(); rerender(); };
      seg.append(b);
    }
    box.append(seg);
    const i = TILE_SCALES.indexOf(TILE_PREF.scale);
    const minus = h("button", null, "−"), plus = h("button", null, "+");
    minus.title = "패 작게"; plus.title = "패 크게";
    minus.disabled = i <= 0; plus.disabled = i >= TILE_SCALES.length - 1;
    const step = (d) => { TILE_PREF.scale = TILE_SCALES[Math.max(0, Math.min(TILE_SCALES.length - 1, i + d))]; save(); applyTilePref(); draw(); rerender(); };
    minus.onclick = () => step(-1); plus.onclick = () => step(1);
    box.append(h("span", "hint", "크기"), minus, h("span", "sz", Math.round(TILE_PREF.scale * 100) + "%"), plus);
    container.append(box);
  };
  draw();
}

// 후리텐 표시: kinds = ["riichi" | "discard" | "temp", ...] (중요한 순서)
const FURITEN_KO = { riichi: "리치 후", discard: "버림패", temp: "동순" };
const FURITEN_WHY = {
  riichi: "리치 후 후리텐: 리치한 뒤 화료패를 놓쳐서 이번 국이 끝날 때까지 론 불가 (쯔모는 가능)",
  discard: "버림패 후리텐: 자기 버림패에 대기패가 있어서 론 불가 (쯔모는 가능)",
  temp: "동순 후리텐: 화료패를 놓쳐서 다음 자기 차례까지 론 불가 (쯔모는 가능)",
};
function furitenBadge(kinds) {
  const b = h("span", "furiten", "후리텐");
  b.title = (kinds || []).map((k) => FURITEN_WHY[k] || k).join("\n");
  return b;
}
// 진행 기록 한 줄 (후리텐 줄은 연노랗게)
function logLineClass(l) { return / 후리텐 — .+ 론 불가$/.test(l) ? "logline furi" : ""; }

// 플레이 시간 (초 → "1시간 5분")
function playTimeText(s) {
  if (s == null) return "";
  const m = Math.round(s / 60);
  return m < 1 ? "1분 미만" : m < 60 ? `${m}분` : `${Math.floor(m / 60)}시간${m % 60 ? ` ${m % 60}분` : ""}`;
}

function tileEl(t, size, extra) {
  const numStyle = TILE_PREF.style === "num";
  const e = h("div", `tile ${t[1]} ${size || ""} ${extra || ""}${numStyle ? " num" : ""}`);
  e.dataset.t = t;
  if (t[1] === "z") {
    const i = +t[0] - 1;
    e.classList.add("d" + t[0]);
    const glyph = t[0] === "5" ? "" : HONOR[i];   // 자패는 한자 고정, 白은 빈칸
    e.appendChild(h("span", "h", glyph));
    e.title = `${HONOR_KO[i]} ${HONOR[i]} (${t})`;
  } else {
    if (t[0] === "0") e.classList.add("red");
    e.appendChild(h("span", "n", String(num(t))));
    e.appendChild(h("span", "s", numStyle ? t[1] : SUIT_CH[t[1]]));
    e.title = `${num(t)}${{ m: "만", p: "통", s: "삭" }[t[1]]} (${t})` + (t[0] === "0" ? " 적5" : "");
  }
  return e;
}


// ======================================================================
// 공통 UI
// ======================================================================
let toastTimer;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 1800); }

async function api(path, body) {
  const r = await fetch(path, body === undefined ? {} : {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const text = await r.text();
  let j = null; try { j = JSON.parse(text); } catch (e) { j = text; }
  if (!r.ok) throw new Error((j && j.detail) || text || r.statusText);
  return j;
}

// 34종 + 적5 팔레트. disabled(t) 가 true 면 흐리게.
function buildPalette(container, mode, onPick, disabled) {
  container.innerHTML = "";
  const mk = (list) => {
    const r = h("div", "row");
    for (const t of list) {
      const e = tileEl(t, "");
      if ((mode === 3 && sanmaForbidden(t)) || (disabled && disabled(t))) e.classList.add("off");
      e.onclick = () => onPick(t);
      r.appendChild(e);
    }
    return r;
  };
  const reds = mode === 3 ? ["0p", "0s"] : ["0m", "0p", "0s"];
  for (const s of "mps") rows(s);
  function rows(s) { container.appendChild(mk([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => n + s).concat(reds.includes("0" + s) ? ["0" + s] : []))); }
  container.appendChild(mk([1, 2, 3, 4, 5, 6, 7].map((n) => n + "z")));
}

// 키보드로 "3m", "406p" 입력: 숫자를 모았다가 수트 문자에서 패로 만든다.
function makeTileKeys(onTiles) {
  let buf = "";
  return {
    handle(e) {
      if (/^[0-9]$/.test(e.key)) { buf += e.key; return true; }
      if ("mpsz".includes(e.key) && buf) {
        const ts = buf.split("").map((d) => d + e.key).filter((t) => !(t[1] === "z" && (t[0] === "0" || +t[0] > 7)));
        buf = "";
        if (ts.length) onTiles(ts);
        return true;
      }
      return false;
    },
    reset() { buf = ""; },
  };
}

function shTxt(n) { return n === -1 ? "화료형" : n === 0 ? "텐파이" : `${n}향청`; }
function safClass(l) {
  if (l === "현물") return "s0";
  if (l.startsWith("스지") || l.startsWith("노찬스") || l.includes("거의안전") || l.startsWith("3마")) return "s1";
  if (l.startsWith("한쪽") || l.startsWith("자패")) return "s2";
  return "s3";
}

function renderCalcInto(c, j, opts = {}) {
  c.innerHTML = "";
  const showAll = !!c._showAll;
  if (!j) { c.appendChild(h("span", "hint", opts.empty || "입력이 완성되면 표시됩니다.")); return; }
  const a = j.analysis;
  const sm = h("div", "summary");
  sm.append(h("span", "big", shTxt(a.current_shanten)));
  const dora = h("span", null, "도라 "); a.dora.forEach((t) => dora.appendChild(tileEl(t, "xs"))); dora.style.display = "inline-flex"; dora.style.gap = "2px"; dora.style.alignItems = "center";
  sm.append(dora, h("span", "hint", `추정 ${a.turn_estimate}순째`));
  c.appendChild(sm);
  if (a.threats.length) {
    const t = h("div"); t.style.marginTop = "6px";
    a.threats.forEach((x) => t.appendChild(h("span", "threat", "⚠ " + x)));
    c.appendChild(t);
  }

  if (a.options.length) {
    const tbl = h("table", "opt");
    tbl.innerHTML = "<tr><th>타패</th><th>결과</th><th style='text-align:right'>유효패</th><th>상세</th></tr>";
    const list = showAll ? a.options : a.options.slice(0, 8);
    for (const o of list) {
      const tr = h("tr");
      const td0 = h("td"); td0.appendChild(tileEl(o.tile, "sm")); tr.appendChild(td0);
      tr.appendChild(h("td", null, shTxt(o.shanten)));
      tr.appendChild(h("td", "num", o.ukeire + "장"));
      const td = h("td");
      if (o.shanten > 0) {
        const uk = h("div", "uk");
        o.ukeire_kinds.forEach(([t, n]) => { const sp = h("span"); sp.append(tileEl(t, "xs"), "×" + n); uk.appendChild(sp); });
        td.appendChild(uk);
      } else {
        o.waits.forEach((w) => {
          const d = h("div", "wait");
          const parts = [`남은 ${w.remaining}장`];
          if (w.dama) parts.push("다마론 " + w.dama.text);
          if (w.riichi) parts.push("리치론 " + w.riichi.text);
          if (w.tsumo) parts.push("다마쯔모 " + w.tsumo.text);
          d.append(tileEl(w.tile, "xs"), " ", parts.join(" / "));
          td.appendChild(d);
        });
        if (o.furiten) td.appendChild(h("div", "furi", "⚠ 후리텐"));
      }
      tr.appendChild(td);
      if (opts.handSel) {
        tr.onmouseenter = () => document.querySelectorAll(opts.handSel).forEach((e) => e.classList.toggle("hl", e.dataset.t === o.tile));
        tr.onmouseleave = () => document.querySelectorAll(opts.handSel).forEach((e) => e.classList.remove("hl"));
      }
      tbl.appendChild(tr);
    }
    c.appendChild(tbl);
    if (a.options.length > 8) {
      const m = h("span", "more", showAll ? "접기" : `나머지 ${a.options.length - 8}개 보기`);
      m.onclick = () => { c._showAll = !showAll; renderCalcInto(c, j, opts); };
      c.appendChild(m);
    }
  }

  if (a.safety.length) {
    c.appendChild(h("h2", null, "안전도")).style.marginTop = "12px";
    const tbl = h("table", "opt");
    const hr = h("tr"); hr.appendChild(h("th", null, "패"));
    a.threat_seats.forEach((s) => hr.appendChild(h("th", null, `vs ${SEAT_KO[s]}`)));
    tbl.appendChild(hr);
    for (const si of a.safety) {
      const tr = h("tr");
      const td0 = h("td"); td0.appendChild(tileEl(si.tile, "xs")); tr.appendChild(td0);
      a.threat_seats.forEach((s) => { const td = h("td"); const l = si.labels[s]; td.appendChild(h("span", "saf " + safClass(l), l)); tr.appendChild(td); });
      tbl.appendChild(tr);
    }
    c.appendChild(tbl);
  }

  if (opts.noActions) return;
  c.appendChild(h("h2", null, "가능한 행동")).style.marginTop = "12px";
  const acts = h("div", "acts");
  j.actions.forEach((x) => { const sp = h("span", null, x.id); sp.title = x.desc; acts.appendChild(sp); });
  c.appendChild(acts);
}

// ---------- 부로: 받아온 패를 옆으로 눕혀서 받아온 방향을 표시 ----------
// m = {type, tiles, called?, side?: "left"|"across"|"right", added?}
// 상가(left) → 맨 왼쪽, 대면(across) → 가운데, 하가(right) → 맨 오른쪽. 가깡은 눕힌 패 위에 더한 패를 얹는다.
const SIDE_ARROW = { left: "◀", across: "▲", right: "▶" };
const SIDE_KO = { left: "상가", across: "대면", right: "하가" };
// 운 지수 표시 (0~100, 50 = 평균). 파랑(불운) ← 회색 → 금색(행운)
const LUCK_KO = { deal: "배패 운", draw: "쯔모 운", dora: "도라 운", clutch: "승부처 운" };
const POINT_KO = { tsumo: "내 쯔모", hit: "피쯔모", duel: "강제 방총", ura: "뒷도라" };
const LUCK_TIP = {      // 항목 이름에 마우스를 올렸을 때의 한 줄 설명
  deal: "처음 받은 13장이 텐파이에 얼마나 가까웠나", draw: "손을 한 걸음 앞당기는 패나 화료패가 기대보다 잘 왔나",
  dora: "도라·적도라·북이 기대보다 많이 들어왔나", clutch: "뒷도라가 맞은 장수와, 리치끼리 붙었을 때 누가 쏘였는지 (횟수로)",
  tsumo: "텐파이에서 화료패를 직접 뽑은 운", hit: "남이 화료패를 뽑아 점수를 내준 운", duel: "리치 중이라 버릴 수밖에 없는 패에 쏘인(쏜) 운", ura: "뒷도라로 늘어난 점수 (받는 쪽·내는 쪽 모두)",
};
// ---------- 패 운 비중 (이 브라우저에 저장, 랭킹·패보 공용) ----------
// 서버가 항목별 z 를 주면 여기서 섞는다: 패 운 = Φ( Σ w·z ÷ √Σw² )
const LUCK_ITEMS = ["deal", "draw", "dora", "clutch"];
const LUCK_PRESETS = [             // 맨 앞이 시작값이자 복원값 (luck.py 의 WEIGHTS 와 같아야 한다)
  { name: "기존", w: { deal: 30, draw: 40, dora: 20, clutch: 10 } },
  { name: "균형형", w: { deal: 30, draw: 30, dora: 20, clutch: 20 } },
  { name: "보수형", w: { deal: 35, draw: 25, dora: 20, clutch: 20 } },
];
const LUCK_CFG_KEY = "mahjong-ai-luck-weights";
const luckDefault = () => ({ w: { ...LUCK_PRESETS[0].w }, mode: "linear" });
function loadLuckCfg() {
  try {
    const c = JSON.parse(localStorage.getItem(LUCK_CFG_KEY) || "null");
    if (c && LUCK_ITEMS.every((k) => Number.isFinite(c.w[k]) && c.w[k] >= 0 && c.w[k] <= 100)) return { w: Object.fromEntries(LUCK_ITEMS.map((k) => [k, c.w[k]])), mode: c.mode === "var" ? "var" : "linear" };
  } catch (e) {}
  return luckDefault();
}
let LUCK_CFG = loadLuckCfg();
function saveLuckCfg() { try { localStorage.setItem(LUCK_CFG_KEY, JSON.stringify(LUCK_CFG)); } catch (e) {} }
const sameW = (a, b) => LUCK_ITEMS.every((k) => a[k] === b[k]);
const luckIsDefault = (c = LUCK_CFG) => c.mode === "linear" && sameW(c.w, LUCK_PRESETS[0].w);
// 입력한 비율을 합 1 로. 모두 0 이면 null
function luckNorm(w) { const s = LUCK_ITEMS.reduce((a, k) => a + w[k], 0); return s > 0 ? Object.fromEntries(LUCK_ITEMS.map((k) => [k, w[k] / s])) : null; }
// 실제로 곱하는 w. 분산 목표 모드에서는 입력을 목표 기여도 v 로 보고 w ∝ √v
function luckEff(c = LUCK_CFG) {
  const n = luckNorm(c.w);
  return n && c.mode === "var" ? luckNorm(Object.fromEntries(LUCK_ITEMS.map((k) => [k, Math.sqrt(n[k])]))) : n;
}
// 항목별 분산 기여도(합 1). corr 가 없으면 항목끼리 무관하다고 본 값 w²/Σw², 있으면 상관까지 넣은 값 w_i·Σ_j w_j·ρ_ij
function luckShare(w, corr) {
  if (!w) return null;
  const c = Object.fromEntries(LUCK_ITEMS.map((a) => [a, w[a] * LUCK_ITEMS.reduce((s, b) => s + w[b] * (corr ? corr[a][b] : a === b ? 1 : 0), 0)]));
  const t = LUCK_ITEMS.reduce((s, k) => s + c[k], 0);
  return t > 0 ? Object.fromEntries(LUCK_ITEMS.map((k) => [k, c[k] / t])) : null;
}
function erf(x) {
  const a = Math.abs(x); let r;
  if (a > 6) r = 1;
  else if (a < 2.5) { let t = a, s = a; for (let n = 1; n < 80; n++) { t *= -a * a / n; s += t / (2 * n + 1); } r = 2 / Math.sqrt(Math.PI) * s; }
  else { let f = 0; for (let n = 60; n > 0; n--) f = n / 2 / (a + f); r = 1 - Math.exp(-a * a) / Math.sqrt(Math.PI) / (a + f); }
  return x < 0 ? -r : r;
}
// 지금 비중으로 본 패 운 (잴 일이 없던 항목은 빼고)
function luckIndex(o, w = luckEff()) {
  if (!o || !o.deal) return null;
  if (o.deal.z === undefined) return o.index;       // 서버를 아직 다시 켜지 않은 경우: 서버가 준 값 그대로
  if (!w) return null;
  let num = 0, den = 0;
  for (const k of LUCK_ITEMS) if (o[k].z != null) { num += w[k] * o[k].z; den += w[k] ** 2; }
  return den > 0 ? Math.round(50 * (1 + erf(num / Math.sqrt(den) / Math.SQRT2))) : null;
}
const pctW = (x) => (x * 100).toFixed(1).replace(/\.0$/, "") + "%";
// "배패 30% · 쯔모 40% · …" (실제로 곱하는 값)
function luckWText() {
  const w = luckEff(); if (!w) return "비중이 모두 0";
  return LUCK_ITEMS.map((k) => `${LUCK_KO[k].replace(" 운", "")} ${pctW(w[k])}`).join(" · ") + (LUCK_CFG.mode === "var" ? " (분산 목표 모드)" : "");
}
const signPt = (x) => (x > 0 ? "+" : x < 0 ? "−" : "") + Math.abs(Math.round(x)).toLocaleString();
// 점수 운 내역 카드: 항목별 +/− 와 합계
function pointCard(o, games) {
  const c = h("div", "ptcard");
  const row = (name, v, cls, tip) => { const r = h("div", "r " + (cls || "")); r.append(h("span", null, name), h("b", v > 0 ? "up" : v < 0 ? "dn" : "", signPt(v))); if (tip) r.title = tip; return r; };
  Object.entries(POINT_KO).filter(([k]) => o[k].n).sort((a, b) => Math.abs(o[b[0]].diff) - Math.abs(o[a[0]].diff))
    .forEach(([k, nm]) => c.append(row(nm, o[k].diff, "", `${LUCK_TIP[k]}\n실제 ${signPt(o[k].actual)}점 · 기대 ${signPt(o[k].expected)}점`)));
  c.append(row("합계", o.points || 0, "tot"));
  if (games > 1) c.append(row("한 대국 평균", (o.points || 0) / games, "pergame"));
  return c;
}
// 운 지수 설명 창 (랭킹·패보의 ? 버튼)
function luckHelp() {
  const old = document.getElementById("luckHelp"); if (old) old.remove();
  const m = h("div", "modal show"); m.id = "luckHelp";
  const b = h("div", "box"), hd = h("div", "lhh"), x = h("button", null, "닫기"), body = h("div", "lhb");
  hd.append(h("b", null, "운 지수 설명"), x); x.onclick = () => m.remove(); m.onclick = (e) => { if (e.target === m) m.remove(); };
  const p = (t) => body.append(h("p", null, t)), t = (s) => body.append(h("h4", null, s));
  const table = (rows) => { const tb = h("table"); rows.forEach((r) => { const tr = h("tr"); r.forEach((c, i) => tr.append(h(i ? "td" : "th", null, c))); tb.append(tr); }); body.append(tb); };
  p("운을 두 가지로 나눠 잽니다. 둘 다 잘 쳤는지(실력)는 보지 않습니다.");
  table([["패 운", "패가 나에게 잘 들어왔나? (0~100)"], ["점수 운", "그 운이 점수를 얼마나 움직였나? (점수와 0~100)"]]);
  t("어떻게 재나요?");
  p("패가 나올 때마다 ‘실제로 온 것 − 확률상 기대되는 만큼’을 더합니다. 산에 남은 100장 중 나에게 필요한 패가 12장이면 기대값은 0.12장입니다. 왔으면 +0.88, 안 왔으면 −0.12. 손을 잘 만들어 필요한 패가 많아지면 기대값도 함께 커지므로, 실력으로 늘린 몫은 빠지고 운만 남습니다.");
  t("0~100은 어떻게 읽나요?");
  table([["50", "평균"], ["80", "같은 만큼 친 100명 중 80명보다 운이 좋았음 (5번에 한 번)"], ["97", "상위 3% (33번에 한 번)"], ["20 · 3", "반대로 그만큼 운이 나빴음"]]);
  t("패 운의 네 항목");
  const W = luckEff(), wp = (k) => (W ? pctW(W[k]) : "0%");
  table([
    [`배패 운 (${wp("deal")})`, "처음 받은 13장이 텐파이에 얼마나 가까운가. 무작위 배패의 평균은 4인 3.58향청, 3인 3.39향청."],
    [`쯔모 운 (${wp("draw")})`, "유효패(손을 한 걸음 앞당기는 패, 텐파이면 화료패)가 기대보다 많이 왔나."],
    [`도라 운 (${wp("dora")})`, "배패와 쯔모로 들어온 도라·적도라(3인은 북도라)가 기대보다 많은가. 깡도라가 손에 맞은 것도 셉니다."],
    [`승부처 운 (${wp("clutch")})`, "뒷도라가 맞은 장수와, 리치한 사람끼리 붙었을 때 누가 쏘이는 패를 뽑았나. 점수가 아니라 횟수로 셉니다."]]);
  t("점수 운의 네 항목");
  table([
    ["내 쯔모", "텐파이에서 화료패를 직접 뽑은 운. 10% 확률로 8,000점을 받을 상황이면, 뽑았을 때 +7,200점, 못 뽑았을 때 −800점."],
    ["피쯔모", "남이 화료패를 뽑아 내가 점수를 낸 운. 친일 때 비싼 손을 쯔모당하면 크게 내려갑니다. 텐파이인 상대가 못 뽑으면 조금씩 올라갑니다."],
    ["강제 방총", "리치 중에는 뽑은 패를 버릴 수밖에 없습니다. 그 패에 쏘이면 −, 상대가 그렇게 나에게 쏘면 +."],
    ["뒷도라", "뒷도라로 늘어난 점수가 기대보다 많은가. 화료한 사람뿐 아니라 점수를 낸 사람에게도 반대로 셉니다."]]);
  p("한 사람이 얻은 만큼 다른 사람이 잃으므로, 점수 운의 합계는 모든 자리를 더하면 0입니다. 본장은 넣고 공탁(리치봉)은 뺍니다.");
  t("두 숫자를 함께 보면");
  table([["패 운 ↑ 점수 운 ↓", "패는 잘 왔는데 마무리에서 불운했음 (상대가 먼저 쯔모 등)"], ["패 운 ↓ 점수 운 ↑", "패는 나빴지만 중요한 순간에 운이 따랐음"], ["둘 다 높은데 순위가 낮음", "운이 아닌 다른 이유로 졌을 가능성"]]);
  t("재지 못하는 것");
  p("상대가 스스로 골라 버린 패로 론한 것은 상대의 선택이라 넣지 않습니다. 안전패가 제때 온 운, 텐파이 전의 운이 몇 점짜리였는지도 알 수 없습니다. 한 국만 보면 크게 출렁이니 한 대국이나 통산으로 보세요. 항목별 비중은 정답이 있는 값이 아니라 정해 둔 값이며, 랭킹 화면의 ⚖ 버튼에서 바꿀 수 있습니다.");
  p(`지금 비중: ${luckWText()}. 항목을 더한 뒤 흔들리는 폭으로 나누므로, 종합 점수를 실제로 움직이는 몫은 비중의 제곱에 비례합니다(30·40·20·10이면 30·53·13·3%).`);
  b.append(hd, body); m.append(b); document.body.append(m);
}
document.addEventListener("keydown", (e) => { if (e.key === "Escape") { const m = document.getElementById("luckHelp"); if (m) m.remove(); } });
function helpBtn() { const q = h("button", "helpq", "?"); q.title = "운 지수 설명 보기"; q.onclick = (e) => { e.stopPropagation(); luckHelp(); }; return q; }
function luckPill(v) {
  const e = h("span", "luckp", v == null ? "—" : String(v));
  if (v != null) {
    const k = Math.min(1, Math.abs(v - 50) / 45);
    e.style.background = v >= 50 ? `hsl(43 ${20 + 75 * k}% ${90 - 30 * k}%)` : `hsl(213 ${15 + 50 * k}% ${91 - 28 * k}%)`;
  }
  return e;
}
function luckText(k, o) {      // 항목별 근거 숫자
  const s = (x) => (x >= 0 ? "+" : "") + x.toFixed(1);
  if (!o || o.score == null) return "해당 상황 없음";
  if (k === "deal") return `평균 ${(-o.actual / o.n).toFixed(2)}향청 (무작위 평균 ${(-o.expected / o.n).toFixed(2)})`;
  if (k === "draw") return `유효패 ${o.actual}장 · 기대 ${o.expected.toFixed(1)}장 (${s(o.diff)})`;
  if (k === "dora") return `도라 ${o.actual}장 · 기대 ${o.expected.toFixed(1)}장 (${s(o.diff)})`;
  return `뒷도라·리치 맞대결 기대보다 ${s(o.diff)}`;
}
// 도라 표시패가 가리키는 도라 (three: 3인은 만수가 1·9만 있어 1m ↔ 9m)
function doraOf(t, three) {
  const n = t[0] === "0" ? 5 : +t[0], s = t[1];
  if (s === "z") return (n <= 4 ? n % 4 + 1 : (n - 5 + 1) % 3 + 5) + "z";
  if (three && s === "m") return (n === 1 ? 9 : 1) + "m";
  return n % 9 + 1 + s;
}
// 뽑아 둔 북(북도라): 실제 패를 금색 틀에 따로 내놓는다. 없으면 null
function kitaBox(n, size = "xs", tile = tileEl) {
  if (!n) return null;
  const b = h("span", "kitabox"), ts = h("span", "kts"); b.title = `뽑은 북 ${n}장 — 화료하면 북도라 ${n}판`;
  for (let i = 0; i < n; i++) ts.append(tile("4z", size, ""));
  b.append(ts, h("span", "klab", `북도라 ${n}`));
  return b;
}
// 예전 패보는 뽑은 북이 '도라'에 합쳐져 있다 → 나눠서 보여 준다
function splitKita(yaku, kita) {
  if (!kita || yaku.some(([n]) => n === "북도라")) return yaku;
  return yaku.flatMap(([n, han]) => n !== "도라" ? [[n, han]] : han > kita ? [["도라", han - kita], ["북도라", kita]] : [["북도라", han]]);
}
// 탁 모양 화면에서 부로의 방향: 상가·하가가 아니라 화면에서 실제로 앉은 자리(0 아래 · 1 오른쪽 · 2 위 · 3 왼쪽)로 정한다.
// 3인은 맞은편 자리가 비어 있어서, 오른쪽 사람의 하가(왼쪽 사람)는 맞은편에, 왼쪽 사람의 상가(오른쪽 사람)도 맞은편에 앉는다
function meldFacing(m, ownerPos, fromPos) {
  if (!m.side || fromPos == null) return m;
  return { ...m, side: [m.side, "right", "across", "left"][(fromPos - ownerPos + 4) % 4] };
}
function meldEl(m, size = "xs", opts = {}) {
  const mk = opts.tile || ((t, sz, extra) => tileEl(t, sz, extra));
  const e = h("div", "meld" + (m.side ? " called-" + m.side : ""));
  e.style.cursor = "default";
  if (opts.label !== false) e.append(h("span", "t", MELD_KO[m.type] + (m.side ? " " + SIDE_ARROW[m.side] : "")));
  const who = opts.fromName != null ? opts.fromName : (m.side ? SIDE_KO[m.side] : "");
  e.title = MELD_KO[m.type] + (m.called ? ` ${m.called} — ${who}에게서` : "") + (m.added ? ` (+${m.added} 가깡)` : "");
  if (m.type === "ankan" || !m.called || !m.side) {
    m.tiles.forEach((t, j) => {
      const te = mk(t, size, "");
      if (m.type === "ankan" && (j === 0 || j === 3)) { te.classList.add("back"); te.innerHTML = ""; }
      e.append(te);
    });
    return e;
  }
  const key = (t) => (t[0] === "0" ? "5" : t[0]) + t[1];
  const rest = [...m.tiles];
  const take = (t) => { let j = rest.indexOf(t); if (j < 0) j = rest.findIndex((x) => key(x) === key(t)); if (j >= 0) rest.splice(j, 1); };
  take(m.called);
  if (m.added) take(m.added);
  let calledEl = mk(m.called, size, "side");
  if (m.added) {
    const st = h("span", "kstack");
    st.append(calledEl, mk(m.added, size, "side"));
    calledEl = st;
  }
  const others = rest.map((t) => mk(t, size, ""));
  const seq = m.side === "left" ? [calledEl, ...others]
    : m.side === "right" ? [...others, calledEl]
    : [others[0], calledEl, ...others.slice(1)];
  seq.forEach((x) => e.append(x));
  return e;
}

// ---------------------------------------------------------------- AI 호출 실패 경고
// 방금 끝난 국 내내 실패한 AI 가 있으면 다음 국으로 넘어가기 전에 창을 띄운다.
// 돌려주는 값: true = 다음 국으로, false = 창을 닫고 결과 화면에 머무름
async function aiFailGate(recordId) {
  if (document.getElementById("aiFail")) return false;
  const keyOf = (f) => `mahjong-ai-failmute:${recordId}:${f.player}:${f.model}`;
  let list;
  try { list = await api("/api/game/ai_failures"); } catch (e) { return true; }     // 확인이 안 된다고 대국을 막지는 않는다
  list = (Array.isArray(list) ? list : []).filter((f) => { try { return sessionStorage.getItem(keyOf(f)) !== "1"; } catch (e) { return true; } });
  if (!list.length || document.getElementById("aiFail")) return !list.length;
  if (!document.getElementById("aiFailCss")) {
    const st = document.createElement("style"); st.id = "aiFailCss";
    st.textContent = `#aiFail{position:fixed;inset:0;z-index:200;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;padding:16px}
#aiFail .afb{background:#fff;color:#222;border-radius:12px;border-top:6px solid #e0a100;box-shadow:0 12px 40px rgba(0,0,0,.4);width:min(560px,100%);max-height:calc(100vh - 32px);overflow-y:auto;box-sizing:border-box;padding:18px 20px;font-size:14px;line-height:1.55}
#aiFail h3{margin:0 0 6px;font-size:18px} #aiFail p{margin:0 0 10px}
#aiFail .afr{border:1px solid #e3e3e3;border-radius:8px;padding:10px 12px;margin:8px 0} #aiFail .afr.ok{border-color:#7cc08f;background:#f1faf3}
#aiFail .afe{color:#b03020;font-size:13px;overflow-wrap:anywhere;margin-top:4px} #aiFail .afr.ok .afe{color:#1f7a3a}
#aiFail .afs{color:#666;font-size:13px} #aiFail label{display:flex;gap:6px;align-items:center;font-size:13px;margin-top:10px;cursor:pointer}
#aiFail .afx{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;margin-top:14px} #aiFail .afx button{padding:8px 14px;font-size:14px}`;
    document.head.append(st);
  }
  return new Promise((done) => {
    const m = h("div"); m.id = "aiFail"; m.setAttribute("role", "alertdialog"); m.setAttribute("aria-modal", "true"); m.setAttribute("aria-label", "AI 호출 실패 경고");
    const b = h("div", "afb"), head = h("h3", null, "⚠ AI 호출이 계속 실패하고 있습니다");
    const sub = h("p", null, "아래 AI 는 방금 끝난 국에서 한 번도 답하지 못해 기준봇이 대신 뒀습니다.");
    b.append(head, sub);
    const rows = list.map((f) => {
      const r = h("div", "afr"), er = h("div", "afe", f.error || "이유가 기록되지 않았습니다");
      r.append(h("b", null, f.name === f.model ? f.model : `${f.name} · ${f.model}`),
        h("div", "afs", (f.kyokus > 1 ? `${f.kyokus}국 연속 실패` : "이번 국 전부 실패") + ` · 기준봇이 대신 둔 수 ${f.moves}수`), er);
      b.append(r);
      return { f, r, er, ok: false };
    });
    const mute = h("input"); mute.type = "checkbox";
    const lab = h("label"); lab.append(mute, "이 대국에서는 이 AI 에 대해 다시 알리지 않기"); b.append(lab);
    const x = h("div", "afx"), close = h("button", null, "결과 화면으로"), test = h("button", null, "🔌 다시 연결해 보기"), go = h("button", "primary", "그대로 진행 ▶");
    close.title = "다음 국으로 넘어가지 않고 창만 닫습니다"; test.title = "모델마다 짧은 요청을 한 번 보냅니다";
    const end = (v) => {
      if (v && mute.checked) rows.forEach((q) => { if (!q.ok) try { sessionStorage.setItem(keyOf(q.f), "1"); } catch (e) {} });
      document.removeEventListener("keydown", key, true); m.remove(); done(v);
    };
    // 뒤 화면의 단축키(Enter = 다음 국 등)가 같이 눌리지 않게 막는다. 창 안 버튼의 Enter·Space·Tab 은 그대로 동작
    const key = (e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); end(false); } else if (!m.contains(document.activeElement)) { e.preventDefault(); close.focus(); } };
    document.addEventListener("keydown", key, true);
    close.onclick = () => end(false); go.onclick = () => end(true);
    test.onclick = async () => {
      test.disabled = true; test.textContent = "확인 중…";
      await Promise.all(rows.filter((q) => !q.ok).map(async (q) => {
        q.er.textContent = "확인 중…";
        let res; try { res = await api("/api/models/check", { model: q.f.model }); } catch (e) { res = { ok: false, error: e.message }; }
        q.ok = !!res.ok; q.r.classList.toggle("ok", q.ok);
        q.er.textContent = q.ok ? "✓ 다시 연결됐습니다. 다음 국부터 이 AI 가 직접 둡니다." : "아직 안 됩니다 — " + (res.error || "알 수 없는 오류");
      }));
      const all = rows.every((q) => q.ok);
      test.disabled = false; test.textContent = "🔌 다시 연결해 보기"; test.style.display = lab.style.display = all ? "none" : "";
      if (all) { head.textContent = "✅ 다시 연결됐습니다"; sub.textContent = "이제 다음 국으로 넘어가셔도 됩니다."; go.textContent = "다음 국 ▶"; go.focus(); }
    };
    x.append(close, test, go); b.append(x); m.append(b); document.body.append(m); test.focus();
  });
}

// ---------- 대국 요청: 끊겨도 이어지게 ----------
// 서버는 처리했는데 화면만 답을 못 받으면(연결 끊김·절전 등) 멈춰 있지 말고, 서버의 지금 상태를 다시 받아 이어 간다.
// 수를 다시 보내지는 않는다 (이미 처리됐을 수 있으므로) — 처리 안 됐으면 받은 상태에서 그대로 다시 고르면 된다.
const stateKey = (g) => g ? [g.record_id, g.kyoku_serial, (g.events || []).length, JSON.stringify(g.waiting), !!g.result, g.over].join("|") : "";
let NET_FAILS = 0;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
function netBar(text, retry) {
  let b = document.getElementById("netbar");
  if (!text) { if (b) b.remove(); return; }
  if (!b) { b = h("div"); b.id = "netbar"; b.setAttribute("role", "status"); document.body.append(b);
    b.style.cssText = "position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:150;max-width:min(680px,94vw);background:#7a4a00;color:#fff;border-radius:10px;padding:10px 16px;font-size:14px;line-height:1.5;box-shadow:0 6px 24px rgba(0,0,0,.35);display:flex;gap:12px;align-items:center;overflow-wrap:anywhere"; }
  b.innerHTML = ""; b.append(h("span", null, text));
  if (retry) { const x = h("button", null, "다시 시도"); x.style.cssText = "white-space:nowrap;color:#222;background:#fff"; x.onclick = retry; b.append(x); }
}
async function fetchGame(ms = 8000) {            // 서버의 지금 상태. 답이 없으면 ms 뒤 포기
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try { const r = await fetch("/api/game", { signal: c.signal, cache: "no-store" }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.json(); } finally { clearTimeout(t); }
}
async function reconnect() {                     // 될 때까지: 1, 2, 4, 5, 5… 초 간격
  for (let i = 0; ; i++) {
    netBar(i < 2 ? "🔌 서버와 연결이 끊겨 다시 잇는 중입니다…" : "🔌 서버에 연결할 수 없습니다. 서버 창이 켜져 있는지 확인해 주세요 — 켜지면 저절로 이어집니다.");
    try { const g = await fetchGame(); netBar(null); return g; } catch (e) { await pause(Math.min(5000, 1000 * 2 ** i)); }
  }
}
// 대국 상태를 바꾸는 요청. 새 상태를 돌려준다. cur = 지금 화면의 상태.
// 서버가 "안 됩니다"(HTTP 오류)라고 답한 경우만 예외를 던진다. AI 진행(/advance)은 그때도 몇 번 다시 시도한다.
async function gamePost(path, body, cur) {
  const ai = path.endsWith("/advance"), ctl = new AbortController(), key = stateKey(cur);
  let done = false;
  const main = (async () => {
    const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}), signal: ctl.signal });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (e) { j = text; }
    if (!r.ok) { const e = new Error((j && j.detail) || text || r.statusText); e.http = r.status; throw e; }
    return j;
  })();
  // 답이 오래 없으면 서버가 이미 다음으로 넘어갔는지 가끔 확인한다 (AI 가 정말 오래 생각하는 중이면 상태가 그대로라 계속 기다린다)
  const watch = (async () => {
    await pause(12000);
    while (!done) {
      try { const g = await fetchGame(); if (!done && g && stateKey(g) !== key) return g; } catch (e) { /* 다음에 다시 */ }
      if (!done) await pause(4000);
    }
    return new Promise(() => {});
  })();
  try {
    const g = await Promise.race([main, watch]);
    NET_FAILS = 0; netBar(null);
    return g;
  } catch (e) {
    if (!e.http) return await reconnect();                    // 답이 오는 길에 끊김
    if (!ai) throw e;
    if (++NET_FAILS > 4) { NET_FAILS = 0; await new Promise((res) => netBar("⚠ AI 진행 오류가 계속됩니다: " + e.message, res)); netBar("다시 시도 중…"); }
    else { netBar(`⚠ AI 진행 오류: ${e.message} — 잠시 뒤 다시 시도합니다 (${NET_FAILS}/4)`); await pause(1500 * NET_FAILS); }
    try { return await fetchGame(); } catch (e2) { return await reconnect(); }
  } finally { done = true; main.catch(() => {}); ctl.abort(); }
}

// 국별 플레이 시간 고치기 창 (손탁·목록의 시계, 패보의 시간 탭). 저장하면 onSaved(서버 답) 를 부른다
async function playTimeDialog(rid, onSaved) {
  if (document.getElementById("ptEdit")) return;
  const url = `/api/records/${encodeURIComponent(rid)}/play_time`;
  let d;
  try { d = await api(url); } catch (e) { toast(e.message); return; }
  if (document.getElementById("ptEdit")) return;
  if (!document.getElementById("ptEditCss")) {
    const st = document.createElement("style"); st.id = "ptEditCss";
    st.textContent = `#ptEdit{position:fixed;inset:0;z-index:200;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;padding:16px}
#ptEdit .ptb{background:#fff;color:#222;border-radius:12px;box-shadow:0 12px 40px rgba(0,0,0,.4);width:min(520px,100%);max-height:calc(100vh - 32px);overflow-y:auto;box-sizing:border-box;padding:18px 20px;font-size:14px;line-height:1.5}
#ptEdit h3{margin:0 0 4px;font-size:18px} #ptEdit p{margin:0 0 10px;color:#666;font-size:13px}
#ptEdit table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums} #ptEdit td,#ptEdit th{padding:5px 6px;border-bottom:1px solid #eee;text-align:left;white-space:nowrap;color:#222}
#ptEdit th{font-size:12px;color:#777;font-weight:600} #ptEdit tr.odd td{background:#fff6e0} #ptEdit tr.chg td:first-child{font-weight:700}
#ptEdit input{width:52px;padding:4px 6px;font-size:14px;text-align:right;border:1px solid #bbb;border-radius:6px;background:#fff;color:#222}
#ptEdit td button{padding:3px 8px;font-size:12.5px} #ptEdit .ptx{display:flex;align-items:center;gap:8px;margin-top:14px} #ptEdit .ptx b{flex:1} #ptEdit .ptx button{padding:8px 14px;font-size:14px}`;
    document.head.append(st);
  }
  const clock = (s) => { s = Math.round(s); const H = Math.floor(s / 3600), M = Math.floor(s / 60) % 60, S = String(s % 60).padStart(2, "0"); return H ? `${H}:${String(M).padStart(2, "0")}:${S}` : `${M}:${S}`; };
  const m = h("div"); m.id = "ptEdit"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true"); m.setAttribute("aria-label", "플레이 시간 고치기");
  const b = h("div", "ptb"), t = h("table"), hr = h("tr");
  b.append(h("h3", null, "⏱ 플레이 시간 고치기"), h("p", null, "추정은 다른 국들의 타패 한 번당 시간으로 어림한 값입니다. 누르면 칸에 들어가고, 저장해야 바뀝니다."));
  ["국", "지금 기록", "고칠 시간", "추정"].forEach((x) => hr.append(h("th", null, x))); t.append(hr);
  const total = h("b"), save = h("button", "primary", "저장"), cancel = h("button", null, "취소");
  const rows = d.kyokus.map((k, i) => {
    const cur = Math.round(k.play_seconds || 0), tr = h("tr"), a = h("td"), mi = h("input"), se = h("input"), g = h("td");
    if (k.guess != null && cur > 180 && cur > k.guess * 2.5) { tr.className = "odd"; tr.title = "다른 국보다 유난히 깁니다"; }
    [mi, se].forEach((x) => { x.type = "number"; x.min = 0; x.step = 1; x.oninput = sync; }); mi.max = 1440; se.max = 59;
    mi.setAttribute("aria-label", `${k.label} 분`); se.setAttribute("aria-label", `${k.label} 초`);
    const set = (s) => { mi.value = Math.floor(s / 60); se.value = s % 60; };
    set(cur); a.append(mi, " 분 ", se, " 초");
    if (k.guess != null) { const q = h("button", null, `약 ${clock(k.guess)}`); q.onclick = () => { set(k.guess); sync(); }; g.append(q); } else g.append("—");
    const now = h("td", null, k.play_seconds == null ? "—" : clock(cur));
    if (k.raw != null && Math.round(k.raw) !== cur) now.title = `처음 잰 값 ${clock(k.raw)}`;
    tr.append(h("td", null, k.label + (k.done ? "" : " (진행 중)")), now, a, g); t.append(tr);
    const val = () => { const x = mi.value === "" ? 0 : +mi.value, y = se.value === "" ? 0 : +se.value; return x >= 0 && y >= 0 && x * 60 + y <= 86400 ? Math.round(x * 60 + y) : null; };
    return { i, cur, tr, val };
  });
  function sync() {
    let sum = d.play_seconds || 0, n = 0, bad = false;
    rows.forEach((r) => { const v = r.val(); if (v == null) { bad = true; return; } const c = v !== r.cur; r.tr.classList.toggle("chg", c); if (c) { n++; sum += v - (d.kyokus[r.i].play_seconds || 0); } });
    total.textContent = `합계 ${clock(d.play_seconds || 0)}${n && !bad ? ` → ${clock(Math.max(0, sum))}` : ""}`; save.disabled = bad || !n;
  }
  const end = () => { document.removeEventListener("keydown", key, true); m.remove(); };
  // 뒤 화면의 단축키가 같이 눌리지 않게 막는다
  const key = (e) => { e.stopPropagation(); if (e.key === "Escape") { e.preventDefault(); end(); } else if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); if (!save.disabled) save.click(); } };
  document.addEventListener("keydown", key, true);
  cancel.onclick = end;
  save.onclick = async () => {
    const times = {}; rows.forEach((r) => { const v = r.val(); if (v !== r.cur) times[r.i + 1] = v; });
    save.disabled = true;
    try { const r = await api(url, { times }); end(); toast("플레이 시간을 고쳤습니다"); onSaved && onSaved(r); } catch (e) { save.disabled = false; toast(e.message); }
  };
  const x = h("div", "ptx"); x.append(total, cancel, save); b.append(t, x); m.append(b); sync(); document.body.append(m); cancel.focus();
}

// 페이지가 더 새 common.js 를 기대하면 화면 위에 안내 (일부만 그려지고 멈추는 대신)
function requireCommon(v) {
  if (COMMON_JS_VERSION >= v) return true;
  const bar = document.createElement("div");
  bar.style.cssText = "position:fixed;left:0;right:0;top:0;z-index:99;background:#c0392b;color:#fff;padding:10px 16px;font-size:14px";
  bar.textContent = "⚠ common.js 가 옛 버전입니다. mahjong_ai/static/common.js 를 새 파일로 바꾼 뒤 Ctrl+F5 로 새로고침하세요.";
  document.body.prepend(bar);
  return false;
}

// 화료의 판수·점수 한 줄. 진짜 역만은 판수로 세지 않으니 빼고(역 목록에 '역만' 으로 나온다),
// 판을 쌓아서 된 헤아림 역만과 M리그의 13판 이상(삼배만)은 몇 판인지 보여 준다
const isYakuman = (w) => (w.yaku || []).some(([, hn]) => hn >= 13);
// (엔진은 헤아림 역만도 limit 을 'yakuman' 으로 준다 → 13판짜리 역이 없는데 역만이면 헤아림)
const isKazoe = (w) => !isYakuman(w) && /yakuman$/.test(w.limit || "");
const winLine = (w) => `${isKazoe(w) ? "헤아림 역만 · " : ""}${isYakuman(w) ? "" : w.han + "판 "}${w.han < 5 ? w.fu + "부 " : ""}${w.points.toLocaleString()}점`;
