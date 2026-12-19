// Turns names from finishes.json (paints, surfaces, materials) into three.js materials.
// All textures are generated procedurally on a canvas — no image downloads.
import * as THREE from 'three';

const HEX = /^#[0-9a-f]{6}$/i;

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function shade(hex, amount) {
  const c = new THREE.Color(hex);
  const hsl = {};
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, Math.min(1, Math.max(0, hsl.l + amount)));
  return `#${c.getHexString()}`;
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function toTexture(c, { repeat = true, srgb = true, aniso = 1 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = aniso;
  return t;
}

// ---------- pattern painters ----------

function paintMarbleTile(ctx, x, y, w, h, s, rand) {
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.fillStyle = s.base; ctx.fillRect(x, y, w, h);
  for (let i = 0; i < 7; i++) {
    const gx = x + rand() * w, gy = y + rand() * h, r = (0.3 + rand() * 0.6) * w;
    const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, r);
    const tone = rand() > 0.5 ? shade(s.base, -0.035) : shade(s.base, 0.02);
    g.addColorStop(0, tone + '30'); g.addColorStop(1, tone + '00');
    ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  }
  const vein = s.vein || '#a7a199';
  const veins = 2 + Math.floor(rand() * 3);
  for (let v = 0; v < veins; v++) {
    const pts = [];
    let px = x + rand() * w, py = y + (rand() < 0.5 ? 0 : h);
    let ang = (py === y ? 1 : -1) * (Math.PI / 2) + (rand() - 0.5) * 1.6;
    const steps = 60 + Math.floor(rand() * 40);
    for (let i = 0; i < steps; i++) {
      pts.push([px, py]);
      ang += (rand() - 0.5) * 0.45;
      const step = w / 45;
      px += Math.cos(ang) * step; py += Math.sin(ang) * step;
    }
    const stroke = (width, alpha) => {
      ctx.beginPath();
      pts.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b)));
      ctx.strokeStyle = vein; ctx.globalAlpha = alpha; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.stroke();
    };
    stroke(w / 30, 0.05); stroke(w / 90, 0.22); stroke(w / 260, 0.45);
    // hairline branches
    for (let b = 0; b < 3; b++) {
      const [sx, sy] = pts[Math.floor(rand() * pts.length)];
      let bx = sx, by = sy, ba = rand() * Math.PI * 2;
      ctx.beginPath(); ctx.moveTo(bx, by);
      for (let i = 0; i < 25; i++) { ba += (rand() - 0.5) * 0.6; bx += Math.cos(ba) * w / 60; by += Math.sin(ba) * w / 60; ctx.lineTo(bx, by); }
      ctx.globalAlpha = 0.2; ctx.lineWidth = w / 400; ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function paintPlainTile(ctx, x, y, w, h, s, rand) {
  const tone = shade(s.base, (rand() - 0.5) * 0.025);
  ctx.fillStyle = tone; ctx.fillRect(x, y, w, h);
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#ffffff10'); g.addColorStop(1, '#00000008');
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  if ((s.roughness ?? 0.3) > 0.6) {
    for (let i = 0; i < w * h / 60; i++) {
      ctx.fillStyle = rand() > 0.5 ? '#00000010' : '#ffffff14';
      ctx.fillRect(x + rand() * w, y + rand() * h, 1.5, 1.5);
    }
  }
}

function surfaceTexture(s, seed, aniso) {
  // One texture = a block of 2 x 2 tiles. Grout is drawn as half-width at every edge so blocks repeat seamlessly.
  const [tw, th] = s.tileSize || [2, 2];
  const pxPerFt = s.pattern === 'marble' ? 128 : 96;
  const W = Math.round(2 * tw * pxPerFt), H = Math.round(2 * th * pxPerFt);
  const [c, ctx] = canvas(W, H);
  const rand = rng(seed);
  ctx.fillStyle = s.grout || shade(s.base, -0.08); ctx.fillRect(0, 0, W, H);
  const grout = s.pattern === 'plain' ? 0 : Math.max(2, Math.round(pxPerFt * 0.012));
  const cw = W / 2, ch = H / 2;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const x = i * cw + grout / 2, y = j * ch + grout / 2, w = cw - grout, h = ch - grout;
    if (s.pattern === 'marble') paintMarbleTile(ctx, x, y, w, h, s, rand);
    else paintPlainTile(ctx, x, y, w, h, s, rand);
  }
  const tex = toTexture(c, { aniso });
  return { tex, block: [2 * tw, 2 * th] };
}

function woodTexture(seed) {
  const [c, ctx] = canvas(512, 512);
  const rand = rng(seed);
  ctx.fillStyle = '#f3f3f3'; ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 150; i++) {
    const y0 = rand() * 512, amp = 2 + rand() * 6, freq = 0.004 + rand() * 0.01, phase = rand() * 6.28;
    const v = Math.floor(200 + rand() * 40);
    ctx.strokeStyle = `rgba(${v},${v},${v},${0.25 + rand() * 0.45})`;
    ctx.lineWidth = 0.6 + rand() * 2.4;
    ctx.beginPath();
    for (let x = -10; x <= 522; x += 8) {
      const y = y0 + Math.sin(x * freq + phase) * amp;
      x < 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return toTexture(c);
}

function noiseTexture(seed, base = 244, spread = 14, weave = true) {
  const [c, ctx] = canvas(256, 256);
  const rand = rng(seed);
  const img = ctx.createImageData(256, 256);
  for (let i = 0; i < img.data.length; i += 4) {
    const p = i / 4, x = p % 256, y = Math.floor(p / 256);
    let v = base + (rand() - 0.5) * spread;
    if (weave && ((x % 4 === 0) !== (y % 4 === 0))) v -= 6;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return toTexture(c);
}

function graniteTexture(hex, seed) {
  const [c, ctx] = canvas(512, 512);
  const rand = rng(seed);
  ctx.fillStyle = hex; ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 9000; i++) {
    const r = rand();
    ctx.fillStyle = r > 0.75 ? shade(hex, 0.35 + rand() * 0.3) : r > 0.35 ? shade(hex, 0.08 + rand() * 0.1) : shade(hex, -0.05);
    ctx.globalAlpha = 0.4 + rand() * 0.6;
    const s = 0.6 + rand() * 1.8;
    ctx.fillRect(rand() * 512, rand() * 512, s, s);
  }
  ctx.globalAlpha = 1;
  return toTexture(c);
}

export function rugTexture(pattern, primary, secondary, seed) {
  const [c, ctx] = canvas(512, 384);
  const rand = rng(seed);
  const W = 512, H = 384;
  if (pattern === 'stripes') {
    const n = 9;
    for (let i = 0; i < n; i++) { ctx.fillStyle = i % 2 ? secondary : primary; ctx.fillRect((i * W) / n, 0, W / n + 1, H); }
  } else if (pattern === 'waves') {
    ctx.fillStyle = secondary; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = primary;
    for (let i = -2; i < 16; i++) {
      const y0 = i * 28 + rand() * 6, thick = 7 + rand() * 9, f = 0.012 + rand() * 0.01, ph = rand() * 6.28;
      ctx.beginPath();
      for (let x = 0; x <= W; x += 6) ctx.lineTo(x, y0 + Math.sin(x * f + ph) * 14);
      for (let x = W; x >= 0; x -= 6) ctx.lineTo(x, y0 + thick + Math.sin(x * f + ph + 0.5) * 14 * 0.9);
      ctx.closePath(); ctx.fill();
    }
  } else if (pattern === 'border') {
    ctx.fillStyle = secondary; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = primary; ctx.fillRect(W * 0.1, H * 0.12, W * 0.8, H * 0.76);
  } else {
    ctx.fillStyle = primary; ctx.fillRect(0, 0, W, H);
  }
  // fibre noise
  for (let i = 0; i < 14000; i++) {
    ctx.fillStyle = rand() > 0.5 ? '#ffffff' : '#000000';
    ctx.globalAlpha = 0.05; ctx.fillRect(rand() * W, rand() * H, 1.4, 1.4);
  }
  ctx.globalAlpha = 1;
  const t = toTexture(c, { repeat: false });
  return t;
}

// ---------- library ----------

export class MaterialLibrary {
  constructor(finishes, renderer) {
    this.f = finishes;
    this.paints = finishes.paints || {};
    this.surfaces = finishes.surfaces || {};
    this.materials = finishes.materials || {};
    this.cache = new Map();
    this.owned = new Set();
    this.problems = [];
    this.aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.shared = { wood: null, fabric: null };
  }

  track(m) { this.owned.add(m); if (m.map) this.owned.add(m.map); return m; }

  missing(kind, ref) {
    const msg = `Unknown ${kind} "${ref}" — using grey instead (check finishes.json)`;
    if (!this.problems.includes(msg)) this.problems.push(msg);
  }

  paint(ref, glow = 0) {
    const key = `paint:${ref}:${glow}`;
    if (this.cache.has(key)) return this.cache.get(key);
    let hex = HEX.test(ref) ? ref : this.paints[ref];
    if (!hex) { this.missing('paint', ref); hex = '#9a9a9a'; }
    const m = this.track(new THREE.MeshStandardMaterial({ color: hex, roughness: 0.92, metalness: 0 }));
    if (glow) { m.emissive = new THREE.Color(hex); m.emissiveIntensity = glow; }
    m.userData.block = [1, 1];
    this.cache.set(key, m);
    return m;
  }

  surface(ref) {
    const key = `surface:${ref}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const s = this.surfaces[ref];
    let m;
    if (!s) {
      if (!HEX.test(ref)) this.missing('surface', ref);
      m = new THREE.MeshStandardMaterial({ color: HEX.test(ref) ? ref : '#9a9a9a', roughness: 0.4 });
      m.userData.block = [1, 1];
    } else {
      const { tex, block } = surfaceTexture(s, hashString(ref), this.aniso);
      m = new THREE.MeshStandardMaterial({ map: tex, roughness: s.roughness ?? 0.3, metalness: 0 });
      m.userData.block = block;
    }
    this.track(m);
    this.cache.set(key, m);
    return m;
  }

  material(ref) {
    const key = `mat:${ref}`;
    if (this.cache.has(key)) return this.cache.get(key);
    let spec = this.materials[ref];
    if (!spec && HEX.test(ref)) spec = { color: ref, roughness: 0.6 };
    if (!spec && this.surfaces[ref]) { const m = this.surface(ref); this.cache.set(key, m); return m; }
    if (!spec) { this.missing('material', ref); spec = { color: '#9a9a9a' }; }
    const opts = {
      color: spec.color, roughness: spec.roughness ?? 0.6, metalness: spec.metalness ?? 0,
    };
    if (spec.texture === 'wood') opts.map = this.shared.wood ||= this.trackTex(woodTexture(7));
    if (spec.texture === 'fabric') opts.map = this.shared.fabric ||= this.trackTex(noiseTexture(11));
    if (spec.texture === 'granite') { opts.map = this.trackTex(graniteTexture(spec.color, hashString(ref))); opts.color = '#ffffff'; }
    if (spec.opacity !== undefined && spec.opacity < 1) { opts.transparent = true; opts.opacity = spec.opacity; opts.depthWrite = false; }
    if (spec.emissive) { opts.emissive = spec.emissive; opts.emissiveIntensity = spec.emissiveIntensity ?? 1; }
    const m = this.track(new THREE.MeshStandardMaterial(opts));
    m.userData.transparent = !!opts.transparent;
    this.cache.set(key, m);
    return m;
  }

  trackTex(t) { this.owned.add(t); return t; }

  dispose() {
    for (const o of this.owned) o.dispose?.();
    this.owned.clear(); this.cache.clear();
  }
}

export { shade, hashString, rng };
