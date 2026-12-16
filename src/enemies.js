import * as THREE from 'three';
import { roundedBox } from './util.js';
import { rand, randInt } from './util.js';

/**
 * Security drone — hovering Aegis defence unit.
 * States: IDLE (patrol around spawn) → ALERT (investigate player) → ENGAGE
 * (strafe + leaded tracer fire) → STAGGER (hit reaction) → DEAD (spark burst).
 */
export class EnemyManager {
  constructor(scene, audio, fx, world) {
    this.scene = scene;
    this.audio = audio;
    this.fx = fx;
    this.world = world;
    this.enemies = [];
    this.tracers = [];
    this.quad = null;
    this.quadMat = null;
    this.spawnPool = [];
  }

  init() {
    // drone body: helmet-like shell with a glowing red eye
    const shellGeo = new THREE.SphereGeometry(0.26, 20, 16);
    const shellMat = new THREE.MeshStandardMaterial({
      color: 0x11161d, metalness: 0.82, roughness: 0.28,
      emissive: 0x2b333c, emissiveIntensity: 0.6,
    });
    const ringGeo = new THREE.TorusGeometry(0.31, 0.022, 12, 32);
    const ringMat = new THREE.MeshStandardMaterial({ color: 0x0b0e13, metalness: 1.0, roughness: 0.3 });
    const eyeGeo = new THREE.SphereGeometry(0.09, 14, 10);
    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0x000000, emissive: 0xff2a18, emissiveIntensity: 9, roughness: 0.1,
    });

    this.shellGeo = shellGeo;
    this.ringGeo = ringGeo;
    this.ringMat = ringMat;
    this.eyeGeo = eyeGeo;
    this.eyeMat = eyeMat;

    // tracer projectile geometry
    this.tracerGeo = new THREE.CylinderGeometry(0.008, 0.002, 1, 6);
    this.tracerGeo.rotateX(Math.PI / 2);
    this.tracerGeo.translate(0, 0, -0.5);
    this.tracerMat = new THREE.MeshBasicMaterial({
      color: 0xff2a18, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
  }

  spawn(pos, heavy = false) {
    const drone = this._buildDrone(pos, heavy);
    this.scene.add(drone.mesh);
    this.enemies.push(drone);
    this.audio.droneSpawn();
    return drone;
  }

  _buildDrone(pos, heavy) {
    const g = new THREE.Group();
    const shell = new THREE.Mesh(this.shellGeo, this.materialFor(heavy));
    shell.castShadow = true; shell.receiveShadow = true;
    g.add(shell);

    const ring1 = new THREE.Mesh(this.ringGeo, this.ringMat.clone());
    ring1.position.y = 0.01;
    g.add(ring1);
    const ring2 = new THREE.Mesh(this.ringGeo, this.ringMat.clone());
    ring2.position.y = -0.01; ring2.rotation.x = Math.PI / 2;
    g.add(ring2);

    const eye = new THREE.Mesh(this.eyeGeo, this.eyeMat.clone());
    eye.position.z = 0.265;
    g.add(eye);

    const armGeo = new THREE.BoxGeometry(0.03, 0.07, 0.03);
    const armMat = new THREE.MeshStandardMaterial({ color: 0x2b333c, metalness: 0.9, roughness: 0.3 });
    for (const [ax, ay] of [[0.22, 0.09], [-0.22, 0.09], [0.22, -0.09], [-0.22, -0.09]]) {
      const a = new THREE.Mesh(armGeo, armMat.clone());
      a.position.set(ax, ay, 0);
      g.add(a);
    }

    g.position.copy(pos);
    g.scale.setScalar(heavy ? 1.4 : 1.0);
    shell.castShadow = true;

    const drone = {
      mesh: g, shell, ring1, ring2, eye, heavy,
      pos: pos.clone(), vel: new THREE.Vector3(),
      state: 'IDLE', stateT: 0,
      hp: heavy ? 220 : 100,
      target: pos.clone(),
      patrolT: Math.random() * Math.PI * 4,
      shootT: 0,
      accuracy: heavy ? 0.82 : 0.62,
      damageTimer: 0,
      alive: true,
      score: heavy ? 150 : 100,
    };
    this._patrolPoint(drone);
    return drone;
  }

  materialFor(heavy) {
    return new THREE.MeshStandardMaterial({
      color: heavy ? 0x0e0e10 : 0x14181d,
      metalness: heavy ? 0.86 : 0.82,
      roughness: heavy ? 0.24 : 0.28,
      emissive: 0x181a20, emissiveIntensity: 0.6,
    });
  }

  _patrolPoint(d) {
    const ang = Math.random() * Math.PI * 2;
    const r = 2.6 + Math.random() * 2.2;
    d.target.set(d.pos.x + Math.cos(ang) * r, 1.4, d.pos.z + Math.sin(ang) * r);
  }

  update(dt, player, onPlayerDamage) {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const d = this.enemies[i];
      if (!d.alive) {
        if (d.state === 'DEAD' && d.stateT > 2) {
          this.scene.remove(d.mesh);
          d.mesh.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material) { if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose()); else o.material.dispose(); } });
          this.enemies.splice(i, 1);
        } else {
          d.stateT += dt;
        }
        continue;
      }

      const wasState = d.state;
      d.stateT += dt;
      const p = d.mesh.position;
      const dEye = player.position.clone().sub(p);
      const dist = dEye.length();
      const dirEye = dEye.clone().normalize();

      // state transitions
      if (d.hp <= 0 && d.state !== 'DEAD') {
        d.state = 'DEAD'; d.stateT = 0; d.alive = false;
        d.mesh.traverse((o) => { if (o.material) o.material.emissiveIntensity = 0; });
        const shellGeoP = d.shell.geometry;
        d.mesh.rotation.x += Math.PI / 4;
        this.fx.explosion();
        this.fx.spawnImpact(p.clone().add(new THREE.Vector3(0, 0.2, 0)), new THREE.Vector3(0, 1, 0), 'metal');
        const heavy = d.heavy;
        for (let j = 0; j < (heavy ? 24 : 14); j++) {
          const mx = (Math.random() - 0.5) * 0.14, my = Math.random() * 0.14 + 0.08, mz = (Math.random() - 0.5) * 0.14;
          this.fx.spawnImpact(p.clone(), new THREE.Vector3(mx, my, mz).normalize(), 'metal');
        }
        this.audio.explosion();
        continue;
      }

      const LOS = dist < 24 && dist > 1.2 && this._LOS(p, player.position);
      if (d.state !== 'ENGAGE' && LOS && d.stateT > 1) d.state = 'ENGAGE';
      else if (d.state === 'ENGAGE' && (!LOS || dist > 30)) d.state = 'IDLE';
      else if (dist < 3.5 && d.state === 'ENGAGE') d.state = 'STAGGER';
      else if (d.state === 'IDLE' && dist < 14 && !LOS) d.state = 'ALERT';
      else if (d.state === 'ALERT' && dist > 18) d.state = 'IDLE';
      if (wasState !== d.state) { d.stateT = 0; d.shootT = 0; }

      // movement
      const speed = d.state === 'ENGAGE' ? (d.heavy ? 2.6 : 3.4) : 1.6;
      let steer = new THREE.Vector3();
      if (d.state === 'IDLE') {
        steer = d.target.clone().sub(p);
        const dt2 = steer.length();
        if (dt2 < 0.7) this._patrolPoint(d);
        else steer.normalize();
      } else if (d.state === 'ALERT') {
        const ang = d.stateT * 2.3;
        steer = d.pos.clone().add(new THREE.Vector3(Math.cos(ang) * 1.6, 0, Math.sin(ang) * 1.6)).sub(p);
        steer.y = 0;
        if (steer.length() > 0.01) steer.normalize();
      } else if (d.state === 'ENGAGE') {
        // strafe around player at standoff distance
        const standoff = d.heavy ? 9 : 6.5;
        const side = Math.sign((Math.random() - 0.5)) * ((d.stateT % 4) > 2 ? 1 : -1);
        const perp = new THREE.Vector3(-dirEye.z, 0, dirEye.x);
        const ideal = player.position.clone().add(dirEye.multiplyScalar(standoff)).add(perp.multiplyScalar(side * 2.2));
        steer = ideal.sub(p); steer.y = 0;
        const d3 = steer.length();
        if (d3 > 0.01) steer.normalize();
      } else if (d.state === 'STAGGER') {
        steer = new THREE.Vector3((Math.random() - 0.5) * 0.5, 0, (Math.random() - 0.5) * 0.5);
      }

      // collision-ish: avoid walls lightly by sliding (simple)
      steer.y = 0;
      const move = steer.clone().multiplyScalar(speed * dt);
      const nx = p.x + move.x;
      if (!this._blocked(nx, p.y, p.z, d.heavy ? 0.42 : 0.34)) p.x = nx;
      const nz = p.z + move.z;
      if (!this._blocked(p.x, p.y, nz, d.heavy ? 0.42 : 0.34)) p.z = nz;

      // hover bob
      p.y = d.pos.y + Math.sin(Date.now() * 0.0022 + i) * 0.07;

      // look at player
      d.mesh.lookAt(player.position.clone().add(dirEye.multiplyScalar(0.9)));

      // firing
      if (d.state === 'ENGAGE' && LOS && d.shootT > (d.heavy ? 1.35 : 0.95)) {
        d.shootT = 0;
        const start = p.clone().add(new THREE.Vector3(0, 0.05, 0.3));
        const aim = player.position.clone().add(player.velocity ? player.velocity.clone().multiplyScalar(0.35) : new THREE.Vector3());
        const travel = aim.clone().sub(start).length();
        const tTime = travel / 620;
        const lead = new THREE.Vector3().copy(player.velocity).multiplyScalar(tTime * 0.85);
        const fireDir = aim.clone().add(lead).sub(start).normalize();
        const spread = 1 - d.accuracy;
        const err = new THREE.Vector3(
          (Math.random() - 0.5) * spread * 0.7,
          (Math.random() - 0.5) * spread * 0.7,
          (Math.random() - 0.5) * spread * 0.7
        ).normalize();
        fireDir.add(err).normalize();

        this.fx.tracerPool ? null : null;
        const shotMat = new THREE.MeshBasicMaterial({
          color: 0xff2a18, transparent: true, opacity: 0.95,
          blending: THREE.AdditiveBlending, depthWrite: false,
        });
        const shot = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.0015, 1, 5), shotMat);
        shot.rotation.x = Math.PI / 2;
        shot.position.copy(start);
        shot.lookAt(start.clone().add(fireDir));
        shot.scale.set(1, 1, 0.04);
        this.scene.add(shot);
        this.tracers.push({ mesh: shot, from: start.clone(), to: start.clone().add(fireDir.multiplyScalar(42)), t: 0, dur: 0.05, dmg: d.heavy ? 34 : 24, owner: d });
        this.audio.enemyShot(dist);
        d.mesh.traverse((o) => { if (o.material) o.material.emissiveIntensity = 14; });
        setTimeout(() => { d.mesh.traverse((o) => { if (o.material) o.material.emissiveIntensity = d.heavy ? 0.6 : 0.6; }); }, 90);
      }
      d.shootT += dt;

      // eye pulse
      const eyePulse = 6 + Math.sin(Date.now() * 0.004 + i * 3) * 2 + (d.state === 'ENGAGE' ? 12 : 0);
      d.eye.material.emissiveIntensity = eyePulse;
      d.ring1.material.emissiveIntensity = eyePulse * 0.15;
      d.ring2.material.emissiveIntensity = eyePulse * 0.15;
    }

    // tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.t += dt;
      const k = Math.min(1, tr.t / tr.dur);
      tr.mesh.position.lerpVectors(tr.from, tr.to, k);
      tr.mesh.material.opacity = 0.95 * (1 - k);
      if (k >= 1) {
        // hit check vs player
        const hitPos = tr.mesh.position;
        const pDist = hitPos.distanceTo(player.position);
        if (pDist < 1.1) {
          if (onPlayerDamage) onPlayerDamage(tr.dmg);
          this.fx.spawnImpact(hitPos, new THREE.Vector3(0, 1, 0), 'metal');
        }
        this.scene.remove(tr.mesh);
        tr.mesh.material.dispose();
        this.tracers.splice(i, 1);
      }
    }
  }

  _blocked(x, y, z, r) {
    for (const c of this.world.colliders) {
      if (x > c.min.x - r && x < c.max.x + r &&
          y > c.min.y - r && y < c.max.y + r &&
          z > c.min.z - r && z < c.max.z + r) return true;
    }
    return false;
  }

  _LOS(a, b) {
    // cheap raycast against walls using colliders
    const dir = b.clone().sub(a);
    const len = dir.length();
    dir.normalize();
    const steps = Math.ceil(len / 0.28);
    const p = new THREE.Vector3().copy(a);
    for (let i = 1; i < steps; i++) {
      p.copy(a).addScaledVector(dir, i * 0.28);
      for (const c of this.world.colliders) {
        if (p.x > c.min.x && p.x < c.max.x && p.z > c.min.z && p.z < c.max.z && p.y > c.min.y + 0.15 && p.y < c.max.y - 0.15) return false;
      }
    }
    return true;
  }

  damage(drone, dmg, hitPos, dir) {
    if (!drone.alive) return;
    drone.hp -= dmg;
    drone.damageTimer = 0.18;
    if (drone._baseColor === undefined) drone._baseColor = drone.shell.material.color.getHex();
    drone.shell.material.color.setHex(drone.heavy ? 0x2a1a18 : 0x331a18);
    setTimeout(() => { drone.shell.material.color.setHex(drone._baseColor); }, 150);
    if (drone.hp <= 0) {
      drone.hp = 0;
      drone.state = 'DEAD'; drone.stateT = 0; drone.alive = false;
      this.fx.explosion();
      this.audio.explosion();
      // burst debris
      const p = drone.mesh.position.clone().add(new THREE.Vector3(0, 0.2, 0));
      for (let j = 0; j < (drone.heavy ? 24 : 14); j++) {
        const mx = (Math.random() - 0.5) * 0.16, my = Math.random() * 0.14 + 0.06, mz = (Math.random() - 0.5) * 0.16;
        this.fx.spawnImpact(p, new THREE.Vector3(mx, my, mz).normalize(), 'metal');
      }
      return true; // dead
    }
    drone.state = 'STAGGER'; drone.stateT = 0;
    return false;
  }

  spawnDead(drone) {
    // kept for API parity; death handled inline
  }

  remove(drone) {
    drone.alive = false;
  }
}
