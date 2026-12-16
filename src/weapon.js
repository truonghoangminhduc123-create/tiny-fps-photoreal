import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { roundedBox, pipe, damp, clamp } from './util.js';

/**
 * MK7 Carbine — fully procedural view-model (no external model).
 * Every part is high-poly PBR geometry: beveled receiver, rail system,
 * handguard vent slots, magazine well, charging handle, holo sight with
 * live reticle. All animated in first person: sway, walk bob, recoil,
 * ADS focus pull, reload sequence, muzzle flash, shell ejection.
 */
export class Weapon {
  constructor(camera, scene, audio, fx, quality = 3) {
    this.camera = camera;
    this.scene = scene;
    this.audio = audio;
    this.fx = fx;

    this.quality = quality;
    this.maxAmmo = 30;
    this.mag = 30;
    this.reserve = 180;

    this.ads = false;
    this.reloading = false;
    this.reloadTimer = 0;
    this.dry = false;

    this.recoilP = 0;   // pitch kick (rad)
    this.recoilY = 0;   // yaw kick
    this.recoilX = 0;   // roll kick
    this.kickZ = 0;     // forward punch

    this.swayX = 0; this.swayY = 0;
    this.swayTargetX = 0; this.swayTargetY = 0;
    this.bobT = 0;
    this.bobAmp = 0;

    this.lastShot = -999;
    this.muzzleTimer = 0;

    // ── build view-model ──────────────────────────────────────────────
    this.group = new THREE.Group();
    this.group.position.set(0.42, -0.34, -0.78);
    this.group.rotation.set(-0.12, 0.06, 0.14);
    this.group.scale.setScalar(0.96);
    this.group.frustumCulled = false;
    this.scene.add(this.group);

    const mat = {
      receiver: new THREE.MeshStandardMaterial({ color: 0x14181d, metalness: 1.0, roughness: 0.28 }),
      receiverWorn: new THREE.MeshStandardMaterial({ color: 0x1e242d, metalness: 0.92, roughness: 0.48 }),
      poly: new THREE.MeshStandardMaterial({ color: 0x12161b, metalness: 0.08, roughness: 0.72 }),
      metal: new THREE.MeshStandardMaterial({ color: 0x2b333c, metalness: 0.94, roughness: 0.22 }),
      glass: new THREE.MeshStandardMaterial({ color: 0xdbe9ff, metalness: 0.0, roughness: 0.06, transparent: true, opacity: 0.55 }),
      glassBack: new THREE.MeshStandardMaterial({ color: 0xdbe9ff, metalness: 0.0, roughness: 0.06, transparent: true, opacity: 0.18, side: THREE.BackSide }),
      led: new THREE.MeshStandardMaterial({ color: 0x1fffd4, emissive: 0x1fffd4, emissiveIntensity: 6 }),
    };

    // receiver (lower)
    const rec = new THREE.Mesh(new RoundedBoxGeometry(0.26, 0.17, 0.34, 6, 0.022), mat.receiver);
    rec.position.set(0, -0.095, -0.04); rec.rotation.z = 0.08;
    rec.castShadow = true; rec.receiveShadow = true;
    this.group.add(rec);
    // receiver spine / spine cover
    const spine = new THREE.Mesh(new RoundedBoxGeometry(0.18, 0.12, 0.30, 6, 0.02), mat.receiverWorn);
    spine.position.set(0, 0.045, -0.06); spine.rotation.z = 0.08;
    spine.castShadow = true;
    this.group.add(spine);

    // upper receiver / rail
    const upper = new THREE.Mesh(new RoundedBoxGeometry(0.14, 0.11, 0.56, 6, 0.022), mat.metal);
    upper.position.set(0, 0.155, -0.08); upper.rotation.z = 0.08;
    upper.castShadow = true;
    this.group.add(upper);

    // top rail teeth
    const railGeo = new THREE.BoxGeometry(0.105, 0.022, 0.026);
    const railMat = new THREE.MeshStandardMaterial({ color: 0x0c1014, metalness: 0.9, roughness: 0.35 });
    const rails = [];
    for (let i = 0; i < 16; i++) rails.push({ x: 0, y: 0.22, z: -0.26 + i * 0.054 });
    const railMesh = new THREE.InstancedMesh(railGeo, railMat, rails.length);
    const d = new THREE.Object3D();
    rails.forEach((p, i) => { d.position.set(p.x, p.y, p.z); d.updateMatrix(); railMesh.setMatrixAt(i, d.matrix); });
    railMesh.instanceMatrix.needsUpdate = true;
    railMesh.position.set(0, 0, -0.08); railMesh.rotation.z = 0.08;
    this.group.add(railMesh);

    // barrel
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.062, 0.062, 0.62, 28), mat.metal);
    barrel.position.set(0, 0.26, -0.46); barrel.rotation.x = Math.PI / 2;
    barrel.castShadow = true;
    this.group.add(barrel);

    // muzzle device
    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.14, 24), mat.metal);
    muzzle.position.set(0, 0.26, -0.845); muzzle.rotation.x = Math.PI / 2;
    muzzle.castShadow = true;
    this.group.add(muzzle);

    // front sight post
    const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.014, 0.045), mat.metal);
    frontSight.position.set(0, 0.285, -0.52);
    this.group.add(frontSight);

    // handguard (rounded U channel)
    const handguard = new THREE.Mesh(new RoundedBoxGeometry(0.135, 0.135, 0.44, 5, 0.014), mat.poly);
    handguard.position.set(0, 0.26, -0.25); handguard.rotation.x = Math.PI / 2;
    handguard.castShadow = true;
    this.group.add(handguard);
    // vent slots on handguard
    const ventGeo = new THREE.BoxGeometry(0.125, 0.016, 0.014);
    const ventMat = new THREE.MeshStandardMaterial({ color: 0x0a0d12, metalness: 0.6, roughness: 0.5 });
    const vents = [];
    for (let i = 0; i < 9; i++) vents.push({ x: 0, y: 0.268, z: -0.335 + i * 0.062 });
    const ventMesh = new THREE.InstancedMesh(ventGeo, ventMat, vents.length);
    vents.forEach((p, i) => { d.position.set(p.x, p.y, p.z); d.rotation.set(Math.PI / 2, 0, 0); d.updateMatrix(); ventMesh.setMatrixAt(i, d.matrix); });
    ventMesh.instanceMatrix.needsUpdate = true;
    ventMesh.position.set(0, 0, -0.25); ventMesh.rotation.z = 0.08;
    this.group.add(ventMesh);

    // gas block
    const gasBlock = new THREE.Mesh(new RoundedBoxGeometry(0.095, 0.07, 0.1, 4, 0.012), mat.metal);
    gasBlock.position.set(0, 0.295, -0.32); gasBlock.rotation.x = Math.PI / 2;
    gasBlock.castShadow = true;
    this.group.add(gasBlock);

    // magazine
    const magBase = new THREE.Mesh(new RoundedBoxGeometry(0.175, 0.175, 0.10, 5, 0.016), mat.poly);
    magBase.position.set(0, -0.185, 0.115); magBase.rotation.z = 0.08;
    magBase.castShadow = true;
    this.group.add(magBase);
    const magBody = new THREE.Mesh(new RoundedBoxGeometry(0.115, 0.28, 0.09, 5, 0.014), mat.poly);
    magBody.position.set(0, -0.375, 0.115); magBody.rotation.z = 0.08;
    magBody.castShadow = true;
    this.group.add(magBody);
    const magFloor = new THREE.Mesh(new RoundedBoxGeometry(0.135, 0.055, 0.09, 5, 0.01), mat.poly);
    magFloor.position.set(0, -0.555, 0.115); magFloor.rotation.z = 0.08;
    magFloor.castShadow = true;
    this.group.add(magFloor);
    // mag bottom plate
    const magPlate = new THREE.Mesh(new RoundedBoxGeometry(0.145, 0.014, 0.1, 5, 0.006), mat.metal);
    magPlate.position.set(0, -0.595, 0.115); magPlate.rotation.z = 0.08;
    this.group.add(magPlate);

    // pistol grip
    const grip = new THREE.Mesh(new RoundedBoxGeometry(0.11, 0.22, 0.095, 5, 0.018), mat.poly);
    grip.position.set(0, -0.275, 0.035); grip.rotation.x = -0.26;
    grip.castShadow = true;
    this.group.add(grip);

    // trigger guard
    const guardGeo = new RoundedBoxGeometry(0.12, 0.06, 0.055, 4, 0.01);
    const guard = new THREE.Mesh(guardGeo, mat.metal);
    guard.position.set(0, -0.185, -0.015); guard.rotation.x = 0.05;
    this.group.add(guard);
    const trigger = new THREE.Mesh(new RoundedBoxGeometry(0.014, 0.035, 0.035, 4, 0.006), mat.poly);
    trigger.position.set(0, -0.205, -0.025); trigger.rotation.x = 0.05;
    this.group.add(trigger);

    // stock
    const stock = new THREE.Mesh(new RoundedBoxGeometry(0.135, 0.22, 0.24, 5, 0.016), mat.poly);
    stock.position.set(0, -0.095, 0.56); stock.rotation.z = -0.06; stock.rotation.x = 0.05;
    stock.castShadow = true;
    this.group.add(stock);
    const stockPad = new THREE.Mesh(new RoundedBoxGeometry(0.135, 0.062, 0.245, 5, 0.01), mat.poly);
    stockPad.position.set(0, 0.03, 0.67); stockPad.rotation.z = -0.06; stockPad.rotation.x = 0.05;
    this.group.add(stockPad);

    // holo sight assembly
    const sight = new THREE.Group();
    const sightBase = new THREE.Mesh(new RoundedBoxGeometry(0.075, 0.095, 0.16, 4, 0.01), mat.metal);
    sightBase.position.set(0, 0.28, -0.015); sightBase.rotation.z = 0.08;
    sight.add(sightBase);
    const sightFrame = new THREE.Mesh(new RoundedBoxGeometry(0.045, 0.045, 0.045, 4, 0.008), mat.metal);
    sightFrame.position.set(0, 0.345, -0.065); sightFrame.rotation.z = 0.08;
    sight.add(sightFrame);
    const lens = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.038, 0.008), mat.glass);
    lens.position.set(0, 0.345, -0.055); lens.rotation.z = 0.08;
    sight.add(lens);
    const lensBack = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.038, 0.008), mat.glassBack);
    lensBack.position.set(0, 0.345, -0.075); lensBack.rotation.z = 0.08;
    sight.add(lensBack);
    const reticleMat = new THREE.MeshStandardMaterial({ color: 0x39d6ff, emissive: 0x39d6ff, emissiveIntensity: 2.6 });
    const reticleGeo = new THREE.BoxGeometry(0.0045, 0.01, 0.008);
    const reticles = [];
    [[0, -0.009], [0, 0.009], [-0.009, 0], [0.009, 0]].forEach(([cx, cy]) => reticles.push({ x: cx, y: cy, z: -0.003 }));
    const retMesh = new THREE.InstancedMesh(reticleGeo, reticleMat, reticles.length);
    reticles.forEach((p, i) => { d.position.set(p.x, p.y, p.z); d.updateMatrix(); retMesh.setMatrixAt(i, d.matrix); });
    retMesh.instanceMatrix.needsUpdate = true;
    retMesh.position.set(0, 0.345, -0.055); retMesh.rotation.z = 0.08;
    sight.add(retMesh);
    this.group.add(sight);
    this.sightReticle = retMesh;

    // charging handle
    const handle = new THREE.Mesh(new RoundedBoxGeometry(0.024, 0.024, 0.05, 5, 0.008), mat.metal);
    handle.position.set(0.095, 0.25, -0.06); handle.rotation.z = 0.08;
    handle.castShadow = true;
    this.group.add(handle);

    // ── flashlight ────────────────────────────────────────────────
    this.flashlight = new THREE.SpotLight(0xdfefff, 28, 26, Math.PI / 6, 0.22, 1);
    this.flashlight.position.set(0.42, -0.26, -0.78);
    this.flashlight.rotation.copy(this.group.rotation);
    this.flashlight.castShadow = true;
    this.flashlight.shadow.mapSize.set(512, 512);
    this.flashlight.target.position.set(0, 0, -1);
    this.flashlight.visible = false;
    this.scene.add(this.flashlight);

    // ── sounds ──────────────────────────────────────────────────────
    this.sounds = {};
  }

  update(dt, input, state) {
    const { walking, sprinting, crouching } = state;

    // ADS
    const adsTarget = this.ads ? 1 : 0;
    this.adsT = damp(this.adsT ?? 0, adsTarget, 9, dt);

    // idle sway driven by mouse delta
    const { mx, my } = input.mouse ?? { mx: 0, my: 0 };
    this.swayTargetX = (mx * 0.0018) + (sprinting ? 0.02 : 0);
    this.swayTargetY = (my * 0.0014) + (sprinting ? 0.015 : 0);
    this.swayX = damp(this.swayX, this.swayTargetX, 7, dt);
    this.swayY = damp(this.swayY, this.swayTargetY, 7, dt);

    // walk bob
    const bobSpeed = sprinting ? 16 : (crouching ? 9 : 12);
    const bobAmp = sprinting ? 0.018 : (crouching ? 0.008 : 0.012);
    if (walking && !crouching) this.bobT += dt * bobSpeed; else if (this.bobT > 0) this.bobT -= dt * bobSpeed * 0.5;
    this.bobT = clamp(this.bobT, 0, Math.PI * 40);

    // recoil decay
    this.recoilP *= 1 - Math.min(1, dt * 18);
    this.recoilY *= 1 - Math.min(1, dt * 14);
    this.recoilX *= 1 - Math.min(1, dt * 14);
    this.kickZ *= 1 - Math.min(1, dt * 14);

    // reticle fade
    const ret = this.sightReticle;
    if (ret) ret.material.emissiveIntensity = 2.6 + Math.sin(Date.now() * 0.007) * 0.6;

    // muzzle flash decay
    this.muzzleTimer = Math.max(0, this.muzzleTimer - dt);

    const p = this.group.position;
    const r = this.group.rotation;

    // bob
    const bobY = Math.sin(this.bobT) * bobAmp * (sprinting ? 1.3 : 1);
    const bobX = Math.sin(this.bobT * 2) * bobAmp * 0.45 * (sprinting ? 1.5 : 1);

    // position spring
    p.x = damp(p.x, 0.42 + this.swayX + bobX + this.swayTargetX, 14, dt);
    p.y = damp(p.y, -0.34 + bobY + this.swayTargetY + this.recoilP * 0.15, 14, dt);
    p.z = damp(p.z, -0.78 - this.kickZ, 14, dt);

    // rotation spring (recoil pulls up & back, slight roll)
    r.x = damp(r.x, -0.12 - this.recoilP * 0.6 - this.swayY * 0.6, 14, dt);
    r.y = damp(r.y, 0.06 + this.recoilY * 0.7 + this.swayX * 0.5, 14, dt);
    r.z = damp(r.z, 0.14 + this.recoilX * 0.4, 14, dt);

    // scale punch on fire
    const scale = 1 - this.kickZ * 0.03;
    this.group.scale.setScalar(damp(this.group.scale.x, scale, 22, dt));

    // ADS zoom handled by camera FOV in main
    state.fovTarget = this.ads ? 34 : 60;

    // reload sequence
    if (this.reloading) {
      this.reloadTimer += dt;
      const rt = this.reloadTimer;
      // tilt down during first third, then mag swap, then up + bolt
      p.y += Math.sin(Math.min(rt * 4, Math.PI)) * 0.14;
      if (rt > 0.55 && rt < 0.7 && !this._magDropped) {
        this._magDropped = true;
        // visual: magazine removed, new inserted via scale flash handled below
      }
      if (rt > 1.0 && rt < 1.1 && !this._boltPulled) {
        this._boltPulled = true;
        this.audio.metalClack(1);
      }
      if (rt >= 1.25) {
        this.reloading = false;
        this.reloadTimer = 0;
        this._magDropped = false;
        this._boltPulled = false;
        const need = this.maxAmmo - this.mag;
        const refill = Math.min(need, this.reserve);
        this.mag += refill;
        this.reserve -= refill;
        this.dry = false;
        state.onAmmoChange();
      }
    }
    state.mag = this.mag; state.reserve = this.reserve;
    state.ads = this.ads;
    state.recoil = this.recoilP;
  }

  setADS(v) { this.ads = !!v; }

  /** Fire attempt. Returns true if a shot was fired. */
  fire() {
    if (this.reloading || this.dry) {
      return false;
    }
    const t = performance.now() * 0.001;
    if (t - this.lastShot < 0.09) return false; // ~11 rps
    this.lastShot = t;
    this.mag--;
    this.lastShotTime = t;

    // recoil impulse
    this.recoilP += 0.014 + Math.random() * 0.006;
    this.recoilY += (Math.random() - 0.5) * 0.012;
    this.recoilX += (Math.random() - 0.5) * 0.008;
    this.kickZ += 0.035;

    this.audio.shot();
    this.fx.muzzleFlash(this._muzzleWorldPos(), this.ads ? 0.75 : 1);
    this.muzzleTimer = 0.09;

    if (this.mag <= 0) {
      this.dry = true;
      if (this.reserve > 0) this.reload();
    }
    return true;
  }

  _muzzleWorldPos() {
    const p = new THREE.Vector3(0, 0.26, -0.845);
    p.applyQuaternion(this.group.quaternion);
    p.add(this.group.position);
    p.applyQuaternion(this.camera.quaternion);
    p.add(this.camera.position);
    return p;
  }

  reload() {
    if (this.reloading || this.mag >= this.maxAmmo || this.reserve <= 0) return;
    this.reloading = true;
    this.reloadTimer = 0;
    this.audio.metalClack(1.1);
    this.group.position.y += 0;
    // play reload sounds staggered
    const t = performance.now() * 0.001;
    setTimeout(() => this.audio.metalClack(0.95), 260);
    setTimeout(() => this.audio.shellDrop(), 330);
    setTimeout(() => this.audio.metalClack(1.05), 620);
  }

  get recoilAngles() { return { p: this.recoilP, y: this.recoilY, x: this.recoilX }; }

  drawUI(ctx, w, h) { /* overlay handled by main */ }
}
