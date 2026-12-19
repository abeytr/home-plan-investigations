import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadConfig, loadRegistry } from './config.js';
import { MaterialLibrary } from './materials.js';
import { buildStructure, buildEnvironment } from './structure.js';
import { buildFurniture } from './furniture.js';
import { Navigator } from './navigation.js';
import { UI } from './ui.js';

const params = new URLSearchParams(location.search);
const low = params.get('quality') === 'low';
const touch = matchMedia('(pointer: coarse)').matches;
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || params.has('live');

const canvas = document.getElementById('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  document.querySelector('#loading .msg').textContent = 'Sorry — this browser could not start 3D (WebGL is unavailable).';
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, low ? 1 : 2));
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = !low;
renderer.shadowMap.type = THREE.PCFShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 2500);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 1.0;

const hemi = new THREE.HemisphereLight(0xfff4e6, 0xd9cab4, 0.8);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0da, 2.2);
sun.castShadow = !low;
sun.shadow.mapSize.set(touch ? 1024 : 2048, touch ? 1024 : 2048);
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
Object.assign(sun.shadow.camera, { left: -36, right: 36, top: 36, bottom: -36, near: 1, far: 260 });
scene.add(sun, sun.target);

const nav = new Navigator({ camera, dom: canvas, scene });
const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
nav.reducedMotion = motionQuery.matches;
motionQuery.addEventListener?.('change', (e) => { nav.reducedMotion = e.matches; });
let world = null;
let targetFov = 60;
let homeId = null, homeBase = null, registry = null;

const ui = new UI({
  nav,
  onToggleMode: () => (nav.mode === 'dollhouse' ? nav.enterWalk() : nav.enterDollhouse()),
  onShare: share,
});
nav.inputBlocked = () => ui.modalOpen();

nav.on('mode', (m) => {
  ui.setMode(m);
  setCeilings(m !== 'dollhouse');
  targetFov = m === 'dollhouse' ? nav.dollFov() : walkFov();
});
nav.on('ceilings', (on) => { setCeilings(on); targetFov = walkFov(); });

function setCeilings(on) {
  if (!world) return;
  world.structure.ceilingGroup.visible = on;
  const ground = world.env.getObjectByName('ground');
  if (ground) ground.visible = on;
}

function walkFov() {
  const aspect = camera.aspect || 1;
  const v = (2 * Math.atan(Math.tan((80 * Math.PI) / 360) / aspect) * 180) / Math.PI;
  return Math.max(55, Math.min(92, v));
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  targetFov = nav.mode === 'dollhouse' ? nav.dollFov() : walkFov();
  camera.fov = targetFov;
  camera.updateProjectionMatrix();
  nav.refit();
}
window.addEventListener('resize', resize);

function disposeWorld(w) {
  w.root.traverse((o) => { if (o.isMesh && w.ownedGeometries.has(o.geometry)) o.geometry.dispose(); });
  w.furniture.dispose();
  w.lib.dispose();
}

function build(cfg) {
  const lib = new MaterialLibrary(cfg.finishes, renderer);
  const structure = buildStructure(cfg, lib);
  const furniture = buildFurniture(cfg, lib);
  const env = buildEnvironment(cfg);
  const root = new THREE.Group();
  root.add(structure.group, structure.ceilingGroup, furniture.group, env);
  const ownedGeometries = new Set();
  [structure.group, structure.ceilingGroup, env].forEach((g) => g.traverse((o) => o.isMesh && ownedGeometries.add(o.geometry)));
  if (world) { scene.remove(world.root); disposeWorld(world); }
  scene.add(root);
  world = { root, lib, structure, furniture, env, cfg, ownedGeometries };

  const b = structure.bounds;
  const center = new THREE.Vector3((b.x1 + b.x2) / 2, 0, (b.z1 + b.z2) / 2);
  const dir = new THREE.Vector3(...cfg.environment.sunDirection).normalize();
  sun.position.copy(center).addScaledVector(dir, 110);
  sun.target.position.copy(center);
  sun.intensity = cfg.environment.sunIntensity;
  sun.shadow.camera.updateProjectionMatrix();

  const solidMeshes = [];
  structure.group.traverse((o) => { if (o.isMesh && o.userData.kind === 'wall' && !o.material.transparent) solidMeshes.push(o); });
  furniture.group.traverse((o) => { if (o.isMesh && o.userData.kind === 'furniture' && !o.material.transparent) solidMeshes.push(o); });
  solidMeshes.push(...structure.doorMeshes);
  nav.setWorld({ cfg, colliders: structure.colliders, floorMeshes: structure.floorMeshes, solidMeshes, bounds: b });
  ui.setWorld(cfg, structure, [...cfg.problems, ...lib.problems, ...furniture.problems]);
  setCeilings(nav.mode !== 'dollhouse');
}

// Dollhouse camera from a shared link: cam=x,y,z,targetX,targetY,targetZ
function parseCam(str) {
  if (!str) return null;
  const v = str.split(',').map(Number);
  if (v.length !== 6 || !v.every(Number.isFinite)) return null;
  const pos = new THREE.Vector3(v[0], v[1], v[2]), target = new THREE.Vector3(v[3], v[4], v[5]);
  const d = pos.distanceTo(target);
  if (pos.y < 3 || d < nav.orbit.minDistance || d > nav.orbit.maxDistance || target.length() > 200) return null;
  return { pos, target };
}

// Apply a shared link: #at=x,z,yaw[,pitch]  #room=id  #view=dollhouse[&cam=…]. Returns true if it chose
// where to look. A malformed or stale link never breaks loading — it just falls back to the entrance.
function applyHash(cfg) {
  try {
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get('view') === 'dollhouse') {
      if (nav.mode !== 'dollhouse' && nav.mode !== 'transition') nav.goTo(cfg.start.x, cfg.start.z, cfg.start.facing);
      nav.enterDollhouse(parseCam(h.get('cam')));
      return true;
    }
    const at = h.get('at');
    if (at) {
      const [x, z, yaw, pitch] = at.split(',').map(Number);
      const spot = [x, z].every(Number.isFinite) ? nav.snapToWalkable(x, z) : null;
      if (spot) { nav.goTo(spot.x, spot.z, Number.isFinite(yaw) ? yaw : 0, Number.isFinite(pitch) ? pitch : 0); return true; }
    }
    const id = h.get('room');
    const room = id && Object.hasOwn(cfg.roomById, id) ? cfg.roomById[id] : null;
    if (room) { nav.goTo(room.view.x, room.view.z, room.view.facing, room.view.pitch); return true; }
  } catch (e) {
    console.warn('Ignoring a link I could not read:', e);
  }
  return false;
}

// Shareable link. The default home lives at the site root; other homes get their own page
// (homes/<id>/, which carries that home's link-preview tags and forwards to ?home=<id>).
function shareBase() {
  const dir = location.pathname.replace(/[^/]*$/, '');
  return `${location.origin}${dir}${homeId && homeId !== registry.default ? `homes/${homeId}/` : ''}`;
}

async function share() {
  const p = nav.pose();
  const base = shareBase();
  let hash;
  if (p.mode === 'dollhouse') hash = `view=dollhouse&cam=${[...p.cam.toArray(), ...p.target.toArray()].map((v) => v.toFixed(1)).join(',')}`;
  else {
    const room = world.cfg.roomAt(p.x, p.z);
    hash = `at=${p.x.toFixed(1)},${p.z.toFixed(1)},${Math.round(p.yaw)}${Math.abs(p.pitch) >= 1 ? `,${Math.round(p.pitch)}` : ''}${room ? `&room=${room.id}` : ''}`;
  }
  const url = `${base}#${hash}`;
  history.replaceState(null, '', `#${hash}`);
  const data = { title: document.title, text: world.cfg.home?.shareText || 'Take a walk through this home in 3D', url };
  if (navigator.share && touch) {
    try { await navigator.share(data); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(url); ui.toast('Link copied — paste it to share this exact view'); }
  catch { window.prompt('Copy this link to share:', url); }
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  nav.update(dt);
  if (Math.abs(camera.fov - targetFov) > 0.05) { camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-dt * 5)); camera.updateProjectionMatrix(); }
  if (world) {
    const autoDist = world.cfg.settings.autoDoorDistance;
    for (const d of world.structure.doors) {
      if (d.state === 'auto') d.target = nav.mode !== 'walk' ? 1 : Math.hypot(nav.pos.x - d.x, nav.pos.z - d.z) < autoDist ? 1 : 0;
      d.current += (d.target - d.current) * (1 - Math.exp(-dt * 3));
      d.pivot.rotation.y = d.base + d.open * d.current;
    }
    for (const s of world.furniture.spinners) s.rotation.y += s.userData.spin * dt;
  }
  ui.update();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// Which home to show: ?home=<id> if it is listed in homes/index.json, otherwise the default one.
function pickHome(reg) {
  const ids = (reg.homes || []).map((h) => h.id);
  const asked = params.get('home');
  const id = asked && ids.includes(asked) ? asked : reg.default && ids.includes(reg.default) ? reg.default : ids[0];
  if (!id) throw new Error('homes/index.json lists no homes');
  return id;
}

function applyHomeMeta(home) {
  if (!home) return;
  if (home.title) document.title = home.title;
  ui.setIntro(home.intro);
}

async function boot() {
  let cfg;
  try {
    registry = await loadRegistry();
    homeId = pickHome(registry);
    homeBase = `./homes/${homeId}/`;
    cfg = await loadConfig(homeBase);
    applyHomeMeta(cfg.home);
    build(cfg);
  } catch (e) {
    console.error(e);
    ui.fatal(`Could not build the home: ${e.message}`);
    return;
  }
  resize();
  nav.goTo(cfg.start.x, cfg.start.z, cfg.start.facing);
  ui.setMode('walk');
  applyHash(cfg);
  requestAnimationFrame(frame);
  ui.loaded();
  ui.maybeShowHelp(/(^|[#&])(at|room|view)=/.test(location.hash));
  window.addEventListener('hashchange', () => { ui.closeAll(); applyHash(world.cfg); });

  if (local) {
    setInterval(async () => {
      try {
        const next = await loadConfig(homeBase);
        if (next.signature === world.cfg.signature) return;
        const pose = nav.pose();
        build(next);
        applyHomeMeta(next.home);
        if (pose.mode === 'walk') nav.goTo(pose.x, pose.z, pose.yaw, pose.pitch);
        ui.toast('Reloaded from config');
      } catch (e) {
        ui.setProblems([e.message]);
      }
    }, 1500);
  }

  // Small debugging / automation hook (used by tests and handy for AI-driven edits)
  window.home = {
    nav, camera, renderer,
    home: () => homeId,
    cfg: () => world.cfg,
    goTo: (x, z, yaw, pitch) => nav.goTo(x, z, yaw, pitch),
    room: (id) => { const r = world.cfg.roomById[id]; if (r) nav.goTo(r.view.x, r.view.z, r.view.facing, r.view.pitch); return !!r; },
    walkTo: (x, z) => nav.walkTo(x, z),
    dollhouse: () => nav.enterDollhouse(),
    walk: () => nav.enterWalk(),
    stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures }),
  };
}

boot();
