// On-screen UI: room label, minimap + full floor plan, joystick, buttons, help, toasts, problems panel.
const $ = (id) => document.getElementById(id);
const DEG = Math.PI / 180;

export class UI {
  constructor({ nav, onShare, onToggleMode, onRoom }) {
    this.nav = nav;
    this.onShare = onShare; this.onToggleMode = onToggleMode; this.onRoom = onRoom;
    this.isTouch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    document.body.classList.toggle('touch', this.isTouch);
    this.currentRoom = null;
    this.showIds = false;

    $('btn-mode').addEventListener('click', () => this.onToggleMode());
    $('btn-share').addEventListener('click', () => this.onShare());
    $('btn-help').addEventListener('click', () => this.showHelp(true));
    $('help-close').addEventListener('click', () => this.showHelp(false));
    $('minimap').addEventListener('click', () => this.openPlan());
    $('minimap').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.openPlan(); } });
    for (const id of ['plan', 'help']) {
      // click on the dimmed backdrop (outside the sheet) closes the dialog
      $(id).addEventListener('click', (e) => { if (e.target === e.currentTarget) this.closeModal(id); });
    }
    $('plan-close').addEventListener('click', () => this.closePlan());
    $('plan-ids').addEventListener('change', (e) => { this.showIds = e.target.checked; this.drawPlan(); });
    $('plan-canvas').addEventListener('click', (e) => this.planClick(e));
    $('problems-toggle').addEventListener('click', () => $('problems').classList.toggle('open'));
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') { this.closeAll(); return; }
      if (e.target && /input|textarea|select/i.test(e.target.tagName)) return;
      if (e.code === 'KeyM') { if (!$('plan').hidden) this.closePlan(); else if (!this.modalOpen()) this.openPlan(); return; }
      if (this.modalOpen()) return; // no moving or switching views behind an open dialog
      if (e.code === 'KeyV') this.onToggleMode();
    });
    window.addEventListener('resize', () => {
      if (this.cfg) this.mini = this.renderStatic(window.innerWidth < 600 ? 112 : 168, false);
      if (!$('plan').hidden) this.drawPlan();
    });
    this.bindJoystick();
  }

  // ---------- world ----------
  setWorld(cfg, structure, problems) {
    this.cfg = cfg;
    this.structure = structure;
    const b = structure.bounds;
    this.bounds = { x1: b.x1 - 0.5, z1: b.z1 - 0.5, x2: b.x2 + 0.5, z2: b.z2 + 0.5 };
    this.colors = {};
    for (const r of cfg.rooms) {
      const s = cfg.finishes.surfaces?.[r.finish.floor];
      this.colors[r.id] = s ? s.base : '#f2efe9';
    }
    this.mini = this.renderStatic(window.innerWidth < 600 ? 112 : 168, false);
    this.setProblems(problems);
    if (!$('plan').hidden) this.drawPlan();
  }

  renderStatic(maxW, labels, maxH = maxW * 1.3) {
    const b = this.bounds, bw = b.x2 - b.x1, bh = b.z2 - b.z1;
    const s = Math.min(maxW / bw, maxH / bh);
    const W = Math.round(bw * s), H = Math.round(bh * s);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const c = document.createElement('canvas');
    c.width = W * dpr; c.height = H * dpr;
    const ctx = c.getContext('2d');
    ctx.scale(dpr, dpr);
    const X = (x) => (x - b.x1) * s, Z = (z) => (z - b.z1) * s;
    for (const r of this.cfg.rooms) {
      ctx.fillStyle = r.kind === 'interior' ? this.colors[r.id] : r.kind === 'balcony' ? '#e3d6c3' : '#d9d4cc';
      ctx.fillRect(X(r.x1), Z(r.z1), r.w * s, r.d * s);
    }
    for (const it of this.cfg.items) {
      if (it.mount !== 'floor' || it.elevation > 2) continue;
      const [x1, z1, x2, z2] = it.footprint;
      ctx.fillStyle = it.type === 'rug' ? 'rgba(140,100,70,0.18)' : 'rgba(120,78,48,0.42)';
      roundRect(ctx, X(x1), Z(z1), (x2 - x1) * s, (z2 - z1) * s, Math.min(3, s * 0.3));
      ctx.fill();
    }
    ctx.fillStyle = '#3a2f28';
    for (const w of this.structure.colliders) ctx.fillRect(X(w.x1), Z(w.z1), Math.max(1, (w.x2 - w.x1) * s), Math.max(1, (w.z2 - w.z1) * s));
    if (labels) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const r of this.cfg.rooms) this.drawRoomLabel(ctx, r, s, X, Z);
      if (this.showIds) {
        ctx.font = `${Math.max(8, s * 0.5)}px ui-monospace, Menlo, monospace`;
        ctx.fillStyle = '#7a2e12';
        for (const it of this.cfg.items) {
          const [x1, z1, x2, z2] = it.footprint;
          ctx.fillText(it.id, X((x1 + x2) / 2), Z((z1 + z2) / 2));
        }
      }
    }
    return { canvas: c, W, H, s, X, Z };
  }

  // Fit a room's name (and size, if there's room) inside its rectangle: try the full name, then a
  // shorter one, shrinking the font down to 7px; tall narrow spaces get their label rotated.
  drawRoomLabel(ctx, r, s, X, Z) {
    const full = r.name.replace(/^Bedroom \d · /, '').replace(' (outside)', '');
    const names = [...new Set([full, full.replace(/\s*\(.*\)/, ''), r.short].filter(Boolean))];
    const pad = 4, base = Math.max(9, Math.min(15, s * 0.95));
    const font = (fs) => `600 ${fs}px system-ui, -apple-system, Segoe UI, sans-serif`;
    const tryFit = (along, across) => {
      for (let fs = base; fs >= 7; fs -= 0.5) {
        if (fs * 1.2 > across) continue;
        ctx.font = font(fs);
        const name = names.find((n) => ctx.measureText(n).width <= along);
        if (name) return { name, fs };
      }
      return null;
    };
    const w = r.w * s - pad * 2, h = r.d * s - pad * 2;
    let rotated = false, fit = tryFit(w, h);
    if ((!fit || fit.name !== names[0]) && h > w * 1.4) {
      const alt = tryFit(h, w);
      if (alt && (!fit || alt.fs >= fit.fs || alt.name === names[0])) { fit = alt; rotated = true; }
    }
    if (!fit) return;
    const along = rotated ? h : w, across = rotated ? w : h;
    const sizeFs = fit.fs * 0.8;
    ctx.font = `${sizeFs}px system-ui, sans-serif`;
    const showSize = r.label && across >= fit.fs * 1.2 + sizeFs * 1.3 && ctx.measureText(r.label).width <= along;
    ctx.save();
    ctx.translate(X(r.cx), Z(r.cz));
    if (rotated) ctx.rotate(-Math.PI / 2);
    ctx.font = font(fit.fs); ctx.fillStyle = '#2a211b';
    ctx.fillText(fit.name, 0, showSize ? -fit.fs * 0.55 : 0);
    if (showSize) { ctx.font = `${sizeFs}px system-ui, sans-serif`; ctx.fillStyle = '#6b5a4c'; ctx.fillText(r.label, 0, fit.fs * 0.6); }
    ctx.restore();
  }

  drawMarker(ctx, m, scale = 1) {
    const p = this.nav.pose();
    if (p.mode !== 'walk') return;
    const x = m.X(p.x), z = m.Z(p.z);
    const yaw = p.yaw * DEG;
    const len = 26 * scale, half = 32 * DEG;
    const ang = Math.atan2(Math.cos(yaw), Math.sin(yaw)); // canvas angle of forward (x right, y down)
    const g = ctx.createRadialGradient(x, z, 0, x, z, len);
    g.addColorStop(0, 'rgba(214,140,70,0.55)'); g.addColorStop(1, 'rgba(214,140,70,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(x, z); ctx.arc(x, z, len, ang - half, ang + half); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#c8742f'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, z, 4.5 * scale, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  }

  update() {
    if (!this.mini) return;
    const c = $('minimap');
    const m = this.mini;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (c.width !== m.W * dpr) { c.width = m.W * dpr; c.height = m.H * dpr; c.style.width = `${m.W}px`; c.style.height = `${m.H}px`; }
    const ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(m.canvas, 0, 0);
    ctx.scale(dpr, dpr);
    this.drawMarker(ctx, m, 0.8);
    const p = this.nav.pose();
    const room = p.mode === 'walk' ? this.cfg.roomAt(p.x, p.z) : null;
    if (room !== this.currentRoom) {
      this.currentRoom = room;
      const pill = $('room');
      if (room) {
        $('room-name').textContent = room.name;
        $('room-size').textContent = room.label || '';
        pill.classList.add('show');
      } else pill.classList.remove('show');
      this.onRoom?.(room);
    }
  }

  // ---------- dialogs ----------
  // While a dialog is open the rest of the page is inert (not focusable or clickable), focus moves into
  // the dialog, and it goes back to whatever had it when the dialog closes.
  modalOpen() { return !$('plan').hidden || !$('help').hidden; }

  openModal(id, focusId) {
    if (!$(id).hidden) return;
    this.closeAll();
    this.lastFocus = document.activeElement;
    $(id).hidden = false;
    for (const el of document.body.children) if (el.id !== id && el.tagName !== 'SCRIPT') el.inert = true;
    this.nav.keys.clear(); this.nav.joy.x = this.nav.joy.y = 0;
    requestAnimationFrame(() => $(focusId)?.focus());
  }

  closeModal(id) {
    if ($(id).hidden) return;
    $(id).hidden = true;
    if (id === 'help') try { localStorage.setItem('home-help-seen', '1'); } catch { /* private mode */ }
    if (!this.modalOpen()) {
      for (const el of document.body.children) el.inert = false;
      const f = this.lastFocus;
      this.lastFocus = null;
      if (f && f.isConnected && f !== document.body) f.focus();
    }
  }

  closeAll() { this.closeModal('plan'); this.closeModal('help'); }

  // ---------- full plan overlay ----------
  openPlan() { this.openModal('plan', 'plan-sheet'); this.renderRoomChips(); this.drawPlan(); }
  closePlan() { this.closeModal('plan'); }

  renderRoomChips() {
    const box = $('plan-rooms');
    if (box.dataset.sig === this.cfg.signature) return;
    box.dataset.sig = this.cfg.signature;
    box.replaceChildren(...this.cfg.rooms.map((r) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = r.name.replace(' (outside)', '');
      b.addEventListener('click', () => this.jumpTo(r));
      return b;
    }));
  }

  jumpTo(room) {
    this.closePlan();
    this.fade(() => this.nav.goTo(room.view.x, room.view.z, room.view.facing, room.view.pitch));
  }

  drawPlan() {
    const box = $('plan-body').getBoundingClientRect();
    const plan = this.renderStatic(Math.max(200, box.width - 16), true, Math.max(200, box.height - 16));
    this.plan = plan;
    const c = $('plan-canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = plan.W * dpr; c.height = plan.H * dpr;
    c.style.width = `${plan.W}px`; c.style.height = `${plan.H}px`;
    const ctx = c.getContext('2d');
    ctx.drawImage(plan.canvas, 0, 0);
    ctx.scale(dpr, dpr);
    this.drawMarker(ctx, plan, 1.3);
  }

  planClick(e) {
    if (!this.plan) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = this.bounds.x1 + (e.clientX - r.left) / this.plan.s;
    const z = this.bounds.z1 + (e.clientY - r.top) / this.plan.s;
    const room = this.cfg.roomAt(x, z);
    if (room) this.jumpTo(room);
  }

  // ---------- joystick ----------
  bindJoystick() {
    const base = $('joystick'), knob = $('knob');
    let id = null;
    const R = 46;
    const set = (e) => {
      const r = base.getBoundingClientRect();
      let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy);
      if (d > R) { dx = (dx / d) * R; dy = (dy / d) * R; }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      this.nav.joy.x = dx / R; this.nav.joy.y = dy / R;
    };
    base.addEventListener('pointerdown', (e) => { id = e.pointerId; base.setPointerCapture(id); set(e); e.preventDefault(); });
    base.addEventListener('pointermove', (e) => { if (e.pointerId === id) set(e); });
    const end = (e) => {
      if (e.pointerId !== id) return;
      id = null; knob.style.transform = ''; this.nav.joy.x = 0; this.nav.joy.y = 0;
    };
    base.addEventListener('pointerup', end);
    base.addEventListener('pointercancel', end);
  }

  // ---------- misc ----------
  setMode(mode) {
    const dh = mode === 'dollhouse';
    $('btn-mode').querySelector('span').textContent = dh ? 'Walk' : 'Dollhouse';
    $('btn-mode').setAttribute('aria-label', dh ? 'Switch to walk view' : 'Switch to dollhouse view');
    document.body.classList.toggle('dollhouse', dh);
  }

  showHelp(show) { if (show) this.openModal('help', 'help-sheet'); else this.closeModal('help'); }

  setIntro(text) { if (text) $('help-lead').textContent = text; }

  maybeShowHelp(sharedLink = false) {
    if (sharedLink) $('help-lead').textContent = 'Someone shared this spot with you. Look around, then wander anywhere in the home.';
    let seen = false;
    try { seen = localStorage.getItem('home-help-seen') === '1'; } catch { /* ignore */ }
    if (!seen) this.showHelp(true);
  }

  toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  fade(mid) {
    const f = $('fade');
    f.classList.add('on');
    setTimeout(() => { mid(); requestAnimationFrame(() => f.classList.remove('on')); }, 220);
  }

  setProblems(list) {
    const box = $('problems');
    const uniq = [...new Set(list)];
    box.hidden = uniq.length === 0;
    $('problems-count').textContent = `${uniq.length} config problem${uniq.length === 1 ? '' : 's'}`;
    $('problems-list').innerHTML = '';
    for (const p of uniq) {
      const li = document.createElement('li');
      li.textContent = p;
      $('problems-list').appendChild(li);
    }
  }

  loaded() { $('loading').classList.add('done'); setTimeout(() => $('loading').remove(), 700); }

  fatal(msg) {
    const l = $('loading');
    if (l) { l.classList.add('error'); l.querySelector('.msg').textContent = msg; }
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
