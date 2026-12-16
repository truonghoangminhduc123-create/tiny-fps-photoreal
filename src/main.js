import * as THREE from 'three';
import { AudioEngine } from './audio.js';
import { FX } from './fx.js';
import { World } from './world.js';
import { Weapon } from './weapon.js';
import { EnemyManager } from './enemies.js';

const QUALITY = { 0: { ssao: false, bloom: false, dof: false, smaa: false, shadow: 0 },
                  1: { ssao: false, bloom: true,  dof: false, smaa: false, shadow: 512 },
                  2: { ssao: true,  bloom: true,  dof: false, smaa: true,  shadow: 1024 },
                  3: { ssao: true,  bloom: true,  dof: true,  smaa: true,  shadow: 2048 } };

let quality = 3;
let state = {
  hp: 100, maxHp: 100, armor: 0, maxArmor: 0,
  mag: 30, reserve: 180,
  onAmmoChange: () => {},
};

const canvas = document.getElementById('view');
const dbg = document.createElement('div');
dbg.id = 'dbg'; dbg.style.cssText = 'position:fixed;top:10px;left:10px;z-index:99999;background:rgba(0,0,0,.85);color:#0f0;font-family:monospace;font-size:11px;padding:8px;max-height:320px;overflow:auto;pointer-events:none;border:1px solid #0f0';
document.body.appendChild(dbg);
let _logs = [];
function _dbg(s){ _logs.push(s); if(_logs.length>24) _logs.shift(); dbg.textContent = _logs.join('\n'); }
window.__ERRORS = [];
const _fmt = (a) => a.map(x => {
  if (typeof x === 'string') return x;
  if (x && typeof x.stack === 'string') return x.stack;
  try { return JSON.stringify(x); } catch (e) { return String(x); }
}).join(' ');
const _origErr = console.error.bind(console); const _origWarn = console.warn.bind(console);
console.error = (...a)=>{ const s=_fmt(a); window.__ERRORS.push('ERR: '+s); _origErr(...a); _dbg('ERR: '+s.split('\n')[0]); };
console.warn = (...a)=>{ const s=_fmt(a); window.__ERRORS.push('WRN: '+s); _origWarn(...a); _dbg('WRN: '+s.split('\n')[0]); };
window.onerror = (msg,u,l,c,e)=>{ const st=(e&&e.stack)?e.stack:(msg+' @'+(u||'')+':'+(l||'')); window.__ERRORS.push('JSERR: '+st); _dbg('JSERR: '+msg); return false; };
window.onunhandledrejection = (e)=>{ const st=(e.reason&&e.reason.stack)?e.reason.stack:String(e.reason); window.__ERRORS.push('REJ: '+st); _dbg('REJ: '+st.split('\n')[0]); };

const hud = document.getElementById('hud');
const loading = document.getElementById('loading');
const menu = document.getElementById('menu');
const pause = document.getElementById('pause');
const end = document.getElementById('end');

const audio = new AudioEngine();
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

try {
  const _gl = renderer.getContext();
  window.__GLINFO = {
    vendor: _gl.getParameter(_gl.VENDOR),
    renderer: _gl.getParameter(_gl.RENDERER),
    version: _gl.getParameter(_gl.VERSION),
    glsl: _gl.getParameter(_gl.SHADING_LANGUAGE_VERSION),
  };
  _dbg('GL '+window.__GLINFO.renderer);
} catch (e) { window.__GLINFO = { error: String(e) }; }

// ── capability probe ────────────────────────────────────────────────
function probeRenderer(renderer) {
  const out = { ok: false, pixel: null, glError: 0, error: null };
  try {
    const gl = renderer.getContext();
    const ps = new THREE.Scene();
    const pc = new THREE.PerspectiveCamera(50, 1, 0.1, 10);
    pc.position.set(0, 0, 2);
    const pm = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: 0xff2200 }));
    ps.add(pm);
    renderer.setRenderTarget(null);
    renderer.render(ps, pc);
    const px = new Uint8Array(4);
    gl.readPixels(canvas.width / 2, canvas.height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    out.pixel = [px[0], px[1], px[2], px[3]];
    out.glError = gl.getError();
    out.ok = px[0] > 60 && px[1] < 120 && px[3] === 255;
    pm.geometry.dispose(); pm.material.dispose();
  } catch (e) { out.error = String(e); }
  return out;
}
let ED = document.getElementById('errdump');
if (!ED) { ED = document.createElement('div'); ED.id='errdump'; document.body.appendChild(ED); }
ED.style.display = 'block';
ED.style.color = '#0f0';
ED.style.cssText += ';position:fixed;top:40px;left:10px;z-index:99998;background:rgba(10,0,0,.9);font-family:monospace;font-size:10px;padding:8px;max-height:300px;overflow:auto;pointer-events:none;border:1px solid #f66';
const _qs = new URLSearchParams(location.search);
const PROBE = probeRenderer(renderer);
const SAFE = _qs.has('safe') || !PROBE.ok;
window.__PROBE = PROBE; window.__SAFE = SAFE;
ED.textContent = 'PROBE '+(PROBE.ok?'OK':'FAIL')+' px='+(PROBE.pixel||[]).join(',')+' glErr='+PROBE.glError+' -> '+(SAFE?'SAFE-MODE (no post, no IBL)':'FULL PIPELINE')+'\n'+window.__ERRORS.join('\n---\n');
_dbg('PROBE '+(PROBE.ok?'OK':'FAIL')+' px='+(PROBE.pixel||[]).join(',')+' glErr='+PROBE.glError+' -> '+(SAFE?'SAFE-MODE':'FULL'));
if (SAFE) renderer.shadowMap.enabled = false;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x87CEEB, 0.0022);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 400);
scene.add(camera);

const fx = new FX(renderer, scene, camera, quality, SAFE);
const world = new World(scene, renderer, quality, SAFE);
if (SAFE) {
  scene.add(new THREE.HemisphereLight(0xa8c4e0, 0x22201c, 1.5));
}
const weapon = new Weapon(camera, scene, audio, fx, quality);
const enemies = new EnemyManager(scene, audio, fx, world);

let pointerLocked = false;
let paused = false;
let started = false;
let missionEnded = false;
let built = false;

const playerPos = new THREE.Vector3(0, 55, 0);
const playerVel = new THREE.Vector3(0, 0, -12);
let playerYaw = 0, playerPitch = 0, playerRoll = 0;
let speed = 12;
let boost = 0;
const keys = {};

function $ (id) { return document.getElementById(id); }

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove('show'), 2400);
}

function killfeed(text) {
  const kf = $('killfeed');
  const d = document.createElement('div');
  d.className = 'kf';
  d.textContent = text;
  kf.appendChild(d);
  setTimeout(() => d.remove(), 3400);
}

function bootAudio() { audio.init(); audio.resume(); document.removeEventListener('pointerdown', bootAudio); }
document.addEventListener('pointerdown', bootAudio, { once: true });

window.addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'Escape') { if (started && !missionEnded) togglePause(); }
  if (e.code === 'KeyR') weapon.reload();
  if (e.code === 'KeyG') { window.__gameDirectRender = !window.__gameDirectRender; toast('DIRECT RENDER '+window.__gameDirectRender); }
  if (e.code === 'KeyB') {
    if (scene.getObjectByName('TESTBOX')) scene.remove(scene.getObjectByName('TESTBOX'));
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial({ color: 0xff0000 }));
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    box.position.copy(camera.position).addScaledVector(fwd, -6).add(new THREE.Vector3(0, 1, 0));
    box.name = 'TESTBOX';
    scene.add(box);
    renderer.render(scene, camera);
    const gl = renderer.getContext();
    const px = new Uint8Array(4);
    gl.readPixels(canvas.width / 2, canvas.height / 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    toast('TESTBOX + center px rgba('+px[0]+','+px[1]+','+px[2]+','+px[3]+') cam('+camera.position.x.toFixed(1)+','+camera.position.y.toFixed(1)+','+camera.position.z.toFixed(1)+')');
  }
  if (e.code === 'KeyF') { weapon.flashlight.visible = !weapon.flashlight.visible; audio.metalClack(0.7); }
  if (['Digit1','Digit2','Digit3'].includes(e.code)) { quality = +e.code.slice(-1); fx.setQuality(quality); toast(`QUALITY ${quality}`); }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

window.addEventListener('mousedown', (e) => {
  if (!started || paused || missionEnded || !pointerLocked) return;
  if (e.button === 0) fireWeapon();
  if (e.button === 2) weapon.setADS(true);
});
window.addEventListener('mouseup', (e) => { if (e.button === 2) weapon.setADS(false); });
window.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('mousemove', (e) => {
  if (!pointerLocked || paused) return;
  const s = quality >= 1 ? 0.0016 : 0.0022;
  playerYaw -= e.movementX * s;
  playerPitch -= e.movementY * s;
  playerPitch = Math.max(-Math.PI / 2.1, Math.min(Math.PI / 2.1, playerPitch));
});
window.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === canvas;
  hud.style.pointerEvents = pointerLocked ? 'none' : 'auto';
});
window.addEventListener('pointerlockerror', () => console.warn('pointer lock denied'));

canvas.addEventListener('click', () => {
  if (!started && !menu.classList.contains('hidden')) canvas.requestPointerLock();
});

function togglePause() {
  paused = !paused;
  pause.classList.toggle('hidden', !paused);
  if (paused) { document.exitPointerLock(); pointerLocked = false; }
  else { if (started) canvas.requestPointerLock(); }
}

world.load((prog, stage) => {
  $('load-fill').style.width = `${Math.round(prog * 100)}%`;
  $('load-status').textContent = stage;
  if (prog >= 1) {
    setTimeout(() => {
      loading.classList.add('hidden');
      menu.classList.remove('hidden');
      started = true;
    }, 420);
  }
});

function sweep(x, y, z, h, r) {
  for (const c of world.colliders) {
    if (x > c.min.x - r && x < c.max.x + r &&
        z > c.min.z - r && z < c.max.z + r &&
        y < c.max.y && y + h > c.min.y) return true;
  }
  return false;
}

function fireWeapon() {
  if (!weapon.fire()) return;
  const from = weapon._muzzleWorldPos();
  const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  const hit = traceShot(from, dir, 60);
  fx.spawnTracer(from, hit.pos);
  if (hit.entity) {
    const head = hit.headshot;
    const dead = enemies.damage(hit.entity, head ? 48 : 24, hit.pos, dir);
    audio.hitmarker(head);
    flashHitmarker(head);
    if (dead) {
      toast(headshot ? 'HEADSHOT' : 'ELIMINATED');
      killfeed(headshot ? 'HEADSHOT \u2014 HOSTILE DRONE NEUTRALISED' : 'HOSTILE DRONE NEUTRALISED');
    }
    if (hit.headshot) fx.spawnImpact(hit.pos, hit.normal, 'metal');
    else fx.spawnImpact(hit.pos, hit.normal, 'concrete');
  } else if (hit.pos) {
    fx.spawnImpact(hit.pos, hit.normal, hit.material || 'concrete');
  }
  spawnShellEject();
}

function flashHitmarker(head) {
  const hm = $('hitmarker');
  hm.classList.remove('show', 'kill');
  void hm.offsetWidth;
  hm.classList.add('show');
  if (head) hm.classList.add('kill');
  setTimeout(() => hm.classList.remove('show', 'kill'), 240);
}

function traceShot(from, dir, maxDist) {
  const raycaster = new THREE.Raycaster(from, dir, 0, maxDist);
  const hits = [];
  for (const e of enemies.enemies) {
    if (!e.alive) continue;
    const c = e.mesh.position.clone().add(new THREE.Vector3(0, 0.18, 0));
    const d = from.distanceTo(c);
    if (d > maxDist * 0.9) continue;
    const toCenter = c.clone().sub(from);
    const proj = dir.dot(toCenter);
    if (proj < 0) continue;
    const closest = from.clone().addScaledVector(dir, proj);
    const perp = closest.distanceTo(c);
    if (perp < 0.55) hits.push({ entity: e, dist: d, pos: closest.clone() });
  }
  if (hits.length) {
    hits.sort((a, b) => a.dist - b.dist);
    const h = hits[0];
    const ey = h.entity.mesh.position.y + 0.32;
    const headshot = h.pos.y > ey - 0.14 && h.pos.y < ey + 0.14;
    return { entity: h.entity, pos: h.pos, headshot, normal: dir.clone().negate() };
  }
  const targets = world.hitObjects && world.hitObjects.length ? world.hitObjects : scene.children;
  const worldHits = raycaster.intersectObjects(targets, false);
  const wall = worldHits.find((o) => o.object && o.object.isMesh && !o.object.userData.noHit);
  if (wall) return { pos: wall.point, normal: wall.face ? wall.face.normal : wall.normal, material: wall.object.material ? wall.object.material.userData.mat : 'concrete' };
  return { pos: from.clone().addScaledVector(dir, maxDist), normal: dir.clone().negate() };
}

function spawnShellEject() {
  const dir = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const from = new THREE.Vector3(weapon.group.position.x + 0.2, weapon.group.position.y, weapon.group.position.z - 0.5);
  from.applyQuaternion(camera.quaternion); from.add(camera.position);
  fx.spawnShell(from, dir);
}

let wave = 1;
let waveActive = false;
let spawnIndex = 0;
let kills = 0;
let waveKills = 0;
let extraction = false;

function startWave(n) {
  wave = n; waveActive = true; spawnIndex = 0; waveKills = 0;
  $('wave-label').textContent = `WAVE ${n}`;
  const counts = { 1: 5, 2: 6 };
  const total = counts[n] || 5;
  window._waveTotal = total;
  updateWaveHUD();
  $('objective').textContent = n === 1 ? 'CLEAR THE SKY' : 'REPEL THE COUNTER-ASSAULT';
  $('objective-sub').textContent = `SKY COMBAT — WAVE ${n}`;
  const spawnNext = () => {
    if (!waveActive || spawnIndex >= total) return;
    const heavy = n === 2 && spawnIndex === total - 1;
    const pos = world.enemySpawns[spawnIndex % world.enemySpawns.length];
    enemies.enemies.length;
    enemies.spawn(pos, heavy);
    spawnIndex++;
    setTimeout(spawnNext, 800 + Math.random() * 700);
  };
  spawnNext();
}

function updateWaveHUD() {
  const alive = enemies.enemies.filter((e) => e.alive).length;
  const total = window._waveTotal || 0;
  $('hostiles-left').textContent = Math.max(0, total - waveKills);
}

function checkWaveState() {
  if (!waveActive) return;
  const alive = enemies.enemies.filter((e) => e.alive).length;
  if (alive === 0 && spawnIndex >= window._waveTotal) {
    waveActive = false;
    if (wave === 1) { startWave(2); }
    else { beginExtraction(); }
  }
}

function beginExtraction() {
  extraction = true;
  $('wave-label').textContent = 'EXTRACTION';
  $('objective').textContent = 'REACH THE CLOUD LAYER';
  $('objective-sub').textContent = 'ASCEND TO ALTITUDE 200';
  toast('EXTRACTION INITIATED');
}

function playerTakeDamage(dmg, dir) {
  if (missionEnded) return;
  state.hp -= dmg;
  if (state.hp < 0) state.hp = 0;
  audio.playerHurt();
  fx.damage = Math.min(1, fx.damage + 0.35);
  $('hp-num').textContent = state.hp;
  $('hp-bar').style.width = `${state.hp}%`;
  $('dmg-vignette').classList.add('hit'); setTimeout(() => $('dmg-vignette').classList.remove('hit'), 400);
  if (state.hp <= 0) endMission(false);
}

function endMission(win) {
  missionEnded = true;
  paused = true;
  document.exitPointerLock();
  end.classList.remove('hidden');
  $('end-title').textContent = win ? 'SKY DOMINATED' : 'SHOT DOWN — MISSION FAILED';
  $('end-stats').innerHTML = `<div>HOSTILES NEUTRALISED: ${kills}</div><div>ALTITUDE REACHED: ${Math.round(playerPos.y)}m</div>`;
  audio.explosion();
}

function updateHUD() {
  $('mag').textContent = state.mag;
  $('reserve').textContent = state.reserve;
  $('reload-hint').classList.toggle('hidden', !weapon.reloading);
  if (weapon.reloading) $('reload-hint').textContent = 'RELOADING';
  const cross = $('crosshair');
  cross.style.opacity = weapon.ads ? 0.35 : 1;
}

$('deploy').addEventListener('click', () => {
  bootAudio();
  menu.classList.add('hidden');
  hud.classList.remove('hidden');
  hud.classList.add('live');
  $('loading').classList.add('hidden');
  started = true;
  pointerLocked = true;
  canvas.requestPointerLock();
  if (built) return;
  built = true;
  world.build();
  enemies.init();
  const excluded = new Set();
  weapon.group.traverse((o) => excluded.add(o));
  world.hitObjects = [];
  scene.traverse((o) => { if (o.isMesh && !excluded.has(o) && !o.userData.noHit) world.hitObjects.push(o); });
  startWave(1);
  const meshCount = scene.children.filter((o) => o.isMesh).length;
  toast('GEOMETRY LOADED: '+ meshCount + ' meshes');
  lastTime = performance.now() * 0.001;
  animate();
});
$('resume').addEventListener('click', () => togglePause());
$('restart').addEventListener('click', () => location.reload());
$('again').addEventListener('click', () => location.reload());
document.querySelectorAll('#menu .quality button').forEach((b) => {
  b.addEventListener('click', () => {
    quality = +b.dataset.q;
    document.querySelectorAll('#menu .quality button').forEach((x) => x.classList.toggle('on', +x.dataset.q === quality));
    fx.setQuality(quality);
    if (world.sun) world.sun.shadow.mapSize.set(quality >= 3 ? 2048 : quality === 2 ? 1024 : 512, quality >= 3 ? 2048 : quality === 2 ? 1024 : 512);
  });
});

let lastTime = performance.now() * 0.001;
function animate() {
  if (missionEnded) return;
  const now = performance.now() * 0.001;
  const dt = Math.min(now - lastTime, 0.05);
  lastTime = now;

  if (started && !paused) {
    updateFlight(dt);
    enemies.update(dt, { position: camera.position, velocity: playerVel }, (dmg) => playerTakeDamage(dmg));
    world.update(dt);
    checkWaveState();
    updateHUD();

    if (extraction) {
      const d = Math.abs(playerPos.y - 200);
      $('objective-sub').textContent = `ALTITUDE: ${Math.round(playerPos.y)}m / 200m`;
      if (playerPos.y >= 200) endMission(true);
    }

    // crash into ground
    if (playerPos.y < world.groundY + 6) {
      endMission(false);
    }
  }

  camera.add(weapon.group);
  weapon.group.position.set(0.42, -0.34, -0.78);

  renderer.setClearColor(0x87CEEB, 1);
  if (SAFE || window.__gameDirectRender) renderer.render(scene, camera);
  else fx.render();

  requestAnimationFrame(animate);
}

function updateFlight(dt) {
  const sprint = keys['ShiftLeft'] || keys['ShiftRight'];
  const dive = keys['Space'];

  const camDir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(playerPitch, playerYaw, 0, 'YXZ'));
  camDir.normalize();

  const targetSpeed = sprint ? 24 : (dive ? 17 : 12);
  speed += (targetSpeed - speed) * Math.min(1, dt * 8);
  if (sprint) boost = Math.max(0, boost - dt * 15);

  playerVel.copy(camDir).multiplyScalar(speed);
  playerPos.addScaledVector(playerVel, dt);

  // slight gravity unless diving
  if (!dive) playerPos.y -= 1.6 * dt;

  // roll when turning (bank) — use yaw change as proxy
  const targetRoll = 0; // keep level by default; could add strafe later
  playerRoll += (targetRoll - playerRoll) * Math.min(1, dt * 6);

  camera.position.copy(playerPos);
  camera.quaternion.setFromEuler(new THREE.Euler(playerPitch, playerYaw, playerRoll, 'YXZ'));
  camera.fov = THREE.MathUtils.lerp(camera.fov, weapon.ads ? 32 : 60, dt * 10);
  camera.updateProjectionMatrix();

  weapon.update(dt, { mx: 0, my: 0, walking: true, sprinting: sprint, crouching: false }, state);
  weapon.flashlight.position.copy(camera.position);
  weapon.flashlight.target.position.copy(camera.position).add(camDir.clone().multiplyScalar(26));
  weapon.flashlight.target.updateMatrixWorld();
  fx.update(dt, camera);
}

// initial sizing
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  fx.resize(window.innerWidth, window.innerHeight);
});
