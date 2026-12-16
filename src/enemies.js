import * as THREE from 'three';
import { rand, randInt } from './util.js';

/**
 * Sky combat enemies — small drone aircraft that patrol & strafe the player.
 * States: PATROL → ENGAGE → STAGGER → DEAD.
 */
export class EnemyManager {
  constructor(scene, audio, fx, world) {
    this.scene = scene;
    this.audio = audio;
    this.fx = fx;
    this.world = world;
    this.enemies = [];
    this.tracers = [];
    this.spawnPool = [];
  }

  init() {
    // fuselage
    this.bodyGeo = new THREE.CylinderGeometry(0.14, 0.06, 0.9, 8);
    this.bodyGeo.rotateX(Math.PI / 2);
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: 0x11161d, metalness: 0.85, roughness: 0.25,
      emissive: 0x2b333c, emissiveIntensity: 0.5,
    });

    // wing
    this.wingGeo = new THREE.BoxGeometry(0.75, 0.035, 1.4);
    this.wingMat = new THREE.MeshStandardMaterial({ color: 0x0b0e13, metalness: 1.0, roughness: 0.3 });

    // cockpit glass
    this.glassGeo = new THREE.SphereGeometry(0.11, 12, 10);
    this.glassMat = new THREE.MeshStandardMaterial({
      color: 0x000000, emissive: 0x4aa3ff, emissiveIntensity: 4, roughness: 0.1, transparent: true, opacity: 0.55,
    });

    // tracer
    this.tracerGeo = new THREE.CylinderGeometry(0.006, 0.001, 0.9, 6);
    this.tracerGeo.rotateX(Math.PI / 2);
    this.tracerGeo.translate(0, 0, -0.45);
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

    const body = new THREE.Mesh(this.bodyGeo, this.materialFor(heavy));
    body.castShadow = true;
    g.add(body);

    const wing = new THREE.Mesh(this.wingGeo, this.wingMat.clone());
    wing.position.y = 0;
    g.add(wing);
    const wing2 = new THREE.Mesh(this.wingGeo, this.wingMat.clone());
    wing2.position.y = 0; wing2.rotation.z = Math.PI / 2;
    g.add(wing2);

    const cockpit = new THREE.Mesh(this.glassGeo, this.glassMat.clone());
    cockpit.position.z = 0.05;
    g.add(cockpit);

    g.position.copy(pos);
    g.scale.setScalar(heavy ? 1.5 : 1.0);

    const drone = {
      mesh: g, body, wing, cockpit, heavy,
      pos: pos.clone(), vel: new THREE.Vector3(),
      state: 'PATROL', stateT: 0,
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
    const r = 14 + Math.random() * 22;
    const h = 40 + Math.random() * 60;
    d.target.set(d.pos.x + Math.cos(ang) * r, h, d.pos.z + Math.sin(ang) * r);
  }

  update(dt, player, onPlayerDamage) {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const d = this.enemies[i];
      if (!d.alive) {
        if (d.state === 'DEAD' && d.stateT > 2) {
          this.scene.remove(d.mesh);
          d.mesh.traverse((o) => {
            if (o.geometry) o.geometry.dispose();
            if (o.material) {
              if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
              else o.material.dispose();
            }
          });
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

      if (d.hp <= 0 && d.state !== 'DEAD') {
        d.state = 'DEAD'; d.stateT = 0; d.alive = false;
        d.mesh.traverse((o) => { if (o.material) o.material.emissiveIntensity = 0; });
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

      const LOS = dist < 26 && dist > 1.2 && this._LOS(p, player.position);
      if (d.state !== 'ENGAGE' && LOS && d.stateT > 1) d.state = 'ENGAGE';
      else if (d.state === 'ENGAGE' && (!LOS || dist > 34)) d.state = 'PATROL';
      else if (dist < 4 && d.state === 'ENGAGE') d.state = 'STAGGER';
      else if (d.state === 'PATROL' && dist < 18 && !LOS) d.state = 'PATROL';
      if (wasState !== d.state) { d.stateT = 0; d.shootT = 0; }

      // movement — flying
      const speed = d.state === 'ENGAGE' ? (d.heavy ? 2.4 : 3.2) : 1.4;
      let steer = new THREE.Vector3();
      if (d.state === 'PATROL') {
        steer = d.target.clone().sub(p);
        const dt2 = steer.length();
        if (dt2 < 2) this._patrolPoint(d);
        else steer.normalize();
      } else if (d.state === 'ENGAGE') {
        const standoff = d.heavy ? 11 : 8.5;
        const side = Math.sign(Math.random() - 0.5) * ((d.stateT % 4) > 2 ? 1 : -1);
        const perp = new THREE.Vector3(-dirEye.z, 0, dirEye.x);
        const ideal = player.position.clone().add(dirEye.multiplyScalar(standoff)).add(perp.multiplyScalar(side * 2.5));
        steer = ideal.sub(p).normalize();
        // keep some altitude difference
        steer.y += (player.position.y + 6 - p.y) * 0.5;
      } else if (d.state === 'STAGGER') {
        steer = new THREE.Vector3(0, 0, 0);
      }

      // apply movement with damping
      d.vel.addScaledVector(steer, speed * dt * 3);
      d.vel.multiplyScalar(Math.pow(0.85, dt * 60));
      p.addScaledVector(d.vel, dt);

      // face movement direction
      if (d.vel.lengthSq() > 0.0001) {
        d.mesh.lookAt(p.clone().add(d.vel));
        d.mesh.rotateY(Math.PI / 2);
      }
      d.mesh.position.copy(p);

      // shooting
      if (d.state === 'ENGAGE' && LOS) {
        d.shootT += dt;
        if (d.shootT > 1.1) {
          d.shootT = 0;
          this._shoot(d, player.position);
        }
      }
    }

    // tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const tr = this.tracers[i];
      tr.pos.addScaledVector(tr.dir, tr.speed * dt);
      tr.life -= dt;
      tr.mesh.position.copy(tr.pos);
      tr.mesh.lookAt(tr.pos.clone().add(tr.dir));
      tr.mesh.material.opacity = tr.life;
      if (tr.life <= 0) {
        this.scene.remove(tr.mesh);
        tr.mesh.geometry.dispose();
        tr.mesh.material.dispose();
        this.tracers.splice(i, 1);
      }
    }
  }

  _LOS(a, b) {
    // simple: check distance only for sky combat (no terrain blocking mostly)
    return a.distanceTo(b) < 26;
  }

  _shoot(d, target) {
    const from = d.mesh.position.clone().add(new THREE.Vector3(0, 0, -0.5));
    const dir = new THREE.Vector3().subVectors(target, from).normalize();
    // slight inaccuracy
    dir.applyAxisAngle(new THREE.Vector3(1, 0, 0), (Math.random() - 0.5) * 0.15);
    dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), (Math.random() - 0.5) * 0.15);
    dir.normalize();

    const tr = new THREE.Mesh(this.tracerGeo, this.tracerMat.clone());
    tr.position.copy(from);
    this.scene.add(tr);
    this.tracers.push({ mesh: tr, pos: from.clone(), dir, speed: 22, life: 1.2 });
  }

  damage(entity, dmg, hitPos, dir) {
    entity.hp -= dmg;
    entity.damageTimer = 0.25;
    if (entity.hp <= 0) return true;
    return false;
  }
}
