// cake-mode for three.js: everything in your game is secretly cake.
//
// The outside of every object stays exactly as it is. When something gets hit, it is cut
// along a plane through the hit point, both cut faces are capped, and the caps are drawn
// with a procedural cake cross-section (sponge with pores, cream, jam, a frosting rim).
// The cut-off piece slides away and tips over, crumbs and sprinkles fly out and settle,
// and the game gets a short hit-stop and slow-mo.
//
//   import { CakeMode } from './cake.js';
//   const cake = new CakeMode(renderer, scene, camera);
//   cake.bindKey('KeyK');                                   // toggle on / off
//   // in your hit handler:
//   if (cake.hit(target, { point, direction, blade })) return;   // it was cake
//   // in your loop:
//   const gameDt = cake.update(dt);                          // hit-stop + slow-mo applied
//
// Only depends on three (r150+). No image files: every pattern is made in the shader.

import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Flavours
// ---------------------------------------------------------------------------

/** Colours are sRGB hex. `jam` is the band in the middle of each repeat; `seeds` adds dark dots to it. */
export const FLAVOURS = {
  strawberry: { sponge: '#f7b9c6', crumb: '#e98ea3', cream: '#fff4ec', jam: '#d0142f', seeds: true, frosting: '#ffe3ea', sprinkles: ['#ff4f7b', '#ffffff', '#ffb3c6', '#d0142f'] },
  chocolate: { sponge: '#6b3a22', crumb: '#4a2414', cream: '#c08a60', jam: '#2a120a', seeds: false, frosting: '#3e1e10', sprinkles: ['#ffffff', '#ffd23f', '#ff6b6b', '#4dd0e1', '#9ccc65'] },
  vanilla: { sponge: '#f6db94', crumb: '#e2bd6a', cream: '#fff8e8', jam: '#f4c21c', seeds: false, frosting: '#fffcf4', sprinkles: ['#ff7eb6', '#7bd3f7', '#ffe066', '#a78bfa', '#7ee081'] },
  redVelvet: { sponge: '#cf2a44', crumb: '#9c1830', cream: '#fdf5ea', jam: '#fdf5ea', seeds: false, frosting: '#fffaf2', sprinkles: ['#ffffff', '#ff4f7b', '#b0122c'] },
  matcha: { sponge: '#a3c160', crumb: '#7f9b43', cream: '#f8f2df', jam: '#6b2a2c', seeds: false, frosting: '#eaf2d2', sprinkles: ['#ffffff', '#ffb3c6', '#c5e1a5'] },
};

/** Matched in order against the object's name and its parents' names. Change it in the options. */
export const DEFAULT_FLAVOUR_MAP = [
  [/rock|boulder|stone|cliff|crystal|ore|pebble/i, 'strawberry'],
  [/tree|trunk|leaf|leaves|bush|wood|log|plank|fence|crate|barrel|cactus|plant/i, 'chocolate'],
  [/house|home|wall|roof|build|door|window|chimney|tower|castle|hut|shop|lamp/i, 'vanilla'],
  [/enemy|boss|dragon|monster|mob|goblin|orc|slime|zombie|skeleton|troll|beast|creature/i, 'redVelvet'],
];

const DEFAULTS = {
  flavourMap: DEFAULT_FLAVOUR_MAP,
  flavours: FLAVOURS,
  fallbackFlavours: ['strawberry', 'chocolate', 'vanilla', 'redVelvet', 'matcha'],
  separation: 0.2, // metres the cut-off piece moves away from the cut
  tilt: 0.45, // radians a piece cut off the side tips over (hinged at its bottom edge)
  topple: true, // a piece cut off the top slides down the cut, tips over the edge and lands on the floor
  toppleAngle: 1.15, // radians it turns as it topples
  minSlope: 35, // degrees: cuts are never flatter than this, so the layers always show
  fall: true, // cut pieces drop onto the floor (false: they stay where the move leaves them, e.g. for physics)
  slideTime: 0.55, // seconds the whole move takes
  maxSlicesPerSecond: 4,
  maxTriangles: 20000, // meshes with more triangles are cut as a box-shaped proxy
  reach: Infinity, // metres from the hit point; parts of a big object further away are left alone (use for tails and limbs)
  hitStop: 0.08, // seconds of frozen game time on each slice
  slowMo: true,
  slowMoTime: 0.25, // seconds of slow motion after the hit-stop
  slowMoScale: 0.3,
  crumbs: true,
  maxCrumbs: 300, // crumbs + sprinkles alive at once
  crumbsPerSlice: 28,
  sprinklesPerSlice: 18,
  crumbLife: 8, // seconds before a settled crumb shrinks away
  crumbScale: 1, // size of crumbs and sprinkles relative to the cut
  ground: 0, // y of the floor crumbs settle on
  groundAt: null, // (x, z) => y, if the floor is not flat
  gravity: 9.8,
  sound: 'auto', // 'auto' (only if the camera has a THREE.AudioListener or audioContext is given), true, false, or a function(slice)
  audioContext: null,
  volume: 0.5,
  faceCamera: 0, // 0..1: turn the cut toward the camera (0 = the blade's plane). Rarely needed: the top piece slides off instead
  precompile: true, // compile the cake shader in enable(), so the first slice doesn't hitch
  worldScale: 1, // metres per world unit (if your game is not in metres)
  clock: null, // () => seconds. Makes everything a pure function of that clock (for video renders).
  onSlice: null, // (slice) => {} after each cut, e.g. to add physics bodies
};

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pathKey(o) {
  const parts = [];
  for (let n = o; n; n = n.parent) {
    const same = n.parent ? n.parent.children.filter((c) => c.name === n.name) : [n];
    parts.push(`${n.name}#${same.indexOf(n)}`);
  }
  return parts.join('/');
}

const easeOutBack = (x) => {
  const c1 = 1.3;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
};

function getComp(attr, i, k) {
  if (k === 0) return attr.getX(i);
  if (k === 1) return attr.getY(i);
  if (k === 2) return attr.getZ(i);
  return attr.getW(i);
}

// ---------------------------------------------------------------------------
// The cut-face shader (a MeshStandardMaterial patched with onBeforeCompile)
// ---------------------------------------------------------------------------

const CAP_VERT_HEAD = /* glsl */ `
attribute vec3 cakePos;
attribute vec2 capUV;
varying vec3 vCakePos;
varying vec2 vCapUV;
`;
const CAP_VERT_MAIN = /* glsl */ `
vCakePos = cakePos;
vCapUV = capUV;
`;

const CAP_FRAG_HEAD = /* glsl */ `
varying vec3 vCakePos;
varying vec2 vCapUV;
uniform sampler2D uCakeSegs;
uniform int uCakeSegCount;
uniform float uCakeRim;
uniform float uCakeMinY;
uniform float uCakeUnit;
uniform float uCakeSeed;
uniform vec3 uCakeSponge;
uniform vec3 uCakeCrumb;
uniform vec3 uCakeCream;
uniform vec3 uCakeJam;
uniform vec3 uCakeFrosting;
uniform float uCakeSeeds;
vec3 cakeCol;
float cakeRough;
float cakeH;

vec3 cakeHash3( vec3 p ) {
  p = vec3( dot( p, vec3( 127.1, 311.7, 74.7 ) ), dot( p, vec3( 269.5, 183.3, 246.1 ) ), dot( p, vec3( 113.5, 271.9, 124.6 ) ) );
  return fract( sin( p ) * 43758.5453123 );
}
float cakeNoise( vec3 p ) {
  vec3 i = floor( p ); vec3 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  float n000 = cakeHash3( i ).x, n100 = cakeHash3( i + vec3( 1, 0, 0 ) ).x;
  float n010 = cakeHash3( i + vec3( 0, 1, 0 ) ).x, n110 = cakeHash3( i + vec3( 1, 1, 0 ) ).x;
  float n001 = cakeHash3( i + vec3( 0, 0, 1 ) ).x, n101 = cakeHash3( i + vec3( 1, 0, 1 ) ).x;
  float n011 = cakeHash3( i + vec3( 0, 1, 1 ) ).x, n111 = cakeHash3( i + vec3( 1, 1, 1 ) ).x;
  return mix( mix( mix( n000, n100, f.x ), mix( n010, n110, f.x ), f.y ), mix( mix( n001, n101, f.x ), mix( n011, n111, f.x ), f.y ), f.z );
}
// Worley noise: distance to the nearest random point (the sponge's air bubbles)
float cakeWorley( vec3 p ) {
  vec3 i = floor( p ); vec3 f = fract( p );
  float d = 9.0;
  for ( int z = -1; z <= 1; z++ ) for ( int y = -1; y <= 1; y++ ) for ( int x = -1; x <= 1; x++ ) {
    vec3 g = vec3( float( x ), float( y ), float( z ) );
    vec3 o = cakeHash3( i + g + uCakeSeed );
    vec3 r = g + o - f;
    d = min( d, dot( r, r ) );
  }
  return sqrt( d );
}
float cakeSeg( vec2 p, vec2 a, vec2 b ) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp( dot( pa, ba ) / max( dot( ba, ba ), 1e-12 ), 0.0, 1.0 );
  return length( pa - ba * h );
}
float cakeEdge( vec2 p ) {
  float d = 1e9;
  for ( int i = 0; i < 512; i++ ) {
    if ( i >= uCakeSegCount ) break;
    vec4 s = texelFetch( uCakeSegs, ivec2( i, 0 ), 0 );
    d = min( d, cakeSeg( p, s.xy, s.zw ) );
  }
  return d;
}

void cakeSection() {
  vec3 P = vCakePos;
  float u = uCakeUnit;
  // layers stack up the object's own up axis: sponge, cream, sponge, jam, repeat
  float wob = ( cakeNoise( P / u * 1.7 + uCakeSeed ) - 0.5 ) * 0.16 + ( cakeNoise( P / u * 5.3 ) - 0.5 ) * 0.05;
  float y = ( P.y - uCakeMinY ) / u + wob;
  float c = mod( y, 2.46 );
  float pores = cakeWorley( P / ( u * 0.13 ) );
  float poreHole = 1.0 - smoothstep( 0.18, 0.32, pores );
  float poreSmall = 1.0 - smoothstep( 0.1, 0.2, cakeWorley( P / ( u * 0.05 ) + 7.1 ) );
  float grain = cakeNoise( P / ( u * 0.02 ) );

  // sponge with crumb texture, air bubbles and a slightly darker baked skin at each layer's top and bottom
  float within = c < 1.0 ? c : ( c < 1.18 ? -1.0 : ( c < 2.18 ? c - 1.18 : -1.0 ) );
  vec3 sponge = mix( uCakeCrumb, uCakeSponge, 0.82 + 0.18 * grain );
  float skin = 1.0 - smoothstep( 0.0, 0.07, min( within, 1.0 - within ) );
  sponge = mix( sponge, uCakeCrumb * 0.85, skin * 0.55 );
  sponge *= 1.0 - 0.42 * poreHole - 0.12 * poreSmall;
  vec3 col = sponge;
  float rough = 0.88;
  float h = -poreHole * 0.8 - poreSmall * 0.3 + grain * 0.15;

  if ( c >= 1.0 && c < 1.18 ) {
    // cream band
    col = uCakeCream * ( 0.96 + 0.04 * grain );
    rough = 0.55;
    h = 0.25;
  } else if ( c >= 2.18 ) {
    // jam band (soaks a little into the sponge either side)
    float seedD = cakeWorley( P / ( u * 0.06 ) + 3.3 );
    float seed = uCakeSeeds * ( 1.0 - smoothstep( 0.08, 0.14, seedD ) );
    col = uCakeJam * ( 0.9 + 0.2 * cakeNoise( P / ( u * 0.08 ) ) ) * ( 1.0 - 0.6 * seed );
    rough = 0.22;
    h = 0.35 + seed * 0.3;
  }
  // soak: sponge next to the jam takes a little of its colour
  if ( within >= 0.0 && c > 1.9 ) col = mix( col, uCakeJam, ( 1.0 - smoothstep( 0.0, 0.12, 2.18 - c ) ) * 0.45 );
  if ( within >= 0.0 && c < 0.14 ) col = mix( col, uCakeJam, ( 1.0 - smoothstep( 0.0, 0.12, c ) ) * 0.35 );

  // frosting rim around the edge of the cut
  float e = cakeEdge( vCapUV );
  float rim = uCakeRim * ( 0.8 + 0.5 * cakeNoise( vec3( vCapUV / uCakeRim * 0.9, uCakeSeed ) ) );
  if ( e < rim ) {
    col = uCakeFrosting * ( 0.97 + 0.03 * grain );
    rough = 0.38;
    h = 0.6 + 0.2 * ( 1.0 - e / rim );
    // a thin shadow line where the frosting meets the sponge
    col *= 1.0 - 0.18 * smoothstep( rim * 0.7, rim, e );
  } else {
    // crumb coat: sponge just inside the frosting is a touch darker
    col *= 1.0 - 0.12 * ( 1.0 - smoothstep( rim, rim * 1.6, e ) );
  }
  // bottom of the cake sits on a board of darker crust
  if ( y < 0.06 ) col = mix( col, uCakeCrumb * 0.7, 0.6 );
  cakeCol = col;
  cakeRough = rough;
  cakeH = h;
}
`;

const CAP_FRAG_COLOR = /* glsl */ `
cakeSection();
diffuseColor.rgb = cakeCol;
`;
const CAP_FRAG_ROUGH = /* glsl */ `
roughnessFactor = cakeRough;
`;
const CAP_FRAG_NORMAL = /* glsl */ `
{
  vec3 cSurf = - vViewPosition;
  vec3 cSx = dFdx( cSurf );
  vec3 cSy = dFdy( cSurf );
  vec3 cR1 = cross( cSy, normal );
  vec3 cR2 = cross( normal, cSx );
  float cDet = dot( cSx, cR1 ) * faceDirection;
  float hh = cakeH * uCakeUnit * 0.02;
  vec2 cDh = vec2( dFdx( hh ), dFdy( hh ) );
  vec3 cGrad = sign( cDet ) * ( cDh.x * cR1 + cDh.y * cR2 );
  normal = normalize( abs( cDet ) * normal - cGrad );
}
`;
const CAP_FRAG_EMISSIVE = /* glsl */ `
totalEmissiveRadiance += cakeCol * 0.16;
`;

function makeCapMaterial(flavour, seg2D, rim, minY, unit, seed) {
  const n = Math.max(1, seg2D.length / 4);
  const data = new Float32Array(n * 4);
  data.set(seg2D.length ? seg2D : [0, 0, 0, 0]);
  const tex = new THREE.DataTexture(data, n, 1, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.8, metalness: 0 });
  mat.name = 'cake-cut';
  const c = (hex) => new THREE.Color(hex);
  const uniforms = {
    uCakeSegs: { value: tex },
    uCakeSegCount: { value: seg2D.length / 4 },
    uCakeRim: { value: rim },
    uCakeMinY: { value: minY },
    uCakeUnit: { value: unit },
    uCakeSeed: { value: seed },
    uCakeSponge: { value: c(flavour.sponge) },
    uCakeCrumb: { value: c(flavour.crumb) },
    uCakeCream: { value: c(flavour.cream) },
    uCakeJam: { value: c(flavour.jam) },
    uCakeFrosting: { value: c(flavour.frosting) },
    uCakeSeeds: { value: flavour.seeds ? 1 : 0 },
  };
  mat.userData.cakeUniforms = uniforms;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + CAP_VERT_HEAD)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + CAP_VERT_MAIN);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + CAP_FRAG_HEAD)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + CAP_FRAG_COLOR)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + CAP_FRAG_ROUGH)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + CAP_FRAG_NORMAL)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + CAP_FRAG_EMISSIVE);
  };
  mat.customProgramCacheKey = () => 'cake-cut-v1';
  return mat;
}

// ---------------------------------------------------------------------------
// Slicing a geometry with a plane
// ---------------------------------------------------------------------------

// Classify every triangle against the plane, split the ones that cross it, and collect the cut
// segments. `dist(i)` is the signed distance of vertex i (from posed positions for skinned meshes).
// Returns per-side vertex streams plus the cut segments as interpolation records {a, b, t}.
function splitTriangles(geo, dist) {
  const index = geo.index;
  const pos = geo.attributes.position;
  const triCount = index ? index.count / 3 : pos.count / 3;
  const vid = (k) => (index ? index.getX(k) : k);
  // material per triangle
  const groups = geo.groups.length ? geo.groups : [{ start: 0, count: index ? index.count : pos.count, materialIndex: 0 }];
  const triMat = new Int32Array(triCount).fill(-1);
  for (const g of groups) for (let t = Math.floor(g.start / 3); t < Math.floor((g.start + g.count) / 3) && t < triCount; t++) triMat[t] = g.materialIndex ?? 0;

  // a "vertex record" is [a, b, t]: lerp(a, b, t). Plain vertices are [a, a, 0].
  const sides = [[], []]; // per side: list of { verts: [rec, rec, rec], mat }
  const segs = [];
  const EPS = 1e-7;
  const d = new Float64Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    let v = dist(i);
    if (Math.abs(v) < EPS) v = EPS; // nudge vertices that sit on the plane
    d[i] = v;
  }
  for (let t = 0; t < triCount; t++) {
    const m = triMat[t];
    if (m < 0) continue;
    const ids = [vid(3 * t), vid(3 * t + 1), vid(3 * t + 2)];
    const s = ids.map((i) => (d[i] > 0 ? 1 : 0));
    if (s[0] === s[1] && s[1] === s[2]) {
      sides[s[0]].push({ verts: ids.map((i) => [i, i, 0]), mat: m });
      continue;
    }
    // rotate so the lone vertex comes first, keeping the winding
    let lone = s[0] !== s[1] && s[0] !== s[2] ? 0 : s[1] !== s[0] && s[1] !== s[2] ? 1 : 2;
    const L = ids[lone];
    const X = ids[(lone + 1) % 3];
    const Y = ids[(lone + 2) % 3];
    const pLX = [L, X, d[L] / (d[L] - d[X])];
    const pLY = [L, Y, d[L] / (d[L] - d[Y])];
    const ls = d[L] > 0 ? 1 : 0;
    sides[ls].push({ verts: [[L, L, 0], pLX, pLY], mat: m });
    sides[1 - ls].push({ verts: [pLX, [X, X, 0], [Y, Y, 0]], mat: m });
    sides[1 - ls].push({ verts: [pLX, [Y, Y, 0], pLY], mat: m });
    segs.push([pLX, pLY]);
  }
  return { sides, segs };
}

// Chain cut segments into closed loops. Points are compared after projecting to the plane.
function buildLoops(segs, P2, tol) {
  const key = (p) => `${Math.round(p.x / tol)},${Math.round(p.y / tol)}`;
  const ends = new Map();
  const add = (k, e) => {
    if (!ends.has(k)) ends.set(k, []);
    ends.get(k).push(e);
  };
  segs.forEach((s, i) => {
    if (P2[i][0].distanceToSquared(P2[i][1]) < tol * tol * 0.25) return; // degenerate
    add(key(P2[i][0]), { i, end: 0 });
    add(key(P2[i][1]), { i, end: 1 });
  });
  const used = new Uint8Array(segs.length);
  const loops = [];
  let open = false;
  for (let s0 = 0; s0 < segs.length; s0++) {
    if (used[s0] || P2[s0][0].distanceToSquared(P2[s0][1]) < tol * tol * 0.25) continue;
    used[s0] = 1;
    const loop = [{ rec: segs[s0][0], p: P2[s0][0] }];
    let curP = P2[s0][1];
    let curRec = segs[s0][1];
    const startKey = key(P2[s0][0]);
    let guard = 0;
    while (guard++ < segs.length + 5) {
      const k = key(curP);
      if (k === startKey) break;
      loop.push({ rec: curRec, p: curP });
      const cands = (ends.get(k) || []).filter((e) => !used[e.i]);
      if (!cands.length) {
        open = true;
        break;
      }
      const e = cands[0];
      used[e.i] = 1;
      const other = 1 - e.end;
      curP = P2[e.i][other];
      curRec = segs[e.i][other];
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return { loops, open };
}

function area2(pts) {
  let a = 0;
  for (let i = 0, n = pts.length; i < n; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % n];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function convexHull(points) {
  const pts = points.map((p, i) => ({ p, i })).sort((a, b) => a.p.x - b.p.x || a.p.y - b.p.y);
  const cross = (o, a, b) => (a.p.x - o.p.x) * (b.p.y - o.p.y) - (a.p.y - o.p.y) * (b.p.x - o.p.x);
  const lower = [];
  for (const q of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop();
    lower.push(q);
  }
  const upper = [];
  for (let k = pts.length - 1; k >= 0; k--) {
    const q = pts[k];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop();
    upper.push(q);
  }
  upper.pop();
  lower.pop();
  return lower.concat(upper);
}

// Triangulate the cut. Returns { tris: [[loopVertex x3]...], outline: [[p2a, p2b]...] }.
function triangulateCap(segs, P2, size) {
  const tol = Math.max(size * 2e-5, 1e-7);
  const { loops, open } = buildLoops(segs, P2, tol);
  const tris = [];
  const outline = [];
  if (!open && loops.length) {
    const polys = loops.map((l) => ({ l, pts: l.map((v) => v.p), area: Math.abs(area2(l.map((v) => v.p))) }));
    polys.sort((a, b) => b.area - a.area);
    // nesting depth: even = solid, odd = hole
    for (const p of polys) {
      p.depth = 0;
      p.parent = null;
      for (const q of polys) {
        if (q === p || q.area <= p.area) continue;
        if (pointInPoly(p.pts[0], q.pts)) {
          p.depth++;
          if (!p.parent || q.area < p.parent.area) p.parent = q;
        }
      }
    }
    for (const p of polys) {
      if (p.depth % 2) continue;
      const holes = polys.filter((h) => h.parent === p && h.depth === p.depth + 1);
      const contour = p.pts.map((v) => v.clone());
      const holePts = holes.map((h) => h.pts.map((v) => v.clone()));
      let faces;
      try {
        faces = THREE.ShapeUtils.triangulateShape(contour, holePts);
      } catch (e) {
        faces = [];
      }
      const all = p.l.concat(...holes.map((h) => h.l));
      for (const f of faces) tris.push([all[f[0]], all[f[1]], all[f[2]]]);
    }
    for (const l of loops) for (let i = 0; i < l.length; i++) outline.push([l[i].p, l[(i + 1) % l.length].p]);
  }
  if (open || !tris.length) {
    // open mesh: cap with the convex hull of the cut points
    const verts = [];
    segs.forEach((s, i) => {
      verts.push({ rec: s[0], p: P2[i][0] });
      verts.push({ rec: s[1], p: P2[i][1] });
    });
    if (verts.length < 3) return { tris: [], outline: [] };
    const hull = convexHull(verts.map((v) => v.p)).map((h) => verts[h.i]);
    tris.length = 0;
    outline.length = 0;
    for (let i = 1; i < hull.length - 1; i++) tris.push([hull[0], hull[i], hull[i + 1]]);
    for (let i = 0; i < hull.length; i++) outline.push([hull[i].p, hull[(i + 1) % hull.length].p]);
  }
  return { tris, outline };
}

// Build a BufferGeometry for one side from its triangle list + cap triangles.
function buildSideGeometry(src, side, capTris, capNormal, capMatIndex, extra) {
  // extra: { posOverride(rec)->Vector3 | null, cakePos(rec)->Vector3, capUV(rec)->Vector2 }
  const names = Object.keys(src.attributes).filter((n) => n !== 'cakePos' && n !== 'capUV');
  const out = {};
  for (const n of names) out[n] = [];
  const cake = [];
  const cuv = [];
  const hasCake = !!src.attributes.cakePos;
  const srcCake = src.attributes.cakePos;
  const srcCuv = src.attributes.capUV;
  const v3 = new THREE.Vector3();
  const pushRec = (rec, overrides) => {
    const [a, b, t] = rec;
    for (const n of names) {
      const attr = src.attributes[n];
      const size = attr.itemSize;
      if (overrides && overrides[n]) {
        out[n].push(...overrides[n]);
        continue;
      }
      if (n === 'position' && extra.posOverride) {
        const p = extra.posOverride(rec, v3);
        if (p) {
          out[n].push(p.x, p.y, p.z);
          continue;
        }
      }
      const nearest = n === 'skinIndex' || n.startsWith('_id');
      for (let k = 0; k < size; k++) {
        const va = getComp(attr, a, k);
        const vb = getComp(attr, b, k);
        out[n].push(nearest ? (t < 0.5 ? va : vb) : va + (vb - va) * t);
      }
    }
    if (overrides && overrides.cakePos) {
      cake.push(...overrides.cakePos);
      cuv.push(...overrides.capUV);
    } else if (hasCake) {
      for (let k = 0; k < 3; k++) cake.push(getComp(srcCake, a, k) + (getComp(srcCake, b, k) - getComp(srcCake, a, k)) * t);
      for (let k = 0; k < 2; k++) cuv.push(getComp(srcCuv, a, k) + (getComp(srcCuv, b, k) - getComp(srcCuv, a, k)) * t);
    } else {
      cake.push(0, 0, 0);
      cuv.push(0, 0);
    }
  };
  // sort triangles by material so each material is one group
  const byMat = new Map();
  for (const tri of side) {
    if (!byMat.has(tri.mat)) byMat.set(tri.mat, []);
    byMat.get(tri.mat).push(tri);
  }
  const groups = [];
  let vcount = 0;
  for (const [mat, list] of [...byMat.entries()].sort((a, b) => a[0] - b[0])) {
    const start = vcount;
    for (const tri of list) for (const rec of tri.verts) {
      pushRec(rec);
      vcount++;
    }
    groups.push({ start, count: vcount - start, materialIndex: mat });
  }
  if (capTris.length) {
    const start = vcount;
    const nrm = [capNormal.x, capNormal.y, capNormal.z];
    for (const tri of capTris) {
      for (const v of tri) {
        const cp = extra.cakePos(v.rec);
        const ov = { cakePos: [cp.x, cp.y, cp.z], capUV: [v.p.x, v.p.y] };
        if (out.normal) ov.normal = nrm;
        if (out.uv) ov.uv = [v.p.x * extra.uvScale, v.p.y * extra.uvScale];
        if (out.tangent) ov.tangent = [1, 0, 0, 1];
        pushRec(v.rec, ov);
        vcount++;
      }
    }
    groups.push({ start, count: vcount - start, materialIndex: capMatIndex });
  }
  if (!vcount) return null;
  const g = new THREE.BufferGeometry();
  for (const n of names) {
    const a = src.attributes[n];
    const Arr = n === 'skinIndex' ? Uint16Array : Float32Array;
    g.setAttribute(n, new THREE.BufferAttribute(new Arr(out[n]), a.itemSize, n === 'skinIndex' ? false : a.normalized && Arr !== Float32Array));
  }
  g.setAttribute('cakePos', new THREE.Float32BufferAttribute(cake, 3));
  g.setAttribute('capUV', new THREE.Float32BufferAttribute(cuv, 2));
  for (const gr of groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

// Fix cap winding: make each cap triangle face along `normal` (in the space of `posOf`).
function orientCap(tris, normal, posOf) {
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  return tris.map((t) => {
    posOf(t[0].rec, a);
    posOf(t[1].rec, b);
    posOf(t[2].rec, c);
    const n = b.sub(a).cross(c.sub(a));
    return n.dot(normal) < 0 ? [t[0], t[2], t[1]] : t;
  });
}

// ---------------------------------------------------------------------------
// Crumbs and sprinkles: instanced, analytic bouncing (a pure function of time)
// ---------------------------------------------------------------------------

class Crumbs {
  constructor(scene, opts) {
    this.opts = opts;
    this.cap = opts.maxCrumbs;
    // lumpy, irregular crumbs: an icosphere with seeded bumps (shared corners move together)
    const crumbGeo = new THREE.IcosahedronGeometry(0.5, 1);
    {
      const pos = crumbGeo.attributes.position;
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        const h = Math.sin(Math.round(v.x * 50) * 12.9898 + Math.round(v.y * 50) * 78.233 + Math.round(v.z * 50) * 37.719) * 43758.5453;
        v.multiplyScalar(0.72 + 0.45 * (h - Math.floor(h)));
        pos.setXYZ(i, v.x, v.y, v.z);
      }
      crumbGeo.computeVertexNormals();
    }
    crumbGeo.scale(1, 0.78, 0.9);
    const sprinkleGeo = new THREE.CapsuleGeometry(0.16, 0.9, 3, 6);
    const crumbMat = new THREE.MeshStandardMaterial({ roughness: 0.92 });
    const sprMat = new THREE.MeshStandardMaterial({ roughness: 0.35 });
    crumbMat.name = sprMat.name = 'cake-crumb';
    this.meshes = [new THREE.InstancedMesh(crumbGeo, crumbMat, this.cap), new THREE.InstancedMesh(sprinkleGeo, sprMat, this.cap)];
    for (const m of this.meshes) {
      m.name = 'cake-crumbs';
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = true;
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.cap * 3), 3);
      m.userData.cakeInternal = true;
      scene.add(m);
    }
    this.items = []; // ring buffer of particle records
    this.head = 0;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this._p = new THREE.Vector3();
  }

  groundAt(x, z) {
    return this.opts.groundAt ? this.opts.groundAt(x, z) : this.opts.ground;
  }

  // Precompute the bounce schedule so position(t) is a closed form.
  spawn(kind, p0, v0, color, size, t0, rand) {
    const g = this.opts.gravity / this.opts.worldScale;
    const segs = [];
    let p = p0.clone();
    let v = v0.clone();
    let t = 0;
    for (let b = 0; b < 4; b++) {
      const gy = this.groundAt(p.x + v.x * 0.3, p.z + v.z * 0.3) + size * 0.3;
      // solve p.y + v.y s - g s^2 / 2 = gy
      const A = -0.5 * g;
      const B = v.y;
      const C = p.y - gy;
      const disc = B * B - 4 * A * C;
      const s = disc < 0 ? 0 : (-B - Math.sqrt(disc)) / (2 * A);
      segs.push({ t, p: p.clone(), v: v.clone(), dur: Math.max(0, s) });
      t += Math.max(0, s);
      p = new THREE.Vector3(p.x + v.x * s, gy, p.z + v.z * s);
      const impact = v.y - g * s;
      v = new THREE.Vector3(v.x * 0.45, -impact * 0.32, v.z * 0.45);
      if (Math.abs(v.y) < 0.6) break;
    }
    segs.push({ t, p: p.clone(), v: new THREE.Vector3(), dur: Infinity });
    const item = {
      kind,
      t0,
      segs,
      color: new THREE.Color(color),
      size,
      spin: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(18),
      rest: new THREE.Euler(kind === 1 ? Math.PI / 2 : rand() * 0.6, rand() * Math.PI * 2, kind === 1 ? 0 : rand() * 0.6),
      landT: t,
    };
    if (this.items.length < this.cap * 2) this.items.push(item);
    else {
      this.items[this.head] = item;
      this.head = (this.head + 1) % this.items.length;
    }
  }

  clear() {
    this.items.length = 0;
    this.head = 0;
    for (const m of this.meshes) m.count = 0;
  }

  update(now) {
    const g = this.opts.gravity / this.opts.worldScale;
    const life = this.opts.crumbLife;
    const counts = [0, 0];
    // keep at most `cap` alive in total: the newest win
    const alive = this.items.filter((it) => now - it.t0 >= 0 && now - it.t0 < it.landT + life + 0.5);
    alive.sort((a, b) => b.t0 - a.t0);
    alive.length = Math.min(alive.length, this.cap);
    for (const it of alive) {
      const age = now - it.t0;
      let seg = it.segs[0];
      for (const s of it.segs) if (age >= s.t) seg = s;
      const dt = Math.min(age - seg.t, seg.dur === Infinity ? 0 : seg.dur);
      this._p.set(seg.p.x + seg.v.x * dt, seg.p.y + seg.v.y * dt - 0.5 * g * dt * dt, seg.p.z + seg.v.z * dt);
      const flying = Math.min(age, it.landT);
      if (age < it.landT) this._e.set(it.rest.x + it.spin.x * flying, it.rest.y + it.spin.y * flying, it.rest.z + it.spin.z * flying);
      else this._e.copy(it.rest);
      this._q.setFromEuler(this._e);
      const shrink = 1 - Math.min(1, Math.max(0, (age - it.landT - life) / 0.5));
      const grow = Math.min(1, age / 0.05);
      this._s.setScalar(it.size * shrink * grow);
      this._m.compose(this._p, this._q, this._s);
      const mesh = this.meshes[it.kind];
      const i = counts[it.kind]++;
      mesh.setMatrixAt(i, this._m);
      mesh.instanceColor.setXYZ(i, it.color.r, it.color.g, it.color.b);
    }
    this.meshes.forEach((m, k) => {
      m.count = counts[k];
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor.needsUpdate = true;
    });
  }

  dispose() {
    for (const m of this.meshes) {
      m.removeFromParent();
      m.geometry.dispose();
      m.material.dispose();
    }
  }
}

// ---------------------------------------------------------------------------
// Sound: a soft knife swish and a squish, made with WebAudio (no files)
// ---------------------------------------------------------------------------

function playSliceSound(ctx, dest, volume = 0.5, seed = 1) {
  const now = ctx.currentTime;
  const len = Math.floor(ctx.sampleRate * 0.5);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const ch = buf.getChannelData(0);
  const r = mulberry32(seed);
  for (let i = 0; i < len; i++) ch[i] = r() * 2 - 1;
  // knife: band-passed noise sweeping down
  const knife = ctx.createBufferSource();
  knife.buffer = buf;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.Q.value = 2.2;
  bp.frequency.setValueAtTime(7000, now);
  bp.frequency.exponentialRampToValueAtTime(2200, now + 0.12);
  const kg = ctx.createGain();
  kg.gain.setValueAtTime(0.0001, now);
  kg.gain.exponentialRampToValueAtTime(volume * 0.5, now + 0.012);
  kg.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
  knife.connect(bp).connect(kg).connect(dest);
  knife.start(now);
  knife.stop(now + 0.16);
  // squish: low-passed noise + a sagging low tone
  const sq = ctx.createBufferSource();
  sq.buffer = buf;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(1400, now + 0.04);
  lp.frequency.exponentialRampToValueAtTime(220, now + 0.3);
  const sg = ctx.createGain();
  sg.gain.setValueAtTime(0.0001, now + 0.04);
  sg.gain.exponentialRampToValueAtTime(volume * 0.9, now + 0.07);
  sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);
  sq.connect(lp).connect(sg).connect(dest);
  sq.start(now + 0.04);
  sq.stop(now + 0.36);
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(190, now + 0.04);
  osc.frequency.exponentialRampToValueAtTime(70, now + 0.28);
  const og = ctx.createGain();
  og.gain.setValueAtTime(0.0001, now + 0.04);
  og.gain.exponentialRampToValueAtTime(volume * 0.35, now + 0.06);
  og.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
  osc.connect(og).connect(dest);
  osc.start(now + 0.04);
  osc.stop(now + 0.3);
}

// ---------------------------------------------------------------------------
// CakeMode
// ---------------------------------------------------------------------------

export class CakeMode {
  constructor(renderer, scene, camera, options = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.opts = { ...DEFAULTS, ...options };
    this.opts.flavours = { ...FLAVOURS, ...(options.flavours || {}) };
    this.enabled = false;
    this.time = 0; // cake clock (slowed by hit-stop and slow-mo)
    this.realTime = 0;
    this.lastSlice = -1e9;
    this.freezeUntil = -1;
    this.slowUntil = -1;
    this.pieces = []; // animated cut-off pieces
    this.changed = new Map(); // mesh -> { geometry, material } before the first cut (for restore)
    this.hidden = new Set(); // objects we hid
    this.added = new Set(); // objects we added
    this.slices = [];
    this.crumbs = null;
    this._key = null;
    this._sliceCount = 0;
  }

  get now() {
    return this.opts.clock ? this.opts.clock() : this.time;
  }

  enable() {
    if (this.enabled) return this;
    this.enabled = true;
    if (this.opts.crumbs && !this.crumbs) this.crumbs = new Crumbs(this.scene, this.opts);
    if (this.opts.precompile && this.renderer?.compile && !this._compiled) {
      // build the cut-face program now (with the scene's lights) so the first slice doesn't stall
      const mat = makeCapMaterial(FLAVOURS.vanilla, [0, 0, 1, 0], 0.05, 0, 0.2, 1);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 2));
      g.setAttribute('cakePos', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
      g.setAttribute('capUV', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 2));
      const dummy = new THREE.Mesh(g, mat);
      dummy.frustumCulled = false;
      this.scene.add(dummy);
      // compiling isn't enough on some drivers (the program links on first draw), so draw one frame
      // with the dummy cut face and one invisible crumb of each kind
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      for (const m of this.crumbs?.meshes || []) {
        m.setMatrixAt(0, zero);
        m.count = 1;
        m.instanceMatrix.needsUpdate = true;
      }
      try {
        this.renderer.compile(this.scene, this.camera);
        this.renderer.render(this.scene, this.camera);
      } catch (e) {
        /* not fatal */
      }
      for (const m of this.crumbs?.meshes || []) m.count = 0;
      dummy.removeFromParent();
      g.dispose();
      this._compiled = true;
    }
    return this;
  }

  /** Turn it off: every sliced object goes back to how it was. */
  disable() {
    if (!this.enabled) return this;
    this.enabled = false;
    this.restore();
    return this;
  }

  toggle(on = !this.enabled) {
    return on ? this.enable() : this.disable();
  }

  bindKey(code = 'KeyK') {
    if (this._key) removeEventListener('keydown', this._key);
    this._key = (e) => {
      if (e.code === code && !e.repeat) this.toggle();
    };
    addEventListener('keydown', this._key);
    return this;
  }

  /** Put everything back: undo cuts, remove pieces and crumbs. */
  restore() {
    const disposeMesh = (m) => {
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      for (const mat of mats) if (mat?.name === 'cake-cut') this._disposeCap(mat);
    };
    for (const [mesh, s] of this.changed) {
      if (mesh.geometry !== s.geometry) mesh.geometry.dispose();
      disposeMesh(mesh);
      mesh.geometry = s.geometry;
      mesh.material = s.material;
    }
    for (const o of this.added)
      o.traverse((c) => {
        if (c.isMesh && c.geometry && !c.userData.cakeShared) c.geometry.dispose();
        disposeMesh(c);
      });
    this.changed.clear();
    for (const o of this.hidden) o.visible = true;
    this.hidden.clear();
    for (const o of this.added) o.removeFromParent();
    this.added.clear();
    this.pieces.length = 0;
    this.slices.length = 0;
    this.crumbs?.clear();
    this.freezeUntil = this.slowUntil = -1;
  }

  /** Flavour name for an object: userData.cakeFlavour, then the flavour map, then a seeded pick. */
  flavourOf(object) {
    for (let n = object; n; n = n.parent) if (n.userData?.cakeFlavour) return n.userData.cakeFlavour;
    for (const [re, name] of this.opts.flavourMap) for (let n = object; n; n = n.parent) if (n.name && re.test(n.name)) return name;
    const list = this.opts.fallbackFlavours;
    return list[hashString(pathKey(object)) % list.length];
  }

  /** True if a hit on this object would be cut now (enabled, under the rate limit, has meshes). */
  canSlice(object) {
    if (!this.enabled || !object) return false;
    if (this.realTime - this.lastSlice < 1 / this.opts.maxSlicesPerSecond) return false;
    let ok = false;
    object.traverse((o) => {
      if (o.isMesh && !o.isInstancedMesh && o.visible && o.geometry?.attributes?.position) ok = true;
    });
    return ok;
  }

  /**
   * Cut an object where it was hit.
   *   point      world-space hit point
   *   direction  world-space direction the weapon was travelling
   *   blade      optional world-space direction along the blade; the cut plane contains the
   *              blade and its travel, like a real knife. Without it the plane contains the
   *              travel direction and the camera's view direction.
   *   normal     optional: give the cut plane's normal directly instead.
   * Returns the slice ({ object, piece, normal, point, flavour }) or null if nothing was cut.
   */
  hit(object, { point, direction, blade, normal } = {}) {
    if (!this.canSlice(object)) return null;
    const n = new THREE.Vector3();
    const dir = direction ? direction.clone().normalize() : new THREE.Vector3(1, 0, 0);
    if (normal) n.copy(normal).normalize();
    else {
      const along = blade ? blade.clone().normalize() : this.camera.getWorldDirection(new THREE.Vector3());
      n.crossVectors(dir, along);
      if (n.lengthSq() < 1e-6) n.copy(dir);
      n.normalize();
    }
    if (!point) point = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
    this._blade = blade ? blade.clone().normalize() : null;
    if (this.opts.faceCamera > 0) {
      const toCam = this.camera.getWorldPosition(new THREE.Vector3()).sub(point).normalize();
      if (n.dot(toCam) < 0) n.negate();
      n.lerp(toCam, this.opts.faceCamera).normalize();
    }
    return this.slice(object, point, n, dir);
  }

  /** Low-level: cut `object` with the plane through `point` (world) with `normal` (world). */
  slice(object, point, normal, travel = null) {
    if (!this.enabled) return null;
    const bladeUsed = this._blade;
    this._blade = null; // only for the cut that hit() started
    const o = this.opts;
    object.updateWorldMatrix(true, true);
    const n = normal.clone().normalize();
    if (n.y < 0) n.negate(); // +n is the upper side
    // never flatter than minSlope: a flat cut through flat layers shows only one layer, and the
    // top piece would cover it. Tip the plane so its face looks toward the camera.
    const maxNy = Math.cos((o.minSlope * Math.PI) / 180);
    if (n.y > maxNy) {
      // tip it so the top piece slides off sideways (as seen from the camera), the way the blade
      // was going: the cut face mostly looks up, so the camera still sees it once the top is gone
      const view = this.camera.getWorldDirection(new THREE.Vector3()).setY(0);
      const right = new THREE.Vector3(-view.z, 0, view.x);
      if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
      right.normalize();
      // sideways on screen, away from whoever swung (the blade points from them to the target);
      // without a blade, the way the weapon was travelling
      const kb = bladeUsed ? bladeUsed.dot(right) : 0;
      const kt = travel ? travel.dot(right) : n.x;
      const k = Math.abs(kb) > 0.3 ? kb : kt;
      const h = right.clone().multiplyScalar(k >= 0 ? 1 : -1);
      n.copy(h).multiplyScalar(Math.sqrt(1 - maxNy * maxNy)).setY(maxNy).normalize();
    }
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, point);
    const flavourName = this.flavourOf(object);
    const flavour = o.flavours[flavourName] || FLAVOURS.vanilla;
    const seed = (hashString(pathKey(object)) + this._sliceCount * 7919) % 100000;
    const rand = mulberry32(seed + 1);

    // the cake's layer frame: the object's own space and its original bounding box
    if (!object.userData.cakeBox) {
      const inv = new THREE.Matrix4().copy(object.matrixWorld).invert();
      const box = new THREE.Box3();
      object.traverse((m) => {
        if (!m.isMesh || !m.geometry?.attributes?.position) return;
        m.geometry.computeBoundingBox();
        const b = m.geometry.boundingBox.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
        box.union(b);
      });
      object.userData.cakeBox = { min: box.min.toArray(), max: box.max.toArray() };
    }
    const cbox = object.userData.cakeBox;
    const height = Math.max(1e-4, cbox.max[1] - cbox.min[1]);
    // layer size in metres (world), converted back into the object's own units
    object.updateWorldMatrix(true, false);
    const e = object.matrixWorld.elements;
    const sy = Math.hypot(e[4], e[5], e[6]) || 1;
    const unit = Math.min((height * sy) / 9, 0.26 / o.worldScale) / sy;
    const rootInv = new THREE.Matrix4().copy(object.matrixWorld).invert();

    // decide which side is cut off (it slides away); the other stays inside the game's object
    const meshes = [];
    object.traverse((m) => {
      if (m.isMesh && !m.isInstancedMesh && m.visible && m.geometry?.attributes?.position && !m.userData.cakeInternal) meshes.push(m);
    });
    const worldBox = new THREE.Box3().setFromObject(object);
    const center = worldBox.getCenter(new THREE.Vector3());
    const reach = o.reach / o.worldScale;
    let mass = [0, 0];
    const work = [];
    for (const m of meshes) {
      const sphere = (m.geometry.boundingSphere || (m.geometry.computeBoundingSphere(), m.geometry.boundingSphere)).clone().applyMatrix4(m.matrixWorld);
      const d = plane.distanceToPoint(sphere.center);
      // with a reach limit, only parts near the hit and not much bigger than the reach are cut
      const within = sphere.center.distanceTo(point) - sphere.radius <= reach && (reach === Infinity || sphere.radius <= reach * 1.2);
      const vol = sphere.radius ** 3;
      if (Math.abs(d) >= sphere.radius || !within) {
        const side = d > 0 ? 1 : 0;
        work.push({ m, whole: within ? side : -1 });
        if (within) mass[side] += vol;
      } else {
        work.push({ m, whole: null });
        mass[0] += vol * 0.5;
        mass[1] += vol * 0.5;
      }
    }
    // off-cut side: the smaller one; near-even cuts send the upper piece flying (unless the cut is vertical)
    let off;
    const ratio = mass[1] / Math.max(1e-9, mass[0]);
    if (ratio < 0.6) off = 1;
    else if (ratio > 1.67) off = 0;
    else if (Math.abs(n.y) > 0.25) off = 1;
    else {
      const t = travel ? travel.dot(n) : 0;
      off = t >= 0 ? 1 : 0;
      if (Math.abs(t) < 1e-3) off = plane.distanceToPoint(center) > 0 ? 0 : 1;
    }
    if (reach !== Infinity) off = plane.distanceToPoint(center) > 0 ? 0 : 1;

    // the cut-off piece: a new group in the same parent, in the object's frame
    const piece = new THREE.Group();
    piece.name = (object.name || 'object') + '-cake-piece';
    piece.userData = { ...object.userData, cakeFlavour: flavourName, cakeBox: cbox, cakePiece: true };
    object.matrix.decompose(piece.position, piece.quaternion, piece.scale);
    (object.parent || this.scene).add(piece);
    this.added.add(piece);

    let rimSize = 0;
    const capPts = [];
    let capCenter = new THREE.Vector3();
    let capCount = 0;
    let made = 0;
    const capMats = [];
    for (const w of work) {
      const m = w.m;
      const toRoot = new THREE.Matrix4().multiplyMatrices(rootInv, m.matrixWorld);
      if (w.whole !== null) {
        if (w.whole === off) {
          // whole part goes with the off-cut
          const c = new THREE.Mesh(m.geometry, m.material);
          c.userData.cakeShared = true;
          c.name = m.name;
          c.castShadow = m.castShadow;
          c.receiveShadow = m.receiveShadow;
          toRoot.decompose(c.position, c.quaternion, c.scale);
          piece.add(c);
          this._hide(m);
          made++;
        }
        continue;
      }
      const res = this._cutMesh(m, plane, toRoot, flavour, seed + made, unit, cbox);
      if (!res) continue;
      made++;
      capMats.push(res.capMat);
      rimSize = Math.max(rimSize, res.size);
      capPts.push(...res.capPtsWorld);
      capCenter.add(res.capCenterWorld);
      capCount++;
      // the kept side stays in the game's mesh (so it keeps animating); the other side becomes part of the piece
      const keep = res.geos[1 - off];
      const away = res.posedGeos ? res.posedGeos[off] : res.geos[off];
      if (!this.changed.has(m)) this.changed.set(m, { geometry: m.geometry, material: m.material });
      const mats = Array.isArray(m.material) ? m.material.slice() : [m.material];
      while (mats.length < res.capIndex) mats.push(mats[mats.length - 1]);
      mats[res.capIndex] = res.capMat;
      if (keep) {
        if (m.geometry !== this.changed.get(m).geometry) m.geometry.dispose(); // an earlier cut's geometry
        m.geometry = keep;
        m.material = mats;
      } else this._hide(m);
      if (away) {
        const c = new THREE.Mesh(away, mats);
        c.name = m.name;
        c.castShadow = m.castShadow;
        c.receiveShadow = m.receiveShadow;
        toRoot.decompose(c.position, c.quaternion, c.scale);
        piece.add(c);
      }
    }
    if (!made || !piece.children.length) {
      piece.removeFromParent();
      this.added.delete(piece);
      if (!made) return null;
    }
    if (capCount) capCenter.divideScalar(capCount);
    else capCenter.copy(point);

    // move the off-cut. A piece cut off the side (a steep cut) slides about `separation` away and
    // tips over on its bottom edge. A piece cut off the top slides down the cut, tips over the
    // edge and lands on the floor, so the whole cake face is left showing. Nothing floats.
    const outN = off === 1 ? n.clone() : n.clone().negate();
    const vertical = Math.abs(n.y) < 0.35 || outN.y < 0;
    const up = new THREE.Vector3(0, 1, 0);
    let d; // the way the piece goes
    if (vertical) d = outN.clone().setY(0);
    else d = new THREE.Vector3(0, -1, 0).projectOnPlane(n); // downhill along the cut
    if (d.lengthSq() < 1e-6) d = (travel ? travel.clone() : new THREE.Vector3(1, 0, 0)).setY(0);
    if (d.lengthSq() < 1e-6) d.set(1, 0, 0);
    d.normalize();
    let far = 0;
    for (const p of capPts) far = Math.max(far, p.clone().sub(capCenter).dot(d));
    const ws = o.worldScale;
    let slideVec, hinge, angle;
    if (vertical) {
      // it falls outward, pivoting on its outer bottom edge, so its cut face turns up
      slideVec = outN.clone().multiplyScalar(o.separation / ws);
      piece.updateMatrixWorld(true);
      const pb = new THREE.Box3().setFromObject(piece);
      const pc = pb.getCenter(new THREE.Vector3());
      let ext = 0;
      for (const x of [pb.min.x, pb.max.x]) for (const z of [pb.min.z, pb.max.z]) ext = Math.max(ext, (x - pc.x) * d.x + (z - pc.z) * d.z);
      hinge = pc.clone().addScaledVector(d, ext * 0.8);
      hinge.y = pb.min.y;
      angle = o.tilt * (0.85 + rand() * 0.3);
    } else {
      // slide along the slope until about half the cut is uncovered, then topple over the edge
      const along = o.topple ? Math.max(o.separation / ws, far * 0.85) : o.separation / ws;
      slideVec = d.clone().multiplyScalar(along).addScaledVector(outN, 0.02 / ws);
      hinge = capCenter.clone().addScaledVector(d, far);
      angle = o.topple ? o.toppleAngle * (0.85 + rand() * 0.3) : o.tilt;
    }
    const axis = new THREE.Vector3().crossVectors(up, d).normalize();
    const rec = {
      piece,
      t0: this.now,
      basePos: piece.position.clone(),
      baseQuat: piece.quaternion.clone(),
      slide: slideVec,
      hinge,
      hingeMoves: vertical,
      axis,
      angle,
      drop: 0,
    };
    // where it lands: pose it at the end, measure, and drop (or lift) it onto the floor
    this._posePiece(rec, 1, 1, 0);
    piece.updateMatrixWorld(true);
    const endBox = new THREE.Box3().setFromObject(piece);
    if (o.fall && !endBox.isEmpty()) {
      const c = endBox.getCenter(new THREE.Vector3());
      const g = o.groundAt ? o.groundAt(c.x, c.z) : o.ground;
      rec.drop = g - endBox.min.y;
    }
    const slice = {
      object,
      piece,
      normal: n,
      point: point.clone(),
      flavour: flavourName,
      capMaterials: capMats,
      time: this.now,
      settleTime: o.slideTime,
      // world-space motion of the piece, for physics engines: start it with this velocity
      velocity: slideVec.clone().multiplyScalar(2 / o.slideTime),
    };
    this._sliceCount++;
    this.lastSlice = this.realTime;
    this.slices.push(slice);
    this.pieces.push(rec);
    this._posePieces();

    // crumbs spill out of the cut and pop up a little; sprinkles fly off the frosting
    if (this.crumbs) {
      const size = Math.max(0.03, Math.min(0.12, rimSize * 0.06)) * o.crumbScale;
      const ws = 1 / o.worldScale;
      for (let i = 0; i < o.crumbsPerSlice; i++) {
        const src = capPts.length ? capPts[Math.floor(rand() * capPts.length)].clone().lerp(capCenter, rand() * 0.8) : capCenter.clone();
        const pop = rand() < 0.35;
        const v = outN.clone().multiplyScalar(0.4 + rand() * 1.4);
        v.add(new THREE.Vector3((rand() - 0.5) * 1.6, pop ? 1.6 + rand() * 1.6 : rand() * 0.8, (rand() - 0.5) * 1.6)).multiplyScalar(ws);
        const col = new THREE.Color(rand() < 0.7 ? flavour.sponge : rand() < 0.6 ? flavour.crumb : flavour.frosting);
        this.crumbs.spawn(0, src, v, col, size * (0.5 + rand() * 0.9), this.now, rand);
      }
      for (let i = 0; i < o.sprinklesPerSlice; i++) {
        const src = capPts.length ? capPts[Math.floor(rand() * capPts.length)].clone() : capCenter.clone();
        const v = new THREE.Vector3((rand() - 0.5) * 2.2, 1.2 + rand() * 1.8, (rand() - 0.5) * 2.2).addScaledVector(outN, 0.8).multiplyScalar(ws);
        const pal = flavour.sprinkles;
        this.crumbs.spawn(1, src, v, pal[Math.floor(rand() * pal.length)], size * 0.6, this.now, rand);
      }
    }
    // hit-stop, then slow-mo
    if (!o.clock) {
      this.freezeUntil = this.realTime + o.hitStop;
      this.slowUntil = o.slowMo ? this.freezeUntil + o.slowMoTime : -1;
    }
    this._sound(slice);
    o.onSlice?.(slice);
    return slice;
  }

  /** Burst of crumbs (use it where the game would spawn rubble or debris). */
  burst(position, { flavour = 'vanilla', count = 30, sprinkles = 0.4, speed = 1, size = 0.14 } = {}) {
    if (!this.enabled || !this.crumbs) return;
    const f = this.opts.flavours[flavour] || FLAVOURS.vanilla;
    const rand = mulberry32((Math.floor(position.x * 1000) ^ Math.floor(position.z * 1000) ^ Math.floor(this.now * 1000)) >>> 0);
    for (let i = 0; i < count; i++) {
      const isSpr = rand() < sprinkles;
      const dir = new THREE.Vector3(rand() - 0.5, 0.4 + rand(), rand() - 0.5).normalize();
      const v = dir.multiplyScalar((3 + rand() * 5) * speed / this.opts.worldScale);
      const col = isSpr ? f.sprinkles[Math.floor(rand() * f.sprinkles.length)] : rand() < 0.7 ? f.sponge : f.frosting;
      this.crumbs.spawn(isSpr ? 1 : 0, position.clone(), v, col, (isSpr ? 0.55 : 1) * size * (0.6 + rand() * 0.8) * this.opts.crumbScale, this.now, rand);
    }
  }

  /** Advance the cake. Returns the game's delta time with hit-stop and slow-mo applied. */
  update(dt) {
    this.realTime += dt;
    let scale = 1;
    if (this.realTime < this.freezeUntil) scale = 0;
    else if (this.realTime < this.slowUntil) scale = this.opts.slowMoScale;
    this.time += dt * scale;
    this._posePieces();
    this.crumbs?.update(this.now);
    return dt * scale;
  }

  /** Game-time scale right now: 0 during hit-stop, slowMoScale during slow-mo, else 1. */
  get timeScale() {
    if (this.realTime < this.freezeUntil) return 0;
    if (this.realTime < this.slowUntil) return this.opts.slowMoScale;
    return 1;
  }

  dispose() {
    this.restore();
    this.crumbs?.dispose();
    this.crumbs = null;
    if (this._key) removeEventListener('keydown', this._key);
  }

  // ---- internals ----------------------------------------------------------

  _disposeCap(mat) {
    if (mat.userData.disposed) return;
    mat.userData.disposed = true;
    mat.userData.cakeUniforms?.uCakeSegs.value.dispose();
    mat.dispose();
  }

  _hide(o) {
    if (o.visible) {
      o.visible = false;
      this.hidden.add(o);
    }
  }

  _posePieces() {
    const now = this.now;
    const T = this.opts.slideTime;
    for (const p of this.pieces) {
      if (!p.piece.parent) continue;
      const t = Math.max(0, now - p.t0);
      const k1 = Math.min(1, t / (T * 0.45));
      const k2 = Math.max(0, Math.min(1, (t - T * 0.25) / (T * 0.75)));
      this._posePiece(p, k1 <= 0 ? 0 : 1 - Math.pow(1 - k1, 3), k2 * k2, k2 * k2);
    }
  }

  // slide (0..1), turn (0..1), drop (0..1): world-space moves converted into the parent's space
  _posePiece(p, slide, turn, drop) {
    const parent = p.piece.parent;
    parent.updateWorldMatrix(true, false);
    const parentInv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
    const base = new THREE.Matrix4().compose(p.basePos, p.baseQuat, p.piece.scale);
    const m = new THREE.Matrix4().multiplyMatrices(parent.matrixWorld, base);
    const sv = p.slide.clone().multiplyScalar(slide);
    m.premultiply(new THREE.Matrix4().makeTranslation(sv.x, sv.y, sv.z));
    const h = p.hingeMoves ? p.hinge.clone().add(sv) : p.hinge;
    const rot = new THREE.Matrix4().makeRotationAxis(p.axis, p.angle * turn);
    m.premultiply(new THREE.Matrix4().makeTranslation(-h.x, -h.y, -h.z))
      .premultiply(rot)
      .premultiply(new THREE.Matrix4().makeTranslation(h.x, h.y, h.z));
    m.premultiply(new THREE.Matrix4().makeTranslation(0, p.drop * drop, 0));
    const local = parentInv.multiply(m);
    local.decompose(p.piece.position, p.piece.quaternion, new THREE.Vector3());
  }

  // Cut one mesh. Returns { geos: [neg, pos], posedGeos (skinned only), capMat, capIndex, size, capCenterWorld }.
  _cutMesh(mesh, worldPlane, toRoot, flavour, seed, unit, cbox) {
    let geo = mesh.geometry;
    const triCount = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
    let proxy = false;
    if (triCount > this.opts.maxTriangles) {
      // too complex: cut a box-shaped stand-in of the same size instead
      geo.computeBoundingBox();
      const b = geo.boundingBox;
      const s = b.getSize(new THREE.Vector3());
      const c = b.getCenter(new THREE.Vector3());
      const box = new THREE.BoxGeometry(Math.max(s.x, 1e-3), Math.max(s.y, 1e-3), Math.max(s.z, 1e-3));
      box.translate(c.x, c.y, c.z);
      box.clearGroups();
      box.addGroup(0, box.index.count, 0);
      geo = box;
      proxy = true;
    }
    // skinned meshes: classify by the posed shape, keep bind-pose data for the part that stays
    const skinned = mesh.isSkinnedMesh && !proxy;
    let posed = null;
    if (skinned) {
      posed = new Float32Array(geo.attributes.position.count * 3);
      const v = new THREE.Vector3();
      for (let i = 0; i < geo.attributes.position.count; i++) {
        mesh.getVertexPosition(i, v);
        posed[3 * i] = v.x;
        posed[3 * i + 1] = v.y;
        posed[3 * i + 2] = v.z;
      }
    }
    const inv = new THREE.Matrix4().copy(mesh.matrixWorld).invert();
    const plane = worldPlane.clone().applyMatrix4(inv); // into mesh space
    const pos = geo.attributes.position;
    const P = (i, t = new THREE.Vector3()) => (posed ? t.set(posed[3 * i], posed[3 * i + 1], posed[3 * i + 2]) : t.fromBufferAttribute(pos, i));
    const tmp = new THREE.Vector3();
    const { sides, segs } = splitTriangles(geo, (i) => plane.distanceToPoint(P(i, tmp)));
    if (!segs.length) return null;
    // cut points in mesh (posed) space and in the plane's 2D frame
    const recPos = (rec, t = new THREE.Vector3()) => {
      const a = P(rec[0], new THREE.Vector3());
      const b = P(rec[1], t);
      return a.lerp(b, rec[2]);
    };
    const nrm = plane.normal.clone();
    const tU = new THREE.Vector3();
    const tV = new THREE.Vector3();
    // 2D frame for the cut: in the object's (root) space so the outline is the same for every part
    const toRootN = new THREE.Matrix3().getNormalMatrix(toRoot);
    const nRoot = nrm.clone().applyMatrix3(toRootN).normalize();
    tU.set(0, 1, 0).projectOnPlane(nRoot);
    if (tU.lengthSq() < 1e-6) tU.set(1, 0, 0).projectOnPlane(nRoot);
    tU.normalize();
    tV.crossVectors(nRoot, tU).normalize();
    const rootPos = (rec, t = new THREE.Vector3()) => recPos(rec, t).applyMatrix4(toRoot);
    const P2 = segs.map((s) =>
      s.map((rec) => {
        const p = rootPos(rec);
        return new THREE.Vector2(p.dot(tV), p.dot(tU));
      })
    );
    // size of the cut (for rim width and crumb size)
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const pr of P2) for (const p of pr) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    const size = Math.max(maxX - minX, maxY - minY, 1e-4);
    const { tris, outline } = triangulateCap(segs, P2, size);
    // outline segments for the frosting rim (at most 512)
    let segList = outline;
    if (segList.length > 512) {
      const step = Math.ceil(segList.length / 512);
      segList = segList.filter((_, i) => i % step === 0);
    }
    const seg2D = [];
    for (const [a, b] of segList) seg2D.push(a.x, a.y, b.x, b.y);
    const capMat = makeCapMaterial(flavour, seg2D, size * 0.055, cbox.min[1], unit, (seed % 997) * 0.731);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const capIndex = proxy ? 1 : Math.max(mats.length, ...geo.groups.map((g) => (g.materialIndex ?? 0) + 1));
    // cap winding: the negative side's cap faces +n, the positive side's faces -n
    const capNeg = orientCap(tris, nrm, recPos);
    const capPos = capNeg.map((t) => [t[0], t[2], t[1]]);
    const extraBase = {
      cakePos: (rec) => rootPos(rec),
      uvScale: 1 / size,
    };
    const geos = [0, 1].map((side) => {
      const capT = side === 0 ? capNeg : capPos;
      const capN = side === 0 ? nrm : nrm.clone().negate();
      return buildSideGeometry(geo, sides[side], capT, capN, capIndex, extraBase);
    });
    let posedGeos = null;
    if (skinned) {
      // the cut-off part of a skinned mesh is frozen in its current pose: rebuild it from posed positions
      posedGeos = [0, 1].map((side) => {
        const capT = side === 0 ? capNeg : capPos;
        const capN = side === 0 ? nrm : nrm.clone().negate();
        const g = buildSideGeometry(geo, sides[side], capT, capN, capIndex, { ...extraBase, posOverride: (rec, t) => recPos(rec, t) });
        if (g) {
          g.deleteAttribute('skinIndex');
          g.deleteAttribute('skinWeight');
          g.computeVertexNormals();
        }
        return g;
      });
    }
    const capPtsWorld = [];
    for (const tri of tris) for (const v of tri) capPtsWorld.push(recPos(v.rec, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld));
    return { geos, posedGeos, capMat, capIndex, size, capCenterWorld: this._capCenter(tris, recPos, mesh), capPtsWorld, proxy };
  }

  _capCenter(tris, recPos, mesh) {
    const c = new THREE.Vector3();
    let n = 0;
    const t = new THREE.Vector3();
    for (const tri of tris) for (const v of tri) {
      c.add(recPos(v.rec, t));
      n++;
    }
    if (n) c.divideScalar(n);
    return c.applyMatrix4(mesh.matrixWorld);
  }

  _sound(slice) {
    const s = this.opts.sound;
    if (!s) return;
    if (typeof s === 'function') return s(slice);
    let ctx = this.opts.audioContext;
    let dest = ctx?.destination;
    if (!ctx) {
      let listener = null;
      this.camera.traverse((o) => {
        if (o.isAudioListener) listener = o;
      });
      if (listener) {
        ctx = listener.context;
        dest = listener.getInput();
      } else if (s === true) {
        ctx = this._ctx || (this._ctx = new (window.AudioContext || window.webkitAudioContext)());
        dest = ctx.destination;
      }
    }
    if (!ctx || ctx.state !== 'running') return;
    playSliceSound(ctx, dest, this.opts.volume, this._sliceCount);
  }
}

export { playSliceSound };
