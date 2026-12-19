// Walk mode (first person, drag to look, click/tap the floor to take one smooth step toward it, WASD / joystick),
// wall collision, grid path-finding, and the Dollhouse (orbit) view with animated transitions.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const DEG = Math.PI / 180;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const wrap = (a) => ((a % 360) + 360) % 360;

// ---------- path-finding grid ----------

class Grid {
  constructor(bounds, cell = 0.25) {
    this.cell = cell;
    this.x0 = bounds.x1; this.z0 = bounds.z1;
    this.nx = Math.ceil((bounds.x2 - bounds.x1) / cell);
    this.nz = Math.ceil((bounds.z2 - bounds.z1) / cell);
    this.cells = new Uint8Array(this.nx * this.nz).fill(1);
  }
  idx(i, j) { return j * this.nx + i; }
  ci(x) { return Math.floor((x - this.x0) / this.cell); }
  cj(z) { return Math.floor((z - this.z0) / this.cell); }
  cx(i) { return this.x0 + (i + 0.5) * this.cell; }
  cz(j) { return this.z0 + (j + 0.5) * this.cell; }
  inside(i, j) { return i >= 0 && j >= 0 && i < this.nx && j < this.nz; }
  free(i, j) { return this.inside(i, j) && this.cells[this.idx(i, j)] === 0; }

  fillRect(r, value, pad = 0) {
    const i1 = Math.max(0, this.ci(r.x1 - pad)), i2 = Math.min(this.nx - 1, this.ci(r.x2 + pad));
    const j1 = Math.max(0, this.cj(r.z1 - pad)), j2 = Math.min(this.nz - 1, this.cj(r.z2 + pad));
    for (let j = j1; j <= j2; j++) for (let i = i1; i <= i2; i++) {
      const x = this.cx(i), z = this.cz(j);
      const dx = Math.max(r.x1 - x, 0, x - r.x2), dz = Math.max(r.z1 - z, 0, z - r.z2);
      if (pad === 0 ? (dx === 0 && dz === 0) : dx * dx + dz * dz < pad * pad) this.cells[this.idx(i, j)] = value;
    }
  }

  nearestFree(i, j, maxR = 16) {
    if (this.free(i, j)) return [i, j];
    for (let r = 1; r <= maxR; r++) {
      let best = null, bd = Infinity;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        if (this.free(i + di, j + dj)) { const d = di * di + dj * dj; if (d < bd) { bd = d; best = [i + di, j + dj]; } }
      }
      if (best) return best;
    }
    return null;
  }

  los(a, b) {
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const steps = Math.ceil(Math.hypot(dx, dz) / (this.cell * 0.5));
    for (let s = 0; s <= steps; s++) {
      const t = steps ? s / steps : 0;
      if (!this.free(this.ci(a[0] + dx * t), this.cj(a[1] + dz * t))) return false;
    }
    return true;
  }

  // A* from -> to. If the goal can't be reached, returns the route to the reachable cell closest to it
  // (so a click on a spot boxed in by furniture still takes you as near as you can get).
  path(from, to) {
    const s = this.nearestFree(this.ci(from.x), this.cj(from.z), 6);
    const g = this.nearestFree(this.ci(to.x), this.cj(to.z), 12) || [this.ci(to.x), this.cj(to.z)];
    if (!s) return null;
    const N = this.nx * this.nz;
    const gScore = new Float32Array(N).fill(Infinity);
    const came = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const heap = [];
    const push = (node, f) => {
      heap.push([f, node]);
      let k = heap.length - 1;
      while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; }
    };
    const pop = () => {
      const top = heap[0], last = heap.pop();
      if (heap.length) {
        heap[0] = last; let k = 0;
        for (;;) {
          const l = 2 * k + 1, r = l + 1; let m = k;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m;
        }
      }
      return top;
    };
    const h = (i, j) => { const dx = Math.abs(i - g[0]), dz = Math.abs(j - g[1]); return Math.max(dx, dz) + 0.414 * Math.min(dx, dz); };
    const start = this.idx(s[0], s[1]), goal = this.idx(g[0], g[1]);
    gScore[start] = 0; push(start, h(s[0], s[1]));
    let found = false, iterations = 0, best = start, bestH = h(s[0], s[1]);
    while (heap.length && iterations++ < 200000) {
      const [, cur] = pop();
      if (cur === goal) { found = true; break; }
      if (closed[cur]) continue;
      closed[cur] = 1;
      { const hh = h(cur % this.nx, (cur / this.nx) | 0); if (hh < bestH) { bestH = hh; best = cur; } }
      const ci = cur % this.nx, cj = (cur / this.nx) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj;
        if (!this.free(ni, nj)) continue;
        if (di && dj && (!this.free(ci + di, cj) || !this.free(ci, cj + dj))) continue;
        const n = this.idx(ni, nj), cost = gScore[cur] + (di && dj ? 1.4142 : 1);
        if (cost < gScore[n]) { gScore[n] = cost; came[n] = cur; push(n, cost + h(ni, nj)); }
      }
    }
    const end = found ? goal : best;
    if (!found && end === start) return null;
    const cellsPath = [];
    for (let n = end; n !== -1; n = came[n]) cellsPath.push([this.cx(n % this.nx), this.cz((n / this.nx) | 0)]);
    cellsPath.reverse();
    // string-pull smoothing
    const out = [];
    let anchor = [from.x, from.z], k = 0;
    while (k < cellsPath.length - 1) {
      let far = k + 1;
      for (let m = cellsPath.length - 1; m > k; m--) if (this.los(anchor, cellsPath[m])) { far = m; break; }
      out.push(cellsPath[far]); anchor = cellsPath[far]; k = far;
    }
    if (!out.length) out.push(cellsPath[cellsPath.length - 1]);
    return out.map(([x, z]) => ({ x, z }));
  }
}

// ---------- navigator ----------

export class Navigator {
  constructor({ camera, dom, scene }) {
    this.camera = camera; this.dom = dom; this.scene = scene;
    this.mode = 'walk';
    this.pos = { x: 0, z: 0 }; this.yaw = 0; this.pitch = 0;
    this.keys = new Set();
    this.joy = { x: 0, y: 0 };
    this.glide = null;              // the step currently being taken (see startGlide)
    this.kv = { x: 0, z: 0 };       // smoothed keyboard / joystick velocity, ft/s
    this.turnRate = 0;              // smoothed keyboard turn rate, deg/s
    this.vel = { x: 0, z: 0 };      // actual velocity last frame, used to chain steps smoothly
    this.wheelAcc = 0;
    this.pointer = null;            // last mouse position over the canvas (for the hover marker)
    this.hoverKey = '';
    this.hoverPose = '';
    this.touches = new Set();       // active pointers on the canvas; 2+ fingers = a gesture, never a tap
    this.multi = false;
    this.inputBlocked = () => false; // set by the UI: true while a dialog is open
    this.reducedMotion = false;
    this.anim = null;
    this.drag = null;
    this.listeners = {};
    this.raycaster = new THREE.Raycaster();
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enabled = false;
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.maxPolarAngle = 80 * DEG;
    this.orbit.minDistance = 12; this.orbit.maxDistance = 220;
    this.orbit.screenSpacePanning = false;

    const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false });
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.32, 0.44, 40), ringMat);
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.renderOrder = 5;
    this.ring.visible = false;
    scene.add(this.ring);
    this.hoverAt = 0;

    this.bindInput();
  }

  on(evt, fn) { (this.listeners[evt] ||= []).push(fn); }
  emit(evt, ...a) { (this.listeners[evt] || []).forEach((f) => f(...a)); }

  setWorld({ cfg, colliders, floorMeshes, solidMeshes, bounds }) {
    this.cfg = cfg;
    this.colliders = colliders;
    this.furniture = cfg.items.filter((it) => it.solid && it.mount === 'floor' && it.elevation < 2)
      .map((it) => ({ x1: it.footprint[0], z1: it.footprint[1], x2: it.footprint[2], z2: it.footprint[3] }));
    this.floorMeshes = floorMeshes;
    this.hitMeshes = [...floorMeshes, ...solidMeshes];
    this.bounds = bounds;
    const r = cfg.settings.bodyRadius;
    this.radius = r;
    this.eye = cfg.settings.eyeHeight;
    this.speed = cfg.settings.walkSpeed;
    this.stepLength = cfg.settings.stepLength ?? 4;
    // walkable area = rooms + doorway thresholds
    const walkRects = cfg.rooms.map((rm) => ({ x1: rm.x1, z1: rm.z1, x2: rm.x2, z2: rm.z2 }));
    for (const o of cfg.openings) {
      if (o.sill > 0.01) continue;
      const w = o.wallRef;
      walkRects.push(w.horizontal ? { x1: o.start, z1: w.t1, x2: o.end, z2: w.t2 } : { x1: w.t1, z1: o.start, x2: w.t2, z2: o.end });
    }
    this.walkRects = walkRects;
    const make = (withFurniture) => {
      const g = new Grid(bounds);
      walkRects.forEach((wr) => g.fillRect(wr, 0));
      colliders.forEach((c) => g.fillRect(c, 1, r * 0.85));
      if (withFurniture) {
        cfg.items.filter((it) => it.solid && it.mount === 'floor' && it.elevation < 2)
          .forEach((it) => g.fillRect({ x1: it.footprint[0], z1: it.footprint[1], x2: it.footprint[2], z2: it.footprint[3] }, 1, r * 0.5));
      }
      return g;
    };
    this.gridF = make(true);
    this.gridW = make(false);
    // Dollhouse aims at the middle of the flat itself (not the corridor or balconies around it)
    const inner = cfg.rooms.filter((rm) => rm.kind === 'interior');
    const src = inner.length ? inner : cfg.rooms;
    const ix1 = Math.min(...src.map((rm) => rm.x1)), ix2 = Math.max(...src.map((rm) => rm.x2));
    const iz1 = Math.min(...src.map((rm) => rm.z1)), iz2 = Math.max(...src.map((rm) => rm.z2));
    this.houseCenter = new THREE.Vector3((ix1 + ix2) / 2, 0, (iz1 + iz2) / 2);
  }

  // ----- input -----
  bindInput() {
    const el = this.dom;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      this.touches.add(e.pointerId);
      if (this.touches.size > 1) { this.multi = true; return; }
      if (this.drag) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), moved: false };
      if (this.mode === 'walk') try { el.setPointerCapture(e.pointerId); } catch { /* synthetic / inactive pointer */ }
    });
    el.addEventListener('pointermove', (e) => {
      if (this.multi) { this.ring.visible = false; return; }
      if (this.drag && e.pointerId === this.drag.id) {
        const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
        this.drag.x = e.clientX; this.drag.y = e.clientY;
        if (Math.hypot(e.clientX - this.drag.sx, e.clientY - this.drag.sy) > 6) this.drag.moved = true;
        if (this.mode === 'walk' && !this.anim && this.drag.moved) {
          const sens = (this.camera.fov / el.clientHeight) * (e.pointerType === 'mouse' ? 1.0 : 1.15);
          this.yaw = wrap(this.yaw + dx * sens);
          this.pitch = Math.max(-70, Math.min(70, this.pitch + dy * sens));
        }
        this.ring.visible = false;
      } else if (e.pointerType === 'mouse' && this.mode === 'walk' && !this.anim) {
        this.pointer = { clientX: e.clientX, clientY: e.clientY };
        const now = performance.now();
        if (now - this.hoverAt > 50) { this.hoverAt = now; this.hover(this.pointer); }
      }
    });
    const end = (e) => {
      this.touches.delete(e.pointerId);
      const multi = this.multi;
      if (!this.touches.size) this.multi = false;
      if (!this.drag || e.pointerId !== this.drag.id) return;
      const d = this.drag; this.drag = null;
      try { if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      if (e.type === 'pointerup' && !multi && !d.moved && performance.now() - d.t < 450) this.tap(e);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('lostpointercapture', (e) => { if (this.drag && e.pointerId === this.drag.id && e.pointerType !== 'mouse') end(e); });
    el.addEventListener('pointerleave', () => { this.ring.visible = false; this.pointer = null; });
    el.addEventListener('wheel', (e) => {
      if (this.mode !== 'walk' || this.anim) return;
      e.preventDefault();
      // Wheel / trackpad: small smooth steps forward or back. Deltas are accumulated so a trackpad's
      // stream of tiny events turns into a continuous glide rather than hundreds of micro-moves.
      const px = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
      this.wheelAcc += -e.deltaY * px;
      const dist = Math.max(-1.5, Math.min(1.5, this.wheelAcc / 100)) * 1.1;
      if (Math.abs(dist) < 0.2) return;
      this.wheelAcc = 0;
      const y = this.yaw * DEG;
      this.stepToward(this.pos.x + Math.sin(y) * dist, this.pos.z + Math.cos(y) * dist, Math.abs(dist), { straight: true });
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
      if (this.inputBlocked()) { this.keys.clear(); return; }
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        this.keys.add(e.code); e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  ndc(e) {
    const r = this.dom.getBoundingClientRect();
    return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }

  pick(e, meshes) {
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hits = this.raycaster.intersectObjects(meshes, false);
    return hits.find((h) => !h.object.material.transparent) || null;
  }

  // Where a click at this pointer position would aim: the floor point under it, or the foot of
  // whatever furniture/wall is under it. Returns null if it isn't somewhere you can stand.
  aimAt(e) {
    const hit = this.pick(e, this.hitMeshes);
    if (!hit) return null;
    let { x, z } = hit.point;
    // anything hit at floor level (floor, rugs, door mats) is a spot to stand on; otherwise walk to its foot
    const onFloor = hit.point.y < 0.2;
    if (!onFloor) {
      const back = new THREE.Vector3(this.camera.position.x - x, 0, this.camera.position.z - z).normalize().multiplyScalar(this.radius * 1.2);
      x += back.x; z += back.z;
    }
    if (!this.cfg.roomAt(x, z)) return null;
    return { x, z, onFloor };
  }

  // The marker shows exactly where one click will take you (one step along the walking route).
  hover(e) {
    const aim = this.aimAt(e);
    if (!aim) { this.ring.visible = false; this.hoverKey = ''; return; }
    const key = `${Math.round(aim.x * 4)},${Math.round(aim.z * 4)},${Math.round(this.pos.x * 4)},${Math.round(this.pos.z * 4)}`;
    if (key === this.hoverKey && this.ring.visible) return;
    this.hoverKey = key;
    const plan = this.planStep(aim.x, aim.z, this.stepLength);
    if (!plan) { this.ring.visible = false; return; }
    const land = plan[plan.length - 1];
    this.ring.position.set(land.x, 0.02, land.z);
    this.ring.material.opacity = 0.85;
    this.ring.visible = true;
    this.ringHideAt = 0;
  }

  tap(e) {
    const aim = this.aimAt(e);
    if (!aim) return;
    if (this.mode === 'dollhouse') {
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      const yaw = wrap(Math.atan2(dir.x, dir.z) / DEG);
      this.enterWalk({ x: aim.x, z: aim.z, yaw });
      return;
    }
    if (this.mode !== 'walk') return;
    const land = this.stepToward(aim.x, aim.z, this.stepLength);
    if (land) {
      this.ring.position.set(land.x, 0.02, land.z); this.ring.visible = true;
      this.ringHideAt = performance.now() + 700;
    }
  }

  // ----- movement -----
  // Route from where you are toward (x, z), cut off after maxDist feet. Returns the points to walk
  // through (not including the current position), or null if there's nowhere to go.
  planStep(x, z, maxDist, straight = false) {
    let route = null;
    const g = this.gridF;
    const tc = [g.ci(x), g.cj(z)];
    if (g.free(tc[0], tc[1]) && g.free(g.ci(this.pos.x), g.cj(this.pos.z)) && g.los([this.pos.x, this.pos.z], [x, z])) route = [{ x, z }];
    else if (straight) {
      // wheel steps: go straight as far as the way is clear
      const d = Math.hypot(x - this.pos.x, z - this.pos.z);
      let ok = 0;
      for (let t = 0.25; t <= d + 1e-6; t += 0.25) {
        const px = this.pos.x + ((x - this.pos.x) * t) / d, pz = this.pos.z + ((z - this.pos.z) * t) / d;
        if (!g.free(g.ci(px), g.cj(pz))) break;
        ok = t;
      }
      route = ok > 0.2 ? [{ x: this.pos.x + ((x - this.pos.x) * ok) / d, z: this.pos.z + ((z - this.pos.z) * ok) / d }] : null;
      if (!route) return null;
    }
    if (!route) route = g.path(this.pos, { x, z }) || this.gridW.path(this.pos, { x, z });
    if (!route || !route.length) return null;
    const out = [];
    let prev = { x: this.pos.x, z: this.pos.z }, left = maxDist;
    for (const p of route) {
      const d = Math.hypot(p.x - prev.x, p.z - prev.z);
      if (d >= left) {
        const f = d > 1e-6 ? left / d : 0;
        out.push({ x: prev.x + (p.x - prev.x) * f, z: prev.z + (p.z - prev.z) * f });
        break;
      }
      out.push(p); left -= d; prev = p;
    }
    const last = out[out.length - 1];
    if (Math.hypot(last.x - this.pos.x, last.z - this.pos.z) < 0.15 && out.length === 1) return null;
    return out;
  }

  // Take one smooth step (at most maxDist feet) toward (x, z). Returns the landing point.
  stepToward(x, z, maxDist = this.stepLength, { straight = false } = {}) {
    const pts = this.planStep(x, z, maxDist, straight);
    if (!pts) return null;
    this.startGlide(pts);
    return pts[pts.length - 1];
  }

  // Walk the whole way to (x, z) (used by the console API).
  walkTo(x, z) { return this.stepToward(x, z, Infinity); }

  // Glide along a polyline with an ease-out to rest. The speed you already have carries into the new
  // glide (Hermite curve), so clicking again mid-step continues smoothly instead of stopping and restarting.
  startGlide(points) {
    const pts = [{ x: this.pos.x, z: this.pos.z }, ...points];
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    const L = cum[cum.length - 1];
    if (L < 0.05) return;
    const T = Math.min(8, 0.38 + L / (this.speed * 1.55));
    let m0 = 0;
    const s1 = cum[1] || 1;
    const dir = { x: (pts[1].x - pts[0].x) / s1, z: (pts[1].z - pts[0].z) / s1 };
    const v = this.vel.x * dir.x + this.vel.z * dir.z;
    if (v > 0) m0 = Math.min(v * T, 2.5 * L);
    this.glide = { pts, cum, L, T, t: 0, m0 };
    if (!this.ringHideAt) this.ring.visible = false;
    this.kv.x = 0; this.kv.z = 0;
  }

  stop() { this.glide = null; this.kv.x = this.kv.z = 0; this.turnRate = 0; }

  move(dx, dz) {
    const len = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(len / 0.25));
    for (let s = 0; s < steps; s++) {
      this.pos.x += dx / steps; this.pos.z += dz / steps;
      this.collide();
    }
  }

  collide() {
    for (let iter = 0; iter < 3; iter++) {
      this.pushOut(this.colliders, this.radius * 0.85);
      this.pushOut(this.furniture, this.radius * 0.5);
    }
  }

  pushOut(list, r) {
    {
      for (const c of list) {
        if (this.pos.x < c.x1 - r || this.pos.x > c.x2 + r || this.pos.z < c.z1 - r || this.pos.z > c.z2 + r) continue;
        const qx = Math.max(c.x1, Math.min(this.pos.x, c.x2)), qz = Math.max(c.z1, Math.min(this.pos.z, c.z2));
        let dx = this.pos.x - qx, dz = this.pos.z - qz;
        const d = Math.hypot(dx, dz);
        if (d >= r) continue;
        if (d > 1e-5) { this.pos.x += (dx / d) * (r - d); this.pos.z += (dz / d) * (r - d); }
        else {
          const pens = [[this.pos.x - c.x1 + r, -1, 0], [c.x2 - this.pos.x + r, 1, 0], [this.pos.z - c.z1 + r, 0, -1], [c.z2 - this.pos.z + r, 0, 1]];
          pens.sort((a, b) => a[0] - b[0]);
          this.pos.x += pens[0][1] * pens[0][0]; this.pos.z += pens[0][2] * pens[0][0];
        }
      }
    }
  }

  // teleport (no animation)
  goTo(x, z, yaw = this.yaw, pitch = 0) {
    this.stop();
    this.anim = null; // a teleport wins over any Dollhouse fly-in/out still in progress
    this.pos.x = x; this.pos.z = z; this.yaw = wrap(Number(yaw) || 0);
    this.pitch = Math.max(-70, Math.min(70, Number(pitch) || 0));
    if (this.mode !== 'walk') { this.mode = 'walk'; this.orbit.enabled = false; this.emit('mode', 'walk'); this.emit('ceilings', true); }
    this.applyWalkCamera();
  }

  // Nearest spot you can actually stand on (not inside a wall or a wardrobe), within ~2 ft. Used for
  // shared links, which may have been rounded or created in a doorway.
  snapToWalkable(x, z) {
    for (const g of [this.gridF, this.gridW]) {
      const i = g.ci(x), j = g.cj(z);
      if (g.free(i, j)) return { x, z };
      const c = g.nearestFree(i, j, 9);
      if (c && Math.hypot(g.cx(c[0]) - x, g.cz(c[1]) - z) <= 2.25) return { x: g.cx(c[0]), z: g.cz(c[1]) };
    }
    return null;
  }

  dollFov() { return (this.camera.aspect || 1) < 1 ? 60 : 45; }

  // Camera for the Dollhouse overview, pulled back far enough that the whole flat fits this screen
  // (a portrait phone needs much more distance than a wide desktop window).
  dollhousePose(dir = new THREE.Vector3(4, 52, 44)) {
    const b = this.bounds, target = this.houseCenter.clone();
    const R = 0.43 * Math.hypot(b.x2 - b.x1, b.z2 - b.z1);
    const v = this.dollFov() * DEG, h = 2 * Math.atan(Math.tan(v / 2) * (this.camera.aspect || 1));
    const dist = Math.max(30, R / Math.sin(Math.min(v, h) / 2));
    return { pos: target.clone().addScaledVector(dir.clone().normalize(), dist), target };
  }

  // keep the overview framed after a resize / phone rotation
  refit() {
    if (this.mode !== 'dollhouse') return;
    const dir = this.camera.position.clone().sub(this.orbit.target);
    const { pos } = this.dollhousePose(dir);
    this.camera.position.copy(this.orbit.target).add(pos.sub(this.houseCenter));
    this.orbit.update();
  }

  applyWalkCamera() {
    const cp = Math.cos(this.pitch * DEG);
    const f = new THREE.Vector3(Math.sin(this.yaw * DEG) * cp, Math.sin(this.pitch * DEG), Math.cos(this.yaw * DEG) * cp);
    this.camera.position.set(this.pos.x, this.eye, this.pos.z);
    this.camera.lookAt(this.camera.position.clone().add(f));
  }

  walkTarget() {
    const cp = Math.cos(this.pitch * DEG);
    return new THREE.Vector3(this.pos.x + Math.sin(this.yaw * DEG) * cp * 4, this.eye + Math.sin(this.pitch * DEG) * 4, this.pos.z + Math.cos(this.yaw * DEG) * cp * 4);
  }

  // ----- modes -----
  // cam: optional { pos: Vector3, target: Vector3 } (from a shared Dollhouse link)
  enterDollhouse(cam = null) {
    if (this.anim) this.anim = null; // e.g. a Dollhouse link opened while flying back into walk mode
    if (this.mode === 'dollhouse') {
      if (cam) { this.camera.position.copy(cam.pos); this.orbit.target.copy(cam.target); this.orbit.update(); }
      return;
    }
    this.stop();
    this.ring.visible = false;
    const fit = this.dollhousePose();
    const target = cam ? cam.target : fit.target;
    const to = cam ? cam.pos : fit.pos;
    this.emit('mode', 'dollhouse');
    this.animate(this.camera.position.clone(), this.walkTarget(), to, target, this.reducedMotion ? 0.01 : 1.2, () => {
      this.mode = 'dollhouse';
      this.orbit.target.copy(target);
      this.orbit.enabled = true;
      this.orbit.update();
    });
    this.mode = 'transition';
  }

  enterWalk(pose) {
    if (this.anim) return;
    const p = pose || { x: this.pos.x, z: this.pos.z, yaw: this.yaw };
    this.orbit.enabled = false;
    const fromPos = this.camera.position.clone(), fromTarget = this.orbit.target.clone();
    this.pos.x = p.x; this.pos.z = p.z; this.yaw = wrap(p.yaw); this.pitch = 0;
    this.collide();
    this.mode = 'transition';
    this.animate(fromPos, fromTarget, new THREE.Vector3(this.pos.x, this.eye, this.pos.z), this.walkTarget(), this.reducedMotion ? 0.01 : 1.2, () => {
      this.mode = 'walk';
      this.emit('mode', 'walk');
    }, 0.55);
  }

  animate(p0, t0, p1, t1, dur, done, walkAt = -1) {
    this.anim = { p0, t0, p1, t1, dur, done, t: 0, walkAt, walkSent: false };
  }

  pose() {
    return {
      x: this.pos.x, z: this.pos.z, yaw: this.yaw, pitch: this.pitch, mode: this.mode === 'dollhouse' ? 'dollhouse' : 'walk',
      cam: this.camera.position.clone(), target: this.orbit.target.clone(),
    };
  }

  update(dt) {
    if (this.ringHideAt && performance.now() > this.ringHideAt) { this.ring.visible = false; this.ringHideAt = 0; }
    if (this.anim) {
      const a = this.anim;
      a.t = Math.min(1, a.t + dt / a.dur);
      const k = ease(a.t);
      const pos = a.p0.clone().lerp(a.p1, k), tgt = a.t0.clone().lerp(a.t1, k);
      this.camera.position.copy(pos);
      this.camera.lookAt(tgt);
      if (a.walkAt >= 0 && !a.walkSent && a.t >= a.walkAt) { a.walkSent = true; this.emit('ceilings', true); }
      if (a.t >= 1) { this.anim = null; a.done(); }
      return;
    }
    if (this.mode === 'dollhouse') { this.orbit.update(); return; }
    if (this.mode !== 'walk') return;

    const k = this.keys;
    const px = this.pos.x, pz = this.pos.z;
    let fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - this.joy.y;
    let strafe = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) + this.joy.x;
    const turn = (k.has('ArrowLeft') || k.has('KeyQ') ? 1 : 0) - (k.has('ArrowRight') || k.has('KeyE') ? 1 : 0);
    // keyboard turning eases in and out
    this.turnRate += (turn * 95 - this.turnRate) * (1 - Math.exp(-dt * 9));
    if (Math.abs(this.turnRate) > 0.5) this.yaw = wrap(this.yaw + this.turnRate * dt);
    else this.turnRate = 0;

    const mag = Math.hypot(fwd, strafe);
    let tx = 0, tz = 0;
    if (mag > 0.05) {
      if (this.glide) { this.kv.x = this.vel.x; this.kv.z = this.vel.z; this.glide = null; }
      if (mag > 1) { fwd /= mag; strafe /= mag; }
      const y = this.yaw * DEG;
      // forward = (sin y, cos y); screen-right = (-cos y, sin y)
      tx = (Math.sin(y) * fwd - Math.cos(y) * strafe) * this.speed;
      tz = (Math.cos(y) * fwd + Math.sin(y) * strafe) * this.speed;
    }
    if (this.glide) {
      const g = this.glide;
      g.t = Math.min(1, g.t + dt / g.T);
      const u = g.t, u2 = u * u, u3 = u2 * u;
      const sArc = Math.min(g.L, Math.max(0, g.m0 * (u3 - 2 * u2 + u) + g.L * (3 * u2 - 2 * u3)));
      let i = 1;
      while (i < g.cum.length - 1 && g.cum[i] < sArc) i++;
      const a = g.pts[i - 1], b = g.pts[i], seg = g.cum[i] - g.cum[i - 1];
      const f = seg > 1e-6 ? (sArc - g.cum[i - 1]) / seg : 1;
      this.pos.x = a.x + (b.x - a.x) * f; this.pos.z = a.z + (b.z - a.z) * f;
      if (g.t >= 1) {
        this.glide = null;
        if (this.pointer) { this.hoverKey = ''; this.hover(this.pointer); }
      }
    } else {
      // keyboard / joystick: accelerate and slow down smoothly instead of starting and stopping dead
      const a = 1 - Math.exp(-dt * (mag > 0.05 ? 8 : 11));
      this.kv.x += (tx - this.kv.x) * a; this.kv.z += (tz - this.kv.z) * a;
      if (Math.hypot(this.kv.x, this.kv.z) > 0.03) this.move(this.kv.x * dt, this.kv.z * dt);
      else { this.kv.x = 0; this.kv.z = 0; }
    }
    if (dt > 0) {
      const b = 1 - Math.exp(-dt * 30);
      this.vel.x += ((this.pos.x - px) / dt - this.vel.x) * b;
      this.vel.z += ((this.pos.z - pz) / dt - this.vel.z) * b;
    }
    this.applyWalkCamera();
    // keep the "where will a click take me" marker honest after turning or moving with keys
    if (this.pointer && !this.drag && !this.glide) {
      const key = `${this.pos.x.toFixed(2)},${this.pos.z.toFixed(2)},${this.yaw.toFixed(1)},${this.pitch.toFixed(1)}`;
      const now = performance.now();
      if (key !== this.hoverPose && now - this.hoverAt > 90) { this.hoverPose = key; this.hoverAt = now; this.hoverKey = ''; this.hover(this.pointer); }
    }
  }
}
