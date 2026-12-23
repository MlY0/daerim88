// 건물 3D 뷰어. 모델과 재질표는 export_web.py가 Blender 장면에서 만든다. 단위는 미터, z가 위쪽이다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const $ = id => document.getElementById(id), A = 'assets/', Q = new URLSearchParams(location.search);
const MOBILE = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 600, CALM = matchMedia('(prefers-reduced-motion: reduce)').matches;
const VIEWS = { // 카메라 위치, 바라보는 점, 도로 덮개를 걷는지
  전체: [[-58, 82, 37], [9, -9, 17]], 정면: [[6, 92, 22], [6, 0, 16.5]], 옆면: [[98, 44, 34], [12, -14, 17]], 후면: [[66, -112, 46], [6, -25, 16]], 지하철: [[-36, 72, 27], [5, 0, 8], 1] };

// ---------------------------------------------------------------- 셰이더 공통부
// Blender의 AgX를 구운 표(lut.py). 낮과 밤을 섞고 화면 색으로 바로 내보낸다
const VIEW = `uniform highp sampler3D lD, lN;
vec3 view(vec3 c, float n){ vec3 q = (clamp((log2(max(c, 1e-6)) + 10.) / 16.5, 0., 1.) * 31. + .5) / 32.; return mix(texture(lD, q).rgb, texture(lN, q).rgb, n); }`;
const U = { lD: { value: null }, lN: { value: null }, uN: { value: 0 }, uF: { value: 170 }, uO: { value: 0 }, uV: { value: new THREE.Vector3() }, tD: { value: null }, tL: { value: null }, uL: { value: new THREE.Vector3() }, uK: { value: new THREE.Vector2(1, 1) },
  eD: { value: new THREE.Vector3() }, eN: { value: new THREE.Vector3() }, fD: { value: new THREE.Vector3(.44, .62, .88) }, fN: { value: new THREE.Vector3(.050, .085, .175) } };
// LEAF 잎 카드, TONE 꼭짓점 조명이 있는 건물, INSIDE 실내 고정물, ROOM 실내에도 놓이는 물건, LID 걷히는 도로, PANEL 줄눈 좌표, CITY 주변 건물
const VS_HEAD = `#include <common>
varying vec3 vW; flat varying vec4 vC; flat varying vec2 vE; varying vec2 vR, vP; varying vec2 vI; uniform vec3 uV;
#ifdef USE_INSTANCING
attribute vec4 iCol; attribute float iAo;
#endif
#if defined(LEAF) || defined(TONE) || defined(INSIDE)
attribute vec2 uv1;
#endif`;
const VS_BODY = `#include <project_vertex>
vC = vec4(.19, .195, .205, .8); vE = vec2(1., .5); vR = vec2(1., 0.); vI = vec2(0.); vP = vec2(0.); vec4 w_ = vec4(transformed, 1.);
#ifdef USE_INSTANCING
w_ = instanceMatrix * w_; vC = vec4(pow(iCol.rgb, vec3(2.2)), iCol.a); vE = vec2(iAo, fract(sin(dot(instanceMatrix[3].xyz, vec3(12.99, 78.23, 37.72))) * 43758.5));
#endif
#if defined(LEAF) || defined(TONE) || defined(INSIDE)
vR = vec2(uv1.x, 1. - uv1.y);
#endif
#ifdef INSIDE
vI = vec2(1., vR.y);
#endif
#ifdef ROOM
vI = vec2(iCol.a, iAo); vE.x = 1.;
#endif
#ifdef PANEL
vP = uv;
#endif
#ifdef CITY
{ // 카메라와 건물 사이를 막는 주변 건물은 시선 아래로 낮춘다
  vec2 b = uV.xy - cameraPosition.xy, c = (instanceMatrix * vec4(.5, .5, 0., 1.)).xy - cameraPosition.xy; float L = length(b), t = dot(c, b) / (L * L), o = abs(c.x * b.y - c.y * b.x) / L;
  float k = smoothstep(52., 34., o) * smoothstep(.92, .74, t) * smoothstep(-.5, -.25, t); w_.z = min(w_.z, mix(400., max(3.5, mix(cameraPosition.z, uV.z, max(t, 0.)) - 17.), k)); gl_Position = projectionMatrix * viewMatrix * vec4(w_.xyz, 1.); }
#endif
vW = (modelMatrix * w_).xyz;`;
const FS_HEAD = `#include <common>
${VIEW}
uniform float uN, uF, uO; uniform sampler2D tD, tL; uniform vec3 uL, eD, eN, fD, fN; uniform vec2 uK;
varying vec3 vW; flat varying vec4 vC; flat varying vec2 vE; varying vec2 vR, vP, vI;
float h2(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3. - 2.*f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + 17.; a *= .5; } return s; }
// 줄눈: 화면에서 한 픽셀보다 가늘어지면 굵기를 유지하는 대신 옅게 해서 자글거림을 막는다
float joint(float p, float w){ float f = max(fwidth(p), 1e-5), d = .5 - abs(fract(p) - .5), g = max(w, f * .7); return mix(smoothstep(g + f * .7, g - f * .7, d) * min(1., w / g), 2. * w, clamp(f * 2. - 1., 0., 1.)); }`;
// 하늘빛, 땅에서 되튄 빛, 가로등 빛: 바닥에 구운 조명 지도를 높이에 따라 섞는다. 실내는 켜진 천장 조명에서 받는 빛을 쓴다
const AMB = `#include <lights_fragment_begin>
{ vec3 wn = inverseTransformDirection(normal, viewMatrix); vec2 q = (vW.xy + wn.xy * 1.2 - uL.xy) / uL.z; vec2 e = smoothstep(vec2(0.), vec2(.04), q) * smoothstep(vec2(0.), vec2(.04), 1. - q); float inb = e.x * e.y;
  float up = smoothstep(.5, 9., vW.z), g = texture2D(tD, q).r; g = mix(1., g * g * uK.x, inb * (1. - up)); vec3 l = texture2D(tL, q).rgb; l = l * l * uK.y * PI * inb * exp(-max(vW.z, 0.) / 8.);
  float a = g, sk = wn.z * .5 + .5;
#ifdef TONE
  a = min(1., vR.x * 1.3); l *= 1.8;
#elif defined(LEAF)
  a *= 1.;
#endif
  vec3 o_ = mix(mix(vec3(2.3, 2.2, 2.05), eD * 1.8 + vec3(1.5, 1.45, 1.35) * (1. - g), sk) * a, mix(vec3(.13, .12, .13), eN, sk) * a + l, uN);
  vec3 i_ = mix(vec3(.16, .18, .21) + vec3(1., .82, .58) * vI.y * (vW.z < -.2 ? 3.6 : .95), vec3(.05, .06, .09) + vec3(1., .74, .46) * vI.y * (vW.z < -.2 ? 8. : 13.), uN);
  irradiance += mix(o_, i_, step(.5, vI.x)); }`;
const FOG = `{ float f = clamp((distance(vW, cameraPosition) - uF) / 1500., 0., 1.) * .93; outgoingLight = mix(outgoingLight, mix(fD, fN, uN), sqrt(f) * .35 + f * .55); }
#include <opaque_fragment>`;
function shade(m, key, { color = '', emit = '', rough = '', alpha = '' } = {}) {
  m.side = THREE.DoubleSide; m.toneMapped = false; const def = m.userData.def = [...DEF]; m.customProgramCacheKey = () => key + def.join();
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, U, m.userData.u || {}); const d = def.map(k => `#define ${k}\n`).join(''), leaf = def.includes('LEAF');
    s.vertexShader = d + s.vertexShader.replace('#include <common>', VS_HEAD).replace('#include <project_vertex>', VS_BODY);
    s.fragmentShader = d + s.fragmentShader.replace('#include <common>', FS_HEAD + (m.userData.head || '')).replace('#include <map_fragment>', (def.includes('LID') ? 'if (distance(vW.xy, vec2(4., 14.)) < uO * 40.) discard;\n' : '') + '#include <map_fragment>\n' + color).replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + rough)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + emit).replace('#include <lights_fragment_begin>', AMB).replace('#include <opaque_fragment>', alpha + '\n' + FOG).replace('#include <tonemapping_fragment>', 'gl_FragColor.rgb = view(gl_FragColor.rgb, uN);').replace('#include <colorspace_fragment>', '');
    if (leaf) s.fragmentShader = s.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);'); // 잎은 뒷면도 바깥쪽 법선을 쓴다
  };
  return m;
}
const nearFor = (p, t) => Math.max(.7, Math.min(9, p.distanceTo(t) * .045)); // 가까운 한계를 멀리 둘수록 먼 곳의 앞뒤 판정이 정확하다
let DEF = [];
const v3 = a => `vec3(${a.map(x => (+x).toFixed(4)).join(',')})`, REFLECT = [];
const matte = (key, o) => shade(new THREE.MeshLambertMaterial(), key, o);
const shiny = (key, rough, metal, o, k = 1) => { const m = shade(new THREE.MeshStandardMaterial({ roughness: rough, metalness: metal, envMapIntensity: k }), key, o); REFLECT.push(m); return m; };
// 비치는 유리. 보는 각이 비스듬할수록 덜 비치고 하늘이 더 비친다
const see = (key, tint, day, night, k) => { const m = shiny(key, .03, 0, { color: `diffuseColor.rgb = ${v3(tint)};`, alpha: `{ float fr = pow(1. - abs(dot(normalize(vViewPosition), normal)), 4.); diffuseColor.a = min(1., mix(${day.toFixed(2)}, ${night.toFixed(2)}, uN) + fr * .6); }` }, k); m.transparent = true; m.forceSinglePass = true; m.depthWrite = false; return m; };
const SPECIAL = {
  paint: () => shiny('paint', .3, .1, { color: 'diffuseColor.rgb = vC.rgb;' }, .8), cloth: () => matte('cloth', { color: 'diffuseColor.rgb = vC.rgb;' }),
  glassu: () => see('glassu', [.055, .088, .118], .60, .26, 3.2), glasss: () => see('glasss', [.10, .115, .12], .30, .12, 2.2), canopy: () => see('canopy', [.33, .52, .60], .34, .22, 2.2), glassr: () => see('glassr', [.42, .58, .63], .32, .22, 2.),
  context: () => matte('context', { color: `float fl = vW.z / 3.4, hh = (vW.x + vW.y) / 2.6, fa = smoothstep(.22, .55, max(fwidth(fl), fwidth(hh))), side = step(abs(inverseTransformDirection(vNormal, viewMatrix).z), .5); float win = mix(step(fract(fl), .42) * step(fract(hh), .62), .26, fa) * side; diffuseColor.rgb = mix(vC.rgb, vec3(.10, .115, .135), win * .3);`,
    emit: 'totalEmissiveRadiance += vec3(1., .651, .352) * win * mix(step(.80, h2(floor(vec2(hh, fl)))), .2, fa) * uN * .9;' }),
};
function material(name, d, tex) {
  if (SPECIAL[name]) return SPECIAL[name]();
  if (name === 'leaf') { // 잎 카드
    const m = matte('leaf', { color: 'vec2 px = dFdx(vMapUv * 512.), py = dFdy(vMapUv * 512.); diffuseColor.a *= 1. + .3 * max(0., .5 * log2(max(dot(px, px), dot(py, py)))); diffuseColor.rgb = vC.rgb * (.55 + .75 * sampledDiffuseColor.r) * (.75 + .5 * vR.x) * mix(.5, 1.12, vR.y) * .72;' }); m.map = tex('tex/leafcard.webp', THREE.NoColorSpace); m.alphaTest = .42; m.alphaToCoverage = true; return m;
  }
  if (d.map) { // 바닥 텍스처: 월드 좌표로 깔고, 넓은 얼룩으로 반복 무늬를 감춘다
    const m = matte('tex', { color: 'vec3 t1 = texture2D(tM, vW.xy / uS).rgb, t2 = texture2D(tM, vW.yx / (uS * 3.7) + .37).rgb; diffuseColor.rgb = mix(t1, t2, .35) * (1. - uY + 2. * uY * fbm(vW.xy * .12));' });
    m.userData = { ...m.userData, head: '\nuniform sampler2D tM; uniform float uS, uY;', u: { tM: { value: tex(d.map) }, uS: { value: d.size }, uY: { value: d.vary } } }; return m;
  }
  const c = v3(d.color), inn = DEF.includes('INSIDE'); let color = `diffuseColor.rgb = ${c};`;
  if (d.joint && !d.tile) color = `diffuseColor.rgb = ${c} * (1. + ${(d.vary * 2).toFixed(3)} * (h2(floor(vP) + 7.) * .4 + vn(vW.xy * .25 + vW.z * .19) * .6 - .5)); float jn = ${d.ribs ? 'joint(vP.x, .016)' : 'max(joint(vP.x, .010), joint(vP.y, .014))'}; diffuseColor.rgb *= mix(1., ${d.joint.toFixed(2)}, jn);`;
  if (d.tile) color = `vec2 tq = vW.xy / ${d.tile.toFixed(2)}; diffuseColor.rgb = ${c} * (.9 + .18 * vn(vW.xy * .5)) * mix(1., ${d.joint.toFixed(2)}, max(joint(tq.x, .007), joint(tq.y, .007)));`;
  const o = { color, emit: d.emit ? `totalEmissiveRadiance += ${v3(d.emit)} * mix(${d.day.toFixed(2)}, ${d.night.toFixed(2)}, uN);` : '' };
  const m = d.rough < (inn ? .3 : .33) ? shiny('p_' + name, Math.max(d.rough, .22), d.metal, o, inn ? .35 : .8) : matte('p_' + name, o);
  if (/^(line|lineY|tact|curb)$/.test(name)) { m.polygonOffset = true; m.polygonOffsetFactor = -.5; m.polygonOffsetUnits = -4; } // 도로 위 선은 도로보다 앞에 온다
  return m;
}

// ---------------------------------------------------------------- 불러오기
const got = {}, want = { 'scene.glb': 2160708, 'instances.bin': 751216, 'light_day.webp': 70142, 'light_night.webp': 308984, 'meta.json': 9162, 'light.json': 29, 'lut.bin': 262144, 'sky_day.webp': 33840, 'sky_night.webp': 10296 };
const step = () => { const t = Object.values(want).reduce((a, b) => a + b); $('p').value = Object.values(got).reduce((a, b) => a + b, 0) / t; };
async function get(f, tries = 3) {
  const r = await fetch(A + f, { cache: 'no-cache' }).catch(e => { if (tries < 2) throw e; }); if (!r) { await new Promise(k => setTimeout(k, 600)); return get(f, tries - 1); } if (!r.ok) throw new Error(`${f} ${r.status}`); const rd = r.body.getReader(), parts = []; let n = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; if (want[f]) { got[f] = Math.min(n, want[f]); step(); } }
  if (want[f]) { got[f] = want[f]; step(); } return new Blob(parts);
}
async function image(f, cs) { const t = new THREE.Texture(await createImageBitmap(await get(f), { imageOrientation: 'flipY' })); t.flipY = false; t.colorSpace = cs; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; }

async function start() {
  const canvas = $('c'), renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(40, 1, 3, 3200); cam.up.set(0, 0, 1);

  const draco = new DRACOLoader().setDecoderPath('vendor/addons/libs/draco/gltf/');
  const [meta, light, bin, glb, tD, tL, sD, sN, lut] = await Promise.all([get('meta.json').then(b => b.text()).then(JSON.parse), get('light.json').then(b => b.text()).then(JSON.parse), get('instances.bin').then(b => b.arrayBuffer()),
    get('scene.glb').then(b => b.arrayBuffer()).then(b => new GLTFLoader().setDRACOLoader(draco).parseAsync(b, '')), image('light_day.webp', THREE.NoColorSpace), image('light_night.webp', THREE.NoColorSpace), image('sky_day.webp', THREE.SRGBColorSpace), image('sky_night.webp', THREE.SRGBColorSpace), get('lut.bin').then(b => b.arrayBuffer())]);
  draco.dispose(); U.tD.value = tD; U.tL.value = tL; U.uL.value.set(...meta.light); U.uK.value.set(light.day, light.night); U.eD.value.set(...meta.sky.day.E); U.eD.value.lerp(new THREE.Vector3().setScalar((U.eD.value.x + U.eD.value.y + U.eD.value.z) / 3), .55); // 그늘이 파랗게 뜨지 않게 하늘빛의 색을 줄인다
  U.eN.value.set(...meta.sky.night.E).multiply(new THREE.Vector3(3, 1.9, 1.1)); // Blender 렌더의 벽과 땅 색에 맞춘 값
  ['lD', 'lN'].forEach((k, i) => { const t = new THREE.Data3DTexture(new Uint8Array(lut, i * 131072, 131072), 32, 32, 32); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; U[k].value = t; });
  for (const t of [tD, tL]) t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;

  // 하늘과 반사
  const skyMat = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, uniforms: { ...U, uN: { value: 0 }, sD: { value: sD }, sN: { value: sN }, k: { value: new THREE.Vector4(meta.sky.day.scale, meta.sky.day.rot, meta.sky.night.scale, meta.sky.night.rot) }, hz: { value: 1 }, raw: { value: 1 } },
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.); gl_Position.z = gl_Position.w * .99999; }',
    fragmentShader: `varying vec3 d; uniform sampler2D sD, sN; uniform vec4 k; uniform vec3 fD, fN; uniform float uN, hz, raw; ${VIEW} vec3 s(sampler2D t, float r, vec3 v){ return texture2D(t, vec2(fract(.5 - (atan(v.y, v.x) + r) / 6.2831853), asin(clamp(v.z, -1., 1.)) / 3.14159265 + .5)).rgb; }
      void main(){ vec3 v = normalize(d); v.z = abs(v.z); vec3 a = s(sD, k.y, v) * k.x; float cl = smoothstep(.28, .8, dot(a, vec3(.33))); a = mix(a, mix(mix(vec3(.42, .64, .96), vec3(.09, .26, .66), smoothstep(0., .5, v.z)), vec3(.95, .98, 1.02), cl * .7), 1. - raw);
        vec3 b = s(sN, k.w, v) * k.z, c = mix(a, b, uN); c = mix(c, mix(fD, fN * 1.6, uN), hz * (1. - smoothstep(.0, mix(.12, .20, uN), v.z)) * mix(.75, .35, uN)); gl_FragColor = vec4(raw > .5 ? c : view(c, uN), 1.); }` });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), skyMat); dome.frustumCulled = false; dome.renderOrder = -1;
  const pm = new THREE.PMREMGenerator(renderer), es = new THREE.Scene(); es.add(dome); const env = [0, 1].map(n => { skyMat.uniforms.uN.value = n; skyMat.uniforms.hz.value = .5; return pm.fromScene(es, 0, .1, 100).texture; }); skyMat.uniforms.hz.value = 1; skyMat.uniforms.raw.value = 0; skyMat.uniforms.uN = U.uN; scene.add(dome);

  // 재질과 모델
  const mats = {}, tex = (f, cs = THREE.SRGBColorSpace) => texs[f] ??= (() => { const t = new THREE.Texture(); get(f).then(b => createImageBitmap(b, { imageOrientation: 'flipY' })).then(i => { t.image = i; t.needsUpdate = true; dirty = 3; if (f.includes('leafcard')) renderer.shadowMap.needsUpdate = true; }); t.flipY = false; t.colorSpace = cs; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = MOBILE ? 4 : 8; return t; })(), texs = {};
  const FURN = /^(table|round|desk|sofa|shelf|esc_|person)/, NOSHADOW = /^(glassu|glasss|canopy|glassr)$/, FLAT = /^(site|lid|hills)$/;
  const lid = new THREE.Group(), parts = []; scene.add(lid); glb.scene.updateMatrixWorld(true); glb.scene.traverse(o => { if (o.isMesh) parts.push(o); });
  for (const o of parts) {
    let top = o; while (top.parent && top.parent !== glb.scene) top = top.parent; const kind = top.name, name = o.material.name;
    for (const pre of ['', 'L_']) { // L_: 덮개 위에 있어 덮개와 함께 걷히는 것
      const I = meta.inst[pre + kind], onLid = pre || kind === 'lid'; if (pre && !I) continue; if (!I && !/^(building|inside|signs|canopy|pylon|hills|site|lid|under)$/.test(kind)) continue;
      DEF = [name === 'leaf' && 'LEAF', kind === 'building' && 'TONE', /^(inside|under)$/.test(kind) && 'INSIDE', FURN.test(kind) && 'ROOM', onLid && 'LID', meta.mats[name].joint && !meta.mats[name].tile && o.geometry.attributes.uv && 'PANEL', kind === 'ctx' && 'CITY'].filter(Boolean);
      const mat = mats[name + DEF.join()] ??= material(name, meta.mats[name], tex); let g = o.geometry, mesh;
      if (I) {
        const n = I.n; g = g.clone(); mesh = new THREE.InstancedMesh(g, mat, n); mesh.instanceMatrix.array.set(new Float32Array(bin, I.m, n * 16)); g.setAttribute('iCol', new THREE.InstancedBufferAttribute(new Uint8Array(bin, I.c, n * 4), 4, true)); g.setAttribute('iAo', new THREE.InstancedBufferAttribute(new Uint8Array(bin, I.a, n), 1, true)); mesh.frustumCulled = false;
        if (MOBILE && name === 'leaf') g.setDrawRange(0, Math.floor(g.index.count * .6 / 6) * 6);
      } else mesh = new THREE.Mesh(g, mat);
      mesh.castShadow = !NOSHADOW.test(name) && !FLAT.test(kind); mesh.receiveShadow = kind !== 'hills' && name !== 'contextroof'; /* 낮춘 지붕에는 그림자가 엉뚱한 자리에 생긴다 */ mesh.name = pre + kind + ':' + name; if (NOSHADOW.test(name)) mesh.renderOrder = 1; (onLid ? lid : scene).add(mesh);
    }
  }
  // 가로등 빛무리
  const tmp = new THREE.Vector3(), mm = new THREE.Matrix4(), glow = ['lamp', 'L_lamp'].map((k, i) => {
    const I = meta.inst[k], m = new Float32Array(bin, I.m, I.n * 16), p = new Float32Array(I.n * 3); for (let j = 0; j < I.n; j++) tmp.set(0, 0, 4.08).applyMatrix4(mm.fromArray(m, j * 16)).toArray(p, j * 3);
    const o = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(p, 3)), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uN: U.uN, uO: i ? U.uO : { value: 0 }, px: { value: 1 } },
      vertexShader: 'uniform float px; varying float f; void main(){ vec4 p = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * p; float s = px * 5. / -p.z; gl_PointSize = clamp(s, 3., 260.); f = clamp(s / 3., .25, 1.); }',
      fragmentShader: 'uniform float uN, uO; varying float f; void main(){ float d = length(gl_PointCoord - .5) * 2.; float a = pow(max(1. - d, 0.), 2.6) * .5 + smoothstep(.16, .05, d) * .8; gl_FragColor = vec4(vec3(1., .78, .50) * a * f * uN * max(0., 1. - uO * 3.), 1.); }' })); o.frustumCulled = false; o.renderOrder = 2; scene.add(o); return o; });

  // 해(그림자는 바뀔 때만 다시 계산한다)
  const sun = new THREE.DirectionalLight(0xffffff, 1), dir = new THREE.Vector3(...meta.sun), dC = new THREE.Color(1, .965, .88), nC = new THREE.Color(.55, .68, 1); sun.target.position.set(4, 2, 8); sun.position.copy(dir).multiplyScalar(260).add(sun.target.position); sun.castShadow = true;
  const ms = Math.min(renderer.capabilities.maxTextureSize, MOBILE ? 2048 : 8192); sun.shadow.mapSize.set(ms, ms); Object.assign(sun.shadow.camera, { left: -92, right: 92, top: 82, bottom: -82, near: 90, far: 430 }); sun.shadow.bias = -.0003; sun.shadow.normalBias = MOBILE ? .16 : .05; sun.shadow.camera.up.set(0, 0, 1); scene.add(sun, sun.target); renderer.shadowMap.needsUpdate = true;

  // ---------------------------------------------------------------- 조작
  const ctl = new OrbitControls(cam, canvas); Object.assign(ctl, { enableDamping: !CALM, dampingFactor: .07, zoomToCursor: true, minDistance: 9, maxDistance: 230, maxPolarAngle: 1.52, rotateSpeed: .55, zoomSpeed: .9, screenSpacePanning: false }); ctl.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN }; ctl.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  let dirty = 3, fly = null, mood = { t: 0, to: 0 }, cut = { t: 0, to: 0 }; const box = new THREE.Box3(new THREE.Vector3(-60, -70, -8), new THREE.Vector3(70, 45, 40)), was = new THREE.Vector3();
  // 세로 화면에서는 폭에 맞춰 물러나고, 남는 위아래를 하늘 대신 거리로 채우게 더 높이 올라간다
  const goal = n => { const [p, t] = VIEWS[n], T = new THREE.Vector3(...t), P = new THREE.Vector3(...p).sub(T), tall = Math.min(1, Math.max(0, (1.1 - cam.aspect) / .5)), d = P.length() * Math.max(1, Math.min(2, Math.pow(1.4 / cam.aspect, .8))); P.normalize(); P.z = Math.max(P.z, P.z + (.46 - P.z) * tall); return [P.setLength(d).add(T), T]; };
  const mark = n => { for (const b of $('views').children) b.setAttribute('aria-pressed', b.dataset.v === n); };
  // 덮개를 걷으면 아래로 햇빛이 들므로 그림자를 다시 만든다
  const casts = on => { lid.traverse(o => { if (o.isMesh) o.castShadow = on && !NOSHADOW.test(o.name.split(':')[1]) && !o.name.startsWith('lid'); }); renderer.shadowMap.needsUpdate = true; };
  function open(n) { if (cut.to === n) return; cut.to = n; if (n) casts(false); if (CALM) cut.t = n; dirty = 3; }
  function go(n, now) { const [P, T] = goal(n); mark(n); open(VIEWS[n][2] || 0); if (now) cut.t = cut.to; if (now || CALM) { cam.position.copy(P); ctl.target.copy(T); fly = null; } else fly = { a: cam.position.clone(), b: P, c: ctl.target.clone(), d: T, t: 0 }; dirty = 3; }
  for (const n in VIEWS) { const b = document.createElement('button'); b.textContent = b.dataset.v = n; b.onclick = () => go(n); $('views').append(b); }
  const setMood = n => { mood.to = n; if (CALM) mood.t = n; for (const b of $('mood').children) b.setAttribute('aria-pressed', +b.dataset.n === n); document.body.classList.toggle('night', !!n); dirty = 3; }; $('mood').onclick = e => { const b = e.target.closest('button'); if (b) setMood(+b.dataset.n); };
  ctl.addEventListener('start', () => { fly = null; mark(''); $('hint').classList.add('off'); }); ctl.addEventListener('change', () => { dirty = Math.max(dirty, 2); });
  $('hint').textContent = MOBILE ? '한 손가락으로 돌리고, 두 손가락으로 확대·이동하세요' : '왼쪽 드래그: 회전 · 휠: 확대 · 오른쪽 드래그: 이동'; setTimeout(() => $('hint').classList.add('off'), 9000);

  let ratio = Math.min(devicePixelRatio, MOBILE ? 1.75 : 2);
  const size = () => { renderer.setPixelRatio(ratio); renderer.setSize(innerWidth, innerHeight, false); cam.aspect = innerWidth / innerHeight; cam.fov = cam.aspect < 1 ? 50 : 40; cam.updateProjectionMatrix(); for (const g of glow) g.material.uniforms.px.value = innerHeight * ratio; dirty = 3; }; addEventListener('resize', size); size(); go(VIEWS[Q.get('view')] ? Q.get('view') : '전체', true); if (Q.get('night') === '1') { setMood(1); mood.t = 1; }

  function apply() { const n = U.uN.value = mood.t * mood.t * (3 - 2 * mood.t); sun.color.copy(dC).lerp(nC, n); sun.intensity = 8.0 * (1 - n) + .12 * n; const e = env[n > .5 ? 1 : 0]; for (const m of REFLECT) if (m.envMap !== e) { m.envMap = e; m.needsUpdate = m.needsUpdate || !m.version; } U.uO.value = cut.t * cut.t * (3 - 2 * cut.t); lid.visible = cut.t < 1; U.uV.value.copy(ctl.target); }
  for (const m of REFLECT) m.envMap = env[0];
  const ease = (o, dt, s) => { o.t = Math.max(0, Math.min(1, o.t + Math.sign(o.to - o.t) * dt / s)); if (Math.abs(o.t - o.to) < .01) o.t = o.to; dirty = 3; };
  let last = performance.now(), slow = 0, cnt = 0;
  function frame(t) {
    requestAnimationFrame(frame); const dt = Math.min((t - last) / 1000, .1); last = t;
    if (fly) { fly.t = Math.min(1, fly.t + dt / 1.8); const k = fly.t < .5 ? 4 * fly.t ** 3 : 1 - (-2 * fly.t + 2) ** 3 / 2; cam.position.lerpVectors(fly.a, fly.b, k); // 건물을 뚫고 지나가지 않게 둘레를 돌아간다
      ctl.target.lerpVectors(fly.c, fly.d, k); const r0 = Math.hypot(fly.a.x - fly.c.x, fly.a.y - fly.c.y), r1 = Math.hypot(fly.b.x - fly.d.x, fly.b.y - fly.d.y), a0 = Math.atan2(fly.a.y - fly.c.y, fly.a.x - fly.c.x); let da = Math.atan2(fly.b.y - fly.d.y, fly.b.x - fly.d.x) - a0; da -= Math.round(da / (2 * Math.PI)) * 2 * Math.PI; const r = r0 + (r1 - r0) * k; cam.position.x = ctl.target.x + Math.cos(a0 + da * k) * r; cam.position.y = ctl.target.y + Math.sin(a0 + da * k) * r;
      if (fly.t === 1) fly = null; dirty = 3; }
    if (mood.t !== mood.to) ease(mood, dt, 1.6);
    if (cut.t !== cut.to && !(fly && cut.to && fly.t < .35)) { ease(cut, dt, 1.3); if (!cut.t) casts(true); }
    ctl.update(); was.copy(ctl.target); box.clampPoint(ctl.target, ctl.target); cam.position.add(was.sub(ctl.target).negate()); cam.position.z = Math.max(cam.position.z, 1.8);
    if (dirty <= 0 || document.hidden) return; dirty--;
    // uF: 멀리서 봐도 건물에는 안개가 끼지 않게 카메라 거리만큼 뒤로 민다
    apply(); const near = nearFor(cam.position, ctl.target); U.uF.value = Math.max(170, cam.position.distanceTo(ctl.target) + 60);
    if (Math.abs(near - cam.near) > near * .1) { cam.near = near; cam.updateProjectionMatrix(); } renderer.render(scene, cam);
    // 느린 기기에서는 해상도를 단계적으로 낮춘다
    cnt++; if (dt > .034) slow++; if (cnt === 45) { if (slow > 25 && ratio > .8) { ratio = Math.max(.8, ratio * .82); size(); } cnt = slow = 0; }
  }
  window.viewer = { nearFor, renderer, scene, cam, ctl, go, setMood, lid, U, get ratio() { return ratio; }, get dirty() { return dirty; }, set dirty(n) { dirty = n; }, get cut() { return cut.t; } }; // 점검용
  await renderer.compileAsync(scene, cam); requestAnimationFrame(frame); $('load').classList.add('off');
}
function fail(e) { console.error(e); $('still').src = A + 'still.webp'; $('still').hidden = false; for (const k of ['c', 'views', 'mood', 'hint', 'load']) $(k).hidden = true; $('msg').textContent = '이 기기에서는 3D를 표시할 수 없어 조감도 이미지를 보여드립니다.'; $('msg').hidden = false; }
if (Q.has('nogl') || !window.WebGL2RenderingContext) fail('WebGL2 없음'); else start().catch(fail);
