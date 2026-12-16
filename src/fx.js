import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { rand, randInt } from './util.js';

/**
 * Final-grade pass: chromatic aberration, vignette, film grain, scanlines,
 * subtle bleach-bypass contrast and a damage-driven red pulse.
 */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAberration: { value: 0.0016 },
    uVignette: { value: 1.0 },
    uGrain: { value: 0.045 },
    uScan: { value: 0.035 },
    uDamage: { value: 0.0 },
    uSaturation: { value: 1.06 },
    uContrast: { value: 1.045 },
    uResolution: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime, uAberration, uVignette, uGrain, uScan, uDamage, uSaturation, uContrast;
    uniform vec2 uResolution;
    varying vec2 vUv;

    float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }

    void main(){
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float r2 = dot(c, c);

      // barrel-ish chromatic aberration, stronger toward the edges
      float ab = uAberration * (1.0 + r2 * 3.2);
      vec3 col;
      col.r = texture2D(tDiffuse, uv + c * ab).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - c * ab).b;

      // damage pulse
      col = mix(col, vec3(col.r * 1.25, col.g * 0.25, col.b * 0.22), uDamage * 0.55);

      // contrast + saturation (filmic-ish S curve)
      col = (col - 0.5) * uContrast + 0.5;
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, uSaturation);

      // vignette
      float vig = smoothstep(0.92, 0.18, r2 * 1.9);
      col *= mix(1.0, vig, uVignette);

      // film grain (animated, luma-weighted)
      float g = hash(uv * uResolution + fract(uTime) * 137.0) - 0.5;
      col += g * uGrain * (1.2 - l);

      // scanlines / sensor lines
      float sl = sin(uv.y * uResolution.y * 1.6) * 0.5 + 0.5;
      col *= 1.0 - uScan * sl;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class FX {
  constructor(renderer, scene, camera, quality = 3, safe = false) {
    this.safe = safe;
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.quality = quality;
    this.time = 0;
    this.damage = 0;
    this.focusTarget = 12;

    this.ssao = null; this.bokeh = null; this.bloom = null;
    this.grade = null; this.smaa = null;
    this.composer = null; this.renderPass = null;
    if (!safe) {
      this.composer = new EffectComposer(renderer);
      this.renderPass = new RenderPass(scene, camera);
      this.composer.addPass(this.renderPass);

      // SSAO — contact darkening that sells the scale of the space
      try {
        this.ssao = new SSAOPass(scene, camera, window.innerWidth, window.innerHeight);
        this.ssao.kernelRadius = 0.55;
        this.ssao.minDistance = 0.0012;
        this.ssao.maxDistance = 0.14;
        this.composer.addPass(this.ssao);
      } catch (e) { this.ssao = null; }

      // Bokeh depth-of-field — focus pull when aiming
      try {
        this.bokeh = new BokehPass(scene, camera, {
          focus: 12.0, aperture: 0.00075, maxblur: 0.008, width: window.innerWidth, height: window.innerHeight,
        });
        this.composer.addPass(this.bokeh);
      } catch (e) { this.bokeh = null; }

      // Unreal bloom — emissive bleed on lights, muzzle flash, tracers
      try {
        this.bloom = new UnrealBloomPass(
          new THREE.Vector2(window.innerWidth, window.innerHeight), 0.62, 0.72, 0.82);
        this.composer.addPass(this.bloom);
      } catch (e) { this.bloom = null; }

      // film grade — contrast / saturation / vignette / grain / scanlines
      try {
        this.grade = new ShaderPass(GradeShader);
        this.composer.addPass(this.grade);
      } catch (e) { this.grade = null; }

      try { this.composer.addPass(new OutputPass()); } catch (e) { /* optional */ }

      // SMAA — edge antialiasing after the grade
      try {
        this.smaa = new SMAAPass(window.innerWidth, window.innerHeight);
        this.composer.addPass(this.smaa);
      } catch (e) { this.smaa = null; }
    }

    // ── dynamic pools ───────────────────────────────────────────
    this.tracers = [];
    this.impacts = [];
    this.shells = [];
    this.decals = [];
    this.flashes = [];
    this._decalTex = this._makeDecalTexture();

    this.tracerGeo = new THREE.CylinderGeometry(0.012, 0.004, 1, 6, 1, true);
    this.tracerGeo.rotateX(Math.PI / 2);
    this.tracerGeo.translate(0, 0, -0.5);
    this.tracerMat = new THREE.MeshBasicMaterial({
      color: 0xffd08a, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });

    this.shellGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.022, 8);
    this.shellMat = new THREE.MeshStandardMaterial({ color: 0xc9a24a, metalness: 1.0, roughness: 0.32 });

    this.decalMat = new THREE.MeshBasicMaterial({
      map: this._decalTex, transparent: true, opacity: 0.92,
      depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    });
  }

  setQuality(q) {
    this.quality = q;
    if (this.ssao) this.ssao.enabled = q >= 2;
    if (this.bokeh) this.bokeh.enabled = q >= 3;
    if (this.smaa) this.smaa.enabled = q >= 2;
    if (this.bloom) { this.bloom.enabled = q >= 1; this.bloom.strength = q >= 3 ? 0.62 : 0.45; }
    if (this.grade) {
      this.grade.uniforms.uGrain.value = q >= 2 ? 0.045 : 0.02;
      this.grade.uniforms.uScan.value = q >= 2 ? 0.035 : 0.0;
    }
    this.renderer.shadowMap.enabled = this.safe ? false : (q >= 1);
  }

  resize(w, h) {
    if (this.composer) this.composer.setSize(w, h);
    if (this.grade) this.grade.uniforms.uResolution.value.set(w, h);
    if (this.ssao) this.ssao.setSize(w, h);
    if (this.bokeh) { this.bokeh.renderTargetDepth.setSize(w, h); this.bokeh.uniforms.aspect.value = w / h; }
    if (this.smaa) this.smaa.setSize(w, h);
  }

  /** Bullet tracer from muzzle to hit point. */
  spawnTracer(from, to, speed = 340) {
    const len = from.distanceTo(to);
    const mesh = new THREE.Mesh(this.tracerGeo, this.tracerMat.clone());
    mesh.position.copy(from);
    mesh.lookAt(to);
    mesh.scale.set(1, 1, len);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.tracers.push({ mesh, from: from.clone(), to: to.clone(), t: 0, dur: Math.max(0.035, len / speed) });
  }

  /** Impact spark burst + smoke puff at a surface point. */
  spawnImpact(point, normal, material = 'concrete') {
    const color = material === 'metal' ? 0xffd27a : 0xcfc7b4;
    const count = material === 'metal' ? 16 : 11;
    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = point.x; pos[i * 3 + 1] = point.y; pos[i * 3 + 2] = point.z;
      const s = rand(1.4, 6.5);
      vel[i * 3] = (normal.x + rand(-0.9, 0.9)) * s;
      vel[i * 3 + 1] = (normal.y + rand(-0.2, 1.1)) * s;
      vel[i * 3 + 2] = (normal.z + rand(-0.9, 0.9)) * s;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const m = new THREE.PointsMaterial({
      color, size: material === 'metal' ? 0.05 : 0.035, transparent: true, opacity: 1,
      blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: true,
    });
    const pts = new THREE.Points(g, m);
    this.scene.add(pts);
    this.impacts.push({ pts, vel, life: 0, max: rand(0.35, 0.72), gravity: material === 'metal' ? 13 : 9 });

    // smoke / dust puff
    const puff = new THREE.Sprite(new THREE.SpriteMaterial({
      map: FX.smokeTexture(), transparent: true, opacity: 0.34, depthWrite: false,
      color: material === 'metal' ? 0x9aa4b0 : 0x8d8578, blending: THREE.NormalBlending,
    }));
    puff.position.copy(point).addScaledVector(normal, 0.08);
    puff.scale.setScalar(0.14);
    this.scene.add(puff);
    this.flashes.push({ sprite: puff, life: 0, max: 0.7, grow: 1.9 });

    this.spawnDecal(point, normal);
  }

  /** Persistent bullet-hole decal, oriented to the surface. */
  spawnDecal(point, normal) {
    const d = new THREE.Mesh(new THREE.PlaneGeometry(0.13, 0.13), this.decalMat);
    d.position.copy(point).addScaledVector(normal, 0.006);
    d.lookAt(point.clone().add(normal));
    d.rotateZ(rand(0, Math.PI * 2));
    d.renderOrder = 2;
    this.scene.add(d);
    this.decals.push(d);
    if (this.decals.length > 60) {
      const old = this.decals.shift();
      this.scene.remove(old);
      old.geometry.dispose();
    }
  }

  /** Ejected shell casing with simple physics. */
  spawnShell(origin, dir) {
    const s = new THREE.Mesh(this.shellGeo, this.shellMat);
    s.position.copy(origin);
    s.castShadow = false;
    this.scene.add(s);
    this.shells.push({
      mesh: s,
      vel: new THREE.Vector3(dir.x * rand(1.2, 2.4) + rand(-0.4, 0.4), rand(1.4, 2.6), dir.z * rand(1.2, 2.4) + rand(-0.4, 0.4)),
      spin: new THREE.Vector3(rand(-18, 18), rand(-18, 18), rand(-18, 18)),
      life: 0, bounced: 0,
    });
  }

  /** Muzzle flash: brief additive sprite + point light. */
  muzzleFlash(pos, scale = 1) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: FX.flashTexture(), color: 0xffd08a, transparent: true,
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false,
    }));
    s.position.copy(pos);
    s.scale.setScalar(0.36 * scale);
    s.renderOrder = 5;
    this.scene.add(s);
    const light = new THREE.PointLight(0xffb066, 6.5 * scale, 7, 2);
    light.position.copy(pos);
    this.scene.add(light);
    this.flashes.push({ sprite: s, light, life: 0, max: 0.07, grow: 1.6 });
  }

  update(dt, camera) {
    this.time += dt;
    if (this.grade) {
      this.grade.uniforms.uTime.value = this.time;
      this.damage = Math.max(0, this.damage - dt * 1.8);
      this.grade.uniforms.uDamage.value = this.damage;
    }

    if (this.bokeh) {
      const u = this.bokeh.uniforms;
      u.focus.value += (this.focusTarget - u.focus.value) * Math.min(1, dt * 7);
      u.aperture.value = 0.00022 + (1 - Math.min(1, this.focusTarget / 26)) * 0.0008;
    }

    // tracers
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.t += dt;
      const k = Math.min(1, t.t / t.dur);
      t.mesh.position.lerpVectors(t.from, t.to, k);
      t.mesh.material.opacity = 0.95 * (1 - k * 0.65);
      if (k >= 1) {
        this.scene.remove(t.mesh);
        t.mesh.material.dispose();
        this.tracers.splice(i, 1);
      }
    }

    // impact sparks
    for (let i = this.impacts.length - 1; i >= 0; i--) {
      const im = this.impacts[i];
      im.life += dt;
      const p = im.pts.geometry.attributes.position.array;
      for (let k = 0; k < im.vel.length / 3; k++) {
        im.vel[k * 3 + 1] -= im.gravity * dt;
        p[k * 3] += im.vel[k * 3] * dt;
        p[k * 3 + 1] += im.vel[k * 3 + 1] * dt;
        p[k * 3 + 2] += im.vel[k * 3 + 2] * dt;
        if (p[k * 3 + 1] < 0.02) { p[k * 3 + 1] = 0.02; im.vel[k * 3 + 1] *= -0.32; im.vel[k * 3] *= 0.7; im.vel[k * 3 + 2] *= 0.7; }
      }
      im.pts.geometry.attributes.position.needsUpdate = true;
      im.pts.material.opacity = Math.max(0, 1 - im.life / im.max);
      if (im.life >= im.max) {
        this.scene.remove(im.pts);
        im.pts.geometry.dispose(); im.pts.material.dispose();
        this.impacts.splice(i, 1);
      }
    }

    // flashes / puffs
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.life += dt;
      const k = Math.min(1, f.life / f.max);
      f.sprite.material.opacity = (1 - k) * (f.light ? 1 : 0.4);
      f.sprite.scale.setScalar(f.sprite.scale.x * (1 + dt * f.grow * 0.6));
      if (f.light) f.light.intensity = (1 - k) * 6.5;
      if (k >= 1) {
        this.scene.remove(f.sprite);
        f.sprite.material.dispose();
        if (f.light) { this.scene.remove(f.light); f.light.dispose(); }
        this.flashes.splice(i, 1);
      }
    }

    // shells
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const s = this.shells[i];
      s.life += dt;
      s.vel.y -= 17 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.rotation.x += s.spin.x * dt;
      s.mesh.rotation.y += s.spin.y * dt;
      s.mesh.rotation.z += s.spin.z * dt;
      if (s.mesh.position.y < 0.012) {
        s.mesh.position.y = 0.012;
        s.vel.y *= -0.32; s.vel.x *= 0.62; s.vel.z *= 0.62;
        s.spin.multiplyScalar(0.55);
        if (s.bounced === 0) { s.bounced = 1; }
      }
      if (s.life > 6) {
        this.scene.remove(s.mesh);
        this.shells.splice(i, 1);
      }
    }
  }

  render() {
    if (this.safe || !this.composer) { this.renderer.render(this.scene, this.camera); return; }
    this.composer.render();
  }

  static _smokeTex = null;
  static smokeTexture() {
    if (FX._smokeTex) return FX._smokeTex;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(64, 64, 2, 64, 64, 62);
    g.addColorStop(0, 'rgba(255,255,255,0.9)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.28)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    FX._smokeTex = new THREE.CanvasTexture(c);
    return FX._smokeTex;
  }

  static _flashTex = null;
  static flashTexture() {
    if (FX._flashTex) return FX._flashTex;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(64, 64, 1, 64, 64, 62);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,226,150,0.92)');
    g.addColorStop(0.45, 'rgba(255,140,40,0.32)');
    g.addColorStop(1, 'rgba(255,90,20,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
    FX._flashTex = new THREE.CanvasTexture(c);
    return FX._flashTex;
  }

  _makeDecalTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d');
    x.clearRect(0, 0, 128, 128);
    // scorched crater
    const g = x.createRadialGradient(64, 64, 2, 64, 64, 40);
    g.addColorStop(0, 'rgba(6,5,4,0.96)');
    g.addColorStop(0.42, 'rgba(26,22,18,0.85)');
    g.addColorStop(0.72, 'rgba(60,54,46,0.4)');
    g.addColorStop(1, 'rgba(80,74,64,0)');
    x.fillStyle = g; x.beginPath(); x.arc(64, 64, 42, 0, Math.PI * 2); x.fill();
    // radial cracks
    x.strokeStyle = 'rgba(12,10,8,0.75)';
    for (let i = 0; i < 11; i++) {
      const a = Math.random() * Math.PI * 2;
      const len = 12 + Math.random() * 26;
      x.lineWidth = 0.6 + Math.random() * 1.5;
      x.beginPath();
      x.moveTo(64 + Math.cos(a) * 6, 64 + Math.sin(a) * 6);
      x.lineTo(64 + Math.cos(a) * len, 64 + Math.sin(a) * len);
      x.stroke();
    }
    // dust rim
    x.strokeStyle = 'rgba(200,195,180,0.22)';
    x.lineWidth = 3;
    x.beginPath(); x.arc(64, 64, 17, 0, Math.PI * 2); x.stroke();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
}
