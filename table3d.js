"use strict";
/* 손탁 화면의 3D 그리기 (WebGL2, 외부 라이브러리 없음)
   - 배치·클릭·끌기는 table.js 의 DOM 이 그대로 맡는다. 여기서는 DOM 에 놓인 패의 자리를 읽어 진짜 입체로 그린다.
   - 캔버스 한 장에 모두 그리므로 브라우저가 합성할 레이어가 늘지 않고, 화면이 바뀔 때만 다시 그린다.
   - 좌표: 탁 판(.plane) 기준 px. x 오른쪽, y 내 쪽(아래), z 위. 카메라는 .plane 의 CSS 기울기와 똑같이 맞춘다. */
const T3D = (() => {
  const B = 800, TILT = 36 * Math.PI / 180, PERSP = 1500;             // CSS 의 --tilt / perspective 와 같아야 한다
  const VX = -70, VY = -110, VW = B + 140, VH = B + 190;               // 캔버스가 덮는 범위 (탁 px)
  const TW = 27, TH = 36.7, TD = 17, TR = 3.1;                         // 기준 패 크기 (작은 패는 비율대로 줄인다)
  const sin = Math.sin(TILT), cos = Math.cos(TILT);
  let cv = null, gl = null, P = {}, M = {}, atlas = null, atlasKey = "", shTex = null, shFb = null, ok = null, lost = false;
  let tb = null, obs = null, want = false, recollect = true, statics = [], flights = [], poses = new Map(), glowing = false;
  let dice = null, domeAt = null, quality = 2, slow = 0, lastT = 0, SM = 2048, soft = false;

  // ---------- 작은 수학 ----------
  const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  // 회전은 쿼터니언 [x,y,z,w]
  const qAxis = (ax, an) => { const s = Math.sin(an / 2); return [ax[0] * s, ax[1] * s, ax[2] * s, Math.cos(an / 2)]; };
  const qMul = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qSlerp = (a, b, t) => {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = 1; if (d < 0) { d = -d; s = -1; }
    if (d > 0.9995) { const r = a.map((x, i) => x + (s * b[i] - x) * t); const l = Math.hypot(...r); return r.map((x) => x / l); }
    const o = Math.acos(d), k = Math.sin(o), u = Math.sin((1 - t) * o) / k, v = s * Math.sin(t * o) / k;
    return a.map((x, i) => x * u + b[i] * v);
  };
  const seatQ = (deg) => qAxis([0, 0, 1], deg * Math.PI / 180);
  const Q_UP = [0, 0, 0, 1], Q_DOWN = qAxis([0, 1, 0], Math.PI), Q_STAND = qAxis([1, 0, 0], -Math.PI / 2), Q_FOLD = qAxis([1, 0, 0], -Math.PI),      // Q_FOLD: 세운 패를 주인 쪽으로 넘겨 엎은 자세
    Q_SIDE = qAxis([0, 0, 1], Math.PI / 2);
  const seatXY = (x, y, deg) => { const a = deg * Math.PI / 180, c = Math.round(Math.cos(a)), s = Math.round(Math.sin(a)), X = x - B / 2, Y = y - B / 2; return [X * c - Y * s + B / 2, X * s + Y * c + B / 2]; };

  // CSS perspective(PERSP) rotateX(TILT), 원점 (B/2, B) 와 같은 투영 → 탁(.tb) px
  function project(x, y, z = 0) {
    const Y = y - B, y1 = Y * cos - z * sin, z1 = Y * sin + z * cos, s = PERSP / (PERSP - z1);
    return [B / 2 + (x - B / 2) * s, B + y1 * s];
  }
  // 탁 px 의 한 점이 높이 z 인 평면의 어디를 가리키는지
  function unproject(px, py, z = 0) {
    const v = (py - B) / PERSP;                       // (Y cos - z sin) = v (PERSP - Y sin - z cos)
    const Y = (v * (PERSP - z * cos) + z * sin) / (cos + v * sin), z1 = Y * sin + z * cos, s = PERSP / (PERSP - z1);
    return [B / 2 + (px - B / 2) / s, Y + B];
  }
  function viewProj() {       // 열 우선 4×4
    const n = 500, f = 3200, A = (f + n) / (f - n), D = -2 * f * n / (f - n), cx = VX + VW / 2 - B / 2, cy = VY + VH / 2 - B;
    // 눈에서의 거리 w = PERSP - z1, z1 = (y-B) sin + z cos
    const w = [0, -sin, -cos, PERSP + B * sin];
    const X = [PERSP, 0, 0, -PERSP * B / 2], Yv = [0, PERSP * cos, -PERSP * sin, -PERSP * B * cos];
    const r0 = X.map((v, i) => (v - cx * w[i]) * 2 / VW), r1 = Yv.map((v, i) => -(v - cy * w[i]) * 2 / VH), r2 = w.map((v, i) => A * v + (i === 3 ? D : 0));
    return new Float32Array([0, 1, 2, 3].flatMap((i) => [r0[i], r1[i], r2[i], w[i]]));
  }
  const EYE = [B / 2, B + PERSP * sin * 1 , PERSP * cos];               // 눈 위치 (하이라이트용)
  const LIGHT = norm([-0.42, -0.34, 1]);
  function lightProj() {
    const Z = LIGHT, X = norm(cross([0, 1, 0], Z)), Y = cross(Z, X), R = 640, c = [B / 2, B / 2, 0];
    const row = (v, k) => [v[0] / k, v[1] / k, v[2] / k, -(v[0] * c[0] + v[1] * c[1] + v[2] * c[2]) / k];
    const r = [row(X, R), row(Y, R), row(Z.map((v) => -v), 700), [0, 0, 0, 1]];
    return new Float32Array([0, 1, 2, 3].flatMap((i) => r.map((q) => q[i])));
  }

  // ---------- 모양 ----------
  function roundedBox(w, h, d, r, seg) {
    const pos = [], nor = [], idx = [], ax = [[0, 1, 2], [0, 1, 2], [1, 2, 0], [1, 2, 0], [2, 0, 1], [2, 0, 1]], H = [w / 2, h / 2, d / 2];
    const line = (L) => { const o = []; for (let i = 0; i <= seg; i++) o.push(-L + r * (1 - Math.cos(i / seg * Math.PI / 2 * 0.999))); return [...o, ...o.map((v) => -v).reverse()]; };
    ax.forEach(([u, v, n], f) => {
      const s = f % 2 ? -1 : 1, U = line(H[u]), V = line(H[v]), base = pos.length / 3;
      for (const b of V) for (const a of U) {
        const p = [0, 0, 0]; p[u] = a; p[v] = b; p[n] = s * H[n];
        const c = p.map((x, i) => Math.max(-H[i] + r, Math.min(H[i] - r, x))), m = norm(p.map((x, i) => x - c[i]));
        c.forEach((x, i) => pos.push(x + m[i] * r)); nor.push(...m);
      }
      const N = U.length;
      for (let j = 0; j < V.length - 1; j++) for (let i = 0; i < N - 1; i++) { const a = base + j * N + i; idx.push(a, a + 1, a + N, a + 1, a + N + 1, a + N); }
    });
    return { pos, nor, idx };
  }
  // 둥근 네모 길을 따라 단면(바깥으로 나간 거리, 높이)을 쓸어 만든 테두리
  function ring(x0, y0, x1, y1, rad, prof) {
    const path = [], S = 8;
    [[x1 - rad, y0 + rad, -90], [x1 - rad, y1 - rad, 0], [x0 + rad, y1 - rad, 90], [x0 + rad, y0 + rad, 180]].forEach(([cx, cy, a0]) => {
      for (let i = 0; i <= S; i++) { const a = (a0 + 90 * i / S) * Math.PI / 180; path.push([cx, cy, Math.cos(a), Math.sin(a)]); }
    });
    const pos = [], nor = [], idx = [], N = prof.length;
    const pn = prof.map((_, i) => { const a = prof[Math.max(0, i - 1)], b = prof[Math.min(N - 1, i + 1)]; return norm([(b[1] - a[1]), -(b[0] - a[0])]).map((v) => -v); });
    for (const [cx, cy, nx, ny] of path) prof.forEach(([o, z], i) => { pos.push(cx + nx * (rad + o), cy + ny * (rad + o), z); nor.push(nx * pn[i][0], ny * pn[i][0], pn[i][1]); });
    for (let j = 0; j < path.length; j++) for (let i = 0; i < N - 1; i++) { const a = j * N + i, b = ((j + 1) % path.length) * N + i; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    return { pos, nor, idx };
  }
  function dome(r, k) {
    const pos = [], nor = [], idx = [], U = 28, V = 10;
    for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) {
      const a = i / U * Math.PI * 2, b = j / V * Math.PI / 2, n = [Math.cos(a) * Math.cos(b), Math.sin(a) * Math.cos(b), Math.sin(b)];
      pos.push(n[0] * r, n[1] * r, n[2] * r * k); nor.push(...norm([n[0], n[1], n[2] / k]));
    }
    for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) { const a = j * (U + 1) + i; idx.push(a, a + 1, a + U + 1, a + 1, a + U + 2, a + U + 1); }
    return { pos, nor, idx };
  }

  // ---------- 셰이더 ----------
  const VS = `#version 300 es
  layout(location=0) in vec3 aP; layout(location=1) in vec3 aN;
  layout(location=2) in vec4 iA; layout(location=3) in vec4 iQ; layout(location=4) in vec4 iU; layout(location=5) in vec4 iM;
  uniform mat4 uVP; out vec3 vW, vN, vL, vLN; out vec4 vU, vM;
  vec3 rot(vec4 q, vec3 v){ return v + 2.0*cross(q.xyz, cross(q.xyz, v) + q.w*v); }
  void main(){ vL=aP; vLN=aN; vW=rot(iQ,aP*iA.w)+iA.xyz; vN=rot(iQ,aN); vU=iU; vM=iM; gl_Position=uVP*vec4(vW,1.0); }`;
  const COMMON = `#version 300 es
  precision highp float; precision highp sampler2DShadow;
  in vec3 vW, vN, vL, vLN; in vec4 vU, vM; out vec4 o;
  uniform vec3 uL, uE; uniform sampler2DShadow uS; uniform mat4 uLP; uniform float uTexel;
  float shade(vec3 w, vec3 n){
    vec4 p=uLP*vec4(w+n*1.1,1.0); vec3 q=p.xyz*0.5+0.5; q.z-=0.0012; float s=0.0;
    for(int i=-1;i<=1;i++) for(int j=-1;j<=1;j++) s+=texture(uS, vec3(q.xy+vec2(i,j)*uTexel*1.35, q.z));
    return s/9.0; }
  vec3 lit(vec3 c, vec3 n, float gloss, float sh){
    float d=max(dot(n,uL),0.0); vec3 v=normalize(uE-vW), hv=normalize(uL+v);
    float amb=0.50+0.13*n.z, fill=max(dot(n,normalize(vec3(0.15,0.8,0.55))),0.0)*0.16;
    float sp=pow(max(dot(n,hv),0.0),48.0)*gloss*sh, rim=pow(1.0-max(dot(n,v),0.0),3.0)*0.10*gloss;
    return c*(amb+fill+d*0.46*mix(0.35,1.0,sh))+vec3(1.0,0.98,0.92)*(sp+rim); }`;
  const FS_TILE = COMMON + `
  uniform sampler2D uT; uniform vec3 uBack; uniform vec3 uDim;
  void main(){
    vec3 n=normalize(vN); float k=smoothstep(-0.13,-0.09,vL.z/uDim.z);          // 뒤쪽 38% 는 뒷면 색
    vec3 c=mix(uBack, vec3(0.965,0.945,0.885), k);
    c*=1.0-0.16*(1.0-smoothstep(0.0,0.05,abs(vL.z/uDim.z+0.11)));               // 두 색이 만나는 홈
    if(vU.x>=0.0 && vLN.z>0.5){ vec2 t=vL.xy/uDim.xy+0.5; vec4 f=texture(uT, vU.xy+t*vU.zw, -0.5); c=mix(c,f.rgb,f.a*smoothstep(0.55,0.92,vLN.z)); }
    float g=dot(c,vec3(0.3,0.59,0.11)), w=smoothstep(0.55,0.85,g); c=mix(c,vec3(g),vM.y*w)*mix(1.0,vM.x,w);   // 쯔모기리·왕패: 바탕만 어둡게, 글자는 그대로
   
    c=lit(c,n,0.30,shade(vW,n)); c+=vec3(1.0,0.82,0.32)*vM.z; o=vec4(c,1.0); }`;
  const FS_SOLID = COMMON + `
  uniform int uKind; uniform vec3 uCol;
  float hash(vec2 p){ return fract(sin(dot(p,vec2(41.3,289.1)))*43758.5); }
  float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
  float pip(vec2 p, vec2 c, float r){ return 1.0-smoothstep(r-0.02,r+0.02,length(p-c)); }
  float pips(vec2 p, int v){ float a=0.0, q=0.27, r=0.095;
    if(v==1) return pip(p,vec2(0),0.17);
    if(v==3||v==5) a=max(a,pip(p,vec2(0),r));
    if(v>=2){ a=max(a,pip(p,vec2(-q,q),r)); a=max(a,pip(p,vec2(q,-q),r)); }
    if(v>=4){ a=max(a,pip(p,vec2(-q,-q),r)); a=max(a,pip(p,vec2(q,q),r)); }
    if(v==6){ a=max(a,pip(p,vec2(-q,0),r)); a=max(a,pip(p,vec2(q,0),r)); } return a; }
  void main(){
    vec3 n=normalize(vN); vec3 c=uCol; float gl=0.35;
    if(uKind==0){                                                              // 나무 테두리
      bool hz=abs(vW.y-400.0)>abs(vW.x-400.0); vec2 u=hz?vec2(vW.x,vW.y*9.0+vW.z*9.0):vec2(vW.y,vW.x*9.0+vW.z*9.0);
      float g=noise(u*vec2(0.012,0.055))*0.6+noise(u*vec2(0.05,0.32))*0.4; c=mix(uCol*0.62,uCol*1.25,g); gl=0.55; }
    if(uKind==2){                                                              // 주사위
      vec3 a=abs(vLN); vec2 p; int v; vec3 q=vL;
      if(a.z>a.x&&a.z>a.y){ p=q.xy; v=vLN.z>0.0?1:6; } else if(a.x>a.y){ p=q.yz; v=vLN.x>0.0?2:5; } else { p=q.xz; v=vLN.y>0.0?3:4; }
      float m=pips(p,v)*smoothstep(0.8,0.95,max(a.x,max(a.y,a.z))); c=mix(vec3(0.97,0.96,0.93), v==1?vec3(0.78,0.12,0.14):vec3(0.1), m); gl=0.6; }
    float sh=shade(vW,n);
    if(uKind==3){                                                              // 투명한 돔
      vec3 v=normalize(uE-vW); float f=pow(1.0-max(dot(n,v),0.0),2.6), s=pow(max(dot(n,normalize(uL+v)),0.0),70.0);
      float al=0.05+0.34*f+0.85*s; o=vec4(vec3(0.92,0.98,1.0)*al,al); return; }
    o=vec4(lit(c,n,gl,sh),1.0); }`;
  const FS_GROUND = COMMON + `void main(){ float a=(1.0-shade(vW,vec3(0.0,0.0,0.4)))*0.42; o=vec4(0.0,0.0,0.0,a); }`;
  const FS_DEPTH = `#version 300 es
  precision highp float; out vec4 o; void main(){ o=vec4(1.0); }`;

  function program(vs, fs) {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x);
      if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(x));
      gl.attachShader(p, x);
    }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name] = gl.getUniformLocation(p, a.name); }
    return { p, u };
  }
  const INST = 16;            // 한 개당 float 수: 자리·배율(4) 회전(4) 그림칸(4) 색(4)
  function mesh(g, cap) {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const buf = (d, loc) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(d), gl.STATIC_DRAW); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0); };
    buf(g.pos, 0); buf(g.nor, 1);
    const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(g.idx), gl.STATIC_DRAW);
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, cap * INST * 4, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) { gl.enableVertexAttribArray(2 + i); gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, INST * 4, i * 16); gl.vertexAttribDivisor(2 + i, 1); }
    gl.bindVertexArray(null);
    return { vao, vb, n: g.idx.length, cap, count: 0 };
  }
  function fill(m, arr) {
    m.count = arr.length / INST; if (!m.count) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, m.vb);
    if (m.count > m.cap) { m.cap = m.count + 64; gl.bufferData(gl.ARRAY_BUFFER, m.cap * INST * 4, gl.DYNAMIC_DRAW); }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array(arr));
  }
  const draw = (m) => { if (!m.count) return; gl.bindVertexArray(m.vao); gl.drawElementsInstanced(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0, m.count); };
  const ONE = [0, 0, 0, 1, 0, 0, 0, 1, -1, 0, 0, 0, 1, 0, 0, 0];

  // ---------- 패 그림 (지금 고른 숫자/한자 모양으로) ----------
  const CW = 96, CH = 130, COLS = 8, slot = {};
  function buildAtlas() {
    const key = TILE_PREF.style; if (atlas && atlasKey === key) return;
    atlasKey = key;
    const list = []; for (const s of "mps") for (let i = 0; i <= 9; i++) list.push(i + s); for (let i = 1; i <= 7; i++) list.push(i + "z");
    const c = document.createElement("canvas"); c.width = 2048; c.height = 2048; const x = c.getContext("2d"); x.scale(2, 2);
    const num = key === "num", COL = { m: "#b3261e", p: "#1b55a0", s: "#17703a" }, BG = { m: "#fbeae6", p: "#e9f0f9", s: "#e8f4ea" }, KO = '"Pretendard","Noto Sans KR","Noto Sans CJK KR","Malgun Gothic",sans-serif';
    x.textAlign = "center"; x.textBaseline = "middle";
    list.forEach((t, i) => {
      const X = (i % COLS) * 128, Y = Math.floor(i / COLS) * 170; slot[t] = [(X + 16) / 1024, (Y + 20) / 1024, CW / 1024, CH / 1024];
      const cx = X + 16 + CW / 2, y0 = Y + 20, n = t[0] === "0" ? 5 : +t[0], s = t[1], red = t[0] === "0";
      x.fillStyle = s === "z" ? "#fbf8ef" : red ? "#fdeae6" : num ? BG[s] : "#fbf8ef"; x.fillRect(X, Y, 128, 170);
      if (s === "z") {
        const col = n === 6 ? "#17703a" : n === 7 ? "#b3261e" : "#1f2a44";
        if (n !== 5) { x.fillStyle = col; x.font = `800 72px ${KO}`; x.fillText(HONOR[n - 1], cx, y0 + CH / 2 + 3); }
      } else if (num) {
        // 둥근 모서리(위아래 약 11)에 걸리면 잘려 보인다 → 영문자는 p 의 꼬리까지 평평한 곳에 들어오게 밑줄(baseline) 기준으로 놓는다
        if (red) { x.fillStyle = "#d6332a"; x.beginPath(); x.arc(cx, y0 + 46, 33, 0, 7); x.fill(); }
        x.fillStyle = red ? "#fff" : COL[s]; x.font = `800 ${red ? 54 : 72}px ${KO}`; x.fillText(n, cx, y0 + (red ? 49 : 48));
        x.fillStyle = COL[s]; x.font = `800 36px ${KO}`; x.textBaseline = "alphabetic"; x.fillText(s, cx, y0 + 102); x.textBaseline = "middle";
      } else {
        x.fillStyle = red ? "#c0262d" : "#222"; x.font = `700 58px Georgia,"Times New Roman",serif`; x.fillText(n, cx, y0 + 42);
        x.fillStyle = COL[s]; x.font = `700 44px ${KO}`; x.fillText(SUIT_CH[s], cx, y0 + 92);
        if (red) { x.fillStyle = "#c0262d"; x.beginPath(); x.arc(cx + 34, y0 + 16, 7, 0, 7); x.fill(); }
      }
    });
    if (!atlas) atlas = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, atlas);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const an = gl.getExtension("EXT_texture_filter_anisotropic"); if (an) gl.texParameterf(gl.TEXTURE_2D, an.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  }

  // ---------- 준비 ----------
  function setup() {
    P = { tile: program(VS, FS_TILE), solid: program(VS, FS_SOLID), ground: program(VS, FS_GROUND), depth: program(VS, FS_DEPTH) };
    M = {
      tile: mesh(roundedBox(TW, TH, TD, TR, 3), 320), die: mesh(roundedBox(1, 1, 1, 0.17, 4), 2), dome: mesh(dome(28, 0.66), 1),
      ground: mesh({ pos: [8, 8, 0.05, B - 8, 8, 0.05, 8, B - 8, 0.05, B - 8, B - 8, 0.05], nor: [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], idx: [0, 1, 2, 1, 3, 2] }, 1),
      rim: mesh(ring(0, 0, B, B, 30, [[-15, 0], [-15, 7], [-13.5, 11], [-10, 13.5], [-5, 14.5], [2, 14.5], [7, 13], [10, 9.5], [11, 5], [11, -30]]), 1),
    };
    for (const k of ["dome", "ground", "rim"]) fill(M[k], ONE);
    M.bez = {}; atlas = null; atlasKey = ""; last = new Map(); lastStatic = "";
    shTex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shTex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SM, SM);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    shFb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, shFb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, shTex, 0);
    gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  // 쓸 수 있는지 (한 번만 확인). 안 되면 table.js 가 평면 화면으로 그린다
  function available() {
    if (ok != null) return ok;
    try {
      cv = document.createElement("canvas"); cv.id = "gl3d";
      cv.style.cssText = `position:absolute;left:${VX}px;top:${VY}px;width:${VW}px;height:${VH}px;pointer-events:none;z-index:5`;
      gl = cv.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true, powerPreference: "high-performance" });
      if (!gl) return (ok = false);
      // 그래픽 카드 없이 CPU 로 흉내 내는 환경이면(하드웨어 가속 꺼짐 등) 처음부터 가볍게
      const di = gl.getExtension("WEBGL_debug_renderer_info"), rn = String(di ? gl.getParameter(di.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      soft = /swiftshader|llvmpipe|software|basic render/i.test(rn); if (soft && !window.T3D_FULL) { quality = 1; SM = 1024; }
      setup(); ok = true;
      cv.addEventListener("webglcontextlost", (e) => { e.preventDefault(); lost = true; });
      cv.addEventListener("webglcontextrestored", () => { lost = false; try { setup(); recollect = true; kick(); } catch (e) { console.warn(e); } });
    } catch (e) { console.warn("3D 를 쓸 수 없어 평면으로 그립니다:", e); ok = false; }
    return ok;
  }

  // ---------- DOM 에서 패 읽기 ----------
  const SEAT = { p0: 0, p1: -90, p2: 180, p3: 90 };
  function place(e, side) {        // 자리 기준(회전 전) 가운데 좌표
    let x = e.offsetWidth / 2, y = e.offsetHeight / 2;
    for (let q = e; q && q !== side; q = q.offsetParent) { x += q.offsetLeft; y += q.offsetTop; if (q.classList.contains("twall")) x -= q.offsetWidth / 2; }
    return [x, y];
  }
  const hiddenEl = (e) => e.classList.contains("hidden-until") || e.style.visibility === "hidden" || e.style.display === "none";
  // 눕힌 패(앞면 위)·엎은 패·세운 패의 자세
  function pose(e, side, how, level = 0) {
    const ang = SEAT[side.classList[1]], [x, y] = place(e, side), [X, Y] = seatXY(x, y, ang), q0 = seatQ(ang);
    let k, z, q;
    if (how === "stand") { k = 1; z = TH * k / 2; q = qMul(q0, Q_STAND); }
    else { k = (e.classList.contains("stk") ? 19 : (e.classList.contains("xs") ? 20.5 : 27)) / TW; z = TD * k * (level + 0.5); q = how === "down" ? qMul(q0, Q_DOWN) : how === "fold" ? qMul(q0, Q_FOLD) : e.classList.contains("side") ? qMul(q0, Q_SIDE) : q0; }
    return { x: X, y: Y, z, k, q };
  }
  const NOFACE = [-1, 0, 0, 0];
  const put = (out, p, face, m) => out.push(p.x, p.y, p.z, p.k, ...p.q, ...(face || NOFACE), ...m);
  function collect(now) {
    const out = [], plane = document.getElementById("plane"), seen = new Set(); let glow = false;
    statics = []; if (!plane) return out;
    const wK = 19 / TW;
    for (const side of plane.querySelectorAll(".tside")) {
      const ang = SEAT[side.classList[1]], q0 = seatQ(ang), qd = qMul(q0, Q_DOWN);
      const wall = side.querySelector(".twall");
      if (wall) {
        const ox = wall.offsetLeft - wall.offsetWidth / 2, oy = wall.offsetTop;
        for (const s of wall.children) {
          if (s.classList.contains("gone")) continue;
          const [X, Y] = seatXY(ox + s.offsetLeft + 9.5, oy + 12, ang), g = s.classList.contains("dragme") || s.classList.contains("cutglow");
          const mul = s.classList.contains("dead") ? 0.86 : 1, m = [mul, 0, g ? -1 : 0, 0]; if (g) glow = true;
          const at = (lv) => ({ x: X, y: Y, z: TD * wK * (lv + 0.5), k: wK, q: qd });
          let lv = 0;
          if (s.querySelector(".lb:not(.away)")) { put(out, at(0), null, m); lv = 1; }
          const top = s.querySelector(".face.top");
          if (top && !hiddenEl(top)) put(out, turn(top, { ...at(lv), q: q0 }, now, seen), slot[top.dataset.t], m);
          else if (s.querySelector(".lt:not(.away)")) put(out, at(lv), null, m);
          const u = s.querySelector(".face.ura");
          if (u && !hiddenEl(u)) {
            const p = pose(u, side, "up"), fd = u.classList.contains("facedown"), pick = u.classList.contains("pick"); if (pick) glow = true;
            put(out, turn(u, p, now, seen, fd), slot[u.dataset.t], [1, 0, pick ? -1 : 0, 0]);
          }
        }
      }
      for (const e of side.querySelectorAll(".triver .tile, .tcorner .tile, .tkita .tile")) {
        if (hiddenEl(e)) continue;
        const tg = e.classList.contains("tg"), back = e.classList.contains("back");
        put(out, pose(e, side, back ? "down" : "up"), back ? null : slot[e.dataset.t], tg ? [0.8, 0.5, 0, 0] : [1, 0, 0, 0]);
      }
      const hand = side.querySelector(".thand .hand");
      if (hand) [...hand.children].forEach((e, i) => {
        if (hiddenEl(e) || e.classList.contains("gap")) return;
        const st = e.classList.contains("st3");
        if (!st && !e.classList.contains("tile")) return;
        const back = e.classList.contains("back");             // 유국 노텐: 엎은 손패
        put(out, fall(hand.id + i, pose(e, side, st ? "stand" : back ? "fold" : "up"), st, now, seen, ang), e.dataset.t ? slot[e.dataset.t] : null, [1, 0, 0, 0]);
      });
      const bx = side.querySelector(".sbox"); if (bx) bezel(bx, side, 7);
    }
    const c = plane.querySelector(".tcenter"); if (c) bezel(c, plane, 16);
    const d = plane.querySelector(".dome"); if (d) { let x = d.offsetWidth / 2, y = d.offsetHeight / 2; for (let q = d; q && q !== plane; q = q.offsetParent) { x += q.offsetLeft + q.clientLeft; y += q.offsetTop + q.clientTop; } domeAt = [x, y]; }
    for (const k of poses.keys()) if (!seen.has(k)) poses.delete(k);
    glowing = glow;
    return out;
  }
  const ease = (t) => t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
  // 표시패·뒷도라 뒤집기: 엎어진 상태에서 앞면으로 넘어온다
  function turn(e, p, now, seen, faceDown) {
    const key = e.id; seen.add(key); let s = poses.get(key);
    if (!s) poses.set(key, s = { down: !!faceDown, t: e.classList.contains("flipin") ? now : -1e9 });
    if (s.down !== !!faceDown || (e.classList.contains("flipin") && !s.fl)) { if (!faceDown) s.t = now; s.down = !!faceDown; }
    s.fl = e.classList.contains("flipin");
    const k = faceDown ? 0 : Math.min(1, (now - s.t) / (430 * SPEED + 60)); if (k < 1 && !faceDown) want = true;
    if (k >= 1) return p;
    const a = (1 - ease(k)) * Math.PI;
    return { ...p, z: p.z + Math.sin(k * Math.PI) * 24, q: qMul(p.q, qAxis([0, 1, 0], a)) };
  }
  // 화료·유국 공개: 서 있던 손패가 탁 쪽으로 넘어간다
  function fall(key, p, standing, now, seen, ang) {
    seen.add(key); const s = poses.get(key);
    if (standing) { poses.set(key, { p }); return p; }
    if (!s) { poses.set(key, { t: -1e9 }); return p; }
    if (s.p) { s.from = s.p; s.p = null; s.t = now; }
    const k = (now - s.t) / (300 * SPEED + 40); if (k >= 1 || !s.from) return p;
    recollectSoon = true;
    // 넘어가는 동안 모서리가 탁에 붙어 있게 높이를 기울기에 맞춘다 (바닥을 파고들거나 뜨지 않게)
    const e = k * k, a = e * Math.PI / 2, kk = s.from.k + (p.k - s.from.k) * e, z = kk * (TH / 2 * Math.cos(a) + TD / 2 * Math.sin(a));
    return { x: s.from.x + (p.x - s.from.x) * e, y: s.from.y + (p.y - s.from.y) * e, z, k: s.from.k + (p.k - s.from.k) * e, q: qSlerp(s.from.q, p.q, e) };
  }
  let recollectSoon = false;
  // 가운데 판·점봉 상자 둘레의 낮은 테두리
  function bezel(e, side, rad) {
    let x = 0, y = 0; for (let q = e; q && q !== side; q = q.offsetParent) { x += q.offsetLeft; y += q.offsetTop; }
    const w = e.offsetWidth, h = e.offsetHeight, key = `${w}x${h}`, cen = e.classList.contains("tcenter");
    if (!M.bez[key]) M.bez[key] = mesh(ring(-w / 2, -h / 2, w / 2, h / 2, rad, cen ? [[-3, 0], [-3, 4], [-1.5, 5.6], [1.5, 6], [4, 5], [5.5, 2.5], [6, 0]] : [[-2, 0], [-2, 2.4], [-0.5, 3.4], [1.5, 3], [2.5, 1.5], [3, 0]]), 4);
    const ang = side.id === "plane" ? 0 : SEAT[side.classList[1]], [X, Y] = seatXY(x + w / 2, y + h / 2, ang);
    statics.push({ m: M.bez[key], a: [X, Y, 0, 1, ...seatQ(ang), ...NOFACE, 1, 0, 0, 0], col: cen ? [0.20, 0.215, 0.225] : [0.34, 0.215, 0.13] });
  }

  // ---------- 그리기 ----------
  const css = (v) => { const s = getComputedStyle(document.body).getPropertyValue(v).trim(), n = parseInt(s.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  let base = [], back = [0.88, 0.69, 0.26], VPm = null, LPm = null;
  function frameDraw(now) {
    if (recollect || recollectSoon) { recollectSoon = false; recollect = false; buildAtlas(); base = collect(now); back = css("--back"); }
    const arr = base.slice();
    if (glowing) { const g = 0.10 + 0.13 * (0.5 + 0.5 * Math.sin(now / 170)); for (let i = 14; i < arr.length; i += INST) if (arr[i] === -1) arr[i] = g; }
    flights = flights.filter((f) => {
      const k = Math.min(1, Math.max(0, (now - f.t0) / f.ms)), e = 1 - (1 - k) ** 2.2;
      f.tiles.forEach((t) => {
        const a = t.a, b = t.b, z = a.z + (b.z - a.z) * e + Math.sin(Math.PI * k) * f.lift;
        put(arr, { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, z, k: a.k + (b.k - a.k) * e, q: qSlerp(a.q, b.q, Math.min(1, e * 1.15)) }, t.face, [1, 0, 0, 0]);
      });
      if (k >= 1 && !f.done) { f.done = true; f.res(); f.end = now; }
      return !f.done || now - f.end < 40;            // 도착한 패가 DOM 에 나타날 때까지 한 박자 더 그린다
    });
    const dieArr = dice && domeAt ? dice.flatMap((d) => [domeAt[0] + d.x, domeAt[1] + d.y, d.z, 12.5, ...d.q, ...NOFACE, 1, 0, 0, 0]) : [];
    // 크기
    const z = +(tb.dataset.z || 1), dpr = density(z), W = Math.round(VW * z * dpr), H = Math.round(VH * z * dpr);
    let full = false;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; full = true; }
    const sk = JSON.stringify([statics.map((s) => s.a), domeAt, back, atlasKey]); if (sk !== lastStatic) { lastStatic = sk; full = true; }
    VPm = VPm || viewProj(); LPm = LPm || lightProj();
    // 바뀐 패만 찾는다: 지난 프레임과 견주어 새로 생기거나 없어진 것 → 그 패와 그림자가 닿는 네모만 다시 그린다
    const cur = new Map(), items = [];
    for (let a = 0; a < arr.length; a += INST) {
      const v = arr.slice(a, a + INST), key = v.join(); let it = cur.get(key);
      if (!it) { it = last.get(key) || { v, ...bounds(v[0], v[1], v[2], v[3] * 24.5) }; cur.set(key, it); }
      items.push(it);
    }
    const dk = dieArr.join(), dirty = [];
    if (dk !== lastDice) { lastDice = dk; if (domeAt) dirty.push(bounds(domeAt[0], domeAt[1], 12, 34)); }
    for (const [k, it] of cur) if (!last.has(k)) dirty.push(it);
    for (const [k, it] of last) if (!cur.has(k)) dirty.push(it);
    last = cur;
    if (!full && !dirty.length) return;
    fill(M.die, dieArr); if (!dieArr.length) M.die.count = 0;
    if (domeAt) fill(M.dome, [domeAt[0], domeAt[1], 0, 1, 0, 0, 0, 1, ...NOFACE, 1, 0, 0, 0]);
    const byMesh = new Map(); statics.forEach((s) => { if (!byMesh.has(s.m)) byMesh.set(s.m, { a: [], col: s.col }); byMesh.get(s.m).a.push(...s.a); });
    byMesh.forEach((v, m) => fill(m, v.a));
    const kx = W / VW, ky = H / VH;
    let R = [[0, 0, W, H]], LR = [[0, 0, SM, SM]];
    if (!full) {
      R = merge(dirty.map((d) => [Math.max(0, Math.floor((d.s[0] - VX) * kx)), Math.max(0, Math.floor((d.s[1] - VY) * ky)), Math.min(W, Math.ceil((d.s[2] - VX) * kx)), Math.min(H, Math.ceil((d.s[3] - VY) * ky))]), 5);
      LR = merge(dirty.map((d) => [Math.max(0, Math.floor(d.l[0] * SM) - 3), Math.max(0, Math.floor(d.l[1] * SM) - 3), Math.min(SM, Math.ceil(d.l[2] * SM) + 3), Math.min(SM, Math.ceil(d.l[3] * SM) + 3)]), 5);
    }
    painted = R.reduce((a, r) => a + (r[2] - r[0]) * (r[3] - r[1]), 0) / (W * H);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(true); gl.enable(gl.SCISSOR_TEST);
    // 1) 빛에서 본 깊이 (그림자)
    gl.bindFramebuffer(gl.FRAMEBUFFER, shFb); gl.viewport(0, 0, SM, SM); gl.useProgram(P.depth.p); gl.uniformMatrix4fv(P.depth.u.uVP, false, LPm);
    for (const r of LR) {
      gl.scissor(r[0], r[1], r[2] - r[0], r[3] - r[1]); gl.clear(gl.DEPTH_BUFFER_BIT);
      pick(items, (it) => it.l[2] * SM >= r[0] && it.l[0] * SM <= r[2] && it.l[3] * SM >= r[1] && it.l[1] * SM <= r[3]);
      draw(M.tile); draw(M.die); draw(M.rim); byMesh.forEach((_, m) => draw(m));
    }
    // 2) 화면
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.clearColor(0, 0, 0, 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, shTex); gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, atlas);
    const use = (q) => { gl.useProgram(q.p); const u = q.u; gl.uniformMatrix4fv(u.uVP, false, VPm); gl.uniformMatrix4fv(u.uLP, false, LPm); gl.uniform1i(u.uS, 0); gl.uniform1f(u.uTexel, 1 / SM); if (u.uL) gl.uniform3fv(u.uL, LIGHT); if (u.uE) gl.uniform3fv(u.uE, EYE); return u; };
    for (const r of R) {
      gl.scissor(r[0], H - r[3], r[2] - r[0], r[3] - r[1]); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      const x0 = r[0] / kx + VX, x1 = r[2] / kx + VX, y0 = r[1] / ky + VY, y1 = r[3] / ky + VY;
      pick(items, (it) => it.t[2] >= x0 && it.t[0] <= x1 && it.t[3] >= y0 && it.t[1] <= y1);
      // 패를 먼저 그려 두면 그 아래 바닥 그림자는 계산하지 않아도 된다
      let u = use(P.tile); gl.uniform1i(u.uT, 1); gl.uniform3fv(u.uBack, back); gl.uniform3f(u.uDim, TW, TH, TD); draw(M.tile);
      u = use(P.solid);
      gl.uniform1i(u.uKind, 0); gl.uniform3f(u.uCol, 0.40, 0.235, 0.13); draw(M.rim);
      gl.uniform1i(u.uKind, 1); byMesh.forEach((v, m) => { gl.uniform3fv(u.uCol, v.col); draw(m); });
      gl.uniform1i(u.uKind, 2); draw(M.die);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
      use(P.ground); draw(M.ground);
      if (domeAt) { u = use(P.solid); gl.uniform1i(u.uKind, 3); draw(M.dome); }
      gl.depthMask(true); gl.disable(gl.BLEND);
    }
    gl.disable(gl.SCISSOR_TEST); gl.bindVertexArray(null);
  }
  // 1px 에 몇 점을 그릴지. 화면의 실제 해상도보다 낮추지 않는다 (글자가 뭉개져 못 읽게 됨). 여유가 있으면 최대 2배로 그려 더 또렷하게
  function density(z) {
    const real = window.devicePixelRatio || 1, most = Math.sqrt(9e6 / (VW * VH * z * z));      // 아주 큰 화면에서 메모리를 너무 쓰지 않게
    return Math.max(real, Math.min(real * quality, 2, most));
  }
  let last = new Map(), lastStatic = "", lastDice = "", painted = 1;
  // 반지름 r 인 덩어리가 화면에서 차지하는 네모: t = 자신, s = 그림자까지, l = 빛에서 본 네모(0~1)
  function bounds(x, y, z, r) {
    const box = (px, py, pz) => { const [X, Y] = project(px, py, pz), q = r * 1.1 + 2; return [X - q, Y - q, X + q, Y + q]; };
    const t = box(x, y, z), g = box(x - LIGHT[0] / LIGHT[2] * z, y - LIGHT[1] / LIGHT[2] * z, 0);
    LPm = LPm || lightProj(); const lx = LPm[0] * x + LPm[4] * y + LPm[8] * z + LPm[12], ly = LPm[1] * x + LPm[5] * y + LPm[9] * z + LPm[13], e = r / 640;
    return { t, s: [Math.min(t[0], g[0]) - 3, Math.min(t[1], g[1]) - 3, Math.max(t[2], g[2]) + 3, Math.max(t[3], g[3]) + 3], l: [(lx - e + 1) / 2, (ly - e + 1) / 2, (lx + e + 1) / 2, (ly + e + 1) / 2] };
  }
  // 겹치는 네모끼리 합치고, 많으면 합쳤을 때 넓이가 가장 덜 느는 것끼리 묶는다
  function merge(rs, max) {
    const area = (r) => Math.max(0, r[2] - r[0]) * Math.max(0, r[3] - r[1]), uni = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
    let out = [];
    for (let r of rs) {
      if (area(r) <= 0) continue;
      for (let i = 0; i < out.length; i++) { const u = uni(out[i], r); if (area(u) <= area(out[i]) + area(r)) { r = u; out.splice(i, 1); i = -1; } }
      out.push(r);
    }
    while (out.length > max) {
      let bi = 0, bj = 1, bc = Infinity;
      for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) { const c = area(uni(out[i], out[j])) - area(out[i]) - area(out[j]); if (c < bc) { bc = c; bi = i; bj = j; } }
      const u = uni(out[bi], out[bj]); out.splice(bj, 1); out.splice(bi, 1, u);
    }
    // 합치고 나서도 서로 겹치면(반투명 그림자가 두 번 칠해지지 않게) 하나로
    for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) if (out[i][0] < out[j][2] && out[j][0] < out[i][2] && out[i][1] < out[j][3] && out[j][1] < out[i][3]) { out[i] = uni(out[i], out[j]); out.splice(j, 1); i = -1; break; }
    return out;
  }
  function pick(items, f) { const a = []; for (const it of items) if (f(it)) for (let i = 0; i < INST; i++) a.push(it.v[i]); fill(M.tile, a); }
  let raf = 0, pulse = 0;
  function loop(now) {
    raf = 0;
    if (!ok || lost || !tb || !cv.isConnected) return;
    want = false;
    // 느린 PC: 움직이는 동안 프레임이 계속 늦으면 덧그리는 배율(2 → 1.5 → 1)만 줄인다. 화면 해상도 밑으로는 내리지 않는다
    if (flights.length && lastT) { const dt = now - lastT; if (dt > 34 && dt < 400) slow++; else if (slow > 0) slow -= 0.5; if (slow > 14 && quality > 1) { quality = quality > 1.5 ? 1.5 : 1; slow = 0; } }
    lastT = now;
    frameDraw(now);
    if (want) recollectSoon = true;
    if (want || recollectSoon || flights.length || dice && dice.rolling) kick();
    else { lastT = 0; if (glowing && !pulse) pulse = setTimeout(() => { pulse = 0; kick(); }, 45); }       // 빛나는 패만 있을 때는 초당 20번이면 충분
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };

  // 화면을 새로 그릴 때마다 table.js 가 부른다
  function attach(el) {
    tb = el; el.append(cv); recollect = true;
    if (!obs) obs = new MutationObserver((ms) => { if (ms.every((m) => m.target.closest && m.target.closest(".dome, .tscore, .thand .plate"))) return; recollect = true; kick(); });
    obs.disconnect(); const pl = document.getElementById("plane"); if (pl) obs.observe(pl, { subtree: true, childList: true, attributes: true, attributeFilter: ["class", "style"] });
    kick();
  }
  function detach() { if (obs) obs.disconnect(); if (cv) cv.remove(); tb = null; }

  // ---------- 날아가는 패 ----------
  // 화면(px) 위의 점 → 탁 좌표
  function fromScreen(pt, z = 0) { const r = tb.getBoundingClientRect(), k = +(tb.dataset.z || 1); return unproject((pt.x - r.left) / k, (pt.y - r.top) / k, z); }
  const sideOfEl = (e) => e && e.closest && e.closest(".tside");
  // spec: { tiles: ["5m" | null(뒷면)], from: 화면 점, to: 화면 점, src/dst: 출발·도착 요소(있으면 자세까지 맞춘다), seat: 받는/버리는 자리(0~3) }
  function fly(spec, ms) {
    if (!ok || lost || !tb) return null;
    const angOf = (s) => [0, -90, 180, 90][s || 0], n = spec.tiles.length;
    // 한 장(i)의 출발/도착 자세. els 는 요소 하나, 또는 패마다 하나씩
    const end = (els, pt, isDst) => (i) => {
      const many = Array.isArray(els), el = many ? els[Math.min(i, els.length - 1)] : els, side = sideOfEl(el), face = spec.tiles[i], off = (i - (n - 1) / 2) * (TW + 1);
      if (side) {
        const ang = SEAT[side.classList[1]], c = el.classList;
        if (c.contains("tile")) return pose(el, side, "up");                                                       // 강·부로의 자리
        const [x, y] = place(el, side);
        if (c.contains("stk")) { const [X, Y] = seatXY(x, y, ang), k = 19 / TW, lv = isDst ? (spec.dlv ?? 1) : spec.lv ? spec.lv[i] : 1; return { x: X, y: Y, z: TD * k * (lv + 0.5), k, q: qMul(seatQ(ang), Q_DOWN) }; }   // 패산
        if (c.contains("st3") || c.contains("hand")) { const [X, Y] = seatXY(x + (many ? 0 : off), y, ang); return { x: X, y: Y, z: TH / 2 + (isDst ? 0 : 4), k: 1, q: qMul(seatQ(ang), Q_STAND) }; }          // 남의 손: 세운 자세
      }
      const k = spec.mine ? 1.35 : 1, [X, Y] = fromScreen(pt, 28), q0 = seatQ(angOf(spec.seat));                     // 내 손·마우스: 들고 있는 상태
      return { x: X + off * k, y: Y, z: 28, k, q: face ? qMul(q0, qAxis([1, 0, 0], -0.9)) : qMul(q0, Q_DOWN) };
    };
    buildAtlas();
    const A = end(spec.src, spec.from, false), Z = end(spec.dst, spec.to, true);
    return new Promise((res) => {
      const t0 = performance.now();
      flights.push({ tiles: spec.tiles.map((t, i) => ({ a: A(i), b: Z(i), face: t ? slot[t] : null })), t0, ms: Math.max(60, ms), lift: spec.lift == null ? 34 : spec.lift, res });
      kick(); setTimeout(res, ms + 400);              // 창이 가려져 그리기가 멈춰도 진행은 계속되게
    });
  }

  // ---------- 주사위 ----------
  const FACEQ = { 1: Q_UP, 6: qAxis([1, 0, 0], Math.PI), 2: qAxis([0, 1, 0], -Math.PI / 2), 5: qAxis([0, 1, 0], Math.PI / 2), 3: qAxis([1, 0, 0], Math.PI / 2), 4: qAxis([1, 0, 0], -Math.PI / 2) };
  const REST = [[-8.6, 1, -0.22], [8.6, -1, 0.3]];
  const restDie = (v, i) => ({ x: REST[i][0], y: REST[i][1], z: 6.4, q: qMul(qAxis([0, 0, 1], REST[i][2]), FACEQ[v]) });
  function setDice(v) { if (dice && dice.rolling) return; dice = v.map(restDie); }
  // 돔 안에서 벽을 따라 구르다가 가운데로 모여 멈춘다. tick(진행 0~1) 은 소리용
  function rollDice(v, ms, tick) {
    if (!ok || lost || !tb) return null;
    return new Promise((res) => {
      const t0 = performance.now(), a0 = Math.random() * 6.28, turns = 3 + Math.random() * 0.8, end = v.map(restDie);
      const ax = [norm([Math.random() - 0.5, Math.random() - 0.5, 0.4]), norm([Math.random() - 0.5, Math.random() - 0.5, -0.4])], spin = [15 + Math.random() * 4, -17 - Math.random() * 4];
      const step = (now) => {
        const t = Math.min(1, (now - t0) / ms), e = 1 - (1 - t) ** 3, k = ease(Math.min(1, Math.max(0, (t - 0.66) / 0.34)));
        dice = end.map((d, i) => {
          const an = a0 + i * Math.PI + e * turns * Math.PI * 2, r = 14 * (1 - t ** 3), hop = Math.abs(Math.sin(now / 55 + i * 1.7)) * 9 * (1 - t) ** 1.2;
          const x = Math.cos(an) * r, y = Math.sin(an) * r;
          return { x: x + (d.x - x) * k, y: y + (d.y - y) * k, z: 7.4 + hop * 0.7 + (d.z - 7.4) * k, q: qMul(qAxis(ax[i], spin[i] * (1 - e)), d.q) };
        });
        dice.rolling = t < 1; tick && tick(t, now); kick();
        if (t < 1) requestAnimationFrame(step); else res();
      };
      requestAnimationFrame(step);
      setTimeout(() => { if (dice && dice.rolling) { dice = end; dice.rolling = false; } res(); }, ms + 600);
    });
  }

  return { available, attach, detach, fly, rollDice, setDice, project, TILT_DEG: 36, STAND: TH, debugDraw: function () { const t = performance.now(); recollect = true; if (arguments.length === 0) lastStatic = ""; frameDraw(t); const j = performance.now(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); return [j - t, performance.now() - j]; },
    stats: () => ({ soft, quality, painted: +painted.toFixed(3), count: base.length / INST, flights: flights.length }), redraw: () => { recollect = true; kick(); } };
})();
