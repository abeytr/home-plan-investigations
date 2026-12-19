// Builds the architecture (floors, walls with door/window cut-outs, ceilings, doors, windows,
// balcony parapets) from the resolved config. Static geometry is batched into one mesh per material.
import * as THREE from 'three';

const EPS = 1e-4;

// ---------- geometry batching ----------

export class Batcher {
  constructor() { this.buckets = new Map(); }

  bucket(mat) {
    let b = this.buckets.get(mat);
    if (!b) { b = { pos: [], nor: [], uv: [], idx: [] }; this.buckets.set(mat, b); }
    return b;
  }

  // Plane perpendicular to `axis` at coordinate c. For axis x: a = z-range, b = y-range.
  // For z: a = x-range, b = y-range. For y: a = x-range, b = z-range.
  face(mat, axis, sign, c, a1, a2, b1, b2) {
    if (!mat || a2 - a1 < EPS || b2 - b1 < EPS) return;
    let v;
    if (axis === 'x') v = sign > 0 ? [[c, b1, a2], [c, b1, a1], [c, b2, a1], [c, b2, a2]] : [[c, b1, a1], [c, b1, a2], [c, b2, a2], [c, b2, a1]];
    else if (axis === 'z') v = sign > 0 ? [[a1, b1, c], [a2, b1, c], [a2, b2, c], [a1, b2, c]] : [[a2, b1, c], [a1, b1, c], [a1, b2, c], [a2, b2, c]];
    else v = sign > 0 ? [[a1, c, b2], [a2, c, b2], [a2, c, b1], [a1, c, b1]] : [[a1, c, b1], [a2, c, b1], [a2, c, b2], [a1, c, b2]];
    const n = axis === 'x' ? [sign, 0, 0] : axis === 'y' ? [0, sign, 0] : [0, 0, sign];
    const [bw, bh] = mat.userData.block || [1, 1];
    const b = this.bucket(mat);
    const base = b.pos.length / 3;
    for (const p of v) {
      b.pos.push(p[0], p[1], p[2]);
      b.nor.push(n[0], n[1], n[2]);
      if (axis === 'y') b.uv.push(p[0] / bw, -p[2] / bh);
      else if (axis === 'x') b.uv.push(p[2] / bw, p[1] / bh);
      else b.uv.push(p[0] / bw, p[1] / bh);
    }
    b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  // m = a material, or {px,nx,py,ny,pz,nz} with nulls for faces to skip
  box(m, x1, y1, z1, x2, y2, z2) {
    const f = m && m.isMaterial ? { px: m, nx: m, py: m, ny: m, pz: m, nz: m } : m;
    this.face(f.px, 'x', 1, x2, z1, z2, y1, y2);
    this.face(f.nx, 'x', -1, x1, z1, z2, y1, y2);
    this.face(f.pz, 'z', 1, z2, x1, x2, y1, y2);
    this.face(f.nz, 'z', -1, z1, x1, x2, y1, y2);
    this.face(f.py, 'y', 1, y2, x1, x2, z1, z2);
    this.face(f.ny, 'y', -1, y1, x1, x2, z1, z2);
  }

  build(kind = 'static') {
    const meshes = [];
    for (const [mat, b] of this.buckets) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(b.nor, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2));
      g.setIndex(b.idx);
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat);
      mesh.receiveShadow = true;
      mesh.castShadow = !mat.transparent;
      mesh.userData.kind = kind;
      meshes.push(mesh);
    }
    return meshes;
  }
}

// ---------- helpers ----------

function subtract(ranges, minus) {
  let out = ranges.map((r) => [...r]);
  for (const [m0, m1] of minus) {
    const next = [];
    for (const [a, b] of out) {
      if (m1 <= a || m0 >= b) { next.push([a, b]); continue; }
      if (m0 > a) next.push([a, m0]);
      if (m1 < b) next.push([m1, b]);
    }
    out = next;
  }
  return out.filter(([a, b]) => b - a > EPS);
}

function pickRoom(...rooms) {
  return rooms.find((r) => r && r.kind === 'interior') || rooms.find(Boolean) || null;
}

// ---------- main builder ----------

export function buildStructure(cfg, lib) {
  const H = cfg.settings.ceilingHeight;
  const defaults = cfg.finishes.defaults || {};
  const statics = new Batcher();
  const floors = new Batcher();
  const ceilings = new Batcher();
  const colliders = [];
  const doorMeshes = [];   // hinged leaves, so clicking a door aims at it rather than the floor behind
  const PT = (wall, a, t) => (wall.horizontal ? [a, t] : [t, a]);
  const rectOf = (wall, a1, a2, t1, t2) => {
    const [x1, z1] = PT(wall, a1, t1), [x2, z2] = PT(wall, a2, t2);
    return { x1: Math.min(x1, x2), z1: Math.min(z1, z2), x2: Math.max(x1, x2), z2: Math.max(z1, z2) };
  };
  const doors = [];
  const ceilingGroup = new THREE.Group();
  ceilingGroup.name = 'ceilings';
  const dynamic = new THREE.Group();
  dynamic.name = 'doors';

  const extPaint = lib.paint(defaults.exterior || 'exterior');
  const capMat = lib.paint(defaults.wallTop || 'wall-cap');
  const trimMat = lib.material(defaults.doorTrim || 'wood-trim');
  const frameMat = lib.material(defaults.windowFrame || 'window-frame');
  const roomAt = (x, z) => cfg.roomAt(x, z);
  const wallAt = (x, z, except) => cfg.walls.some((w) => w !== except && x > w.x1 - EPS && x < w.x2 + EPS && z > w.z1 - EPS && z < w.z2 + EPS);
  const paintFor = (room) => (room ? lib.paint(room.finish.walls) : extPaint);

  // Wall side faces facing `room` from its `side` wall, split for dado tiles.
  function sideBands(room, side, y0, y1) {
    if (!room) return [[y0, y1, extPaint]];
    const f = room.finish;
    const paint = lib.paint((f.accentWalls && f.accentWalls[side]) || f.walls);
    const dado = f.dado;
    if (!dado) return [[y0, y1, paint]];
    const d0 = Math.max(y0, dado.from ?? 0), d1 = Math.min(y1, dado.to ?? 7);
    if (d1 <= d0) return [[y0, y1, paint]];
    const out = [];
    if (d0 > y0) out.push([y0, d0, paint]);
    out.push([d0, d1, lib.surface(dado.surface)]);
    if (y1 > d1) out.push([d1, y1, paint]);
    return out;
  }

  // ---- floors, slab, ceilings, lights
  for (const r of cfg.rooms) {
    const floorMat = lib.surface(r.finish.floor);
    floors.face(floorMat, 'y', 1, 0, r.x1, r.x2, r.z1, r.z2);
    ceilings.face(lib.paint(r.finish.ceiling, 0.22), 'y', -1, H, r.x1, r.x2, r.z1, r.z2);
    if (r.finish.ceilingLights !== false && r.kind !== 'balcony') {
      const small = r.w * r.d < 45;
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(small ? 0.4 : 0.65, small ? 0.4 : 0.65, 0.06, 28), lib.material('light'));
      disc.position.set(r.cx, H - 0.03, r.cz);
      ceilingGroup.add(disc);
    }
  }
  const slabMat = lib.material('slab');
  for (const rect of [...cfg.rooms, ...cfg.walls]) {
    statics.box({ px: slabMat, nx: slabMat, pz: slabMat, nz: slabMat, py: null, ny: slabMat }, rect.x1, -0.75, rect.z1, rect.x2, -0.004, rect.z2);
  }

  // ---- walls
  for (const wall of cfg.walls) {
    const ops = cfg.openings.filter((o) => o.wallRef === wall).sort((a, b) => a.start - b.start);
    const P = (a, t) => (wall.horizontal ? [a, t] : [t, a]);
    const tMid = (wall.t1 + wall.t2) / 2;
    const breaks = new Set([wall.a1, wall.a2]);
    for (const o of ops) { breaks.add(Math.max(wall.a1, o.start)); breaks.add(Math.min(wall.a2, o.end)); }
    for (const r of cfg.rooms) {
      for (const c of wall.horizontal ? [r.x1, r.x2] : [r.z1, r.z2]) if (c > wall.a1 + EPS && c < wall.a2 - EPS) breaks.add(c);
    }
    const pts = [...breaks].sort((a, b) => a - b).filter((v, i, arr) => i === 0 || v - arr[i - 1] > EPS);
    const intervals = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i], q = pts[i + 1], mid = (p + q) / 2;
      const op = ops.find((o) => mid > o.start && mid < o.end) || null;
      const cov = op ? [op.sill > EPS ? [0, op.sill] : null, op.head < H - EPS ? [op.head, H] : null].filter(Boolean) : [[0, H]];
      intervals.push({ p, q, mid, op, cov });
    }

    // side faces: negative-t side and positive-t side
    const sides = wall.horizontal
      ? [{ axis: 'z', sign: -1, c: wall.t1, roomSide: 'bottom' }, { axis: 'z', sign: 1, c: wall.t2, roomSide: 'top' }]
      : [{ axis: 'x', sign: -1, c: wall.t1, roomSide: 'right' }, { axis: 'x', sign: 1, c: wall.t2, roomSide: 'left' }];

    for (const iv of intervals) {
      for (const s of sides) {
        const [sx, sz] = P(iv.mid, s.c + s.sign * 0.05);
        const room = roomAt(sx, sz);
        for (const [y0, y1] of iv.cov) {
          for (const [b0, b1, mat] of sideBands(room, s.roomSide, y0, y1)) statics.face(mat, s.axis, s.sign, s.c, iv.p, iv.q, b0, b1);
          // skirting along floor-level pieces
          const sk = room && room.finish.skirting;
          const dadoAtFloor = room && room.finish.dado && (room.finish.dado.from ?? 0) <= 0.01;
          if (y0 === 0 && sk && !dadoAtFloor) {
            const skMat = lib.material(sk.material || 'skirting');
            const h = sk.height ?? 0.33, depth = 0.04;
            const t0 = s.sign > 0 ? s.c : s.c - depth, t1 = s.sign > 0 ? s.c + depth : s.c;
            const [ax1, az1] = P(iv.p, t0), [ax2, az2] = P(iv.q, t1);
            statics.box(skMat, Math.min(ax1, ax2), 0, Math.min(az1, az2), Math.max(ax1, ax2), h, Math.max(az1, az2));
          }
        }
      }
      // top / bottom faces of each solid band
      for (const [y0, y1] of iv.cov) {
        const [x1, z1] = P(iv.p, wall.t1), [x2, z2] = P(iv.q, wall.t2);
        const xa = Math.min(x1, x2), xb = Math.max(x1, x2), za = Math.min(z1, z2), zb = Math.max(z1, z2);
        const isDoor = iv.op && iv.op.type === 'door';
        const [rx, rz] = P(iv.mid, wall.t1 - 0.05), [qx, qz] = P(iv.mid, wall.t2 + 0.05);
        const inner = pickRoom(roomAt(rx, rz), roomAt(qx, qz));
        statics.face(y1 >= H - EPS ? capMat : paintFor(inner), 'y', 1, y1, xa, xb, za, zb);
        if (y0 > EPS) statics.face(isDoor ? trimMat : paintFor(inner), 'y', -1, y0, xa, xb, za, zb);
        if (y0 < EPS) colliders.push({ x1: xa, z1: za, x2: xb, z2: zb });
      }
    }

    // end faces (door/window jambs and free wall ends)
    const endAxis = wall.horizontal ? 'x' : 'z';
    const endFace = (mat, sign, a, ranges) => {
      for (const [y0, y1] of ranges) {
        if (wall.horizontal) statics.face(mat, endAxis, sign, a, wall.t1, wall.t2, y0, y1);
        else statics.face(mat, endAxis, sign, a, wall.t1, wall.t2, y0, y1);
      }
    };
    const jambMat = (op, a) => {
      if (op && op.type === 'door') return trimMat;
      const [x1, z1] = P(a, wall.t1 - 0.05), [x2, z2] = P(a, wall.t2 + 0.05);
      return paintFor(pickRoom(roomAt(x1, z1), roomAt(x2, z2)));
    };
    for (let i = 0; i < intervals.length - 1; i++) {
      const L = intervals[i], R = intervals[i + 1];
      endFace(jambMat(R.op, L.q), 1, L.q, subtract(L.cov, R.cov));
      endFace(jambMat(L.op, R.p), -1, R.p, subtract(R.cov, L.cov));
    }
    const first = intervals[0], last = intervals[intervals.length - 1];
    const [fx, fz] = P(wall.a1 - 0.03, tMid), [lx, lz] = P(wall.a2 + 0.03, tMid);
    if (!wallAt(fx, fz, wall)) endFace(jambMat(null, wall.a1), -1, wall.a1, first.cov);
    if (!wallAt(lx, lz, wall)) endFace(jambMat(null, wall.a2), 1, wall.a2, last.cov);

    // ---- opening furniture: windows, doors, thresholds
    for (const o of ops) {
      const [nx, nz] = P(o.center, wall.t1 - 0.05), [px, pz] = P(o.center, wall.t2 + 0.05);
      const negRoom = roomAt(nx, nz), posRoom = roomAt(px, pz);
      const box = (m, a1, a2, t1, t2, y1, y2) => {
        const [x1, z1] = P(a1, t1), [x2, z2] = P(a2, t2);
        statics.box(m, Math.min(x1, x2), y1, Math.min(z1, z2), Math.max(x1, x2), y2, Math.max(z1, z2));
      };
      if (o.sill < EPS) {
        const [x1, z1] = P(o.start, wall.t1), [x2, z2] = P(o.end, wall.t2);
        floors.face(lib.surface(defaults.threshold || 'marble-white'), 'y', 1, 0.003, Math.min(x1, x2), Math.max(x1, x2), Math.min(z1, z2), Math.max(z1, z2));
      }
      if (o.type === 'window') buildWindow(o, wall, box, negRoom, posRoom);
      if (o.type === 'door') buildDoor(o, wall, box, negRoom, posRoom);
      if (o.type === 'sliding') buildSliding(o, wall, box);
    }
  }

  function buildWindow(o, wall, box, negRoom, posRoom) {
    const fb = 0.14, tm = (wall.t1 + wall.t2) / 2, fd = 0.1;
    const vent = o.sill > 5;
    const glass = lib.material(vent ? 'glass-frosted' : 'glass');
    box(frameMat, o.start, o.end, tm - fd, tm + fd, o.sill, o.sill + fb);
    box(frameMat, o.start, o.end, tm - fd, tm + fd, o.head - fb, o.head);
    box(frameMat, o.start, o.start + fb, tm - fd, tm + fd, o.sill, o.head);
    box(frameMat, o.end - fb, o.end, tm - fd, tm + fd, o.sill, o.head);
    if (o.width > 2.6) box(frameMat, o.center - fb / 2, o.center + fb / 2, tm - fd * 0.6, tm + fd * 0.6, o.sill, o.head);
    box(glass, o.start + fb, o.end - fb, tm - 0.01, tm + 0.01, o.sill + fb, o.head - fb);
    if (!vent && o.sill > 0.5) {
      const interiorPositive = (posRoom && posRoom.kind === 'interior') || !(negRoom && negRoom.kind === 'interior');
      const sillMat = lib.material('window-sill');
      if (interiorPositive) box(sillMat, o.start - 0.15, o.end + 0.15, tm, wall.t2 + 0.15, o.sill - 0.07, o.sill + 0.005);
      else box(sillMat, o.start - 0.15, o.end + 0.15, wall.t1 - 0.15, tm, o.sill - 0.07, o.sill + 0.005);
    }
  }

  function buildDoor(o, wall, box, negRoom, posRoom) {
    const into = cfg.roomById[o.opensInto];
    const side = into && posRoom === into ? 1 : into && negRoom === into ? -1 : 1;
    // architrave on both faces
    const tw = 0.22, tp = 0.05;
    for (const [t0, t1] of [[wall.t1 - tp, wall.t1], [wall.t2, wall.t2 + tp]]) {
      box(trimMat, o.start - tw, o.start, t0, t1, 0, o.head + tw);
      box(trimMat, o.end, o.end + tw, t0, t1, 0, o.head + tw);
      box(trimMat, o.start - tw, o.end + tw, t0, t1, o.head, o.head + tw);
    }
    // leaf on a hinge pivot
    const hingeStart = (o.hinge || 'start') === 'start';
    const L = o.width - 0.1, Hd = o.head - 0.04, th = 0.13;
    const aHinge = hingeStart ? o.start + 0.05 : o.end - 0.05;
    const tHinge = side > 0 ? wall.t2 - th / 2 - 0.02 : wall.t1 + th / 2 + 0.02;
    const pivot = new THREE.Group();
    const [hx, hz] = wall.horizontal ? [aHinge, tHinge] : [tHinge, aHinge];
    pivot.position.set(hx, 0, hz);
    const dirPositive = hingeStart; // leaf runs from hinge toward +axis when hinged at the start
    const base = wall.horizontal ? (dirPositive ? 0 : Math.PI) : (dirPositive ? -Math.PI / 2 : Math.PI / 2);
    const n = wall.horizontal ? [0, side] : [side, 0];
    const dot = (ang) => Math.cos(ang) * n[0] + -Math.sin(ang) * n[1];
    const s = dot(base + Math.PI / 2) > 0 ? 1 : -1;
    const leafMat = lib.material(o.leaf || defaults.doorLeaf || 'wood-door');
    const leaf = new THREE.Mesh(new THREE.BoxGeometry(L, Hd, th), leafMat);
    leaf.position.set(L / 2, Hd / 2, 0);
    leaf.castShadow = leaf.receiveShadow = true;
    pivot.add(leaf);
    const handleMat = lib.material('chrome');
    for (const zz of [th / 2 + 0.06, -th / 2 - 0.06]) {
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.06, 0.06), handleMat);
      h.position.set(L - 0.42, 3.4, zz);
      pivot.add(h);
    }
    // panel grooves for a little detail
    const grooveMat = lib.material('wood-trim');
    for (const zz of [th / 2 + 0.004, -th / 2 - 0.004]) {
      for (const [y0, y1] of [[0.6, Hd * 0.45], [Hd * 0.52, Hd - 0.6]]) {
        const g = new THREE.Mesh(new THREE.BoxGeometry(L - 0.7, y1 - y0, 0.008), grooveMat);
        g.position.set(L / 2, (y0 + y1) / 2, zz);
        pivot.add(g);
      }
    }
    const open = (88 * Math.PI) / 180 * s;
    const state = o.state || 'open';
    const current = state === 'open' ? 1 : 0;
    pivot.rotation.y = base + open * current;
    dynamic.add(pivot);
    leaf.userData.kind = 'door';
    leaf.userData.doorId = o.id;
    doorMeshes.push(leaf);
    // Collisions: a closed door blocks its opening. An open (or automatic) door's leaf is solid where it
    // rests, so you can't walk through it.
    if (state === 'closed') colliders.push({ ...rectOf(wall, o.start, o.end, wall.t1, wall.t2), door: o.id });
    else {
      const ang = base + open;
      const ex = hx + Math.cos(ang) * L, ez = hz - Math.sin(ang) * L;
      const ht = th / 2 + 0.02;
      colliders.push({ x1: Math.min(hx, ex) - ht, z1: Math.min(hz, ez) - ht, x2: Math.max(hx, ex) + ht, z2: Math.max(hz, ez) + ht, door: o.id });
    }
    const [cx, cz] = wall.horizontal ? [o.center, (wall.t1 + wall.t2) / 2] : [(wall.t1 + wall.t2) / 2, o.center];
    doors.push({ id: o.id, pivot, base, open, state, current, target: current, x: cx, z: cz });
  }

  function buildSliding(o, wall, box) {
    const tm = (wall.t1 + wall.t2) / 2, fb = 0.12;
    const glass = lib.material('glass');
    box(frameMat, o.start, o.end, tm - 0.12, tm + 0.12, o.head - fb, o.head);
    box(frameMat, o.start, o.end, tm - 0.12, tm + 0.12, 0, 0.06);
    const pw = o.width / 2 + 0.06;
    const open = (o.state || 'open') !== 'closed';
    const panels = [
      { a: open ? o.end - pw - 0.02 : o.start, t: tm - 0.05 },
      { a: o.end - pw, t: tm + 0.05 },
    ];
    // the glass panels are solid: only the open half of the opening can be walked through
    colliders.push({ ...rectOf(wall, open ? o.end - pw - 0.02 : o.start, o.end, tm - 0.12, tm + 0.12), door: o.id });
    for (const p of panels) {
      const a1 = p.a, a2 = p.a + pw, y1 = 0.06, y2 = o.head - fb;
      box(frameMat, a1, a2, p.t - 0.04, p.t + 0.04, y1, y1 + fb);
      box(frameMat, a1, a2, p.t - 0.04, p.t + 0.04, y2 - fb, y2);
      box(frameMat, a1, a1 + fb, p.t - 0.04, p.t + 0.04, y1, y2);
      box(frameMat, a2 - fb, a2, p.t - 0.04, p.t + 0.04, y1, y2);
      box(glass, a1 + fb, a2 - fb, p.t - 0.01, p.t + 0.01, y1 + fb, y2 - fb);
    }
  }

  // ---- parapets & railings (balconies, corridor)
  const railMat = lib.material(defaults.parapetRail || 'rail-metal');
  const ph = cfg.settings.parapetHeight;
  for (const r of cfg.rooms) {
    const sides = r.parapet || [];
    const t = 0.5;
    for (const s of sides) {
      let rect;
      const ext = (side) => (sides.includes(side) ? t : 0);
      if (s === 'left') rect = [r.x1 - t, r.z1 - ext('top'), r.x1, r.z2 + ext('bottom')];
      if (s === 'right') rect = [r.x2, r.z1 - ext('top'), r.x2 + t, r.z2 + ext('bottom')];
      if (s === 'top') rect = [r.x1, r.z1 - t, r.x2, r.z1];
      if (s === 'bottom') rect = [r.x1, r.z2, r.x2, r.z2 + t];
      if (!rect) continue;
      statics.box(paintFor(r), rect[0], 0, rect[1], rect[2], ph, rect[3]);
      const cxr = (rect[0] + rect[2]) / 2, czr = (rect[1] + rect[3]) / 2;
      const horiz = rect[2] - rect[0] > rect[3] - rect[1];
      statics.box(railMat, horiz ? rect[0] : cxr - 0.07, ph, horiz ? czr - 0.07 : rect[1], horiz ? rect[2] : cxr + 0.07, ph + 0.12, horiz ? czr + 0.07 : rect[3]);
      colliders.push({ x1: rect[0], z1: rect[1], x2: rect[2], z2: rect[3] });
      // slab under the parapet so balconies read as a solid slab
      statics.box({ px: slabMat, nx: slabMat, pz: slabMat, nz: slabMat, py: null, ny: slabMat }, rect[0], -0.75, rect[1], rect[2], -0.004, rect[3]);
    }
  }

  const group = new THREE.Group();
  group.name = 'structure';
  for (const m of statics.build('wall')) group.add(m);
  const floorMeshes = floors.build('floor');
  for (const m of floorMeshes) { m.castShadow = false; group.add(m); }
  for (const m of ceilings.build('ceiling')) ceilingGroup.add(m);
  ceilingGroup.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = false; } });
  group.add(dynamic);

  const xs = [...cfg.rooms, ...cfg.walls].flatMap((r) => [r.x1, r.x2]);
  const zs = [...cfg.rooms, ...cfg.walls].flatMap((r) => [r.z1, r.z2]);
  const bounds = { x1: Math.min(...xs) - 0.5, x2: Math.max(...xs) + 0.5, z1: Math.min(...zs) - 0.5, z2: Math.max(...zs) + 0.5 };
  return { group, ceilingGroup, floorMeshes, doorMeshes, doors, colliders, bounds };
}

export function buildEnvironment(cfg) {
  const env = cfg.environment;
  const group = new THREE.Group();
  group.name = 'environment';
  const sky = new THREE.SphereGeometry(900, 32, 16);
  const top = new THREE.Color(env.skyTop), hor = new THREE.Color(env.skyHorizon);
  const pos = sky.getAttribute('position');
  const colors = [];
  for (let i = 0; i < pos.count; i++) {
    const t = Math.max(0, Math.min(1, pos.getY(i) / 900));
    const c = hor.clone().lerp(top, Math.pow(t, 0.6));
    colors.push(c.r, c.g, c.b);
  }
  sky.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const skyMesh = new THREE.Mesh(sky, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false }));
  skyMesh.renderOrder = -1;
  group.add(skyMesh);
  const ground = new THREE.Mesh(new THREE.CircleGeometry(700, 48), new THREE.MeshStandardMaterial({ color: env.ground, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -env.groundDepth;
  ground.receiveShadow = false;
  ground.name = 'ground';
  group.add(ground);
  return group;
}
