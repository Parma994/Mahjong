// 손탁 효과음. 패 놓는 소리·주사위 굴러가는 소리·점봉 달그락은 소리 파일 없이 Web Audio 로 합성하고,
// 리치 효과음 '뾰로롱'도 합성 (~/.mahjong_ai/sounds/riichi.mp3 등 파일을 넣어 두면 그 파일이 대신 나온다).
// 브라우저 정책상 화면을 한 번 클릭하거나 키를 누른 뒤부터 소리가 난다.
const SFX = (() => {
  let ctx = null, master = null, noiseBuf = null;
  let on = true, vol = 0.7;
  try { on = localStorage.getItem("mahjong-ai-sfx") !== "0"; vol = +(localStorage.getItem("mahjong-ai-sfx-vol") ?? 0.7); } catch (e) {}
  const files = {};                  // 이름 → AudioBuffer | null(파일 없음) | Promise(불러오는 중)

  const ensure = () => {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = vol; master.connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      load("riichi");
    }
    if (ctx.state === "suspended") ctx.resume();
    return ctx;
  };
  // iOS 는 손을 떼는 순간에만 소리를 켤 수 있고, 전화·다른 앱 뒤에는 다시 꺼진다 → 만질 때마다 확인
  const wake = () => { if (on && (!ctx || ctx.state !== "running")) { ensure(); if (ctx && ctx.state !== "running") ctx.resume().catch(() => {}); } };
  for (const ev of ["pointerup", "touchend", "click"]) window.addEventListener(ev, wake, true);
  const ok = () => on && ensure() && ctx.state === "running";

  // 소리 파일 불러오기: 서버의 /sounds/<이름> (mp3·wav·ogg·m4a 중 있는 것)
  function load(name) {
    if (name in files) return files[name];
    files[name] = fetch(`/sounds/${name}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.arrayBuffer() : null))
      .then((buf) => (buf ? ctx.decodeAudioData(buf) : null))
      .then((b) => (files[name] = b), () => (files[name] = null));
    return files[name];
  }

  // 잡음 한 번: 대역 필터를 거친 짧은 '딱'
  const noise = (t, dur, freq, q, gain, type = "bandpass", attack = 0) => {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    if (attack) { g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack); }
    else g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random() * 0.3); s.stop(t + dur + 0.02);
  };
  // 짧게 사그라드는 낮은 울림 (몸통 소리)
  const body = (t, freq, dur, gain) => {
    const o = ctx.createOscillator(); o.type = "triangle"; o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.7, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.03);
  };

  // 종소리 하나: 기음 + 살짝 어긋난 배음 두 개가 빠르게 울리고 길게 사라진다
  const bell = (t, freq, dur, gain) => {
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(master);
    [[1, "sine", 1], [2.01, "sine", 0.35], [3.98, "triangle", 0.12]].forEach(([m, type, a]) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq * m, t);
      const og = ctx.createGain(); og.gain.value = a;
      o.connect(og); og.connect(g); o.start(t); o.stop(t + dur + 0.05);
    });
  };

  return {
    // 패를 탁 위에 놓는 소리: 단단한 '딱' + 낮은 울림
    tile() {
      if (!ok()) return; const t = ctx.currentTime;
      noise(t, 0.05, 2600 + Math.random() * 600, 1.4, 0.55);
      noise(t, 0.09, 900, 0.9, 0.25);
      body(t, 190 + Math.random() * 30, 0.08, 0.18);
    },
    // 주사위가 돔 안에서 구르는 '달그락' 한 번 (s: 세기 0~1)
    rattle(s = 1) {
      if (!ok()) return; const t = ctx.currentTime;
      noise(t, 0.022, 3600 + Math.random() * 1800, 3, 0.2 * s);
      if (Math.random() < 0.5) noise(t + 0.012 + Math.random() * 0.02, 0.018, 4200 + Math.random() * 1200, 3, 0.12 * s);
    },
    // 주사위가 멈추는 '탁, 탁'
    diceStop() {
      if (!ok()) return; const t = ctx.currentTime;
      noise(t, 0.05, 3000, 2, 0.4); noise(t + 0.09, 0.05, 2600, 2, 0.3); body(t, 420, 0.05, 0.05);
    },
    // 점봉을 놓는 플라스틱 '달그락': 짧은 딸깍 두세 번이 조금씩 어긋나게
    stick() {
      if (!ok()) return; const t = ctx.currentTime, n = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < n; i++) {
        const dt = i * (0.022 + Math.random() * 0.02);
        noise(t + dt, 0.03, 2000 + Math.random() * 1600, 2.2, (0.32 - i * 0.07));
      }
      body(t, 520 + Math.random() * 80, 0.04, 0.05);
    },
    // 화료 후 손패를 한 번에 넘어뜨리는 소리: 매트 위로 패 줄이 통째로 '툭' —
    // 높은 소리를 걸러 낸 먹먹한 잡음 여러 개를 거의 동시에(0.03초 안에) 겹치고, 낮고 둔한 울림을 받친다
    knock(n = 14) {
      if (!ok()) return; const t = ctx.currentTime;
      for (let i = 0; i < n; i++) noise(t + Math.random() * 0.03, 0.12, 600 + Math.random() * 350, 0.7, 0.09, "lowpass", 0.008);
      noise(t, 0.2, 380, 0.7, 0.3, "lowpass", 0.012);
      body(t + 0.005, 85, 0.2, 0.2);
    },
    // 리치 효과음: '뾰로롱' — 맑은 종소리 네 개가 빠르게 올라간다.
    // (~/.mahjong_ai/sounds/riichi.mp3 같은 파일을 넣어 두면 그 파일이 대신 나온다)
    async riichi() {
      if (!ok()) return;
      const b = await load("riichi");
      if (b && b instanceof AudioBuffer) { const s = ctx.createBufferSource(); s.buffer = b; s.connect(master); s.start(); return; }
      const t = ctx.currentTime;
      [1318.5, 1661.2, 1975.5, 2637].forEach((f, i) => {      // E6 · G#6 · B6 · E7
        const at = t + i * 0.055, dur = i === 3 ? 0.55 : 0.32;
        bell(at, f, dur, i === 3 ? 0.16 : 0.12);
      });
      bell(t + 0.22, 3951, 0.4, 0.04);                       // 끝에 살짝 반짝
    },
    // 역만: 낮은 징 '두웅' → 종소리가 차례로 올라가 화음으로 퍼진다
    yakuman() {
      if (!ok()) return; const t = ctx.currentTime;
      body(t, 62, 1.1, 0.5); body(t, 93, 0.8, 0.25); noise(t, 0.5, 420, 0.7, 0.35, "lowpass", 0.01);
      [523.3, 659.3, 784, 1046.5, 1318.5].forEach((f, i) => bell(t + 0.32 + i * 0.1, f, 0.7, 0.13));
      [1046.5, 1318.5, 1568, 2093].forEach((f) => bell(t + 0.95, f, 1.8, 0.09));
      [2637, 3136, 3951].forEach((f, i) => bell(t + 1.15 + i * 0.09, f, 0.8, 0.035));
    },
    get on() { return on; },
    set on(v) { on = !!v; try { localStorage.setItem("mahjong-ai-sfx", on ? "1" : "0"); } catch (e) {} if (on) ensure(); },
    get vol() { return vol; },
    set vol(v) { vol = Math.max(0, Math.min(1, +v)); if (master) master.gain.value = vol; try { localStorage.setItem("mahjong-ai-sfx-vol", String(vol)); } catch (e) {} },
  };
})();
