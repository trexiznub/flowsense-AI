/* FlowSense AI fx: 3D flood scene (plain WebGL2, no libraries) + motion helpers.
   Everything here is optional: if WebGL2 is missing or motion is reduced, the page still works. */
(function () {
'use strict';
const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
const FINE = window.matchMedia && matchMedia('(pointer: fine)').matches;
const FX = (window.FX = { sp: 0 });
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/* ---------- tiny mat4 (column-major) ---------- */
function persp(fov, asp, n, f) { const t = 1 / Math.tan(fov / 2), o = new Float32Array(16); o[0] = t / asp; o[5] = t; o[10] = (f + n) / (n - f); o[11] = -1; o[14] = 2 * f * n / (n - f); return o; }
function lookAt(e, c) {
  let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
  let xx = zz, xy = 0, xz = -zx; l = Math.hypot(xx, xz) || 1; xx /= l; xz /= l;          // cross(up=(0,1,0), z)
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;            // cross(z, x)
  const o = new Float32Array(16);
  o[0] = xx; o[1] = yx; o[2] = zx; o[4] = xy; o[5] = yy; o[6] = zy; o[8] = xz; o[9] = yz; o[10] = zz;
  o[12] = -(xx * e[0] + xy * e[1] + xz * e[2]); o[13] = -(yx * e[0] + yy * e[1] + yz * e[2]); o[14] = -(zx * e[0] + zy * e[1] + zz * e[2]); o[15] = 1;
  return o;
}
function mul(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; }

/* ---------- shaders ---------- */
const VS_WORLD = `#version 300 es
layout(location=0) in vec3 aPos; uniform mat4 uVP; uniform float uY; out vec3 vW;
void main(){ vW = vec3(aPos.x, uY, aPos.z); gl_Position = uVP * vec4(vW, 1.0); }`;
const FS_GROUND = `#version 300 es
precision highp float; in vec3 vW; uniform vec3 uCam; uniform vec3 uFog; uniform vec2 uFogD; out vec4 o;
void main(){
  vec2 a = abs(fract(vW.xz / 2.0) - 0.5);
  float road = max(step(a.x, 0.14), step(a.y, 0.14));
  vec3 col = mix(vec3(0.028,0.046,0.080), vec3(0.058,0.084,0.130), road);
  float dx = step(a.x, 0.012) * step(0.5, fract(vW.z * 1.5));
  float dz = step(a.y, 0.012) * step(0.5, fract(vW.x * 1.5));
  col += vec3(0.11,0.14,0.17) * max(dx, dz) * road;
  float av = step(abs(vW.x - 1.0), 0.28) + step(abs(vW.z + 1.0), 0.28) + step(abs(vW.x + 5.0), 0.28);
  col += vec3(0.020,0.036,0.052) * min(av, 1.0);
  col = mix(col, uFog, smoothstep(uFogD.x, uFogD.y, length(vW - uCam)));
  o = vec4(col, 1.0);
}`;
const FS_WATER = `#version 300 es
precision highp float; in vec3 vW; uniform vec3 uCam; uniform vec3 uFog; uniform vec2 uFogD; uniform float uTime; uniform float uRain; uniform float uLevel; out vec4 o;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec2 p = vW.xz; float t = uTime;
  float w = sin(p.x * 1.3 + t * 1.1) + sin(p.y * 1.7 - t * 0.9) + sin((p.x + p.y) * 0.9 + t * 0.6);
  vec2 g = p * 0.85; vec2 c = floor(g); vec2 f = fract(g) - 0.5;
  float h = hash(c), ph = fract(t * 0.75 + h), r = length(f + (vec2(hash(c + 3.1), hash(c + 7.3)) - 0.5) * 0.4);
  float ring = smoothstep(0.035, 0.0, abs(r - ph * 0.42)) * (1.0 - ph) * uRain;
  vec3 V = normalize(uCam - vW); float fres = pow(1.0 - max(V.y, 0.0), 3.0);
  vec3 col = mix(vec3(0.015,0.150,0.250), vec3(0.060,0.520,0.580), 0.42 + 0.07 * w);
  col += fres * vec3(0.22,0.42,0.58) + ring * vec3(0.55,0.95,1.0) * 0.7;
  float a = mix(0.70, 0.92, fres) * smoothstep(-0.03, 0.05, uLevel);
  col = mix(col, uFog, smoothstep(uFogD.x, uFogD.y, length(vW - uCam)));
  o = vec4(col, a);
}`;
const VS_BLD = `#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec4 iPS; layout(location=3) in vec2 iHS;
uniform mat4 uVP; uniform float uGrow; out vec3 vW; out vec3 vN; out vec3 vL; out float vSeed;
void main(){
  float g = clamp(uGrow * 1.6 - iHS.y * 0.6, 0.0, 1.0); g = 1.0 - pow(1.0 - g, 3.0);
  float h = iHS.x * g;
  vL = vec3(aPos.x * iPS.z, aPos.y * h, aPos.z * iPS.w);
  vW = vec3(vL.x + iPS.x, vL.y, vL.z + iPS.y); vN = aNor; vSeed = iHS.y;
  gl_Position = uVP * vec4(vW, 1.0);
}`;
const FS_BLD = `#version 300 es
precision highp float; in vec3 vW; in vec3 vN; in vec3 vL; in float vSeed;
uniform vec3 uCam; uniform vec3 uFog; uniform vec2 uFogD; uniform float uTime; uniform float uLevel; out vec4 o;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main(){
  vec3 n = normalize(vN);
  float dif = max(dot(n, normalize(vec3(-0.45, 0.8, 0.35))), 0.0) * 0.6 + 0.22;
  vec3 col = mix(vec3(0.050,0.085,0.160), vec3(0.105,0.175,0.310), clamp(vW.y / 4.0, 0.0, 1.0)) * dif;
  if (n.y > 0.5) col += vec3(0.030,0.058,0.095);
  else {
    bool sx = abs(n.x) > 0.5;
    vec2 g = vec2((sx ? vL.z : vL.x) * 4.6, vL.y * 3.0);
    vec2 id = floor(g), f = fract(g);
    float lit = step(0.60, hash(id + vSeed * 17.0 + (sx ? 3.0 : 7.0)));
    float win = step(0.24, f.x) * step(f.x, 0.76) * step(0.30, f.y) * step(f.y, 0.78);
    float fl = 0.82 + 0.18 * sin(uTime * 1.3 + hash(id + vSeed) * 40.0);
    col += vec3(1.0, 0.78, 0.44) * win * lit * fl * 0.72 * step(uLevel + 0.12, vW.y) * step(0.28, vW.y);
  }
  float wet = smoothstep(uLevel + 0.40, uLevel, vW.y) * step(0.0, uLevel);
  col = mix(col, col * 0.5 + vec3(0.0, 0.07, 0.09), wet * 0.85);
  col = mix(col, uFog, smoothstep(uFogD.x, uFogD.y, length(vW - uCam)));
  o = vec4(col, 1.0);
}`;
const VS_RAIN = `#version 300 es
layout(location=0) in vec4 aS; layout(location=1) in float aEnd; uniform mat4 uVP; uniform float uTime; out float vA;
void main(){
  float sp = 9.0 + aS.w * 7.0;
  float y = mod(aS.y - uTime * sp, 15.0);
  vec3 p = vec3(aS.x + aEnd * 0.05, y - aEnd * (0.30 + aS.w * 0.45), aS.z);
  vA = (0.20 + 0.45 * aS.w) * (1.0 - aEnd * 0.6);
  gl_Position = uVP * vec4(p, 1.0);
}`;
const FS_RAIN = `#version 300 es
precision highp float; in float vA; uniform float uA; out vec4 o;
void main(){ o = vec4(0.62, 0.82, 1.0, vA * uA); }`;
const VS_MK = `#version 300 es
layout(location=0) in vec2 aP; layout(location=1) in vec4 aC;
uniform mat4 uVP; uniform float uY; uniform float uTime; uniform float uPx; uniform float uGrow; out vec4 vC;
void main(){
  vec4 p = uVP * vec4(aP.x, uY, aP.y, 1.0); gl_Position = p;
  float pulse = 1.0 + step(1.5, aC.a) * 0.20 * sin(uTime * 3.2 + aP.x * 1.7 + aP.y);
  gl_PointSize = uPx * (0.78 + 0.11 * aC.a) * pulse * uGrow / p.w; vC = aC;
}`;
const FS_MK = `#version 300 es
precision highp float; in vec4 vC; uniform float uA; out vec4 o;
void main(){
  float d = length(gl_PointCoord - 0.5) * 2.0;
  float core = smoothstep(0.56, 0.46, d), halo = smoothstep(1.0, 0.35, d) * 0.38;
  vec3 c = mix(vC.rgb, vec3(1.0), smoothstep(0.24, 0.12, d) * 0.9);
  o = vec4(c, max(core, halo) * uA);
}`;

const CLS_RGB = [[0.20, 0.78, 0.35], [1.0, 0.80, 0.0], [1.0, 0.62, 0.04], [1.0, 0.27, 0.23]];

FX.initScene = function (canvas, tipEl) {
  let gl = null;
  try { gl = canvas.getContext('webgl2', { antialias: true, alpha: false, powerPreference: 'high-performance' }); } catch (e) { gl = null; }
  if (!gl) return null;
  const small = innerWidth < 760;
  let bad = false;
  function program(vs, fs) {
    const p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([t, src]) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('FlowSense scene shader:', gl.getShaderInfoLog(s)); bad = true; } gl.attachShader(p, s); });
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn('FlowSense scene link:', gl.getProgramInfoLog(p)); bad = true; }
    const cache = {}; p.u = (n) => (n in cache ? cache[n] : (cache[n] = gl.getUniformLocation(p, n))); return p;
  }
  const pGround = program(VS_WORLD, FS_GROUND), pWater = program(VS_WORLD, FS_WATER), pBld = program(VS_BLD, FS_BLD), pRain = program(VS_RAIN, FS_RAIN), pMk = program(VS_MK, FS_MK);
  if (bad) return null;

  let seed = 20261124; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const buf = (data, usage) => { const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage || gl.STATIC_DRAW); return b; };

  // ground / water quad
  const vaoQuad = gl.createVertexArray(); gl.bindVertexArray(vaoQuad);
  buf(new Float32Array([-70, 0, -70, 70, 0, -70, 70, 0, 70, -70, 0, -70, 70, 0, 70, -70, 0, 70])); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);

  // buildings (instanced box without a bottom)
  const F = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1], [0, 1, 0]], cube = [];
  F.forEach((n) => { const [nx, ny, nz] = n; let q;
    if (nx) q = [[nx / 2, 0, -.5], [nx / 2, 0, .5], [nx / 2, 1, .5], [nx / 2, 1, -.5]];
    else if (nz) q = [[-.5, 0, nz / 2], [.5, 0, nz / 2], [.5, 1, nz / 2], [-.5, 1, nz / 2]];
    else q = [[-.5, 1, -.5], [.5, 1, -.5], [.5, 1, .5], [-.5, 1, .5]];
    [0, 1, 2, 0, 2, 3].forEach((i) => cube.push(q[i][0], q[i][1], q[i][2], nx, ny, nz)); });
  const N = small ? 11 : 15, ips = [], ihs = [];
  for (let i = -N; i < N; i++) for (let j = -N; j < N; j++) {
    const cx = i * 2, cz = j * 2; if (rnd() < 0.09 || Math.hypot(cx, cz) > N * 2 + 1) continue;
    let h = 0.45 + rnd() * 1.4; if (rnd() < 0.17) h += 1.0 + rnd() * 2.2;
    h *= 1 + 1.3 * Math.exp(-((cx - 7) * (cx - 7) + (cz + 5) * (cz + 5)) / 46);
    ips.push(cx + (rnd() - .5) * 0.12, cz + (rnd() - .5) * 0.12, 1.4 * (0.62 + 0.36 * rnd()), 1.4 * (0.62 + 0.36 * rnd())); ihs.push(h, rnd());
  }
  const nB = ihs.length / 2;
  const vaoB = gl.createVertexArray(); gl.bindVertexArray(vaoB);
  buf(new Float32Array(cube)); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  buf(new Float32Array(ips)); gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(2, 1);
  buf(new Float32Array(ihs)); gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 2, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(3, 1);

  // rain
  const NR = small ? 650 : 1500, rs = new Float32Array(NR * 2 * 4), re = new Float32Array(NR * 2);
  for (let i = 0; i < NR; i++) { const x = (rnd() - .5) * 40, y = rnd() * 15, z = (rnd() - .5) * 40, s = rnd();
    for (let k = 0; k < 2; k++) { rs.set([x, y, z, s], (i * 2 + k) * 4); re[i * 2 + k] = k; } }
  const vaoR = gl.createVertexArray(); gl.bindVertexArray(vaoR);
  buf(rs); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0);
  buf(re); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 0, 0);

  // markers (filled by setMarkers)
  const vaoM = gl.createVertexArray(); let nM = 0, mPos = new Float32Array(0), mCol = new Float32Array(0), bufMC = null, info = [];
  function setMarkers(arterial) {
    nM = arterial.length; const M = small ? 5 : 6, main = [], rest = [];
    for (let i = -M; i < M; i++) for (let j = -M; j < M; j++) (i === 0 || j === -1 || i === -3 ? main : rest).push([2 * i + 1, 2 * j + 1]);
    const sh = (a) => { for (let k = a.length - 1; k > 0; k--) { const r = Math.floor(rnd() * (k + 1)); [a[k], a[r]] = [a[r], a[k]]; } return a; };
    sh(main); sh(rest); mPos = new Float32Array(nM * 2); mCol = new Float32Array(nM * 4);
    arterial.forEach((art, i) => { const p = (art ? main.pop() || rest.pop() : rest.pop() || main.pop()) || [0, 0]; mPos[i * 2] = p[0]; mPos[i * 2 + 1] = p[1]; });
    gl.bindVertexArray(vaoM);
    buf(mPos); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    bufMC = buf(mCol, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    kick();
  }

  // state
  const st = { level: -0.12, target: -0.12, rain: 0.5, rainT: 0.5, grow: REDUCED ? 1 : 0, started: REDUCED, px: 0, py: 0, tx: 0, ty: 0 };
  function set(o) {
    const share = clamp(o.share || 0, 0, 1);
    st.target = share < 0.004 ? -0.12 : Math.min(1.9, -0.05 + share * 2.3);
    st.rainT = o.rain <= 0 ? 0 : clamp(0.08 + o.rain / 150, 0, 1);
    if (o.cls && nM) { o.cls.forEach((k, i) => { const c = CLS_RGB[k] || CLS_RGB[0]; mCol.set([c[0], c[1], c[2], k], i * 4); });
      gl.bindBuffer(gl.ARRAY_BUFFER, bufMC); gl.bufferSubData(gl.ARRAY_BUFFER, 0, mCol); }
    if (o.info) info = o.info;
    kick();
  }

  // sizing + camera
  let Q = 1, qN = 0, qSum = 0; /* adaptive render scale: drops (never rises) on slow devices */
  let camR = 31; let cssW = 1, cssH = 1, VP = new Float32Array(16), cam = [0, 10, 30], dirty = true, mkY = 0.55;
  const FOV = 36 * Math.PI / 180;
  function resize() {
    const r = canvas.getBoundingClientRect(); cssW = Math.max(1, r.width); cssH = Math.max(1, r.height);
    const dpr = Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2); let w = Math.round(cssW * dpr), h = Math.round(cssH * dpr);
    const k = Math.min(1, Math.sqrt(2.4e6 / (w * h))) * Q; if (k < 1) { w = Math.round(w * k); h = Math.round(h * k); }
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; } dirty = false;
  }
  function camera(t) {
    const asp = cssW / cssH, wide = asp > 1.25, sp = FX.sp || 0;
    const R = (wide ? 31 : 34) * Math.max(1, 1.02 / Math.pow(asp, 0.72));
    camR = R; const ang = 0.72 + t * 0.018 + st.px * 0.20, el = clamp(0.60 - st.py * 0.05 - sp * 0.16, 0.25, 1.2);
    cam = [R * Math.cos(el) * Math.sin(ang), R * Math.sin(el) + 1 + sp * 5, R * Math.cos(el) * Math.cos(ang)];
    const PV = mul(persp(FOV, asp, 0.5, 140), lookAt(cam, [0, 0.9 + sp * 2.5, 0]));
    const T = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, wide ? 0.30 : 0, wide ? 0.04 : (asp < 0.8 ? -0.30 : -0.1), 0, 1]);
    VP = mul(T, PV);
  }

  let raf = 0, visible = true, last = 0, time = 0, lost = false;
  function draw(now) {
    const raw = (now - last) / 1000, dt = Math.min(0.12, raw || 0.016); last = now;
    if (raw > 0 && raw < 0.25 && Q > 0.5) { qN++; if (qN > 30) { qSum += raw; if (qN >= 90) { if (qSum / 60 > 0.026) { Q = Math.max(0.5, Q * 0.78); dirty = true; } qN = 30; qSum = 0; } } } if (!REDUCED) time += dt;
    if (dirty) resize();
    st.level += (st.target - st.level) * Math.min(1, dt * 2.6); st.rain += (st.rainT - st.rain) * Math.min(1, dt * 3);
    if (st.started && st.grow < 1) st.grow = Math.min(1, st.grow + dt / 1.7);
    st.px += (st.tx - st.px) * Math.min(1, dt * 3); st.py += (st.ty - st.py) * Math.min(1, dt * 3);
    camera(time);
    const fog = [0.020, 0.036, 0.066];
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(fog[0], fog[1], fog[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
    const common = (p) => { gl.useProgram(p); gl.uniformMatrix4fv(p.u('uVP'), false, VP); gl.uniform3fv(p.u('uCam'), cam); gl.uniform3fv(p.u('uFog'), fog); gl.uniform2f(p.u('uFogD'), camR * 0.5, camR * 1.7); gl.uniform1f(p.u('uTime'), time); gl.uniform1f(p.u('uLevel'), st.level); };
    common(pGround); gl.uniform1f(pGround.u('uY'), 0); gl.bindVertexArray(vaoQuad); gl.drawArrays(gl.TRIANGLES, 0, 6);
    common(pBld); gl.uniform1f(pBld.u('uGrow'), st.grow); gl.bindVertexArray(vaoB); gl.drawArraysInstanced(gl.TRIANGLES, 0, 30, nB);
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    if (st.level > -0.06) { common(pWater); gl.uniform1f(pWater.u('uY'), st.level); gl.uniform1f(pWater.u('uRain'), st.rain); gl.bindVertexArray(vaoQuad); gl.drawArrays(gl.TRIANGLES, 0, 6); }
    const nr = Math.floor(NR * st.rain);
    if (nr > 0 && !REDUCED) { gl.blendFunc(gl.SRC_ALPHA, gl.ONE); gl.useProgram(pRain); gl.uniformMatrix4fv(pRain.u('uVP'), false, VP); gl.uniform1f(pRain.u('uTime'), time); gl.uniform1f(pRain.u('uA'), 0.55 + 0.45 * st.rain);
      gl.bindVertexArray(vaoR); gl.drawArrays(gl.LINES, 0, nr * 2); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); }
    if (nM) {
      mkY = Math.max(0.55, st.level + 0.5);
      gl.useProgram(pMk); gl.uniformMatrix4fv(pMk.u('uVP'), false, VP); gl.uniform1f(pMk.u('uY'), mkY); gl.uniform1f(pMk.u('uTime'), time);
      gl.uniform1f(pMk.u('uPx'), 0.62 * canvas.height / (2 * Math.tan(FOV / 2))); gl.uniform1f(pMk.u('uGrow'), 0.2 + 0.8 * st.grow);
      gl.bindVertexArray(vaoM);
      gl.disable(gl.DEPTH_TEST); gl.uniform1f(pMk.u('uA'), 0.26); gl.drawArrays(gl.POINTS, 0, nM);
      gl.enable(gl.DEPTH_TEST); gl.uniform1f(pMk.u('uA'), 1.0); gl.drawArrays(gl.POINTS, 0, nM);
    }
    gl.depthMask(true); gl.bindVertexArray(null);
  }
  const settling = () => Math.abs(st.target - st.level) > 0.004 || Math.abs(st.rainT - st.rain) > 0.01 || (st.started && st.grow < 1) || Math.abs(st.tx - st.px) > 0.002;
  function frame(now) { raf = 0; if (lost) return; draw(now); if (visible && !document.hidden && (!REDUCED || settling())) raf = requestAnimationFrame(frame); }
  function kick() { if (!raf && !lost && st.started) { last = performance.now(); raf = requestAnimationFrame(frame); } }

  // picking + tooltip
  let hover = -1, ptype = 'mouse';
  function nearest(ex, ey, rad) {
    const r = canvas.getBoundingClientRect(), x = ex - r.left, y = ey - r.top; let best = -1, bd = rad * rad, bx = 0, by = 0;
    for (let i = 0; i < nM; i++) { const X = mPos[i * 2], Z = mPos[i * 2 + 1];
      const cx = VP[0] * X + VP[4] * mkY + VP[8] * Z + VP[12], cy = VP[1] * X + VP[5] * mkY + VP[9] * Z + VP[13], cw = VP[3] * X + VP[7] * mkY + VP[11] * Z + VP[15];
      if (cw <= 0) continue; const sx = (cx / cw * 0.5 + 0.5) * r.width, sy = (0.5 - cy / cw * 0.5) * r.height, d = (sx - x) * (sx - x) + (sy - y) * (sy - y);
      if (d < bd) { bd = d; best = i; bx = sx; by = sy; } }
    return { i: best, x: bx, y: by };
  }
  function showTip(h) {
    hover = h.i; canvas.style.cursor = h.i >= 0 && ptype === 'mouse' ? 'pointer' : '';
    if (!tipEl) return; if (h.i < 0 || !info[h.i]) { tipEl.hidden = true; return; }
    const d = info[h.i]; tipEl.innerHTML = '<b></b><span></span>'; tipEl.firstChild.textContent = d.name; tipEl.lastChild.textContent = d.pct + '% · ' + d.cls + (ptype === 'mouse' ? ' · click for details' : '');
    tipEl.style.left = clamp(h.x, 90, cssW - 90) + 'px'; tipEl.style.top = h.y + 'px'; tipEl.hidden = false;
  }
  canvas.addEventListener('pointermove', (e) => { ptype = e.pointerType || 'mouse'; const r = canvas.getBoundingClientRect();
    st.tx = ((e.clientX - r.left) / r.width - 0.5) * 2; st.ty = ((e.clientY - r.top) / r.height - 0.5) * 2; if (ptype === 'mouse') showTip(nearest(e.clientX, e.clientY, 18)); kick(); });
  canvas.addEventListener('pointerleave', () => { st.tx = 0; st.ty = 0; showTip({ i: -1 }); kick(); });
  canvas.addEventListener('pointerdown', (e) => { ptype = e.pointerType || 'mouse'; if (ptype !== 'mouse') showTip(nearest(e.clientX, e.clientY, 28)); });
  canvas.addEventListener('click', (e) => { const h = nearest(e.clientX, e.clientY, ptype === 'mouse' ? 18 : 28); if (h.i >= 0 && ptype === 'mouse') document.dispatchEvent(new CustomEvent('fs:pick', { detail: h.i })); });

  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; document.documentElement.classList.add('no-gl'); });
  if (window.ResizeObserver) new ResizeObserver(() => { dirty = true; kick(); }).observe(canvas); addEventListener('resize', () => { dirty = true; kick(); });
  if (window.IntersectionObserver) new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) kick(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) kick(); });
  resize(); kick();
  return { set, setMarkers, start() { st.started = true; kick(); }, kick };
};

/* ---------- motion ---------- */
const escH = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function splitOne(el) {
  if (el._src == null) { el._src = el.innerHTML; if (!el.hasAttribute('aria-label')) el.setAttribute('aria-label', el.textContent.replace(/\s+/g, ' ').trim()); }
  el.classList.remove('ready'); el.innerHTML = el._src; const out = [];
  (function walk(node, cls) { node.childNodes.forEach((n) => {
    if (n.nodeType === 3) n.textContent.split(/\s+/).forEach((w) => { if (w) out.push({ w, cls }); });
    else if (n.nodeName === 'BR') out.push({ br: true }); else walk(n, n.className || cls); }); })(el, '');
  el.innerHTML = out.map((o) => (o.br ? '<br>' : `<span class="w" data-c="${o.cls}">${escH(o.w)}</span>`)).join(' ');
  const lines = []; let top = null, cur = null;
  el.querySelectorAll('.w').forEach((w) => { const t = w.offsetTop; if (top === null || Math.abs(t - top) > 6) { cur = []; lines.push(cur); top = t; } cur.push(w); });
  el.innerHTML = lines.map((ln, i) => { const cs = ln.map((w) => w.dataset.c), same = cs.every((c) => c === cs[0]) ? cs[0] : '';
    return `<span class="ln" aria-hidden="true"><span class="ln-in ${same}" style="--i:${i}">${ln.map((w) => (same || !w.dataset.c ? escH(w.textContent) : `<span class="${w.dataset.c}">${escH(w.textContent)}</span>`)).join(' ')}</span></span>`; }).join('');
  el.classList.add('ready');
}
FX.split = function () { if (REDUCED) return; document.querySelectorAll('.split').forEach((el) => { try { splitOne(el); } catch (e) { if (el._src != null) el.innerHTML = el._src; el.classList.remove('ready'); } }); };

function smoothWheel() {
  if (REDUCED || !FINE) return;
  let target = 0, cur = 0, raf = 0, lastSmall = 0;
  const maxY = () => document.documentElement.scrollHeight - innerHeight;
  const stop = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
  function tick() { cur += (target - cur) * 0.15; if (Math.abs(target - cur) < 0.6) { window.scrollTo({ top: target, behavior: 'instant' }); raf = 0; return; } window.scrollTo({ top: cur, behavior: 'instant' }); raf = requestAnimationFrame(tick); }
  addEventListener('wheel', (e) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return;
    if (document.documentElement.classList.contains('menu-open') || document.querySelector('dialog[open]')) return;
    const now = performance.now(), ay = Math.abs(e.deltaY);
    if (e.deltaMode === 0 && ay < 50) lastSmall = now;                                  // trackpads send many small deltas: leave them native
    const mouse = e.deltaMode === 1 || (e.deltaMode === 0 && ay >= 80 && Number.isInteger(e.deltaY) && now - lastSmall > 900);
    if (!mouse || Math.abs(e.deltaX) > ay) { stop(); return; }
    for (let el = e.target; el && el !== document.body && el.nodeType === 1; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(el).overflowY)) { if ((e.deltaY < 0 && el.scrollTop > 0) || (e.deltaY > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1)) return; } }
    e.preventDefault();
    if (!raf) cur = target = window.scrollY;
    target = clamp(target + (e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY), 0, maxY());
    if (!raf) raf = requestAnimationFrame(tick);
  }, { passive: false });
  ['keydown', 'pointerdown', 'touchstart'].forEach((ev) => addEventListener(ev, stop, { passive: true }));
}
function scrollFx() {
  const hero = document.getElementById('top'); if (!hero) return; let q = false;
  const upd = () => { q = false; const h = hero.offsetHeight || 1; FX.sp = clamp(window.scrollY / h, 0, 1); if (!REDUCED) hero.style.setProperty('--hp', FX.sp.toFixed(3)); if (FX.scene && FX.sp < 1) FX.scene.kick(); };
  addEventListener('scroll', () => { if (!q) { q = true; requestAnimationFrame(upd); } }, { passive: true }); upd();
}
function magnetic() {
  if (REDUCED || !FINE) return;
  document.querySelectorAll('.mag').forEach((el) => {
    el.addEventListener('pointermove', (e) => { const r = el.getBoundingClientRect(); el.style.transform = `translate(${((e.clientX - r.left) / r.width - 0.5) * 14}px, ${((e.clientY - r.top) / r.height - 0.5) * 10}px)`; });
    el.addEventListener('pointerleave', () => { el.style.transform = ''; });
  });
}
FX.motion = function () {
  scrollFx();
};
})();
