// Loads site/config/*.json and resolves it into world-space data the builders use.
// Placement maths mirrors tools/check_layout.py — keep them in sync.

export const FACING = { down: 0, right: 90, up: 180, left: 270 };
const AGAINST_FACING = { top: 0, bottom: 180, left: 90, right: 270 };
const FILES = ['structure', 'finishes', 'furniture', 'catalog'];

export async function loadConfig(base = './config/') {
  const texts = await Promise.all(FILES.map(async (name) => {
    const res = await fetch(`${base}${name}.json`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${name}.json could not be loaded (HTTP ${res.status})`);
    return res.text();
  }));
  const raw = {};
  FILES.forEach((name, i) => {
    try { raw[name] = JSON.parse(texts[i]); }
    catch (e) { throw new Error(`${name}.json is not valid JSON — ${e.message}`); }
  });
  return { signature: texts.join('\u0000'), ...resolve(raw) };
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

  const defaults = finishes.defaults || {};
  const rooms = (structure.rooms || []).map((r) => {
    const [x1, z1, x2, z2] = r.rect;
    const finish = { ...defaults, ...((finishes.rooms || {})[r.id] || {}) };
    const view = r.view || { x: (x1 + x2) / 2, z: (z1 + z2) / 2, facing: (x2 - x1) > (z2 - z1) ? 90 : 0 };
    return {
      ...r, kind: r.kind || 'interior', x1, z1, x2, z2, w: x2 - x1, d: z2 - z1,
      cx: (x1 + x2) / 2, cz: (z1 + z2) / 2, finish,
      view: { x: view.x, z: view.z, facing: facingDegrees(view.facing, 0), pitch: Number(view.pitch) || 0 },
    };
  });
  const roomById = Object.fromEntries(rooms.map((r) => [r.id, r]));

  const walls = (structure.walls || []).map((w) => {
    const [x1, z1, x2, z2] = w.rect;
    const horizontal = (x2 - x1) >= (z2 - z1);
    return { ...w, x1, z1, x2, z2, horizontal, a1: horizontal ? x1 : z1, a2: horizontal ? x2 : z2, t1: horizontal ? z1 : x1, t2: horizontal ? z2 : x2 };
  });
  const wallById = Object.fromEntries(walls.map((w) => [w.id, w]));

  const openings = [];
  for (const o of structure.openings || []) {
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
    items.push({
      id: it.id, type: it.type, room: room.id, x: wx, z: wz, deg, rotation: (deg * Math.PI) / 180,
      size, elevation, mount, solid: !!type.solid,
      parts: { ...(type.parts || {}), ...(it.materials || {}) },
      options: { ...(type.options || {}), ...(it.options || {}) },
      footprint: [wx - hx, wz - hz, wx + hx, wz + hz],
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
