// Loads one home (site/homes/<id>/*.json) plus the shared furniture catalog (site/catalog.json) and
// resolves them into world-space data the builders use.
// Placement maths mirrors tools/check_layout.py — keep them in sync.

export const FACING = { down: 0, right: 90, up: 180, left: 270 };
const AGAINST_FACING = { top: 0, bottom: 180, left: 90, right: 270 };
const HOME_FILES = ['home', 'structure', 'finishes', 'furniture'];

async function fetchText(url, label) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${label} could not be loaded (HTTP ${res.status})`);
  return res.text();
}

function parse(text, label) {
  try { return JSON.parse(text); } catch (e) { throw new Error(`${label} is not valid JSON — ${e.message}`); }
}

// The list of homes on this site (site/homes/index.json): { default, homes: [{ id, name }] }
export async function loadRegistry(url = './homes/index.json') {
  return parse(await fetchText(url, 'homes/index.json'), 'homes/index.json');
}

export async function loadConfig(homeBase, catalogUrl = './catalog.json') {
  const names = [...HOME_FILES, 'catalog'];
  const urls = [...HOME_FILES.map((n) => `${homeBase}${n}.json`), catalogUrl];
  const texts = await Promise.all(urls.map((u, i) => fetchText(u, `${names[i]}.json`)));
  const raw = {};
  names.forEach((name, i) => { raw[name] = parse(texts[i], `${name}.json`); });
  return { signature: texts.join('\u0000'), home: raw.home, ...resolve(raw) };
}

// The wall an opening given by plan position ("at": [x, z]) sits in: the nearest wall rectangle
// (within 0.4 ft) whose length can hold the whole opening. Mirrors wall_at() in tools/check_layout.py.
export function wallAt(walls, x, z, width) {
  let best = null, bestD = Infinity;
  for (const w of walls) {
    const dx = Math.max(w.x1 - x, 0, x - w.x2), dz = Math.max(w.z1 - z, 0, z - w.z2);
    const d = Math.hypot(dx, dz);
    if (d > 0.4) continue;
    const c = w.horizontal ? x : z;
    if (c - width / 2 < w.a1 - 1e-6 || c + width / 2 > w.a2 + 1e-6) continue;
    if (d < bestD) { bestD = d; best = w; }
  }
  return best;
}

export function facingDegrees(value, fallback = 0) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'number') return ((value % 360) + 360) % 360;
  if (value in FACING) return FACING[value];
  return fallback;
}

export function halfExtents(w, d, deg) {
  const t = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(t)), s = Math.abs(Math.sin(t));
  return [(w * c + d * s) / 2, (w * s + d * c) / 2];
}

// Parts that stick out beyond an item's [width, depth] box — dining chairs around a table.
// Returns [left, right, back, front] in feet. Mirrors extra_extent() in tools/check_layout.py.
export function extraExtent(type, options) {
  if (type === 'diningTable') {
    const n = Math.max(0, Math.floor(options.chairs ?? 6));
    const ends = n >= 6 ? 2 : 0;
    const back = Math.floor((n - ends) / 2), front = n - ends - back;
    const reach = 1.05; // matches the chair offset in furniture.js diningTable()
    return [ends ? reach : 0, ends ? reach : 0, back ? reach : 0, front ? reach : 0];
  }
  return [0, 0, 0, 0];
}

// World-space bounding box of an item's rotated box plus its extra extent.
export function footprintOf(wx, wz, w, d, deg, [l, r, b, f] = [0, 0, 0, 0]) {
  const t = (deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
  const pts = [[-w / 2 - l, -d / 2 - b], [w / 2 + r, -d / 2 - b], [w / 2 + r, d / 2 + f], [-w / 2 - l, d / 2 + f]];
  const xs = pts.map(([x, z]) => x * c + z * s), zs = pts.map(([x, z]) => -x * s + z * c);
  return [wx + Math.min(...xs), wz + Math.min(...zs), wx + Math.max(...xs), wz + Math.max(...zs)];
}

function resolve(raw) {
  const problems = [];
  const { structure, finishes, furniture, catalog } = raw;
  const settings = {
    ceilingHeight: 10, eyeHeight: 5.25, doorHeight: 7, windowSill: 3, windowHead: 7,
    parapetHeight: 3.25, walkSpeed: 4.5, bodyRadius: 0.8, autoDoorDistance: 5,
    ...(structure.settings || {}),
  };
  const environment = {
    sunDirection: [0.7, 0.9, -0.7], sunIntensity: 2.2, skyTop: '#7fb0dc', skyHorizon: '#e4edf2',
    ground: '#9ba586', groundDepth: 22, ...(structure.environment || {}),
  };

  // finish = defaults, then the preset for the room's use (bathroom, kitchen…, falling back to its kind),
  // then the room's own overrides. Mirrors room_finish() in tools/check_layout.py.
  const defaults = finishes.defaults || {};
  const byUse = finishes.byUse || {};
  const preset = (key) => (key && !key.startsWith('_') && typeof byUse[key] === 'object' ? byUse[key] : null);
  const rooms = (structure.rooms || []).map((r) => {
    const [x1, z1, x2, z2] = r.rect;
    const own = typeof r.id !== 'string' || r.id.startsWith('_') ? {} : (finishes.rooms || {})[r.id] || {};
    const finish = { ...defaults, ...(preset(r.use) || preset(r.kind) || {}), ...own };
    const view = r.view || { x: (x1 + x2) / 2, z: (z1 + z2) / 2, facing: (x2 - x1) > (z2 - z1) ? 90 : 0 };
    return {
      ...r, kind: r.kind || 'interior', x1, z1, x2, z2, w: x2 - x1, d: z2 - z1,
      cx: (x1 + x2) / 2, cz: (z1 + z2) / 2, finish,
      view: { x: view.x, z: view.z, facing: facingDegrees(view.facing, 0), pitch: Number(view.pitch) || 0 },
    };
  });
  // null prototype: a URL like #room=constructor must not find Object.prototype.constructor
  const roomById = Object.assign(Object.create(null), Object.fromEntries(rooms.map((r) => [r.id, r])));

  const walls = (structure.walls || []).map((w) => {
    const [x1, z1, x2, z2] = w.rect;
    const horizontal = (x2 - x1) >= (z2 - z1);
    return { ...w, x1, z1, x2, z2, horizontal, a1: horizontal ? x1 : z1, a2: horizontal ? x2 : z2, t1: horizontal ? z1 : x1, t2: horizontal ? z2 : x2 };
  });
  const wallById = Object.fromEntries(walls.map((w) => [w.id, w]));

  const openings = [];
  for (const raw of structure.openings || []) {
    let o = raw;
    if (Array.isArray(o.at) && !o.wall) {
      const w = wallAt(walls, o.at[0], o.at[1], o.width);
      if (!w) { problems.push(`Opening "${o.id}": no wall at (${o.at.join(', ')}) long enough for a ${o.width} ft opening`); continue; }
      o = { ...o, wall: w.id, center: w.horizontal ? o.at[0] : o.at[1] };
    }
    const wall = wallById[o.wall];
    if (!wall) { problems.push(`Opening "${o.id}" refers to unknown wall "${o.wall}"`); continue; }
    const isWindow = o.type === 'window';
    const sill = o.sill ?? (isWindow ? settings.windowSill : 0);
    const head = o.head ?? (isWindow ? settings.windowHead : settings.doorHeight);
    openings.push({ ...o, wallRef: wall, start: o.center - o.width / 2, end: o.center + o.width / 2, sill, head });
  }

  const types = (catalog && catalog.types) || {};
  const items = [];
  for (const it of furniture.items || []) {
    if (it.hidden) continue;
    const type = types[it.type];
    const room = roomById[it.room];
    if (!type) { problems.push(`Item "${it.id}": unknown type "${it.type}"`); continue; }
    if (!room) { problems.push(`Item "${it.id}": unknown room "${it.room}"`); continue; }
    const size = Array.isArray(it.size) && it.size.length === 3 ? it.size : type.size;
    const deg = facingDegrees(it.facing, AGAINST_FACING[it.against] ?? 0);
    const [hx, hz] = halfExtents(size[0], size[1], deg);
    let x = it.x ?? room.w / 2;
    let z = it.z ?? room.d / 2;
    if (it.against === 'top') z = hz;
    else if (it.against === 'bottom') z = room.d - hz;
    else if (it.against === 'left') x = hx;
    else if (it.against === 'right') x = room.w - hx;
    const wx = room.x1 + x, wz = room.z1 + z;
    const mount = type.mount || 'floor';
    const elevation = it.elevation ?? type.elevation ?? (mount === 'ceiling' ? settings.ceilingHeight - size[2] : 0);
    const options = { ...(type.options || {}), ...(it.options || {}) };
    items.push({
      id: it.id, type: it.type, room: room.id, x: wx, z: wz, deg, rotation: (deg * Math.PI) / 180,
      size, elevation, mount, solid: !!type.solid,
      parts: { ...(type.parts || {}), ...(it.materials || {}) },
      options,
      footprint: footprintOf(wx, wz, size[0], size[1], deg, extraExtent(it.type, options)),
    });
  }

  const start = structure.start || { x: rooms[0].cx, z: rooms[0].cz, facing: 0 };
  return {
    settings, environment, rooms, roomById, walls, wallById, openings, items, finishes,
    start: { x: start.x, z: start.z, facing: facingDegrees(start.facing, 0) },
    problems,
    roomAt(x, z) { return rooms.find((r) => x >= r.x1 && x <= r.x2 && z >= r.z1 && z <= r.z2) || null; },
  };
}
