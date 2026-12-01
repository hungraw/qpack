// Shared preview scene: a procedural peach blossom tree with red packets hanging all round it.
// Effects: the tree grows from the trunk out, blossoms open in a wave, packets drop in, wind sways
// everything in the vertex shader, petals fall. Drag spins the tree round its trunk only.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

const GROW_DEPTH = 7;
// Packet shapes: tall, wide, square, slim, long.
const SHAPES = [[0.34, 0.5], [0.5, 0.33], [0.38, 0.38], [0.24, 0.38], [0.3, 0.58]];

export function mountTree(canvas, S, onPick) {
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches || location.search.includes('still');
  const narrowStart = innerWidth / innerHeight < 0.8;
  // Weak machines: cap pixel ratio, then lower it further if frames run slow.
  let dpr = Math.min(devicePixelRatio, 1.75);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: dpr < 1.5, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(dpr);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(S.fog, 7, 15);
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 80);
  const tree = new THREE.Group();
  scene.add(tree);

  const U = { uTime: { value: 0 }, uGrow: { value: still ? 1 : 0 }, uBloom: { value: still ? 9 : 0 }, uWind: { value: still ? 0 : 1 } };
  function patch(mat, kind) {
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          uniform float uTime, uGrow, uBloom, uWind;
          ${kind === 'bark' ? 'attribute vec3 aBase; attribute float aDepth;' : ''}
          ${kind === 'bloom' ? 'attribute float aDelay;' : ''}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          ${kind === 'bark' ? `float k = clamp(uGrow * ${GROW_DEPTH}.0 - aDepth, 0.0, 1.0);
            k = 1.0 - pow(1.0 - k, 2.0);
            transformed = aBase + (transformed - aBase) * k;` : ''}
          ${kind === 'bloom' ? `float s = clamp((uBloom - aDelay) * 2.6, 0.0, 1.0);
            s = 1.0 + 2.2 * pow(s - 1.0, 3.0) + 1.2 * pow(s - 1.0, 2.0);
            transformed *= s;` : ''}
          ${kind === 'grass' ? `vec3 ip = vec3(instanceMatrix[3]);
            float bend = transformed.y * transformed.y;
            transformed.x += sin(uTime * 1.6 + ip.x * 0.8 + ip.z * 0.5) * uWind * bend * 0.35;
            transformed.z += cos(uTime * 1.2 + ip.z * 0.7) * uWind * bend * 0.25;` : ''}`)
        .replace('#include <project_vertex>', `
          vec4 mvPosition = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            mvPosition = instanceMatrix * mvPosition;
          #endif
          float hgt = max(mvPosition.y + 3.4, 0.0);
          mvPosition.x += sin(uTime * 0.9 + mvPosition.y * 0.7 + mvPosition.z) * uWind * hgt * hgt * 0.0035;
          mvPosition.z += cos(uTime * 0.7 + mvPosition.x * 0.5) * uWind * hgt * hgt * 0.0025;
          mvPosition = modelViewMatrix * mvPosition;
          gl_Position = projectionMatrix * mvPosition;`);
    };
    mat.customProgramCacheKey = () => kind;
    return mat;
  }
  // Same wind in JavaScript, so the packets stay on their branches.
  const sway = (p, t, w) => {
    const hgt = Math.max(p.y + 3.4, 0);
    return [Math.sin(t * 0.9 + p.y * 0.7 + p.z) * w * hgt * hgt * 0.0035, Math.cos(t * 0.7 + p.x * 0.5) * w * hgt * hgt * 0.0025];
  };

  // Branches: gnarled, wide and round crown like a Nhat Tan peach tree.
  const segs = [], tips = [];
  const up = new THREE.Vector3(0, 1, 0);
  function grow(a, dir, len, r, depth) {
    const b = a.clone().addScaledVector(dir, len);
    segs.push([a, b, r, r * 0.72, depth]);
    if (depth >= 6 || r < 0.014) return tips.push({ p: b, depth: depth + 1 });
    const n = depth === 0 ? 3 : rnd() < 0.45 ? 3 : 2;
    for (let i = 0; i < n; i++) {
      let nd;
      if (depth === 0) {
        // First fork spreads evenly round the trunk so the crown is full from every side.
        const az = (i / n) * Math.PI * 2 + rnd() * 0.6;
        nd = new THREE.Vector3(Math.cos(az) * 0.7, 0.95, Math.sin(az) * 0.7);
      } else {
        const perp = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5)).normalize();
        nd = dir.clone().applyAxisAngle(perp, 0.45 + rnd() * 0.5);
        nd.y = nd.y * 0.7 + 0.16;
        nd.x *= 1.1;
        nd.z *= 1.1;
      }
      grow(b, nd.normalize(), len * (0.74 + rnd() * 0.14), r * 0.66, depth + 1);
    }
    if (depth >= 3) tips.push({ p: a.clone().lerp(b, 0.5), depth: depth + 0.5 });
  }
  grow(new THREE.Vector3(0, -3.4, 0), new THREE.Vector3(0.06, 1, 0).normalize(), 1.9, 0.25, 0);

  function segGeo() {
    return mergeGeometries(segs.flatMap(([a, b, r0, r1, depth]) => {
      const len = a.distanceTo(b);
      // Twigs get fewer sides and no joint ball: too thin to see either.
      const thin = r0 < 0.04, thick = r0 >= 0.08, tone = 0.85 + rnd() * 0.3, off = rnd() * 6;
      const g = new THREE.CylinderGeometry(r1, r0, len, thin ? 5 : thick ? 14 : 8, thick ? 8 : thin ? 1 : 2, true);
      // Knots and ridges round the girth, a flare at the root; bark texture runs along the branch.
      const pos = g.attributes.position, uv = g.attributes.uv;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i) / len + 0.5, an = Math.atan2(pos.getZ(i), pos.getX(i));
        let k = thin ? 1 : 1 + 0.07 * Math.sin(an * 5 + y * 9 + off) + 0.05 * Math.sin(an * 3 - y * 14 + off * 2);
        if (depth === 0) k *= 1 + 0.75 * Math.pow(1 - y, 6);
        // Thick limbs bow a little between their ends, so they read as wood, not pipe.
        const bow = thick ? Math.sin(y * Math.PI) * r0 * 0.5 : 0;
        pos.setX(i, pos.getX(i) * k + bow * Math.cos(off)); pos.setZ(i, pos.getZ(i) * k + bow * Math.sin(off));
        uv.setXY(i, uv.getX(i) * Math.max(1, Math.round(r0 * 14)), uv.getY(i) * len * 1.4);
      }
      g.computeVertexNormals();
      // Darker where a branch leaves its parent, warm brown along it.
      g.setAttribute('color', new THREE.Float32BufferAttribute([...Array(g.attributes.position.count).keys()].flatMap((i) => { const v = tone * (0.62 + 0.38 * (g.attributes.position.getY(i) / len + 0.5)); return [v * 1.08, v * 0.96, v * 0.92]; }), 3));
      g.translate(0, len / 2, 0);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, b.clone().sub(a).normalize()));
      g.translate(a.x, a.y, a.z);
      const j = thin ? null : new THREE.SphereGeometry(r0, 8, 5).translate(a.x, a.y, a.z);
      j?.setAttribute('color', new THREE.Float32BufferAttribute(new Array(j.attributes.position.count * 3).fill(0.62 * tone), 3));
      return [g.toNonIndexed(), j?.toNonIndexed()].filter(Boolean).map((geo) => {
        const n = geo.attributes.position.count;
        geo.setAttribute('aBase', new THREE.Float32BufferAttribute(Array.from({ length: n }, () => [a.x, a.y, a.z]).flat(), 3));
        geo.setAttribute('aDepth', new THREE.Float32BufferAttribute(new Array(n).fill(depth), 1));
        return geo;
      });
    }));
  }
  // Bark painted once: wavy dark fissures along the grain, pale horizontal marks like a peach tree's.
  const barkTex = (() => {
    const cv = document.createElement('canvas');
    cv.width = 128; cv.height = 256;
    const g = cv.getContext('2d');
    g.fillStyle = '#d9d0c8';
    g.fillRect(0, 0, 128, 256);
    g.strokeStyle = '#2b201c';
    for (let i = 0; i < 30; i++) {
      const x = rnd() * 128, w1 = 1 + Math.floor(rnd() * 3), w2 = 3 + Math.floor(rnd() * 4), p1 = rnd() * 6, p2 = rnd() * 6;
      g.lineWidth = 1.5 + rnd() * 3.5;
      g.globalAlpha = 0.45 + rnd() * 0.45;
      const pts = [];
      // Whole waves per height, so the texture also tiles along the branch.
      for (let y = 0; y <= 256; y += 8) pts.push([x + 5 * Math.sin((y / 256) * w1 * 6.283 + p1) + 2 * Math.sin((y / 256) * w2 * 6.283 + p2), y]);
      // Drawn again one width over each side, so the texture tiles round the branch.
      for (const dx of [-128, 0, 128]) { g.beginPath(); pts.forEach(([px, py], n) => (n ? g.lineTo(px + dx, py) : g.moveTo(px + dx, py))); g.stroke(); }
    }
    g.fillStyle = '#f2ebe2';
    for (let i = 0; i < 70; i++) { g.globalAlpha = 0.4 + rnd() * 0.4; g.fillRect(rnd() * 128, rnd() * 256, 4 + rnd() * 10, 1.5); }
    const t = new THREE.CanvasTexture(cv);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  })();
  const barkMat = patch(S.material(S.bark), 'bark');
  // Lighter than the old flat bark, since the texture now carries the dark fissures.
  barkMat.color.set('#6a564c');
  Object.assign(barkMat, { vertexColors: true, map: barkTex, bumpMap: barkTex, bumpScale: 4 });
  tree.add(new THREE.Mesh(segGeo(), barkMat));

  // One blossom painted once: five notched petals, white at the tips, deep pink at the heart, a ring of stamens.
  const bloomTex = (() => {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const g = cv.getContext('2d');
    g.translate(64, 64);
    for (let i = 0; i < 5; i++) {
      g.save();
      g.rotate((i / 5) * Math.PI * 2);
      const gr = g.createRadialGradient(0, 0, 3, 0, 0, 60);
      gr.addColorStop(0, '#c25475'); gr.addColorStop(0.28, '#f4d6de'); gr.addColorStop(1, '#ffffff');
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(0, 0); g.bezierCurveTo(-34, -12, -32, -54, -7, -60); g.lineTo(0, -53); g.lineTo(7, -60); g.bezierCurveTo(32, -54, 34, -12, 0, 0);
      g.fill();
      g.restore();
    }
    g.fillStyle = '#7a1f3d';
    g.beginPath(); g.arc(0, 0, 7, 0, 7); g.fill();
    g.strokeStyle = 'rgba(122,31,61,0.7)'; g.fillStyle = '#f2cf6b'; g.lineWidth = 1.2;
    for (let i = 0; i < 14; i++) {
      const an = (i / 14) * Math.PI * 2, r = 13 + (i % 3) * 3;
      g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(an) * r, Math.sin(an) * r); g.stroke();
      g.beginPath(); g.arc(Math.cos(an) * r, Math.sin(an) * r, 2, 0, 7); g.fill();
    }
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const blossomMat = (mat) => Object.assign(mat, { map: bloomTex, alphaTest: 0.4, side: THREE.DoubleSide });

  // Five-petal blossoms, opening in a wave from the trunk outward.
  const shape = new THREE.Shape();
  for (let i = 0; i <= 30; i++) {
    const t = (i / 30) * Math.PI * 2, r = 0.05 * (0.5 + 0.5 * Math.abs(Math.cos(2.5 * t)));
    i ? shape.lineTo(r * Math.cos(t), r * Math.sin(t)) : shape.moveTo(r * Math.cos(t), r * Math.sin(t));
  }
  const spots = tips.filter((t) => t.depth >= 3);
  const per = narrowStart ? 13 : 19;
  const count = spots.length * per;
  // A painted card is 2 triangles; the old cut-out blossom was 29.
  const flowerGeo = new THREE.PlaneGeometry(0.13, 0.13);
  const delays = new Float32Array(count);
  const flowerMat = blossomMat(patch(S.material('#ffffff'), 'bloom'));
  // Petals let light through, so a blossom in shade still glows a little.
  Object.assign(flowerMat, { emissive: new THREE.Color('#4a2a32'), emissiveMap: bloomTex });
  const flowers = new THREE.InstancedMesh(flowerGeo, flowerMat, count);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
  let k = 0;
  for (const s of spots) for (let i = 0; i < per; i++) {
    const p = s.p.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(0.5));
    const sc = 0.75 + rnd() * 0.75;
    m.compose(p, q.setFromEuler(e.set(rnd() * 6, rnd() * 6, rnd() * 6)), new THREE.Vector3(sc, sc, sc));
    flowers.setMatrixAt(k, m);
    delays[k] = (s.depth - 3) / 4 * 0.55 + Math.hypot(p.x, p.z) * 0.04 + rnd() * 0.3;
    flowers.setColorAt(k++, c.set(S.petals[Math.floor(rnd() * S.petals.length)]));
  }
  flowerGeo.setAttribute('aDelay', new THREE.InstancedBufferAttribute(delays, 1));
  tree.add(flowers);

  // Soft contact shadow under the trunk, so the tree reads as an object you can turn.
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(radial(S.shadow)), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -3.39;
  tree.add(shadow);

  // Ground: a painted meadow with a ragged edge, tufts of grass on crossed cards (no single blades), fallen petals.
  const GROUND = -3.4, MEADOW = 3.8;
  const GRASS = S.grass;
  const field = document.createElement('canvas');
  field.width = field.height = 1024;
  const fg = field.getContext('2d');
  fg.fillStyle = S.field;
  fg.fillRect(0, 0, 1024, 1024);
  fg.lineCap = 'round';
  // Strokes are batched by colour, alpha and width: a few dozen draws instead of 16,000.
  const strokes = new Map();
  for (let i = 0; i < 16000; i++) {
    const x = rnd() * 1024, y = rnd() * 1024, l = 4 + rnd() * 9, an = rnd() * 6.28;
    const key = `${Math.floor(rnd() * GRASS.length)},${Math.floor(rnd() * 4)},${Math.floor(rnd() * 3)}`;
    if (!strokes.has(key)) strokes.set(key, new Path2D());
    const path = strokes.get(key);
    path.moveTo(x, y); path.lineTo(x + Math.cos(an) * l, y + Math.sin(an) * l);
  }
  for (const [key, path] of strokes) {
    const [col, al, w] = key.split(',').map(Number);
    fg.strokeStyle = GRASS[col];
    fg.globalAlpha = 0.4 + al * 0.1;
    fg.lineWidth = 1.25 + w * 0.5;
    fg.stroke(path);
  }
  fg.globalAlpha = 1;
  // A ragged outline: a soft core plus blobs round the rim.
  const mask = document.createElement('canvas');
  mask.width = mask.height = 1024;
  const mg = mask.getContext('2d');
  const blob = (x, y, r) => { const g = mg.createRadialGradient(x, y, r * 0.35, x, y, r); g.addColorStop(0, '#000'); g.addColorStop(1, 'rgba(0,0,0,0)'); mg.fillStyle = g; mg.fillRect(x - r, y - r, r * 2, r * 2); };
  blob(512, 512, 430);
  for (let i = 0; i < 40; i++) { const an = rnd() * 6.28, d = 260 + rnd() * 140; blob(512 + Math.cos(an) * d, 512 + Math.sin(an) * d, 60 + rnd() * 90); }
  fg.globalCompositeOperation = 'destination-in';
  fg.drawImage(mask, 0, 0);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(MEADOW, 64), S.material('#ffffff'));
  ground.material.map = new THREE.CanvasTexture(field);
  ground.material.map.colorSpace = THREE.SRGBColorSpace;
  ground.material.transparent = true;
  ground.material.depthWrite = false;
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = GROUND - 0.01;
  ground.renderOrder = -1;
  tree.add(ground);
  shadow.renderOrder = 0;

  // One tuft painted once, shown on three crossed cards per clump.
  const tuft = document.createElement('canvas');
  tuft.width = tuft.height = 256;
  const tg = tuft.getContext('2d');
  // Tall in the middle, short and leaning out at the sides, so a tuft has a soft rounded top.
  for (let i = 0; i < 70; i++) {
    const x = 128 + (rnd() - 0.5) * 200, bell = Math.exp(-Math.pow((x - 128) / 60, 2));
    const h = 30 + (40 + rnd() * 150) * (0.35 + 0.65 * bell), lean = (x - 128) * (0.3 + rnd() * 0.5) + (rnd() - 0.5) * 30, w = 1.5 + rnd() * 2;
    tg.fillStyle = GRASS[Math.floor(rnd() * GRASS.length)];
    tg.beginPath();
    tg.moveTo(x - w, 256);
    tg.quadraticCurveTo(x - w + lean * 0.3, 256 - h * 0.5, x + lean, 256 - h);
    tg.quadraticCurveTo(x + w + lean * 0.3, 256 - h * 0.5, x + w, 256);
    tg.fill();
  }
  tg.globalCompositeOperation = 'source-atop';
  const shade = tg.createLinearGradient(0, 256, 0, 60);
  shade.addColorStop(0, 'rgba(20,35,15,0.55)');
  shade.addColorStop(1, 'rgba(255,255,230,0.12)');
  tg.fillStyle = shade;
  tg.fillRect(0, 0, 256, 256);
  const card = () => new THREE.PlaneGeometry(1, 0.6).translate(0, 0.3, 0);
  const tuftGeo = mergeGeometries([card(), card().rotateY(Math.PI / 3), card().rotateY(-Math.PI / 3)]);
  const tuftMat = patch(S.material('#ffffff'), 'grass');
  tuftMat.map = new THREE.CanvasTexture(tuft);
  tuftMat.map.colorSpace = THREE.SRGBColorSpace;
  tuftMat.alphaTest = 0.45;
  tuftMat.side = THREE.DoubleSide;
  // The reader's patch stays clear of tall grass and flowers.
  const SEAT = [-1.5, 0.7], nook = (a, r) => (Math.hypot(Math.cos(a) * r - SEAT[0], Math.sin(a) * r - SEAT[1]) < 0.6 ? a + 0.8 : a);
  const TUFTS = narrowStart ? 160 : 240;
  const tufts = new THREE.InstancedMesh(tuftGeo, tuftMat, TUFTS);
  for (let n = 0; n < TUFTS; n++) {
    const r = 0.3 + Math.pow(rnd(), 0.65) * (MEADOW - 0.9), a = nook(rnd() * Math.PI * 2, r), edge = r / MEADOW;
    const sc = (0.55 + rnd() * 0.6) * (1.1 - edge * 0.7);
    m.compose(new THREE.Vector3(Math.cos(a) * r, GROUND, Math.sin(a) * r), q.setFromEuler(e.set(0, rnd() * Math.PI, 0)), new THREE.Vector3(sc, sc * (0.8 + rnd() * 0.5), sc));
    tufts.setMatrixAt(n, m);
    tufts.setColorAt(n, c.setScalar(0.82 + rnd() * 0.25));
  }
  tree.add(tufts);

  const fallen = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.11, 0.11), blossomMat(S.material('#ffffff')), 420);
  for (let i = 0; i < 420; i++) {
    const r = Math.sqrt(rnd()) * 3, a = rnd() * Math.PI * 2, sc = 0.5 + rnd() * 0.5;
    m.compose(new THREE.Vector3(Math.cos(a) * r, GROUND + 0.01, Math.sin(a) * r), q.setFromEuler(e.set(-Math.PI / 2 + (rnd() - 0.5) * 0.4, 0, rnd() * 6)), new THREE.Vector3(sc, sc, sc));
    fallen.setMatrixAt(i, m);
    fallen.setColorAt(i, c.set(S.petals[Math.floor(rnd() * S.petals.length)]));
  }
  tree.add(fallen);

  // A few wildflowers in the grass: six kinds, one instanced draw each, swaying with the tufts.
  const paint = (g, col) => {
    c.set(col);
    g.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: g.attributes.position.count }, () => [c.r, c.g, c.b]).flat(), 3));
    return g;
  };
  const head = (k, x, y, z) => [
    ...Array.from({ length: k.n }, (_, i) => paint(new THREE.CircleGeometry(1, 8).scale(k.len / 2, k.wide / 2, 1).translate(k.len / 2, 0, 0)
      .rotateX(-Math.PI / 2).rotateZ(k.cup).rotateY((i / k.n) * Math.PI * 2).translate(x, y, z), k.petal)),
    paint(new THREE.SphereGeometry(k.eye, 6, 4).scale(1, 0.6, 1).translate(x, y + 0.004, z), k.centre),
  ];
  const KINDS = [
    { name: 'daisy', n: 11, len: 0.075, wide: 0.02, cup: 0.12, eye: 0.018, petal: '#f3f0e8', centre: '#dcae3a', h: 0.56, count: 9 },
    { name: 'buttercup', n: 5, len: 0.045, wide: 0.034, cup: 0.45, eye: 0.01, petal: '#e6c13c', centre: '#c9971e', h: 0.5, count: 7 },
    { name: 'forget-me-not', n: 5, len: 0.026, wide: 0.022, cup: 0.15, eye: 0.006, petal: '#9fb8d6', centre: '#efd36b', h: 0.44, count: 6, heads: 3 },
    { name: 'violet', n: 5, len: 0.042, wide: 0.032, cup: 0.3, eye: 0.007, petal: '#7c5b9c', centre: '#efd36b', h: 0.32, count: 5 },
    { name: 'clover', n: 16, len: 0.034, wide: 0.011, cup: 1.15, eye: 0.016, petal: '#c88ba7', centre: '#b77190', h: 0.38, count: 6 },
    { name: 'poppy', n: 4, len: 0.085, wide: 0.07, cup: 0.5, eye: 0.016, petal: '#d8785c', centre: '#3b2b26', h: 0.64, count: 4 },
  ];
  const wildMat = patch(S.material('#ffffff'), 'grass');
  wildMat.vertexColors = true;
  wildMat.side = THREE.DoubleSide;
  for (const k of KINDS) {
    const tops = k.heads ? [[0, 0], [0.035, 0.03], [-0.03, 0.025]] : [[0, 0]];
    const parts = [paint(new THREE.CylinderGeometry(0.004, 0.006, k.h, 4).translate(0, k.h / 2, 0), '#4f6a3c')];
    tops.forEach(([x, z], i) => parts.push(...head(k, x, k.h - i * 0.04, z)));
    const wild = new THREE.InstancedMesh(mergeGeometries(parts), wildMat, k.count);
    for (let i = 0; i < k.count; i++) {
      const r = 0.7 + rnd() * (MEADOW - 1.4), a = nook(rnd() * Math.PI * 2, r), sc = 0.85 + rnd() * 0.3;
      m.compose(new THREE.Vector3(Math.cos(a) * r, GROUND, Math.sin(a) * r), q.setFromEuler(e.set(0, rnd() * 6.28, 0)), new THREE.Vector3(sc, sc, sc));
      wild.setMatrixAt(i, m);
    }
    tree.add(wild);
  }

  // A reader sits under the branches, knees up, a book open on them, his hat tipped forward so no face shows.
  const reader = new THREE.Group();
  const limb = (a, b, r) => {
    const from = new THREE.Vector3(...a), dir = new THREE.Vector3(...b).sub(from), len = dir.length();
    return new THREE.CapsuleGeometry(r, len, 3, 8).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir.normalize())).translate(...from.addScaledVector(dir, len / 2).toArray());
  };
  const part = (geos, col) => reader.add(new THREE.Mesh(mergeGeometries(geos), S.material(col)));
  // Local units: y up from the grass, z away from the trunk.
  part([limb([0, 0.13, 0], [0, 0.5, -0.07], 0.12)], '#3f4a5e');
  part([limb([0.07, 0.1, 0.02], [0.08, 0.3, 0.3], 0.055), limb([0.08, 0.3, 0.3], [0.08, 0.04, 0.42], 0.045),
    limb([-0.07, 0.1, 0.02], [-0.08, 0.3, 0.3], 0.055), limb([-0.08, 0.3, 0.3], [-0.08, 0.04, 0.42], 0.045)], '#2f2c2b');
  part([limb([0.13, 0.46, -0.05], [0.13, 0.3, 0.12], 0.04), limb([0.13, 0.3, 0.12], [0.07, 0.36, 0.3], 0.035),
    limb([-0.13, 0.46, -0.05], [-0.13, 0.3, 0.12], 0.04), limb([-0.13, 0.3, 0.12], [-0.07, 0.36, 0.3], 0.035)], '#3f4a5e');
  part([new THREE.SphereGeometry(0.085, 12, 8).translate(0, 0.66, -0.02)], '#a8826a');
  part([new THREE.ConeGeometry(0.2, 0.11, 20, 1, true).rotateX(0.35).translate(0, 0.74, 0.02)], '#cbb68a');
  const book = new THREE.Group();
  book.position.set(0, 0.38, 0.31);
  book.rotation.x = -0.75;
  const leaf = (side, col) => new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.004, 0.15).translate(side * 0.055, 0, 0), S.material(col));
  const left = leaf(-1, '#7d3a32'), right = leaf(1, '#7d3a32');
  left.rotation.z = -0.25; right.rotation.z = 0.25;
  const pages = [leaf(-1, '#efe9dc'), leaf(1, '#efe9dc')];
  pages[0].rotation.z = -0.2; pages[1].rotation.z = 0.2;
  pages.forEach((pg) => (pg.position.y = 0.004));
  // One page that turns now and then.
  const turning = leaf(1, '#f6f1e6');
  turning.position.y = 0.006;
  book.add(left, right, ...pages, turning);
  reader.add(book);
  const seat = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: shadow.material.map, transparent: true, depthWrite: false, opacity: 0.6 }));
  seat.rotation.x = -Math.PI / 2;
  seat.position.set(0, 0.005, 0.15);
  reader.add(seat);
  reader.position.set(SEAT[0], GROUND, SEAT[1]);
  reader.rotation.y = Math.atan2(...SEAT);
  reader.scale.setScalar(0.9);
  tree.add(reader);

  // Small life: crickets hop in the grass, butterflies loop the crown, pollen drifts, birds cross now and then.
  const critterMat = S.material('#3b4a2c');
  const crickets = Array.from({ length: 8 }, () => {
    const c = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.035, 0.035), critterMat);
    const a = rnd() * 6.28, r = 0.6 + rnd() * 2.4;
    c.position.set(Math.cos(a) * r, GROUND + 0.012, Math.sin(a) * r);
    c.userData = { from: c.position.clone(), to: c.position.clone(), at: -9 };
    tree.add(c);
    return c;
  });
  let nextHop = 2;
  const wingGeo = new THREE.CircleGeometry(0.05, 10).translate(0.045, 0, 0);
  const flutter = (color, size) => {
    const g = new THREE.Group(), mat = new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, transparent: true, opacity: 0.95 });
    const l = new THREE.Mesh(wingGeo, mat), r = new THREE.Mesh(wingGeo, mat);
    r.rotation.y = Math.PI;
    g.add(l, r);
    g.scale.setScalar(size);
    g.userData = { l, r, seed: rnd() * 50 };
    tree.add(g);
    return g;
  };
  const butterflies = ['#fff6df', '#f4dd8a', '#dfe6f4'].map((col) => flutter(col, 1.7));
  const MOTES = 90, moteGeo = new THREE.BufferGeometry(), motePos = new Float32Array(MOTES * 3), moteSeed = Array.from({ length: MOTES }, () => [rnd() * 6.28, 0.5 + rnd() * 4.5, rnd() * 5 - 3, rnd()]);
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePos, 3));
  const motes = new THREE.Points(moteGeo, new THREE.PointsMaterial({ map: new THREE.CanvasTexture(radial('rgba(255,250,225,0.95)')), size: 0.07, transparent: true, depthWrite: false, opacity: 0.8 }));
  motes.frustumCulled = false;
  tree.add(motes);
  const birdWing = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0, -0.08), new THREE.Vector3(0, 0, 0.09), new THREE.Vector3(0.42, 0, -0.04)]);
  const birdMat = new THREE.MeshBasicMaterial({ color: '#4a4f56', side: THREE.DoubleSide });
  const birds = Array.from({ length: 3 }, () => {
    const g = new THREE.Group(), l = new THREE.Mesh(birdWing, birdMat), r = new THREE.Mesh(birdWing, birdMat);
    r.scale.x = -1;
    g.add(l, r, new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 4).scale(1, 0.8, 2), birdMat));
    g.visible = false;
    g.scale.setScalar(0.8);
    g.userData = { l, r, seed: rnd() * 9 };
    scene.add(g);
    return g;
  });
  let flight = null, nextFlight = 9;
  const side = new THREE.Vector3(), fwd = new THREE.Vector3();
  function life(t) {
    if (still) return;
    if (t > nextHop) {
      const c = crickets[(Math.random() * crickets.length) | 0], d = c.userData, a = Math.random() * 6.28, r = Math.hypot(d.to.x, d.to.z);
      d.from.copy(d.to);
      d.to.set(d.from.x + Math.cos(a) * 0.45, d.from.y, d.from.z + Math.sin(a) * 0.45);
      if (r > 3) d.to.multiplyScalar(0.85).setY(d.from.y);
      c.rotation.y = -a;
      d.at = t;
      nextHop = t + 1 + Math.random() * 3;
    }
    for (const c of crickets) {
      const k = Math.min((t - c.userData.at) / 0.45, 1);
      c.position.lerpVectors(c.userData.from, c.userData.to, k);
      c.position.y = GROUND + 0.012 + Math.sin(k * Math.PI) * 0.32;
    }
    butterflies.forEach((b, i) => {
      const u = t * 0.22 + b.userData.seed, rad = 4 + Math.sin(u * 1.7) * 0.9;
      b.position.set(Math.cos(u) * rad, 0.2 + Math.sin(u * 2.3 + i) * 1.1 + i * 0.5, Math.sin(u) * rad);
      b.rotation.set(0.4, -u - Math.PI / 2, 0);
      const f = Math.sin(t * 16 + i * 2) * 1.1;
      b.userData.l.rotation.y = f;
      b.userData.r.rotation.y = Math.PI - f;
    });
    for (let i = 0; i < MOTES; i++) {
      const [a, r, y, k] = moteSeed[i], u = t * (0.03 + k * 0.04) + a;
      motePos[i * 3] = Math.cos(u) * r + Math.sin(t * 0.3 + k * 9) * 0.3;
      motePos[i * 3 + 1] = ((y + t * (0.05 + k * 0.08) + 3) % 6) - 3;
      motePos[i * 3 + 2] = Math.sin(u) * r;
    }
    moteGeo.attributes.position.needsUpdate = true;
    // Birds cross the view from one side to the other, behind the tree.
    if (!flight && t > nextFlight) {
      side.setFromMatrixColumn(camera.matrixWorld, 0).setY(0).normalize();
      fwd.copy(controls.target).sub(camera.position).setY(0).normalize();
      const dir = Math.random() < 0.5 ? 1 : -1, n = 1 + ((Math.random() * 3) | 0);
      flight = { at: t, n, dir, y: 2.6 + Math.random() * 1.4, back: -3 - Math.random() * 3, side: side.clone(), fwd: fwd.clone() };
    }
    if (flight) {
      const f = flight, k = (t - f.at) / 9;
      birds.forEach((b, i) => {
        b.visible = i < f.n && k < 1;
        if (!b.visible) return;
        const x = (k * 2 - 1) * 9 * f.dir - i * 0.7 * f.dir;
        b.position.copy(controls.target).addScaledVector(f.side, x).addScaledVector(f.fwd, f.back + i * 0.5).setY(f.y + i * 0.35 + Math.sin(t * 1.3 + i) * 0.15);
        b.lookAt(b.position.clone().addScaledVector(f.side, f.dir));
        // Wings held in a shallow V, so a bird reads as a mark even edge on; flaps come in bursts between glides.
        const flap = 0.35 + (Math.sin(t * 0.9 + i * 2) > -0.2 ? Math.sin(t * 11 + b.userData.seed) * 0.75 : 0.1);
        b.userData.l.rotation.z = flap;
        b.userData.r.rotation.z = -flap;
      });
      if (k >= 1) (flight = null), (nextFlight = t + 14 + Math.random() * 14);
    }
  }

  // Packets: one per slice of the crown all the way round, mixed shapes and sizes.
  const goldMat = S.material(S.gold);
  const auraTex = new THREE.CanvasTexture(radial(S.aura));
  const lineMat = new THREE.MeshBasicMaterial({ color: S.gold });
  const n = S.packets.length;
  const pool = tips.filter((t) => t.p.y > -1.4 && t.p.y < 1.2 && Math.hypot(t.p.x, t.p.z) > 0.8);
  const packets = [], placed = [];
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2 - Math.PI, a1 = ((i + 1) / n) * Math.PI * 2 - Math.PI;
    // The outermost low tip in this slice, so the packet hangs clear of the blossoms.
    const slice = pool.filter((t) => { const a = Math.atan2(t.p.z, t.p.x); return a >= a0 && a < a1 && !t.used; });
    const score = (t) => Math.hypot(t.p.x, t.p.z) - Math.abs(t.p.y + 0.2 - (i % 3) * 0.5) * 0.8;
    const data = S.packets[i];
    const [w, h0] = SHAPES[i % SHAPES.length];
    const size = 0.8 + rnd() * 0.45;
    const W = w * size, H = h0 * size;
    const h = 0.22 + rnd() * 0.4;
    // Keep each hanging packet clear of the ones already placed, loosening only if no spot is left.
    const clear = (t, k) => placed.every((q) => Math.hypot(t.p.x - q.x, t.p.z - q.z) > (W + q.w) * 0.5 * k + 0.12 * k || Math.abs(t.p.y - h - H / 2 - q.y) > (H + q.h) * 0.5 + 0.08);
    let k = 1.6, cands = [];
    while (!cands.length && k > 0.2) {
      cands = slice.filter((t) => clear(t, k));
      if (!cands.length) cands = pool.filter((t) => !t.used && clear(t, k));
      k *= 0.8;
    }
    const tip = (cands.length ? cands : pool.filter((t) => !t.used)).reduce((b, t) => (score(t) > score(b) ? t : b));
    tip.used = true;
    placed.push({ x: tip.p.x, z: tip.p.z, y: tip.p.y - h - H / 2, w: W, h: H });
    const pivot = new THREE.Group();
    const string = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, -1, 0)]), new THREE.LineBasicMaterial({ color: S.string }));
    pivot.add(string);
    const body = new THREE.Group();
    const redMat = S.material(S.red);
    redMat.transparent = true;
    const box = new THREE.Mesh(new RoundedBoxGeometry(W, H, 0.03, 2, 0.018), redMat);
    box.position.y = -H / 2;
    body.add(box);
    // A larger invisible target, so a packet is easy to tap.
    const hit = new THREE.Mesh(new THREE.BoxGeometry(W + 0.3, H + 0.35, 0.3), new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.y = -H / 2;
    body.add(hit);
    // Gold on the front: a seal, a frame, or a blossom stamp.
    const style = i % 3;
    if (style === 0) {
      const seal = new THREE.Mesh(new THREE.CircleGeometry(Math.min(W, H) * 0.16, 28), goldMat);
      seal.position.set(0, -H * 0.42, 0.017);
      body.add(seal);
      const flap = new THREE.Mesh(new THREE.PlaneGeometry(W, 0.012), lineMat);
      flap.position.set(0, -H * 0.2, 0.017);
      body.add(flap);
    } else if (style === 1) {
      for (const [x, y, ww, hh] of [[0, -0.05, W - 0.08, 0.008], [0, -H + 0.05, W - 0.08, 0.008], [-W / 2 + 0.04, -H / 2, 0.008, H - 0.1], [W / 2 - 0.04, -H / 2, 0.008, H - 0.1]]) {
        const l = new THREE.Mesh(new THREE.PlaneGeometry(ww, hh), lineMat);
        l.position.set(x, y, 0.017);
        body.add(l);
      }
    } else {
      const stamp = new THREE.Mesh(new THREE.ShapeGeometry(shape).scale(Math.min(W, H) * 3.2, Math.min(W, H) * 3.2, 1), goldMat);
      stamp.position.set(0, -H * 0.5, 0.017);
      body.add(stamp);
    }
    // Some carry a tassel.
    const tassel = rnd() < 0.45;
    if (tassel) {
      const knot = new THREE.Mesh(new THREE.SphereGeometry(0.022, 10, 8), goldMat);
      knot.position.y = -H - 0.04;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.14, 10, 1, true), new THREE.MeshBasicMaterial({ color: S.red, side: THREE.DoubleSide }));
      cone.position.y = -H - 0.12;
      body.add(knot, cone);
    }
    // A sponsored packet wears a soft gold aura; the slot keeps one ready and shows it when the packet is sponsored.
    const aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: auraTex, transparent: true, depthWrite: false }));
    aura.scale.set(W * 3, H * 2.6, 1);
    aura.position.set(0, -H / 2, -0.04);
    aura.visible = !!data.sponsored;
    body.add(aura);
    pivot.add(body);
    pivot.userData = { data, look: { w: W, h: H, style, tassel }, glowBase: redMat.emissive.clone(), aura, box, hit, body, string, h, tip: tip.p.clone(), face: Math.atan2(tip.p.x, tip.p.z), fallAt: data.gone ? -9 : null, phase: rnd() * 6, base: 1, drop: 2.3 + (i % 6) * 0.08 + rnd() * 0.3 };
    hit.userData.packet = pivot;
    tree.add(pivot);
    packets.push(pivot);
  }

  // Falling petals: one instanced draw, moved entirely in the vertex shader. Each one leaves a real blossom.
  const PETALS = still ? 0 : narrowStart ? 40 : 90;
  const petalGeo = new THREE.InstancedBufferGeometry().copy(new THREE.ShapeGeometry(shape).scale(0.8, 0.8, 0.8));
  petalGeo.instanceCount = PETALS;
  petalGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(PETALS * 4).map(() => Math.random()), 4));
  petalGeo.setAttribute('aFrom', new THREE.InstancedBufferAttribute(new Float32Array(Array.from({ length: PETALS }, () => spots[Math.floor(rnd() * spots.length)].p.toArray()).flat()), 3));
  const gust = { value: 0 };
  const petals = new THREE.Mesh(petalGeo, new THREE.ShaderMaterial({
    uniforms: { uTime: U.uTime, uGust: gust, uColor: { value: new THREE.Color(S.petals[0]) }, uShow: { value: 0 }, uScale: { value: tree.scale } },
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute vec4 aSeed;
      attribute vec3 aFrom;
      uniform float uTime, uGust, uShow;
      uniform vec3 uScale;
      varying float vLight;
      mat3 rot(vec3 a) {
        vec3 s = sin(a), c = cos(a);
        return mat3(c.y*c.z, c.y*s.z, -s.y, s.x*s.y*c.z - c.x*s.z, s.x*s.y*s.z + c.x*c.z, s.x*c.y, c.x*s.y*c.z + s.x*s.z, c.x*s.y*s.z - s.x*c.z, c.x*c.y);
      }
      void main() {
        float t = uTime * (0.045 + aSeed.x * 0.04) + aSeed.y;
        float life = fract(t);
        vec3 from = aFrom * uScale;
        vec3 p = vec3(from.x + life * (1.8 + uGust * 4.0) + sin(t * 9.0 + aSeed.w * 6.0) * 0.5 * life,
                      mix(from.y, -3.4, life), from.z + cos(t * 7.0 + aSeed.x * 6.0) * 0.4 * life);
        mat3 r = rot(vec3(uTime * (0.6 + aSeed.x), uTime * (0.4 + aSeed.w), aSeed.y * 6.0));
        vLight = 0.7 + 0.3 * abs((r * vec3(0.0, 0.0, 1.0)).z);
        float fade = smoothstep(0.0, 0.08, life) * smoothstep(1.0, 0.85, life) * uShow;
        gl_Position = projectionMatrix * viewMatrix * vec4(p + r * position * fade, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 uColor;
      varying float vLight;
      void main() { gl_FragColor = vec4(uColor * vLight, 0.92); }`,
  }));
  petals.frustumCulled = false;
  scene.add(petals);

  // Grab effects, in plain gold so they read on the light ground.
  const fx = (tex) => {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(tex), transparent: true, depthWrite: false, depthTest: false, fog: false, opacity: 0 }));
    sp.renderOrder = 5;
    scene.add(sp);
    return sp;
  };
  const beacon = fx(radial('rgba(255,196,90,0.95)', 'rgba(255,140,60,0.35)'));
  const flash = fx(radial('rgba(255,248,220,1)', 'rgba(255,200,110,0.6)'));
  const ring = fx(ringTex(S.gold));
  const SPARKS = narrowStart ? 160 : 260;
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SPARKS * 3), 3));
  sparkGeo.setAttribute('aDir', new THREE.Float32BufferAttribute(Array.from({ length: SPARKS }, () => {
    const v = new THREE.Vector3(rnd() - 0.5, rnd() - 0.35, rnd() - 0.5).normalize();
    return [v.x, v.y, v.z];
  }).flat(), 3));
  sparkGeo.setAttribute('aSeed', new THREE.Float32BufferAttribute(Array.from({ length: SPARKS * 3 }, rnd), 3));
  const spark = { uAge: { value: -1 }, uOrigin: { value: new THREE.Vector3() }, uScale: { value: 400 }, uGold: { value: new THREE.Color(S.gold) } };
  const sparks = new THREE.Points(sparkGeo, new THREE.ShaderMaterial({
    uniforms: spark, transparent: true, depthWrite: false, depthTest: false,
    vertexShader: `
      attribute vec3 aDir, aSeed;
      uniform float uAge, uScale; uniform vec3 uOrigin;
      varying float vA, vHot;
      void main() {
        float a = max(uAge, 0.0), sp = 0.6 + aSeed.x * 1.7;
        vec3 p = uOrigin + aDir * sp * (1.0 - exp(-a * 2.6)) / 2.6 * 2.0 + vec3(0.0, -0.55 * a * a, 0.0);
        p.x += sin(a * 5.0 + aSeed.z * 6.0) * 0.04 * a;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        vA = step(0.0, uAge) * (1.0 - smoothstep(0.5, 1.4 + aSeed.y * 0.9, a));
        vHot = exp(-a * 3.0) * aSeed.z;
        gl_PointSize = (0.035 + aSeed.y * 0.07) * uScale / -mv.z * (1.0 - min(a * 0.35, 0.6));
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uGold;
      varying float vA, vHot;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.1, d) * vA;
        gl_FragColor = vec4(mix(uGold, vec3(1.0, 0.98, 0.9), max(vHot, smoothstep(0.25, 0.0, d) * 0.6)), a);
      }`,
  }));
  sparks.frustumCulled = false;
  sparks.renderOrder = 6;
  scene.add(sparks);

  scene.add(new THREE.HemisphereLight(S.sky, S.ground, S.hemi));
  const sun = new THREE.DirectionalLight('#fff3e2', S.sun * 1.1);
  scene.add(sun, sun.target);

  const controls = new OrbitControls(camera, canvas);
  Object.assign(controls, { enableDamping: true, dampingFactor: 0.06, enablePan: false, enableZoom: false, rotateSpeed: 0.55, minPolarAngle: 1.5, maxPolarAngle: 1.5, autoRotate: !still, autoRotateSpeed: 0.35 });
  controls.target.set(0, 0.6, 0);
  let idle;
  controls.addEventListener('start', () => { controls.autoRotate = false; clearTimeout(idle); focusAz = null; });
  controls.addEventListener('end', () => { idle = setTimeout(() => (controls.autoRotate = !still && !focus), 5000); });

  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2();
  const home = new THREE.Vector3(0, 0.6, 0), goal = home.clone(), wp = new THREE.Vector3();
  let baseDist = 16.5, zoom = 1, zoomTo = 1, userZoom = 1, grabbing = null, grabAt = 0, popAt = null;
  let hover = null, focus = null, focusAz = null, windTarget = 1, lastMove = [0, 0, 0], down = null;
  function pick(ev) {
    const r = canvas.getBoundingClientRect();
    mouse.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    const now = performance.now(), dt = Math.max(now - lastMove[2], 16);
    const speed = Math.hypot(ev.clientX - lastMove[0], ev.clientY - lastMove[1]) / dt;
    lastMove = [ev.clientX, ev.clientY, now];
    if (!still) windTarget = Math.min(1 + speed * 1.1, 2.6);
    ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObjects(packets.filter((p) => p.visible && p.userData.fallAt == null && !p.userData.data.sealing).map((p) => p.userData.hit))[0];
    hover = hit ? hit.object.userData.packet : null;
    canvas.style.cursor = hover ? 'pointer' : 'grab';
  }
  // Scroll or pinch to move in and out; a packet's close-up and the way back keep their own zoom.
  const zoomBy = (k) => {
    if (!controls.enabled) return;
    zoomTo = userZoom = Math.min(1.35, Math.max(0.62, userZoom * k));
    // Closer in, the view lowers to where the packets hang.
    let y = 0, n = 0;
    for (const p of packets) if (!p.userData.data.gone && p.userData.fallAt == null) p.userData.box.getWorldPosition(wp), (y += wp.y), n++;
    home.y = 0.6 + Math.max(0, (1 - userZoom) / 0.38) * ((n ? y / n : 0.6) - 0.6);
    if (!focus) goal.copy(home);
  };
  canvas.addEventListener('wheel', (ev) => (ev.preventDefault(), zoomBy(Math.exp(ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0015)))), { passive: false });
  const touches = new Map();
  let pinch = 0;
  const gap = () => { const [a, b] = [...touches.values()]; return Math.hypot(a[0] - b[0], a[1] - b[1]); };
  canvas.addEventListener('pointermove', (ev) => {
    if (!touches.has(ev.pointerId)) return;
    touches.set(ev.pointerId, [ev.clientX, ev.clientY]);
    if (touches.size === 2 && pinch) zoomBy(pinch / (pinch = gap()));
  });
  const lift = (ev) => (touches.delete(ev.pointerId), (pinch = 0));
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  canvas.addEventListener('pointermove', pick);
  canvas.addEventListener('pointerdown', (ev) => {
    down = [ev.clientX, ev.clientY];
    if (ev.pointerType !== 'touch') return;
    touches.set(ev.pointerId, down);
    // Two fingers make a pinch, never a tap.
    if (touches.size === 2) (pinch = gap()), (down = null);
  });
  canvas.addEventListener('pointerup', (ev) => {
    // A drag turns the tree; only a tap picks a packet.
    if (!down || Math.hypot(ev.clientX - down[0], ev.clientY - down[1]) > 6) return;
    pick(ev);
    if (hover && !grabbing) onPick(hover.userData.data, packets.indexOf(hover), hover.userData.look);
  });

  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const narrow = w / h < 0.8;
    const dist = (baseDist = narrow ? 25 : 16.5);
    const off = camera.position.clone().sub(controls.target);
    camera.position.copy(controls.target).add(off.lengthSq() ? off.setLength(dist) : new THREE.Vector3(0, 0.6, dist));
    tree.scale.set(narrow ? 0.66 : 1, narrow ? 0.85 : 1, narrow ? 0.66 : 1);
    if (scene.fog) [scene.fog.near, scene.fog.far] = [dist - 3, dist + 6];
    spark.uScale.value = (h * renderer.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);
  resize();

  const hot = new THREE.Color('#ff8a3c');
  const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.pow(1 - x, 3));
  const springDrop = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : 1 - Math.cos(x * Math.PI * 2.5) * Math.exp(-x * 5.5));
  const clock = new THREE.Clock();
  const v = new THREE.Vector3(), sph = new THREE.Spherical();
  let slow = 0, frames = 0, shown = false;
  function frame() {
    const dt = Math.min(clock.getDelta(), 0.1);
    const t = clock.elapsedTime;
    frames++;
    if (frames > 30 && frames < 240) slow += dt > 1 / 40 ? 1 : 0;
    if (frames === 240 && slow > 60 && dpr > 1) {
      dpr = 1;
      renderer.setPixelRatio(dpr);
      resize();
    }
    U.uTime.value = t;
    if (!still) {
      U.uGrow.value = ease(t / 2.4);
      U.uBloom.value = Math.max(0, (t - 1.3) * 0.7);
      U.uWind.value += (windTarget - U.uWind.value) * 0.04;
      windTarget += ((grabbing && popAt === null ? 0.25 : 1) - windTarget) * 0.02;
      petals.material.uniforms.uShow.value = Math.min(Math.max((t - 3) / 2, 0), 1);
    }
    gust.value *= 0.985;
    // Swing round to face the picked packet.
    if (focusAz !== null) {
      v.copy(camera.position).sub(controls.target);
      sph.setFromVector3(v);
      let d = focusAz - sph.theta;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      sph.theta += d * (1 - Math.exp(-dt * 3.6));
      camera.position.copy(controls.target).add(v.setFromSpherical(sph));
      if (Math.abs(d) < 0.002) focusAz = null;
    }
    if (grabbing && popAt === null) grabbing.userData.box.getWorldPosition(goal);
    const glide = 1 - Math.exp(-dt * 3.2);
    controls.target.lerp(goal, glide);
    zoom += (zoomTo - zoom) * glide;
    camera.position.sub(controls.target).setLength(baseDist * zoom).add(controls.target);
    // Zoomed out, the fog moves back too, so the tree never sinks into it.
    if (scene.fog) [scene.fog.near, scene.fog.far] = [baseDist * Math.max(zoom, 1) - 3, baseDist * Math.max(zoom, 1) + 6];
    controls.update();
    // The key light rides with the camera, from the front left.
    v.copy(camera.position).setY(0).normalize();
    sun.position.set(v.x * 5 - v.z * 3, 6, v.z * 5 + v.x * 3);
    for (const p of packets) {
      const d = p.userData;
      const a = still ? 1 : springDrop((t - d.drop) / 1.1);
      const [sx, sz] = sway(d.tip, t, U.uWind.value);
      p.position.set(d.tip.x + sx, d.tip.y, d.tip.z + sz);
      p.rotation.set(Math.sin(t * 0.7 + d.phase) * 0.04 * U.uWind.value, d.face + Math.sin(t * 0.4 + d.phase) * 0.25, Math.sin(t * 0.9 + d.phase) * 0.05 * U.uWind.value);
      p.visible = (still || t > d.drop) && !(p === grabbing && popAt !== null && t - popAt > 0.3) && !(d.fallAt != null && t - d.fallAt > 1.8);
      d.string.scale.y = Math.max(d.h * a, 0.001);
      d.body.position.y = -d.h * a;
      const target = p === hover || p === focus ? 1.15 : 1;
      d.base += (target - d.base) * 0.15;
      let sc = d.base * Math.min(a * 1.5, 1);
      d.body.rotation.z = 0;
      if (p === grabbing) {
        const age = t - grabAt;
        // Building tension: a beat every second, stronger as the draw goes on, a shiver at the end.
        const ramp = Math.min(age / 7, 1), beat = Math.exp(-(age % 1) * 3.5);
        if (popAt === null) {
          sc *= 1 + 0.06 * beat * ramp;
          d.body.rotation.z = age > 5.5 ? Math.sin(t * 38) * 0.05 * Math.min((age - 5.5) / 2.5, 1) : 0;
          d.box.material.emissive.copy(d.glowBase).lerp(hot, (0.15 + 0.4 * ramp) * beat);
          d.box.getWorldPosition(wp);
          beacon.position.copy(wp);
          beacon.scale.setScalar((0.9 + 0.5 * beat) * (0.7 + ramp * 0.8) * tree.scale.x);
          beacon.material.opacity = (0.25 + 0.55 * beat) * (0.4 + 0.6 * ramp);
        } else {
          // Pop: swell, then gone in a burst.
          const k = (t - popAt) / 0.28;
          sc *= k < 1 ? 1 + 0.5 * Math.sin(k * Math.PI * 0.5) : 0;
          beacon.material.opacity *= 0.85;
          spark.uAge.value = t - popAt;
          const f = (t - popAt) / 0.35, r = (t - popAt) / 0.9;
          flash.material.opacity = f < 1 ? 1 - f : 0;
          flash.scale.setScalar((0.6 + f * 2.4) * tree.scale.x);
          ring.material.opacity = r < 1 ? (1 - r) * (1 - r) : 0;
          ring.scale.setScalar((0.3 + Math.sqrt(r) * 2.3) * tree.scale.x);
        }
      }
      // Emptied: the string snaps and the packet tumbles off.
      if (d.fallAt != null) {
        const f = t - d.fallAt;
        d.string.scale.y = Math.max(d.h * (1 - f * 4), 0.001);
        d.body.position.y = Math.max(-d.h - 4.5 * f * f, -3.35 - d.tip.y + d.look.h * 0.5);
        d.body.rotation.z = f * 2.2 * (d.phase > 3 ? 1 : -1);
      }
      if (d.pingAt != null && t - d.pingAt < 1.2) d.box.material.emissive.copy(d.glowBase).lerp(hot, 0.6 * (1 - (t - d.pingAt) / 1.2));
      else if (d.pingAt != null && p !== grabbing) d.box.material.emissive.copy(d.glowBase), (d.pingAt = null);
      // Ending soon: a short shake every few seconds and a warm glow that breathes.
      if (d.data.urgent && p !== grabbing && d.fallAt == null && !still) {
        const k = ((t + d.phase) % 3.2) / 0.7;
        if (k < 1) d.body.rotation.z = Math.sin(k * Math.PI * 7) * 0.14 * (1 - k);
        if (d.pingAt == null) d.box.material.emissive.copy(d.glowBase).lerp(hot, 0.22 + 0.18 * Math.sin(t * 3.5));
      }
      d.body.scale.setScalar(Math.max(sc, 0.0001));
      const dim = d.data.sealing || (focus && p !== focus) || (grabbing && p !== grabbing);
      d.box.material.opacity += ((d.fallAt != null ? Math.max(0, 1 - (t - d.fallAt) / 1.6) : dim ? 0.3 : 1) - d.box.material.opacity) * (1 - Math.exp(-dt * 7));
    }
    life(t);
    // He breathes slowly and turns a page every 14 s or so.
    reader.scale.y = 0.9 * (1 + 0.012 * Math.sin(t * 1.3));
    const pt = (t % 14) / 1.2;
    turning.rotation.z = 0.2 + (pt < 1 ? ((Math.PI - 0.4) * (1 - Math.cos(pt * Math.PI))) / 2 : 0);
    renderer.render(scene, camera);
    if (!shown) canvas.classList.add('ready'), (shown = true);
  }
  if (location.search.includes('stats')) window.qpStats = { renderer, frame, camera, packets, birds, butterflies, crickets };
  renderer.setAnimationLoop(frame);
  document.addEventListener('visibilitychange', () => renderer.setAnimationLoop(document.hidden ? null : frame));

  function settle(emptied) {
    if (!grabbing) return;
    grabbing.userData.box.material.emissive.copy(grabbing.userData.glowBase);
    if (popAt !== null && emptied) grabbing.userData.fallAt = -9;
    else if (popAt !== null) grabbing.userData.drop = clock.elapsedTime + 0.3;
    grabbing = null;
    popAt = null;
    beacon.material.opacity = 0;
  }
  return {
    // Fly in to the packet and keep it pulsing while the share is drawn.
    grab: (i) => {
      settle();
      grabbing = packets[i];
      grabAt = clock.elapsedTime;
      focus = grabbing;
      focusAz = grabbing.userData.face;
      controls.enabled = false;
      controls.autoRotate = false;
      zoomTo = (baseDist > 20 ? 8 : 4.6) / baseDist;
    },
    // The share has landed: the packet bursts into gold.
    reveal: () => {
      if (!grabbing) return;
      grabbing.userData.box.getWorldPosition(spark.uOrigin.value);
      flash.position.copy(spark.uOrigin.value);
      ring.position.copy(spark.uOrigin.value);
      popAt = clock.elapsedTime;
      grabbing.userData.box.material.emissive.copy(grabbing.userData.glowBase);
      if (!still) gust.value = 1, (windTarget = 2.4);
    },
    // Back out to the whole tree; a popped packet drops back in fresh.
    // An emptied packet stays gone after its burst.
    reset: (emptied) => {
      settle(emptied);
      focus = null;
      zoomTo = userZoom;
      goal.copy(home);
      controls.enabled = true;
      controls.autoRotate = !still;
    },
    setFocus: (i) => {
      focus = i == null ? null : packets[i];
      controls.autoRotate = !focus && !still;
      focusAz = focus ? focus.userData.face : null;
    },
    // Where a packet sits on screen, for effects drawn over the canvas.
    screenPos: (i) => {
      packets[i].userData.box.getWorldPosition(wp).project(camera);
      const r = canvas.getBoundingClientRect();
      return { x: r.left + ((wp.x + 1) / 2) * r.width, y: r.top + ((1 - wp.y) / 2) * r.height };
    },
    pick: (i) => onPick(packets[i].userData.data, i, packets[i].userData.look),
    // New numbers for the packet already hanging there, without dropping it in again.
    update: (i, data) => {
      const d = packets[i].userData;
      d.data = data;
      d.aura.visible = !!data.sponsored;
    },
    ping: (i) => (packets[i].userData.pingAt = clock.elapsedTime),
    fall: (i) => (packets[i].userData.fallAt = clock.elapsedTime),
    // A fresh packet drops into an emptied slot.
    respawn: (i, data) => {
      const d = packets[i].userData;
      d.data = data;
      d.aura.visible = !!data.sponsored;
      d.fallAt = null;
      d.drop = clock.elapsedTime + 0.2;
      d.body.rotation.z = 0;
      d.box.material.opacity = 1;
    },
  };
}

function ringTex(color) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  g.strokeStyle = color;
  g.shadowColor = color;
  g.shadowBlur = 18;
  g.lineWidth = 7;
  g.beginPath();
  g.arc(128, 128, 104, 0, Math.PI * 2);
  g.stroke();
  return c;
}

function radial(color, mid) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, color);
  if (mid) r.addColorStop(0.4, mid);
  r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 128, 128);
  return c;
}
