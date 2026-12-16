import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { roundedBox, pipe, canvasTexture, grime, scatter, rand, randInt, clamp } from './util.js';

/** Poly Haven CC0 PBR texture set (photogrammetry scans). */
const PH = 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/';
const PH2K = 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/';

const TEX = {
  floor:   { id: 'concrete_floor_worn_001', maps: { map: 'diff', normalMap: 'nor_gl', roughnessMap: 'rough', aoMap: 'ao' } },
  wall:    { id: 'concrete_block_wall_02',  maps: { map: 'diff', normalMap: 'nor_gl', roughnessMap: 'rough', aoMap: 'ao' } },
  paint:   { id: 'painted_concrete',        maps: { map: 'diff', normalMap: 'nor_gl', roughnessMap: 'rough', aoMap: 'ao' } },
  metal:   { id: 'metal_plate_02',          maps: { map: 'diff', normalMap: 'nor_gl', roughnessMap: 'rough', aoMap: 'ao' } },
  rust:    { id: 'rusty_metal_02',          maps: { map: 'diff', normalMap: 'nor_gl', roughnessMap: 'rough', aoMap: 'ao' } },
  blue:    { id: 'blue_metal_plate',        maps: { map: 'diff', normalMap: 'nor_gl', roughnessMap: 'rough', aoMap: 'ao' } },
};

const HDRI = 'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/industrial_sunset_02_puresky_1k.hdr';

export class World {
  constructor(scene, renderer, quality = 3, safe = false) {
    this.safe = safe;
    this.scene = scene;
    this.renderer = renderer;
    this.quality = quality;
    this.colliders = [];   // AABB colliders {min,max}
    this.materials = {};
    this.updaters = [];
    this.lights = [];
    this.playerStart = new THREE.Vector3(0, 0, 12.5);
    this.enemySpawns = [];
  }

  async load(onProgress = () => {}) {
    const loader = new THREE.TextureLoader();
    loader.setCrossOrigin('anonymous');
    const total = Object.keys(TEX).length * 4 + 1;
    let done = 0;

    const loadTex = (url) => new Promise((res) => {
      loader.load(url, (t) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
        res(t);
      }, undefined, () => res(null));
    });

    for (const [key, def] of Object.entries(TEX)) {
      const base = (key === 'floor' || key === 'wall') ? PH2K : PH;
      const prefix = `${base}${def.id}/${def.id}`;
      const loaded = {};
      await Promise.all(Object.entries(def.maps).map(async ([slot, suffix]) => {
        const url = `${prefix}_${suffix}_${key === 'floor' || key === 'wall' ? '2k' : '1k'}.jpg`;
        const t = await loadTex(url);
        if (t) {
          t.colorSpace = slot === 'map' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          loaded[slot] = t;
        }
        done++; onProgress(done / total, `LOADING PBR · ${key.toUpperCase()}`);
      }));
      this.materials[key] = this._makeMaterial(loaded, key);
    }

    // HDRI for IBL
    await new Promise((res) => {
      new RGBELoader().load(HDRI, (hdr) => {
        if (!this.safe) {
          try {
            const pmrem = new THREE.PMREMGenerator(this.renderer);
            pmrem.compileEquirectangularShader();
            const env = pmrem.fromEquirectangular(hdr).texture;
            this.scene.environment = env;
            this.scene.environmentIntensity = 0.55;
            this.scene.background = null;
            pmrem.dispose();
          } catch (e) {
            console.warn('PMREM unavailable — falling back to analytic lighting');
            this.scene.environment = null;
            this.scene.environmentIntensity = 0;
          }
        } else {
          this.scene.environment = null;
          this.scene.environmentIntensity = 0;
        }
        hdr.dispose();
        done++; onProgress(done / total, 'BAKING IMAGE-BASED LIGHTING');
        res();
      }, undefined, () => { done++; onProgress(done / total, 'IBL UNAVAILABLE'); res(); });
    });
  }

  _makeMaterial(tex, key) {
    const metalness = (key === 'metal' || key === 'blue' || key === 'rust') ? 0.86 : 0.04;
    const roughness = (key === 'metal' || key === 'blue') ? 0.42 : 0.92;
    const m = new THREE.MeshStandardMaterial({
      map: tex.map || null,
      normalMap: tex.normalMap || null,
      roughnessMap: tex.roughnessMap || null,
      aoMap: tex.aoMap || null,
      metalness, roughness,
      normalScale: new THREE.Vector2(1.15, 1.15),
      envMapIntensity: key === 'floor' ? 0.75 : 0.5,
    });
    if (tex.aoMap) { tex.aoMap.channel = 0; m.aoMapIntensity = 0.85; }
    return m;
  }

  /** Build the tiny level: SUBLEVEL 3. */
  build() {
    const S = this.scene;
    S.fog = new THREE.FogExp2(0x05070b, 0.026);

    const floorMat = this.materials.floor;
    const wallMat = this.materials.wall;
    const paintMat = this.materials.paint;
    const metalMat = this.materials.metal;
    const rustMat = this.materials.rust;
    const blueMat = this.materials.blue;

    // ── ROOM A : entry corridor (x -4..4, z 8..17) ───────────────
    // ── ROOM B : server vault (x -11..11, z -9..8) ───────────────
    // ── ROOM C : control bay (x -7..7, z -25..-9) ───────────────

    const H = 4.2;

    // floors ------------------------------------------------------------
    this._floor(0, 0, 12.5, 8, 9, floorMat, 5, 4);           // corridor
    this._floor(0, 0, -0.5, 22, 17, floorMat, 11, 8.5);       // vault
    this._floor(0, 0, -17, 14, 16, floorMat, 7, 8);           // bay

    // ceilings ----------------------------------------------------------
    this._ceiling(0, H, 12.5, 8, 9, metalMat, 4, 4);
    this._ceiling(0, H + 1.1, -0.5, 22, 17, metalMat, 11, 8.5);
    this._ceiling(0, H - 0.35, -17, 14, 16, metalMat, 7, 8);

    // walls -------------------------------------------------------------
    const wall = (x, y, z, w, h, d, mat, ry = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z); m.rotation.y = ry;
      m.castShadow = true; m.receiveShadow = true;
      S.add(m);
      this._collider(x, y, z, w, h, d, ry);
      return m;
    };

    // corridor walls
    wall(-4.25, H / 2, 12.5, 0.5, H, 9, wallMat);
    wall(4.25, H / 2, 12.5, 0.5, H, 9, wallMat);
    wall(0, H / 2, 17.25, 9, H, 0.5, wallMat);
    // corridor → vault doorway opening (no wall at z=8 in x -4..4)

    // vault walls
    wall(-11.25, (H + 1.1) / 2, -0.5, 0.5, H + 1.1, 17.5, wallMat);
    wall(11.25, (H + 1.1) / 2, -0.5, 0.5, H + 1.1, 17.5, wallMat);
    wall(-7.6, (H + 1.1) / 2, 8.25, 7.3, H + 1.1, 0.5, wallMat);   // left of doorway
    wall(7.6, (H + 1.1) / 2, 8.25, 7.3, H + 1.1, 0.5, wallMat);    // right of doorway
    // vault → bay: split into two piers so the 4 m doorway is passable
    wall(-6.625, (H + 1.1) / 2, -9.25, 9.25, H + 1.1, 0.5, wallMat);
    wall(6.625, (H + 1.1) / 2, -9.25, 9.25, H + 1.1, 0.5, wallMat);
    // lintel above the doorway (bay ceiling is lower than the vault ceiling)
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(4.0, 1.45, 0.5), wallMat);
    lintel.position.set(0, 4.575, -9.25); lintel.castShadow = true; lintel.receiveShadow = true;
    S.add(lintel);
    this._collider(0, 4.575, -9.25, 4.0, 1.45, 0.5, 0);

    // bay walls
    wall(-7.25, (H - 0.35) / 2, -17, 0.5, H - 0.35, 16.5, wallMat);
    wall(7.25, (H - 0.35) / 2, -17, 0.5, H - 0.35, 16.5, wallMat);
    wall(0, (H - 0.35) / 2, -25.25, 15, H - 0.35, 0.5, wallMat);
    // vault→bay doorway: carve by splitting the wall into two pieces
    // (handled by replacing the full wall above with two segments)

    // ── structural ribs (beveled concrete columns) ────────────────────
    const ribGeo = new RoundedBoxGeometry(0.62, H + 1.1, 0.62, 3, 0.05);
    const ribs = [];
    for (let i = -10; i <= 10; i += 4) ribs.push({ x: i, y: (H + 1.1) / 2, z: -0.5 });
    const ribMesh = scatter(ribGeo, wallMat, ribs);
    S.add(ribMesh);

    // ceiling truss
    const trussGeo = new THREE.BoxGeometry(22, 0.16, 0.16);
    const truss = scatter(trussGeo, metalMat, [
      { x: 0, y: H + 1.0, z: -8.4 }, { x: 0, y: H + 1.0, z: -5.2 }, { x: 0, y: H + 1.0, z: -2 },
      { x: 0, y: H + 1.0, z: 1.2 }, { x: 0, y: H + 1.0, z: 4.4 }, { x: 0, y: H + 1.0, z: 7.4 },
    ]);
    S.add(truss);

    // ── server racks ──────────────────────────────────────────────────
    const rackPositions = [
      [-8.4, -5.2], [-8.4, -1.4], [-8.4, 2.4], [8.4, -5.2], [8.4, -1.4], [8.4, 2.4],
      [-3.2, -7.2], [0, -7.2], [3.2, -7.2],
    ];
    rackPositions.forEach(([x, z], i) => this._serverRack(x, z, i, metalMat, blueMat));

    // ── control bay desks with emissive CRTs ──────────────────────────
    this._consoleDesk(-3.6, -20.5, 0, metalMat);
    this._consoleDesk(0, -21.6, 0, metalMat);
    this._consoleDesk(3.6, -20.5, 0, metalMat);
    this._consoleDesk(-4.2, -14.5, Math.PI, metalMat);
    this._consoleDesk(4.2, -14.5, Math.PI, metalMat);

    // ── crates & cover ────────────────────────────────────────────────
    const crateGeo = new RoundedBoxGeometry(1.1, 1.1, 1.1, 4, 0.05);
    const crates = [
      { x: -6.2, y: 0.55, z: 6.0, ry: 0.3 }, { x: -5.4, y: 0.55, z: 6.9, ry: -0.6 },
      { x: -6.6, y: 1.62, z: 6.4, ry: 0.9 }, { x: 6.4, y: 0.55, z: 5.2, ry: 0.2 },
      { x: 5.6, y: 0.55, z: 6.1, ry: 0.8 }, { x: 2.4, y: 0.55, z: -11.6, ry: 0.45 },
      { x: -2.0, y: 0.55, z: -11.6, ry: -0.3 }, { x: 5.8, y: 0.55, z: -17.5, ry: 1.1 },
      { x: -6.0, y: 0.55, z: -23.0, ry: 0.15 },
    ];
    const crateMesh = scatter(crateGeo, rustMat, crates);
    S.add(crateMesh);
    crates.forEach(c => this._collider(c.x, c.y, c.z, 1.15, 1.1, 1.15, 0));

    // cover blocks (painted concrete, waist high)
    const coverGeo = new RoundedBoxGeometry(2.6, 1.15, 0.8, 3, 0.06);
    const covers = [
      { x: -3.4, y: 0.575, z: 2.6, ry: 0 }, { x: 3.4, y: 0.575, z: 2.6, ry: 0 },
      { x: -6.8, y: 0.575, z: -12.4, ry: 0.2 }, { x: 6.8, y: 0.575, z: -12.4, ry: -0.2 },
    ];
    S.add(scatter(coverGeo, paintMat, covers));
    covers.forEach(c => this._collider(c.x, c.y, c.z, 2.6, 1.15, 0.9, c.ry || 0));

    // barrels
    const barrelGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.15, 28, 1);
    const barrels = [
      { x: -9.2, y: 0.575, z: 4.8 }, { x: -8.6, y: 0.575, z: 5.7 },
      { x: 9.0, y: 0.575, z: 4.2 }, { x: 6.0, y: 0.575, z: -22.4 },
      { x: -6.2, y: 0.575, z: -22.0 },
    ];
    S.add(scatter(barrelGeo, blueMat, barrels));
    barrels.forEach(b => this._collider(b.x, b.y, b.z, 0.88, 1.15, 0.88, 0));

    // ── pipe runs along walls ─────────────────────────────────────────
    const pipeMat = metalMat;
    const runs = [
      { x: -10.6, y: 3.6, z: -0.5, rz: Math.PI / 2, ry: 0, len: 16 },
      { x: 10.6, y: 3.6, z: -0.5, rz: Math.PI / 2, ry: 0, len: 16 },
      { x: -6.8, y: 3.9, z: -17, rz: 0, ry: 0, len: 12 },
    ];
    runs.forEach(r => {
      const g = pipe(0.13, r.len, 20, 0.14);
      const m = new THREE.Mesh(g, pipeMat);
      m.position.set(r.x, r.y, r.z);
      m.rotation.set(r.rx || 0, r.ry || 0, r.rz || 0);
      m.castShadow = true; m.receiveShadow = true;
      S.add(m);
    });

    // ── emissive light fixtures ───────────────────────────────────────
    this._stripLights();

    // ── signage decals (canvas-authored, crisp) ───────────────────────
    this._signage();

    // ── enemy spawn points ────────────────────────────────────────────
    this.enemySpawns = [
      new THREE.Vector3(-9.0, 1.5, -6.5), new THREE.Vector3(9.0, 1.5, -6.5),
      new THREE.Vector3(0, 1.5, -7.0), new THREE.Vector3(-8.6, 1.5, 3.0),
      new THREE.Vector3(8.6, 1.5, 3.0), new THREE.Vector3(0, 1.5, -15.0),
      new THREE.Vector3(-5.0, 1.5, -21.0), new THREE.Vector3(5.0, 1.5, -21.0),
    ];

    this.playerStart.set(0, 0, 14.2);
  }

  _floor(x, y, z, w, d, mat, rx, ry) {
    const g = new THREE.PlaneGeometry(w, d);
    const m = new THREE.Mesh(g, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * rx, uv.getY(i) * ry);
    uv.needsUpdate = true;
    this.scene.add(m);
  }

  _ceiling(x, y, z, w, d, mat, rx, ry) {
    const g = new THREE.PlaneGeometry(w, d);
    const m = new THREE.Mesh(g, mat);
    m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    m.receiveShadow = true;
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * rx, uv.getY(i) * ry);
    uv.needsUpdate = true;
    this.scene.add(m);
  }

  _collider(x, y, z, w, h, d, ry = 0) {
    // rotated boxes approximated by an axis-aligned bound (ry is 0 or pi/2 in practice)
    const c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
    const ew = w * c + d * s, ed = w * s + d * c;
    this.colliders.push({
      min: new THREE.Vector3(x - ew / 2, y - h / 2, z - ed / 2),
      max: new THREE.Vector3(x + ew / 2, y + h / 2, z + ed / 2),
    });
  }

  _serverRack(x, z, idx, metalMat, blueMat) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new RoundedBoxGeometry(1.25, 2.35, 0.95, 4, 0.035), metalMat);
    body.position.y = 1.175; body.castShadow = true; body.receiveShadow = true;
    g.add(body);

    // front bezel + vented blade slots
    const bezel = new THREE.Mesh(new RoundedBoxGeometry(1.18, 2.24, 0.06, 3, 0.02), blueMat);
    bezel.position.set(0, 1.175, 0.5); g.add(bezel);

    const slotGeo = new THREE.BoxGeometry(1.0, 0.115, 0.04);
    const slots = [];
    for (let i = 0; i < 12; i++) slots.push({ x: 0, y: 0.28 + i * 0.16, z: 0.54 });
    const slotMesh = scatter(slotGeo, new THREE.MeshStandardMaterial({ color: 0x0b0e12, roughness: 0.85, metalness: 0.4 }), slots);
    g.add(slotMesh);

    // status LEDs — alive, blinking
    const ledGeo = new THREE.BoxGeometry(0.035, 0.035, 0.02);
    const ledMat = new THREE.MeshStandardMaterial({
      color: 0x39ff9a, emissive: 0x39ff9a, emissiveIntensity: 3.2, roughness: 0.3,
    });
    const leds = [];
    for (let i = 0; i < 10; i++) {
      leds.push({ x: -0.42 + (i % 5) * 0.21, y: 2.28 - Math.floor(i / 5) * 0.1, z: 0.55 });
    }
    const ledMesh = scatter(ledGeo, ledMat, leds);
    g.add(ledMesh);
    this.updaters.push((t) => {
      const on = (Math.sin(t * (2.1 + idx * 0.17) + idx) > 0.2);
      ledMat.emissiveIntensity = on ? 3.2 + Math.sin(t * 12 + idx) * 0.6 : 0.25;
    });

    // cable bundle at the back
    const cable = new THREE.Mesh(
      new THREE.TorusGeometry(0.22, 0.035, 8, 24, Math.PI * 1.4),
      new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.75 })
    );
    cable.position.set(0, 2.1, -0.52); cable.rotation.x = 0.4;
    g.add(cable);

    g.position.set(x, 0, z);
    g.rotation.y = (x < 0 ? 1 : -1) * Math.PI / 2 * (idx % 3 === 0 ? 1 : 0) + (z < -6 ? Math.PI : 0);
    this.scene.add(g);
    this._collider(x, 1.175, z, 1.35, 2.35, 1.05, 0);
  }

  _consoleDesk(x, z, ry, metalMat) {
    const g = new THREE.Group();
    const desk = new THREE.Mesh(new RoundedBoxGeometry(2.6, 0.12, 1.0, 3, 0.03), metalMat);
    desk.position.y = 0.92; desk.castShadow = true; desk.receiveShadow = true;
    g.add(desk);

    const legGeo = new THREE.BoxGeometry(0.09, 0.9, 0.09);
    const legs = [];
    [[-1.15, -0.4], [1.15, -0.4], [-1.15, 0.4], [1.15, 0.4]].forEach(([lx, lz]) => legs.push({ x: lx, y: 0.45, z: lz }));
    g.add(scatter(legGeo, metalMat, legs));

    // CRT screens with live procedural content
    const scrGeo = new RoundedBoxGeometry(0.86, 0.56, 0.5, 3, 0.02);
    const scrMat = new THREE.MeshStandardMaterial({
      color: 0x0a0d10, roughness: 0.22, metalness: 0.1,
      emissive: 0x1d6fa8, emissiveIntensity: 0.8,
      emissiveMap: this._screenTexture(), roughnessMap: null,
    });
    const screens = [];
    [[-0.7, 0], [0.7, 0]].forEach(([sx]) => screens.push({ x: sx, y: 1.28, z: -0.06 }));
    g.add(scatter(scrGeo, scrMat, screens));
    this.updaters.push((t) => { scrMat.emissiveIntensity = 0.55 + Math.sin(t * 3.3 + x) * 0.22; });

    // back panel glow strip
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.035, 0.02),
      new THREE.MeshBasicMaterial({ color: 0x2ec8ff })
    );
    strip.position.set(0, 0.99, 0.44);
    g.add(strip);

    g.position.set(x, 0, z);
    g.rotation.y = ry;
    this.scene.add(g);
    this._collider(x, 0.6, z, 2.7, 1.2, 1.1, 0);
  }

  _screenTexture() {
    return canvasTexture(256, 160, (ctx, w, h) => {
      ctx.fillStyle = '#04121c'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(60,190,255,0.35)'; ctx.lineWidth = 1;
      for (let i = 0; i < 10; i++) { ctx.beginPath(); ctx.moveTo(0, i * 16); ctx.lineTo(w, i * 16); ctx.stroke(); }
      ctx.fillStyle = '#39d6ff';
      for (let i = 0; i < 26; i++) {
        const bw = 6 + Math.random() * 26;
        ctx.fillRect(6 + i * 9, 12 + Math.random() * 20, bw, 5);
      }
      ctx.fillStyle = '#ff8b3d';
      ctx.fillRect(8, 100, 70 + Math.random() * 60, 6);
      ctx.fillStyle = '#e8f6ff';
      ctx.font = 'bold 13px monospace';
      ctx.fillText('SUBLEVEL 3 // TELEMETRY', 8, 145);
    });
  }

  /** Emissive strip fixtures + real light contribution. */
  _stripLights() {
    const stripGeo = new THREE.BoxGeometry(2.2, 0.06, 0.14);
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xbfe4ff });
    const positions = [];
    for (let z = 10; z < 17; z += 2.6) positions.push({ x: 0, y: 3.95, z });
    for (let x = -8; x <= 8; x += 4) {
      positions.push({ x, y: 5.05, z: -8 });
      positions.push({ x, y: 5.05, z: -5 });
      positions.push({ x, y: 5.05, z: -2 });
      positions.push({ x, y: 5.05, z: 1 });
      positions.push({ x, y: 5.05, z: 4 });
      positions.push({ x, y: 5.05, z: 7 });
    }
    for (let x = -4; x <= 4; x += 4) {
      positions.push({ x, y: 3.6, z: -13 });
      positions.push({ x, y: 3.6, z: -17 });
      positions.push({ x, y: 3.6, z: -21 });
    }
    this.scene.add(scatter(stripGeo, stripMat, positions));

    // point lights at key fixtures (limited count for perf)
    const lightPositions = [
      [0, 3.8, 13, 0xdff0ff, 1.5, 9], [0, 4.9, 4, 0xdff0ff, 2.0, 13],
      [-7, 4.9, -3, 0xdff0ff, 1.7, 12], [7, 4.9, -3, 0xdff0ff, 1.7, 12],
      [0, 4.9, -7, 0xdff0ff, 1.8, 13], [0, 3.45, -17, 0xffd2a8, 1.5, 11],
      [0, 3.45, -22, 0xffd2a8, 1.4, 10], [-5, 3.45, -20, 0x9fd8ff, 1.1, 9],
    ];
    lightPositions.forEach(([x, y, z, c, i, d]) => {
      const l = new THREE.PointLight(c, i, d, 2);
      l.position.set(x, y, z);
      this.scene.add(l);
      this.lights.push(l);
    });

    // emergency red accent in the bay — colour contrast sells the mood
    const red = new THREE.PointLight(0xff2a18, 2.4, 12, 2);
    red.position.set(0, 3.2, -24.4);
    this.scene.add(red);
    this.lights.push(red);
    this.updaters.push((t) => { red.intensity = 1.7 + Math.sin(t * 2.4) * 0.7; });

    // volumetric-ish light shaft from ceiling vents (additive cone)
    const shaftMat = new THREE.MeshBasicMaterial({
      color: 0xa8d4ff, transparent: true, opacity: 0.055,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    for (const [x, z] of [[-2.4, 1.5], [2.4, 1.5], [-2.4, -4.5], [2.4, -4.5]]) {
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 2.5, 5.2, 28, 1, true), shaftMat);
      cone.position.set(x, 2.5, z);
      cone.renderOrder = 1;
      cone.userData.noHit = true;
      this.scene.add(cone);
    }

    // key directional light for contact shadows + specular shape
    const sun = new THREE.DirectionalLight(0xbcd8ff, 0.85);
    sun.position.set(9, 14, 12);
    sun.castShadow = this.quality >= 2;
    sun.shadow.mapSize.set(this.quality >= 3 ? 2048 : 1024, this.quality >= 3 ? 2048 : 1024);
    sun.shadow.camera.near = 1; sun.shadow.camera.far = 60;
    sun.shadow.camera.left = -22; sun.shadow.camera.right = 22;
    sun.shadow.camera.top = 22; sun.shadow.camera.bottom = -22;
    sun.shadow.bias = -0.0009;
    sun.shadow.normalBias = 0.022;
    this.scene.add(sun);
    this.sun = sun;

    const fill = new THREE.HemisphereLight(0x5b7ba8, 0x14100c, 0.42);
    this.scene.add(fill);
  }

  /** Wall signage — canvas textures with real typography. */
  _signage() {
    const mk = (tex, w, h, x, y, z, ry, emissive = 0.0) => {
      const mat = new THREE.MeshStandardMaterial({
        map: tex, roughness: 0.72, metalness: 0.0, transparent: true,
        emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: emissive,
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
      m.position.set(x, y, z); m.rotation.y = ry;
      m.receiveShadow = true;
      this.scene.add(m);
      return m;
    };

    const aegis = canvasTexture(512, 720, (ctx, w, h) => {
      ctx.fillStyle = '#0b0d10'; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#e8eef6'; ctx.lineWidth = 2;
      ctx.strokeRect(26, 26, w - 52, h - 52);
      ctx.fillStyle = '#e8eef6';
      ctx.textAlign = 'center';
      ctx.font = 'bold 74px "Helvetica Neue", Arial, sans-serif';
      ctx.fillText('AEGIS', w / 2, 250);
      ctx.font = 'bold 34px "Helvetica Neue", Arial, sans-serif';
      ctx.fillText('DEFENSE SYSTEMS', w / 2, 305);
      ctx.beginPath();
      ctx.moveTo(w / 2, 350); ctx.lineTo(w / 2 + 90, 382); ctx.lineTo(w / 2 + 70, 480);
      ctx.lineTo(w / 2, 530); ctx.lineTo(w / 2 - 70, 480); ctx.lineTo(w / 2 - 90, 382);
      ctx.closePath(); ctx.strokeStyle = '#e8eef6'; ctx.lineWidth = 3; ctx.stroke();
      ctx.font = 'bold 46px Arial'; ctx.fillText('4', w / 2, 460);
      ctx.font = '22px monospace'; ctx.fillStyle = '#9fb0c4';
      ctx.fillText('CLEARANCE LEVEL', w / 2, 570);
      ctx.font = '16px monospace'; ctx.fillStyle = '#6f8095';
      ctx.fillText('BLACKSITE // SUBLEVEL 3', w / 2, 640);
      grime(ctx, w, h, 0.5, 7);
    });

    const warning = canvasTexture(640, 640, (ctx, w, h) => {
      ctx.fillStyle = '#b9b2a4'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#e8c21a';
      for (let i = -h; i < w; i += 64) {
        ctx.save(); ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + 32, 0);
        ctx.lineTo(i + 32 + h, h); ctx.lineTo(i + h, h); ctx.closePath();
        ctx.fill(); ctx.restore();
      }
      ctx.fillStyle = '#9c2b20'; ctx.fillRect(0, 0, w, 120); ctx.fillRect(0, h - 120, w, 120);
      ctx.fillStyle = '#f2ede4'; ctx.textAlign = 'center';
      ctx.font = 'bold 74px "Helvetica Neue", Arial, sans-serif';
      ctx.fillText('RESTRICTED', w / 2, 88);
      ctx.fillText('AREA', w / 2, h - 42);
      ctx.font = 'bold 46px Arial';
      ctx.fillStyle = '#2a2622';
      ctx.fillText('AUTHORIZED', w / 2, h / 2 - 10);
      ctx.fillText('PERSONNEL ONLY', w / 2, h / 2 + 46);
      grime(ctx, w, h, 1.1, 19);
    });

    const exitSign = canvasTexture(512, 180, (ctx, w, h) => {
      ctx.fillStyle = '#0a0c0e'; ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#2bff88'; ctx.textAlign = 'center';
      ctx.font = 'bold 78px Arial';
      ctx.fillText('EXIT', w / 2, 112);
    });

    mk(aegis, 1.5, 2.1, -10.98, 2.1, -0.5, Math.PI / 2);
    mk(aegis, 1.5, 2.1, 10.98, 2.1, -0.5, -Math.PI / 2);
    mk(warning, 1.9, 1.9, 0, 2.35, 16.98, Math.PI);
    mk(warning, 1.7, 1.7, -3.98, 2.2, 12.5, Math.PI / 2);
    mk(exitSign, 0.95, 0.34, 0, 3.1, -24.95, 0, 2.4);
    mk(exitSign, 0.95, 0.34, 0, 3.62, 16.98, Math.PI, 2.4);
  }

  update(t) { for (const u of this.updaters) u(t); }
}
