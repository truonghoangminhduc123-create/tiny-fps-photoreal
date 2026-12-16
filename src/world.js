import * as THREE from 'three';
import { rand, randInt } from './util.js';

const CLOUD_COUNT = 44;

/**
 * Sky combat world — Saltline style.
 * Endless sky, clouds drifting, floating islands, ground far below.
 */
export class World {
  constructor(scene, renderer, quality = 3, safe = false) {
    this.safe = safe;
    this.scene = scene;
    this.renderer = renderer;
    this.quality = quality;
    this.colliders = [];
    this.clouds = [];
    this.islands = [];
    this.groundY = -220;
    this.playerStart = new THREE.Vector3(0, 55, 0);
    this.enemySpawns = [];
  }

  async load(onProgress = () => {}) {
    onProgress(0.35, 'LOADING SKYBOX');
    onProgress(0.7, 'SPAWNING CLOUDS');
    onProgress(1, 'READY — SKY COMBAT');
  }

  build() {
    const S = this.scene;
    S.fog = new THREE.FogExp2(0x87CEEB, 0.0022); // sky-blue fog

    // ── sun ─────────────────────────────────────────────────────────
    const sun = new THREE.DirectionalLight(0xfffde7, 1.15);
    sun.position.set(150, 220, 80);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -260;
    sun.shadow.camera.right = 260;
    sun.shadow.camera.top = 260;
    sun.shadow.camera.bottom = -260;
    S.add(sun);
    S.add(new THREE.AmbientLight(0xffffff, 0.35));

    // ── ground far below ─────────────────────────────────────────────
    const gMat = new THREE.MeshStandardMaterial({ color: 0x1f3b1f, roughness: 0.85 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), gMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = this.groundY;
    ground.receiveShadow = true;
    S.add(ground);

    // ── horizon line ─────────────────────────────────────────────────
    const hz = new THREE.Mesh(
      new THREE.PlaneGeometry(4000, 4),
      new THREE.MeshBasicMaterial({ color: 0x5b9bd5, transparent: true, opacity: 0.55 })
    );
    hz.rotation.x = -Math.PI / 2;
    hz.position.set(0, this.groundY + 0.5, -1);
    S.add(hz);

    // ── clouds ───────────────────────────────────────────────────────
    for (let i = 0; i < CLOUD_COUNT; i++) this._addCloud();

    // ── floating islands ─────────────────────────────────────────────
    for (let i = 0; i < 10; i++) this._addFloatingIsland();

    // enemy spawn points up in the sky
    this.enemySpawns = [
      new THREE.Vector3(0, 70, -45),
      new THREE.Vector3(45, 90, -20),
      new THREE.Vector3(-45, 65, -60),
      new THREE.Vector3(30, 110, -70),
      new THREE.Vector3(-30, 85, -40),
    ];
  }

  _addCloud() {
    const cloud = new THREE.Group();
    const count = 4 + Math.floor(Math.random() * 5);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xf0f8ff, roughness: 1, transparent: true, opacity: 0.82,
    });
    for (let j = 0; j < count; j++) {
      const s = 2.5 + Math.random() * 5;
      const b = new THREE.Mesh(new THREE.SphereGeometry(s, 10, 8), mat);
      b.position.set((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 7);
      b.scale.setScalar(0.55 + Math.random() * 0.9);
      cloud.add(b);
    }
    cloud.position.set(
      (Math.random() - 0.5) * 700,
      35 + Math.random() * 90,
      -40 - Math.random() * 220
    );
    cloud.scale.setScalar(0.6 + Math.random() * 0.8);
    this.clouds.push({ mesh: cloud, speed: 0.4 + Math.random() * 1.4, dir: Math.random() * Math.PI * 2 });
    this.scene.add(cloud);
  }

  _addFloatingIsland() {
    const island = new THREE.Group();
    const w = 10 + Math.random() * 16;
    const d = 10 + Math.random() * 16;
    const base = new THREE.Mesh(new THREE.BoxGeometry(w, 2.2, d),
      new THREE.MeshStandardMaterial({ color: 0x3a4a3a, roughness: 0.95 }));
    base.position.y = 1.1;
    base.castShadow = true;
    base.receiveShadow = true;
    island.add(base);

    // some rocks on top
    for (let k = 0; k < 3; k++) {
      const r = new THREE.Mesh(
        new THREE.BoxGeometry(1 + Math.random() * 2, 1 + Math.random() * 2, 1 + Math.random() * 2),
        new THREE.MeshStandardMaterial({ color: 0x2d3a2d, roughness: 1 })
      );
      r.position.set((Math.random() - 0.5) * (w - 2), 2.6, (Math.random() - 0.5) * (d - 2));
      r.castShadow = true;
      island.add(r);
    }

    island.position.set(
      (Math.random() - 0.5) * 450,
      25 + Math.random() * 70,
      -25 - Math.random() * 220
    );
    this.islands.push(island);
    this.scene.add(island);

    const box = new THREE.Box3().setFromObject(base);
    this.colliders.push({
      min: box.min.clone().add(island.position),
      max: box.max.clone().add(island.position),
    });
  }

  update(dt) {
    for (const c of this.clouds) {
      c.mesh.position.x += Math.cos(c.dir) * c.speed * dt;
      c.mesh.position.z += Math.sin(c.dir) * c.speed * dt;
      if (c.mesh.position.x > 420) c.mesh.position.x = -420;
      if (c.mesh.position.x < -420) c.mesh.position.x = 420;
      if (c.mesh.position.z > -10) c.mesh.position.z = -260;
    }
  }
}
