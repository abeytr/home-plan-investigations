// Walk mode (first person, drag to look, tap the floor to walk there, WASD / joystick),
// wall collision, grid path-finding, and the Dollhouse (orbit) view with animated transitions.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const DEG = Math.PI / 180;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const wrap = (a) => ((a % 360) + 360) % 360;
const angleLerp = (a, b, t) => { const d = ((b - a + 540) % 360) - 180; return wrap(a + d * t); };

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

  path(from, to) {
    const s = this.nearestFree(this.ci(from.x), this.cj(from.z), 6);
    const g = this.nearestFree(this.ci(to.x), this.cj(to.z), 12);
    if (!s || !g) return null;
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
    let found = false, iterations = 0;
    while (heap.length && iterations++ < 200000) {
      const [, cur] = pop();
      if (cur === goal) { found = true; break; }
      if (closed[cur]) continue;
      closed[cur] = 1;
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
    if (!found) return null;
    const cellsPath = [];
    for (let n = goal; n !== -1; n = came[n]) cellsPath.push([this.cx(n % this.nx), this.cz((n / this.nx) | 0)]);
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
    this.path = null;
    this.anim = null;
    this.drag = null;
    this.listeners = {};
    this.raycaster = new THREE.Raycaster();
    this.orbit = new OrbitControls(camera, dom);
    this.orbit.enabled = false;
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.08;
    this.orbit.maxPolarAngle = 80 * DEG;
    this.orbit.minDistance = 12; this.orbit.maxDistance = 140;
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
    this.floorMeshes = floorMeshes;
    this.hitMeshes = [...floorMeshes, ...solidMeshes];
    this.bounds = bounds;
    const r = cfg.settings.bodyRadius;
    this.radius = r;
    this.eye = cfg.settings.eyeHeight;
    this.speed = cfg.settings.walkSpeed;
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
    const [cx, cz] = [(bounds.x1 + bounds.x2) / 2, (bounds.z1 + bounds.z2) / 2];
    this.houseCenter = new THREE.Vector3(cx - 2, 0, cz);
  }

  // ----- input -----
  bindInput() {
    const el = this.dom;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (this.drag) return;
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, t: performance.now(), moved: false };
      if (this.mode === 'walk') el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (this.drag && e.pointerId === this.drag.id) {
        const dx = e.clientX - this.drag.x, dy = e.clientY - this.drag.y;
        this.drag.x = e.clientX; this.drag.y = e.clientY;
        if (Math.hypot(e.clientX - this.drag.sx, e.clientY - this.drag.sy) > 6) this.drag.moved = true;
        if (this.mode === 'walk' && !this.anim && this.drag.moved) {
          const sens = (this.camera.fov / el.clientHeight) * (e.pointerType === 'mouse' ? 1.0 : 1.15);
          this.yaw = wrap(this.yaw + dx * sens);
          this.pitch = Math.max(-70, Math.min(70, this.pitch + dy * sens));
          this.userLooked = true;
        }
        this.ring.visible = false;
      } else if (e.pointerType === 'mouse' && this.mode === 'walk' && !this.anim) {
        const now = performance.now();
        if (now - this.hoverAt > 60) { this.hoverAt = now; this.hover(e); }
      }
    });
    const end = (e) => {
      if (!this.drag || e.pointerId !== this.drag.id) return;
      const d = this.drag; this.drag = null;
      if (el.hasPointerCapture?.(e.pointerId)) el.releasePointerCapture(e.pointerId);
      if (e.type === 'pointerup' && !d.moved && performance.now() - d.t < 450) this.tap(e);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('pointerleave', () => { this.ring.visible = false; });
    el.addEventListener('wheel', (e) => {
      if (this.mode !== 'walk' || this.anim) return;
      e.preventDefault();
      const step = Math.max(-1, Math.min(1, -e.deltaY / 100)) * 0.9;
      this.path = null;
      this.move(Math.sin(this.yaw * DEG) * step, Math.cos(this.yaw * DEG) * step);
    }, { passive: false });
    window.addEventListener('keydown', (e) => {
      if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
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
    this.raycaster.setFromCamera(this.ndc(e), this.camera);
    const hits = this.raycaster.intersectObjects(meshes, false);
    return hits.find((h) => !h.object.material.transparent) || null;
  }

  hover(e) {
    const hit = this.pick(e, this.hitMeshes);
    if (hit && hit.object.userData.kind === 'floor' && hit.point.y < 0.2) {
      this.ring.position.set(hit.point.x, 0.02, hit.point.z);
      this.ring.visible = true;
    } else this.ring.visible = false;
  }

  tap(e) {
    const hit = this.pick(e, this.hitMeshes);
    if (!hit) return;
    let { x, z } = hit.point;
    if (hit.object.userData.kind !== 'floor') {
      // walk to the foot of whatever was tapped
      const back = new THREE.Vector3(this.camera.position.x - x, 0, this.camera.position.z - z).normalize().multiplyScalar(this.radius * 1.2);
      x += back.x; z += back.z;
    }
    if (!this.cfg.roomAt(x, z)) return;
    if (this.mode === 'dollhouse') {
      const dir = new THREE.Vector3();
      this.camera.getWorldDirection(dir);
      const yaw = wrap(Math.atan2(dir.x, dir.z) / DEG);
      this.enterWalk({ x, z, yaw });
      return;
    }
    this.walkTo(x, z);
    this.ring.position.set(x, 0.02, z); this.ring.visible = true;
    this.ringHideAt = performance.now() + 900;
  }

  // ----- movement -----
  walkTo(x, z) {
    const p = this.gridF.path(this.pos, { x, z }) || this.gridW.path(this.pos, { x, z });
    if (p && p.length) { this.path = p; this.userLooked = false; }
  }

  move(dx, dz) {
    const len = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(len / 0.25));
    for (let s = 0; s < steps; s++) {
      this.pos.x += dx / steps; this.pos.z += dz / steps;
      this.collide();
    }
  }

  collide() {
    const r = this.radius * 0.85;
    for (let iter = 0; iter < 3; iter++) {
      for (const c of this.colliders) {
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
    this.path = null;
    this.pos.x = x; this.pos.z = z; this.yaw = wrap(yaw);
    this.pitch = Math.max(-70, Math.min(70, Number(pitch) || 0));
    if (this.mode !== 'walk') { this.mode = 'walk'; this.orbit.enabled = false; this.emit('mode', 'walk'); }
    this.applyWalkCamera();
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
  enterDollhouse() {
    if (this.mode === 'dollhouse' || this.anim) return;
    this.path = null;
    const target = this.houseCenter.clone();
    const to = target.clone().add(new THREE.Vector3(4, 52, 44));
    this.emit('mode', 'dollhouse');
    this.animate(this.camera.position.clone(), this.walkTarget(), to, target, 1.2, () => {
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
    this.animate(fromPos, fromTarget, new THREE.Vector3(this.pos.x, this.eye, this.pos.z), this.walkTarget(), 1.2, () => {
      this.mode = 'walk';
      this.emit('mode', 'walk');
    }, 0.55);
  }

  animate(p0, t0, p1, t1, dur, done, walkAt = -1) {
    this.anim = { p0, t0, p1, t1, dur, done, t: 0, walkAt, walkSent: false };
  }

  pose() { return { x: this.pos.x, z: this.pos.z, yaw: this.yaw, pitch: this.pitch, mode: this.mode === 'dollhouse' ? 'dollhouse' : 'walk' }; }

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
    let fwd = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - this.joy.y;
    let strafe = (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0) + this.joy.x;
    const turn = (k.has('ArrowLeft') || k.has('KeyQ') ? 1 : 0) - (k.has('ArrowRight') || k.has('KeyE') ? 1 : 0);
    if (turn) this.yaw = wrap(this.yaw + turn * 95 * dt);
    const mag = Math.hypot(fwd, strafe);
    if (mag > 0.05) {
      this.path = null;
      if (mag > 1) { fwd /= mag; strafe /= mag; }
      const y = this.yaw * DEG;
      // forward = (sin y, cos y); screen-right = (-cos y, sin y)
      const dx = (Math.sin(y) * fwd - Math.cos(y) * strafe) * this.speed * dt;
      const dz = (Math.cos(y) * fwd + Math.sin(y) * strafe) * this.speed * dt;
      this.move(dx, dz);
    } else if (this.path) {
      const wp = this.path[0];
      const dx = wp.x - this.pos.x, dz = wp.z - this.pos.z, dist = Math.hypot(dx, dz);
      const step = this.speed * 1.1 * dt;
      if (dist <= step) {
        this.pos.x = wp.x; this.pos.z = wp.z; this.path.shift();
        if (!this.path.length) this.path = null;
      } else {
        this.pos.x += (dx / dist) * step; this.pos.z += (dz / dist) * step;
        if (!this.userLooked && dist > 0.6) {
          this.yaw = angleLerp(this.yaw, wrap(Math.atan2(dx, dz) / DEG), 1 - Math.exp(-dt * 3.2));
          this.pitch *= Math.exp(-dt * 2);
        }
      }
    }
    this.applyWalkCamera();
  }
}
