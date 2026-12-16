import * as THREE from 'three';

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
export const rand = (a, b) => a + Math.random() * (b - a);
export const randInt = (a, b) => Math.floor(rand(a, b + 1));
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/** Frame-rate independent exponential smoothing toward a target. */
export function spring(current, target, stiffness, damping, dt) {
  const f = (target - current) * stiffness - velocityCache.get(current) * damping;
  velocityCache.set(current, velocityCache.get(current) + f * dt);
  return current + velocityCache.get(current) * dt;
}
const velocityCache = new WeakMap();

/** Rounded (beveled) box — no naked hard-edge silhouettes. */
export function roundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const x = -w / 2, y = -h / 2;
  r = Math.max(0.0001, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3));
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
}

export function roundedBox(w, h, d, r = 0.02, seg = 2) {
  r = Math.max(0.001, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3));
  const g = new THREE.ExtrudeGeometry(roundedRectShape(w - 2 * r, h - 2 * r, r), {
    depth: Math.max(0.001, d - 2 * r), bevelEnabled: true, bevelThickness: r,
    bevelSize: r, bevelSegments: seg, curveSegments: Math.max(3, seg + 2),
  });
  g.center();
  g.computeVertexNormals();
  return g;
}

/** Tube/pole with optional flanges — used for pipes, barrels, railings. */
export function pipe(radius, length, seg = 20, flange = 0) {
  const parts = [];
  const body = new THREE.CylinderGeometry(radius, radius, length, seg, 1, false);
  parts.push(body);
  if (flange > 0) {
    for (const s of [-1, 1]) {
      const f = new THREE.CylinderGeometry(radius * 1.5, radius * 1.5, flange, seg);
      f.translate(0, s * (length / 2 + flange / 2 - 0.001), 0);
      parts.push(f);
    }
  }
  const merged = mergeGeometries(parts);
  return merged;
}

/** Minimal geometry merge (positions/normals/uv only). */
export function mergeGeometries(geometries) {
  const attrNames = ['position', 'normal', 'uv'];
  let vCount = 0, iCount = 0;
  for (const g of geometries) {
    vCount += g.attributes.position.count;
    iCount += g.index ? g.index.count : g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  for (const name of attrNames) {
    const size = name === 'uv' ? 2 : 3;
    const arr = new Float32Array(vCount * size);
    let off = 0;
    for (const g of geometries) {
      const a = g.attributes[name];
      const n = g.attributes.position.count;
      if (a) arr.set(a.array.subarray(0, n * size), off);
      off += n * size;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  const idx = vCount > 65535 ? new Uint32Array(iCount) : new Uint16Array(iCount);
  let io = 0, vo = 0;
  for (const g of geometries) {
    const n = g.attributes.position.count;
    if (g.index) {
      const ia = g.index.array;
      for (let i = 0; i < ia.length; i++) idx[io++] = ia[i] + vo;
    } else {
      for (let i = 0; i < n; i++) idx[io++] = i + vo;
    }
    vo += n;
  }
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  out.computeBoundingSphere();
  return out;
}

/** Canvas-authored texture (signage, screens, decals, grime) — crisp at any resolution. */
export function canvasTexture(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Add a subtle grime/vignette overlay to a canvas context. */
export function grime(ctx, w, h, amount = 0.25, seed = 1) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  for (let i = 0; i < 900 * amount; i++) {
    const x = rnd() * w, y = rnd() * h, r = rnd() * 22 + 2;
    ctx.fillStyle = `rgba(0,0,0,${rnd() * 0.05 * amount})`;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.72);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${0.32 * amount})`);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
}

/** Instanced scatter helper. */
export function scatter(geometry, material, placements) {
  const m = new THREE.InstancedMesh(geometry, material, placements.length);
  const d = new THREE.Object3D();
  placements.forEach((p, i) => {
    d.position.set(p.x, p.y, p.z);
    d.rotation.set(p.rx || 0, p.ry || 0, p.rz || 0);
    d.scale.set(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1);
    d.updateMatrix();
    m.setMatrixAt(i, d.matrix);
  });
  m.instanceMatrix.needsUpdate = true;
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
