// Furniture builders. Each type is drawn in its own local space:
//   origin = centre of its footprint on the floor, front faces +z, width along x, height along y.
// Items are then placed/rotated from furniture.json and baked into one mesh per material.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rugTexture, hashString, rng } from './materials.js';

const HEX = /^#[0-9a-f]{6}$/i;
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);

class Kit {
  constructor(group, resolve, cache, map = null) {
    this.g = group; this.resolve = resolve; this.cache = cache; this.map = map;
  }

  mat(part) {
    if (part.startsWith('@')) return this.resolve.raw(part.slice(1));
    return this.resolve.part(this.map && this.map[part] ? this.map[part] : part);
  }

  colorOf(part) { return this.resolve.color(this.map && this.map[part] ? this.map[part] : part); }

  geo(key, make) {
    let g = this.cache.get(key);
    if (!g) { g = make(); this.cache.set(key, g); }
    return g;
  }

  place(mesh, x, y, z, t = {}) {
    mesh.position.set(x, y, z);
    mesh.rotation.set(t.rx || 0, t.ry || 0, t.rz || 0);
    if (t.sx || t.sy || t.sz) mesh.scale.set(mesh.scale.x * (t.sx || 1), mesh.scale.y * (t.sy || 1), mesh.scale.z * (t.sz || 1));
    this.g.add(mesh);
    return mesh;
  }

  box(part, w, h, d, x, y, z, t) {
    const m = new THREE.Mesh(UNIT_BOX, this.mat(part));
    m.scale.set(Math.max(w, 0.001), Math.max(h, 0.001), Math.max(d, 0.001));
    return this.place(m, x, y, z, t);
  }

  rbox(part, w, h, d, r, x, y, z, t) {
    const rr = Math.min(r, w / 2, h / 2, d / 2) * 0.98;
    const key = `rb:${w.toFixed(3)}:${h.toFixed(3)}:${d.toFixed(3)}:${rr.toFixed(3)}`;
    const g = this.geo(key, () => new RoundedBoxGeometry(w, h, d, 2, rr));
    return this.place(new THREE.Mesh(g, this.mat(part)), x, y, z, t);
  }

  cyl(part, rt, rb, h, x, y, z, seg = 16, t) {
    const key = `cy:${rt.toFixed(3)}:${rb.toFixed(3)}:${h.toFixed(3)}:${seg}`;
    const g = this.geo(key, () => new THREE.CylinderGeometry(rt, rb, h, seg));
    return this.place(new THREE.Mesh(g, this.mat(part)), x, y, z, t);
  }

  sph(part, r, x, y, z, t) {
    const g = this.geo(`sp:${r.toFixed(3)}`, () => new THREE.SphereGeometry(r, 16, 12));
    return this.place(new THREE.Mesh(g, this.mat(part)), x, y, z, t);
  }

  ico(part, r, x, y, z, t) {
    const g = this.geo(`ic:${r.toFixed(3)}`, () => new THREE.IcosahedronGeometry(r, 1));
    return this.place(new THREE.Mesh(g, this.mat(part)), x, y, z, t);
  }

  group(x, y, z, t = {}) {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.set(t.rx || 0, t.ry || 0, t.rz || 0);
    this.g.add(g);
    return g;
  }

  sub(group, map) { return new Kit(group, this.resolve, this.cache, map || this.map); }
}

export const BUILDERS = {
  bed(k, w, d, h, o) {
    const hb = Math.min(1.0, h * 0.5);
    k.box('frame', w, hb, d - 0.25, 0, hb / 2, 0.125);
    k.rbox('mattress', w - 0.15, h - hb, d - 0.45, 0.12, 0, hb + (h - hb) / 2, 0.15);
    const hh = o.headboardHeight ?? 3.6;
    k.rbox('headboard', w + 0.1, hh, 0.28, 0.06, 0, hh / 2, -d / 2 + 0.14);
    const pc = w > 3.6 ? 2 : 1;
    for (let i = 0; i < pc; i++) {
      const px = pc === 1 ? 0 : (i ? 1 : -1) * w * 0.24;
      k.rbox('pillows', Math.min(1.9, w * 0.42), 0.38, 1.15, 0.16, px, h + 0.15, -d / 2 + 0.95);
    }
    k.rbox('throw', w - 0.04, 0.36, d * 0.44, 0.08, 0, h - 0.12, d / 2 - 0.05 - d * 0.22);
  },

  sideTable(k, w, d, h, o) {
    k.box('body', w, h - 0.1, d, 0, (h - 0.1) / 2, 0);
    k.box('body', w + 0.06, 0.1, d + 0.06, 0, h - 0.05, 0);
    k.box('handle', 0.35, 0.05, 0.05, 0, h * 0.74, d / 2 + 0.03);
    k.box('handle', 0.35, 0.05, 0.05, 0, h * 0.4, d / 2 + 0.03);
    if (o.lamp) {
      k.cyl('lampBase', 0.2, 0.24, 0.12, 0, h + 0.06, -0.1, 16);
      k.cyl('lampBase', 0.04, 0.04, 0.95, 0, h + 0.55, -0.1, 8);
      k.cyl('lamp', 0.3, 0.45, 0.6, 0, h + 1.25, -0.1, 24);
    }
  },

  wardrobe(k, w, d, h, o) {
    const pl = 0.3;
    k.box('gaps', w - 0.1, pl, d - 0.15, 0, pl / 2, -0.05);
    k.box('body', w, h - pl, d - 0.05, 0, pl + (h - pl) / 2, -0.025);
    const n = o.doors || Math.max(2, Math.round(w / 1.75));
    const pw = w / n;
    k.box('gaps', w - 0.08, h - pl - 0.1, 0.01, 0, pl + (h - pl) / 2, d / 2 - 0.045);
    for (let i = 0; i < n; i++) {
      const cx = -w / 2 + pw * (i + 0.5);
      k.box('doors', pw - 0.035, h - pl - 0.12, 0.05, cx, pl + (h - pl) / 2, d / 2 - 0.02);
      const hx = cx + (i % 2 === 0 ? 1 : -1) * (pw / 2 - 0.18);
      k.box('handles', 0.05, 1.1, 0.06, hx, h * 0.52, d / 2 + 0.035);
    }
  },

  dressingTable(k, w, d, h, o) {
    k.box('body', w, 0.1, d, 0, h - 0.05, 0);
    const pw = Math.min(1.2, w * 0.32);
    k.box('body', pw, h - 0.1, d - 0.05, -w / 2 + pw / 2, (h - 0.1) / 2, 0);
    k.box('body', pw, h - 0.1, d - 0.05, w / 2 - pw / 2, (h - 0.1) / 2, 0);
    if (o.mirror) {
      const mw = w * 0.62, mh = 2.8;
      k.box('mirrorFrame', mw + 0.16, mh + 0.16, 0.08, 0, h + 0.4 + mh / 2, -d / 2 + 0.04);
      k.box('mirror', mw, mh, 0.02, 0, h + 0.4 + mh / 2, -d / 2 + 0.09);
    }
  },

  stool(k, w, d, h) {
    const r = Math.min(w, d) / 2;
    k.cyl('seat', r, r, 0.38, 0, h - 0.19, 0, 24);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + Math.PI / 4;
      k.cyl('legs', 0.045, 0.035, h - 0.38, Math.cos(a) * r * 0.6, (h - 0.38) / 2, Math.sin(a) * r * 0.6, 8);
    }
  },

  sofa(k, w, d, h, o) {
    const n = Math.max(1, o.seats || 3);
    const legH = 0.25, baseH = 1.0, armW = n === 1 ? 0.45 : 0.6, armH = 0.85, backD = 0.65;
    const seatTop = legH + baseH;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.cyl('legs', 0.06, 0.05, legH, sx * (w / 2 - 0.25), legH / 2, sz * (d / 2 - 0.25), 8);
    k.rbox('base', w, baseH, d, 0.1, 0, legH + baseH / 2, 0);
    k.rbox('base', w, h - seatTop, backD, 0.12, 0, seatTop + (h - seatTop) / 2, -d / 2 + backD / 2);
    for (const sx of [-1, 1]) k.rbox('base', armW, armH, d, 0.12, sx * (w / 2 - armW / 2), seatTop + armH / 2 - 0.05, 0);
    const iw = w - 2 * armW, cw = iw / n, sd = d - backD;
    const bh = Math.max(0.6, h - seatTop - 0.42 - 0.06);
    for (let i = 0; i < n; i++) {
      const cx = -iw / 2 + cw * (i + 0.5);
      k.rbox('cushions', cw - 0.04, 0.42, sd - 0.05, 0.12, cx, seatTop + 0.21, -d / 2 + backD + sd / 2);
      k.rbox('cushions', cw - 0.06, bh, 0.42, 0.16, cx, seatTop + 0.42 + bh / 2, -d / 2 + backD + 0.18);
    }
    if (o.pillows && n >= 2) {
      for (const sx of [-1, 1]) k.rbox('pillows', 1.0, 1.0, 0.3, 0.14, sx * (iw / 2 - 0.62), seatTop + 0.42 + 0.48, -d / 2 + backD + 0.48, { rz: sx * 0.12, rx: -0.18 });
    }
  },

  armchair(k, w, d, h, o) { BUILDERS.sofa(k, w, d, h, { ...o, seats: 1 }); },

  // Low wooden day-bed: turned legs, a plinth frame, a thick mattress, back cushions leaning on the wall
  // behind it and a round bolster at each end. Height h = top of the back cushions.
  diwan(k, w, d, h, o) {
    const legH = 0.42, frameH = 0.42, matH = 0.48;
    const frameTop = legH + frameH, seat = frameTop + matH;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      k.cyl('legs', 0.1, 0.075, legH, sx * (w / 2 - 0.22), legH / 2, sz * (d / 2 - 0.22), 12);
    }
    k.rbox('frame', w, frameH, d, 0.05, 0, legH + frameH / 2, 0);
    k.box('frame', w + 0.06, 0.07, d + 0.06, 0, frameTop - 0.035, 0);
    k.rbox('mattress', w - 0.12, matH, d - 0.1, 0.14, 0, frameTop + matH / 2, 0);
    const r = 0.36;
    const bolsters = o.bolsters !== false;
    const inner = w - (bolsters ? 4 * r + 0.25 : 0.2);
    const n = Math.max(1, Math.round(o.cushions ?? 3));
    const cw = inner / n, ch = Math.max(0.7, Math.min(1.6, h - seat));
    for (let i = 0; i < n; i++) {
      const cx = -inner / 2 + cw * (i + 0.5);
      k.rbox('cushions', cw - 0.08, ch, 0.42, 0.18, cx, seat + ch / 2 - 0.06, -d / 2 + 0.3, { rx: -0.14 });
    }
    if (bolsters) {
      for (const sx of [-1, 1]) {
        k.cyl('bolsters', r, r, d - 0.45, sx * (w / 2 - r - 0.1), seat + r - 0.06, 0.08, 22, { rx: Math.PI / 2 });
        for (const sz of [-1, 1]) k.cyl('frame', r * 0.55, r * 0.55, 0.03, sx * (w / 2 - r - 0.1), seat + r - 0.06, 0.08 + sz * (d - 0.45) / 2, 18, { rx: Math.PI / 2 });
      }
    }
  },

  coffeeTable(k, w, d, h) {
    k.box('top', w, 0.12, d, 0, h - 0.06, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box('frame', 0.16, h - 0.12, 0.16, sx * (w / 2 - 0.18), (h - 0.12) / 2, sz * (d / 2 - 0.18));
    k.box('shelf', w - 0.3, 0.06, d - 0.3, 0, 0.35, 0);
  },

  rug(k, w, d, h, o, ctx) {
    const mat = ctx.rugMaterial(o.pattern || 'plain', k.colorOf('primary'), k.colorOf('secondary'));
    const m = new THREE.Mesh(UNIT_BOX, mat);
    m.scale.set(w, Math.max(h, 0.01), d);
    k.place(m, 0, Math.max(h, 0.01) / 2, 0);
  },

  tvUnit(k, w, d, h, o) {
    const legH = 0.3;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box('body', 0.12, legH, 0.12, sx * (w / 2 - 0.2), legH / 2, sz * (d / 2 - 0.2));
    k.box('body', w, h - legH, d, 0, legH + (h - legH) / 2, 0);
    const n = 3, pw = (w - 0.1) / n;
    for (let i = 0; i < n; i++) k.box('doors', pw - 0.04, h - legH - 0.16, 0.04, -w / 2 + 0.05 + pw * (i + 0.5), legH + (h - legH) / 2, d / 2 + 0.02);
    if (o.tv) {
      const tw = o.tvWidth || 4, th = (tw * 9) / 16;
      const wall = o.tvMount === 'wall';
      const cy = wall ? h + 1.2 + th / 2 : h + 0.42 + th / 2;
      const cz = wall ? -d / 2 + 0.06 : -d / 2 + 0.45;
      k.box('tvFrame', tw + 0.05, th + 0.05, 0.1, 0, cy, cz);
      k.box('tv', tw, th, 0.02, 0, cy, cz + 0.055);
      if (!wall) {
        k.box('tvFrame', 0.18, 0.42, 0.1, 0, h + 0.21, cz);
        k.box('tvFrame', 1.1, 0.04, 0.6, 0, h + 0.02, cz);
      }
    }
  },

  desk(k, w, d, h, o) {
    k.box('top', w, 0.1, d, 0, h - 0.05, 0);
    k.box('body', 1.35, h - 0.1, d - 0.08, w / 2 - 0.72, (h - 0.1) / 2, 0);
    k.box('body', 0.1, h - 0.1, d - 0.08, -w / 2 + 0.08, (h - 0.1) / 2, 0);
    k.box('body', w - 0.2, 1.0, 0.05, 0, h - 0.6, -d / 2 + 0.1);
    if (o.laptop) {
      const lx = -0.4, lz = 0.05;
      k.box('laptop', 1.1, 0.04, 0.75, lx, h + 0.02, lz);
      const tilt = -0.3, hz = lz - 0.375;
      k.box('laptop', 1.1, 0.75, 0.03, lx, h + 0.04 + 0.375 * Math.cos(tilt), hz + 0.375 * Math.sin(tilt), { rx: tilt });
      k.box('@screen', 1.0, 0.66, 0.01, lx, h + 0.04 + 0.375 * Math.cos(tilt) + 0.005, hz + 0.375 * Math.sin(tilt) + 0.02, { rx: tilt });
    }
  },

  officeChair(k, w, d, h) {
    for (let i = 0; i < 5; i++) {
      const a = (i * 2 * Math.PI) / 5;
      k.box('base', 0.9, 0.08, 0.12, Math.sin(a) * 0.42, 0.18, Math.cos(a) * 0.42, { ry: a - Math.PI / 2 });
      k.cyl('base', 0.07, 0.07, 0.12, Math.sin(a) * 0.85, 0.06, Math.cos(a) * 0.85, 8);
    }
    k.cyl('base', 0.07, 0.07, 1.25, 0, 0.8, 0, 10);
    k.rbox('seat', w * 0.8, 0.32, d * 0.8, 0.1, 0, 1.55, 0.05);
    const bh = Math.max(0.8, h - 1.95);
    k.rbox('seat', w * 0.75, bh, 0.25, 0.1, 0, 1.95 + bh / 2 - 0.1, -d * 0.38, { rx: 0.1 });
    k.box('base', 0.06, 0.5, 0.06, 0, 1.75, -d * 0.33);
  },

  diningTable(k, w, d, h, o) {
    k.box('top', w, 0.15, d, 0, h - 0.075, 0);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box('legs', 0.22, h - 0.15, 0.22, sx * (w / 2 - 0.3), (h - 0.15) / 2, sz * (d / 2 - 0.3));
    const n = Math.max(0, o.chairs ?? 6);
    const ends = n >= 6 ? 2 : 0;
    const back = Math.floor((n - ends) / 2), front = n - ends - back;
    const chair = (x, z, ry) => {
      const g = k.group(x, 0, z, { ry });
      BUILDERS.diningChair(k.sub(g, { frame: 'chairFrame', seat: 'chairSeat' }), 1.5, 1.6, 3.2, {});
    };
    const side = (count, zs) => {
      for (let i = 0; i < count; i++) chair(-w / 2 + (w * (i + 0.5)) / count, zs * (d / 2 + 0.25), zs > 0 ? Math.PI : 0);
    };
    side(back, -1); side(front, 1);
    if (ends) { chair(-(w / 2 + 0.25), 0, Math.PI / 2); chair(w / 2 + 0.25, 0, -Math.PI / 2); }
  },

  diningChair(k, w, d, h) {
    const sh = 1.5;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) k.box('frame', 0.1, sh, 0.1, sx * (w / 2 - 0.08), sh / 2, sz * (d / 2 - 0.08));
    k.box('frame', w, 0.1, d, 0, sh, 0);
    k.rbox('seat', w - 0.08, 0.12, d - 0.1, 0.04, 0, sh + 0.1, 0.02);
    for (const sx of [-1, 1]) k.box('frame', 0.1, h - sh, 0.1, sx * (w / 2 - 0.08), sh + (h - sh) / 2, -d / 2 + 0.08);
    k.rbox('seat', w - 0.12, 1.1, 0.1, 0.03, 0, h - 0.65, -d / 2 + 0.08);
  },

  counter(k, w, d, h, o) {
    const pl = 0.33, top = 0.13, cabH = h - pl - top;
    k.box('plinth', w, pl, d - 0.25, 0, pl / 2, -0.125);
    k.box('cabinets', w, cabH, d - 0.1, 0, pl + cabH / 2, -0.05);
    k.box('gaps', w - 0.04, cabH - 0.04, 0.01, 0, pl + cabH / 2, d / 2 - 0.095);
    const n = Math.max(1, Math.round(w / 2)), pw = w / n;
    for (let i = 0; i < n; i++) {
      const cx = -w / 2 + pw * (i + 0.5);
      k.box('cabinets', pw - 0.03, cabH - 0.06, 0.04, cx, pl + cabH / 2, d / 2 - 0.07);
      k.box('handles', pw * 0.45, 0.04, 0.05, cx, pl + cabH - 0.25, d / 2 - 0.025);
    }
    k.box('top', w, top, d + 0.04, 0, h - top / 2, 0.02);
    if (o.backsplash) k.box('top', w, o.backsplash, 0.05, 0, h + o.backsplash / 2, -d / 2 + 0.025);
  },

  wallCabinet(k, w, d, h) {
    k.box('body', w, h, d - 0.05, 0, h / 2, -0.025);
    k.box('gaps', w - 0.04, h - 0.04, 0.01, 0, h / 2, d / 2 - 0.045);
    const n = Math.max(1, Math.round(w / 1.5)), pw = w / n;
    for (let i = 0; i < n; i++) {
      const cx = -w / 2 + pw * (i + 0.5);
      k.box('body', pw - 0.03, h - 0.06, 0.04, cx, h / 2, d / 2 - 0.02);
      k.box('handles', pw * 0.4, 0.04, 0.05, cx, 0.22, d / 2 + 0.02);
    }
  },

  sink(k, w, d) {
    k.box('basin', w, 0.03, d, 0, 0.015, 0);
    k.box('inner', w - 0.3, 0.032, d - 0.3, 0, 0.016, 0.03);
    k.cyl('tap', 0.045, 0.05, 0.85, 0, 0.45, -d / 2 + 0.12, 10);
    k.box('tap', 0.06, 0.06, 0.55, 0, 0.85, -d / 2 + 0.38);
    k.cyl('tap', 0.03, 0.03, 0.12, 0, 0.78, -d / 2 + 0.64, 8);
  },

  hob(k, w, d, h, o) {
    k.box('top', w, 0.06, d, 0, 0.03, 0);
    const n = Math.max(1, o.burners || 2);
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + (w * (i + 0.5)) / n;
      k.cyl('burners', 0.3, 0.32, 0.06, x, 0.09, -0.08, 20);
      k.cyl('top', 0.15, 0.15, 0.08, x, 0.11, -0.08, 16);
      k.cyl('burners', 0.06, 0.06, 0.08, x, 0.07, d / 2 - 0.14, 10);
    }
  },

  fridge(k, w, d, h) {
    k.rbox('body', w, h, d, 0.06, 0, h / 2, 0);
    k.box('gaps', w - 0.02, 0.03, 0.02, 0, h * 0.68, d / 2);
    k.box('handles', 0.06, 0.7, 0.08, w / 2 - 0.22, h * 0.68 + 0.55, d / 2 + 0.05);
    k.box('handles', 0.06, 1.5, 0.08, w / 2 - 0.22, h * 0.68 - 0.95, d / 2 + 0.05);
  },

  washingMachine(k, w, d, h) {
    k.rbox('body', w, h, d, 0.05, 0, h / 2, 0);
    k.cyl('trim', 0.62, 0.62, 0.05, 0, h * 0.45, d / 2 + 0.01, 32, { rx: Math.PI / 2 });
    k.cyl('door', 0.5, 0.5, 0.07, 0, h * 0.45, d / 2 + 0.02, 32, { rx: Math.PI / 2 });
    k.box('door', w - 0.2, 0.3, 0.02, 0, h - 0.25, d / 2 + 0.005);
  },

  wc(k, w, d, h) {
    const bh = 1.3;
    k.box('ceramic', w * 0.5, bh, 0.5, 0, bh / 2, -d / 2 + 0.45);
    k.cyl('ceramic', w * 0.42, w * 0.32, bh, 0, bh / 2, d * 0.1, 24, { sz: 1.45 });
    k.cyl('seat', w * 0.45, w * 0.45, 0.07, 0, bh + 0.035, d * 0.1, 24, { sz: 1.4 });
    k.rbox('ceramic', w * 0.92, h - bh, 0.55, 0.06, 0, bh + (h - bh) / 2, -d / 2 + 0.3);
    k.cyl('button', 0.08, 0.08, 0.03, 0, h + 0.015, -d / 2 + 0.3, 12);
  },

  washbasin(k, w, d, h, o) {
    if (o.cabinet) k.box('cabinet', w, 1.6, d - 0.1, 0, h - 0.35 - 0.8, -0.05);
    k.rbox('basin', w * 0.85, 0.35, d * 0.8, 0.08, 0, h - 0.175, 0);
    k.rbox('inner', w * 0.6, 0.02, d * 0.5, 0.009, 0, h + 0.001, 0.05);
    k.cyl('tap', 0.04, 0.05, 0.4, 0, h + 0.2, -d * 0.32, 10);
    k.box('tap', 0.05, 0.05, 0.3, 0, h + 0.38, -d * 0.32 + 0.13);
    if (o.mirror) k.box('mirror', Math.min(w * 0.95, 2.2), 2.2, 0.03, 0, h + 1.9, -d / 2 + 0.015);
  },

  shower(k, w, d, h, o) {
    const p = Math.min(1, Math.max(0, o.partition ?? 0.6));
    const sgn = o.partitionSide === 'right' ? 1 : -1;
    const gw = w * p, gx = sgn * (w / 2 - gw / 2);
    if (gw > 0.05) {
      k.box('glass', gw, h, 0.03, gx, h / 2, d / 2 - 0.02);
      k.box('fittings', gw, 0.05, 0.05, gx, h, d / 2 - 0.02);
      k.box('fittings', 0.05, h, 0.06, sgn * (w / 2 - gw), h / 2, d / 2 - 0.02);
    }
    k.cyl('fittings', 0.03, 0.03, 2.6, 0, 5.3, -d / 2 + 0.05, 8);
    k.box('fittings', 0.05, 0.05, 0.7, 0, 6.6, -d / 2 + 0.4);
    k.cyl('fittings', 0.3, 0.3, 0.05, 0, 6.55, -d / 2 + 0.75, 24);
    k.box('fittings', 0.4, 0.25, 0.08, 0, 3.6, -d / 2 + 0.04);
    k.box('fittings', 0.4, 0.01, 0.4, 0, 0.005, 0);
  },

  ceilingFan(k, w, d, h, o) {
    k.cyl('body', 0.22, 0.22, 0.12, 0, h - 0.06, 0, 16);
    k.cyl('body', 0.035, 0.035, h - 0.45, 0, 0.45 + (h - 0.45) / 2, 0, 8);
    const rotor = k.group(0, 0, 0);
    rotor.userData.live = true;
    rotor.userData.spin = o.spin === false ? 0 : 2.4;
    const r = k.sub(rotor);
    r.cyl('body', 0.42, 0.38, 0.3, 0, 0.3, 0, 20);
    const L = Math.max(0.5, w / 2 - 0.35);
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3;
      r.box('blades', L, 0.03, 0.42, Math.cos(a) * (0.35 + L / 2), 0.22, -Math.sin(a) * (0.35 + L / 2), { ry: a });
    }
  },

  pendantLight(k, w, d, h, o, ctx) {
    const cord = Math.max(0.2, ctx.ceiling - ctx.elevation - h);
    k.cyl('cord', 0.015, 0.015, cord, 0, h + cord / 2, 0, 6);
    k.cyl('shade', w * 0.12, w / 2, h, 0, h / 2, 0, 28);
    k.cyl('bulb', w / 2 - 0.06, w / 2 - 0.06, 0.012, 0, -0.004, 0, 28);
  },

  plant(k, w, d, h, o, ctx) {
    const r = Math.min(w, d) / 2, ph = h * 0.3;
    k.cyl('pot', r * 0.8, r * 0.6, ph, 0, ph / 2, 0, 20);
    k.cyl('soil', r * 0.75, r * 0.75, 0.03, 0, ph - 0.02, 0, 20);
    const rand = ctx.rand;
    for (let i = 0; i < 9; i++) {
      const t = i / 8, rr = r * (0.35 + rand() * 0.45) * (1 - t * 0.3);
      const a = rand() * Math.PI * 2, dist = r * 0.5 * rand();
      k.ico('leaves', rr, Math.cos(a) * dist, ph + (h - ph) * (0.25 + t * 0.62), Math.sin(a) * dist);
    }
  },

  curtains(k, w, d, h, o) {
    k.cyl('rod', 0.035, 0.035, w + 0.6, 0, h - 0.12, 0, 8, { rz: Math.PI / 2 });
    for (const sx of [-1, 1]) k.sph('rod', 0.08, sx * (w / 2 + 0.3), h - 0.12, 0);
    const open = Math.min(1, Math.max(0, o.open ?? 0.7));
    const pw = Math.max(0.7, (w / 2) * (1 - open) + 0.6);
    const pleats = Math.max(3, Math.round(pw / 0.22));
    for (const sx of [-1, 1]) {
      for (let i = 0; i < pleats; i++) {
        const x = sx * (w / 2 + 0.25 - ((i + 0.5) * pw) / pleats);
        k.cyl('fabric', (pw / pleats) * 0.62, (pw / pleats) * 0.72, h - 0.25, x, (h - 0.25) / 2 + 0.05, i % 2 ? 0.05 : -0.03, 8);
      }
    }
  },

  box(k, w, d, h) { k.box('body', w, h, d, 0, h / 2, 0); },
};

function bake(root) {
  root.updateMatrixWorld(true);
  const buckets = new Map();
  const live = [];
  const walk = (o) => {
    if (o !== root && o.userData.live) { live.push(o); return; }
    if (o.isMesh) {
      const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
      g.applyMatrix4(o.matrixWorld);
      for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      if (!buckets.has(o.material)) buckets.set(o.material, []);
      buckets.get(o.material).push(g);
    }
    for (const c of [...o.children]) walk(c);
  };
  walk(root);
  const group = new THREE.Group();
  group.name = 'furniture';
  for (const [mat, list] of buckets) {
    const merged = mergeGeometries(list, false);
    list.forEach((g) => g.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.castShadow = !mat.transparent;
    mesh.receiveShadow = true;
    mesh.userData.kind = 'furniture';
    group.add(mesh);
  }
  for (const l of live) group.attach(l);
  return { group, live };
}

export function buildFurniture(cfg, lib) {
  const root = new THREE.Group();
  const cache = new Map();
  const problems = [];
  const rugCache = new Map();
  const rugMaterial = (pattern, a, b) => {
    const key = `${pattern}:${a}:${b}`;
    if (!rugCache.has(key)) {
      const m = new THREE.MeshStandardMaterial({ map: rugTexture(pattern, a, b, hashString(key)), roughness: 1 });
      lib.track(m);
      rugCache.set(key, m);
    }
    return rugCache.get(key);
  };
  for (const it of cfg.items) {
    const builder = BUILDERS[it.type];
    if (!builder) { problems.push(`No 3D builder for type "${it.type}" (item "${it.id}")`); continue; }
    const g = new THREE.Group();
    g.position.set(it.x, it.elevation, it.z);
    g.rotation.y = it.rotation;
    const resolve = {
      part: (p) => {
        const ref = it.parts[p];
        if (!ref) { problems.push(`Item "${it.id}": type "${it.type}" has no part "${p}"`); return lib.material('#9a9a9a'); }
        return lib.material(ref);
      },
      raw: (t) => lib.material(t),
      color: (p) => {
        const ref = it.parts[p];
        if (ref && HEX.test(ref)) return ref;
        return (lib.materials[ref] && lib.materials[ref].color) || '#888888';
      },
    };
    const [w, d, h] = it.size;
    try {
      builder(new Kit(g, resolve, cache), w, d, h, it.options, {
        ceiling: cfg.settings.ceilingHeight, elevation: it.elevation, rand: rng(hashString(it.id)), rugMaterial,
      });
    } catch (e) {
      problems.push(`Item "${it.id}" could not be built: ${e.message}`);
      continue;
    }
    root.add(g);
  }
  const { group, live } = bake(root);
  const liveGeos = new Set();
  live.forEach((l) => l.traverse((o) => o.isMesh && liveGeos.add(o.geometry)));
  cache.forEach((g) => { if (!liveGeos.has(g)) g.dispose(); });
  const dispose = () => {
    group.traverse((o) => { if (o.isMesh && o.geometry !== UNIT_BOX) o.geometry.dispose(); });
  };
  return { group, spinners: live.filter((o) => o.userData.spin), problems, dispose };
}
