// ============================================================================
// GENERATIVE INSTRUMENT COMPILER CORE (Tripartite Layer C / S+ / O)
// Synced with Round 2 C10a conserved CVD-safe chromatic tokens.
// ============================================================================
const TOKENS = {
  bg: '#0f1318',
  surface: '#141920',
  rail: '#11161d',
  grid: '#1c232e',
  gridMajor: '#273140',
  border: '#262e3a',
  text: '#dce3ec',
  textDim: '#8c98a9',
  textMute: '#5d6878',
  up: '#38bdf8',
  down: '#d99b52',
  warn: '#f59e0b',
  crit: '#ff2e4c',
  haloDense: 'rgba(56, 189, 248, 0.22)',
  haloThin: 'rgba(245, 158, 11, 0.34)',
  haloVac: 'rgba(255, 46, 76, 0.72)',
  mono: '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  monoSm: '10px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  monoLg: '12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
};

function parseQuery() {
  const p = new URLSearchParams(window.location.search);
  return {
    mode: p.get('mode') || 'instrument',   // instrument | naive | scifi | scifi_cached | static_chrome | canvas_heartbeat
    stateStep: parseInt(p.get('state_step') || '0', 10),
    animTick: parseInt(p.get('anim_tick') || '0', 10),
    frozen: p.get('frozen') === '1',
    bench: p.get('bench') === '1',
    frames: parseInt(p.get('frames') || '300', 10),
  };
}

// Correct explicit mode-button state synchronization (fixes Inst -> 'instrument' mapping)
function syncModeButtons(activeMode) {
  const modeMap = {
    btnModeInst: 'instrument',
    btnModeNaive: 'naive',
    btnModeScifi: 'scifi',
    btnModeScifiCached: 'scifi_cached',
  };
  Object.entries(modeMap).forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('active', activeMode === val);
  });
}

// Panter-Dite asymmetric left-tail companding mapping u in [-1, +1] -> y_norm in [0, 1]
// Allocates higher perceptual resolution to downside risk tail (u < 0) while preserving T'(u) > 0 everywhere.
function panterDiteMap(u) {
  const clamped = Math.max(-1, Math.min(1, u));
  if (clamped < 0) {
    // Steeper downside resolution (left tail gets 68% of vertical visual dynamic range)
    const mag = Math.pow(Math.abs(clamped), 0.72);
    return 0.68 * (1 - mag);
  } else {
    const mag = Math.pow(clamped, 0.85);
    return 0.68 + 0.32 * mag;
  }
}

// Exact convex water-filling KKT controllable-risk salience allocator (eps = 0.02)
function allocateKKT(weights, kappas, sTot = 1.0, eps = 0.02) {
  const n = weights.length;
  const active = weights.map((w, i) => w > 0 ? Math.sqrt(w / (kappas[i] || 1)) : 0);
  const posIdx = active.map((a, i) => a > 0 ? i : -1).filter(i => i >= 0);
  if (posIdx.length === 0) return weights.map(() => 0);
  let lo = 1e-12;
  let hi = Math.max(...posIdx.map(i => (weights[i] / (kappas[i] || 1)) / (eps * eps))) * 2.0 + 1.0;
  for (let it = 0; it < 64; it++) {
    const mid = 0.5 * (lo + hi);
    let sSum = 0;
    for (const i of posIdx) {
      const s = Math.max(0, Math.sqrt((weights[i] / (kappas[i] || 1)) / mid) - eps);
      sSum += s;
    }
    if (sSum > sTot) lo = mid; else hi = mid;
  }
  const mu = 0.5 * (lo + hi);
  return weights.map((w, i) => w > 0 ? Math.max(0, Math.sqrt((w / (kappas[i] || 1)) / mu) - eps) : 0);
}

// Tripartite Offscreen Calibration Cache (Layer C)
class TripartiteCache {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.key = '';
    this.hits = 0;
    this.misses = 0;
  }
  ensure(w, h, dpr, key, drawFn, forceRedraw) {
    const fullKey = `${w}x${h}@${dpr}|${key}`;
    if (!forceRedraw && this.key === fullKey) {
      this.hits++;
      return this.canvas;
    }
    this.misses++;
    this.key = fullKey;
    this.canvas.width = Math.max(1, Math.floor(w * dpr));
    this.canvas.height = Math.max(1, Math.floor(h * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.clearRect(0, 0, w, h);
    drawFn(this.ctx, w, h);
    return this.canvas;
  }
  hitRate() {
    const tot = this.hits + this.misses;
    return tot ? (this.hits / tot) : 1.0;
  }
}

const _scifiStaticCache = new TripartiteCache();

function _drawVisibleSciFiStaticChrome(c, w, h) {
  // Visible static CRT scanlines + corner reticle brackets (used by both uncached & cached sci-fi arms)
  c.save();
  c.fillStyle = 'rgba(12, 20, 32, 0.05)';
  for (let y = 0; y < h; y += 3) {
    c.fillRect(0, y, w, 1);
  }
  c.strokeStyle = 'rgba(56, 189, 248, 0.24)';
  c.lineWidth = 1.25;
  const bl = 18;
  const corners = [
    [10, 10, 1, 1], [w - 10, 10, -1, 1],
    [10, h - 10, 1, -1], [w - 10, h - 10, -1, -1],
  ];
  for (const [cx, cy, dx, dy] of corners) {
    c.beginPath();
    c.moveTo(cx + dx * bl, cy); c.lineTo(cx, cy); c.lineTo(cx, cy + dy * bl);
    c.stroke();
  }
  c.restore();
}

// Fair Iso-Clutter Sci-Fi Skin Overlay (H4 revision: no invisible shadowBlur strawman!)
// - mode 'scifi' (scifi_uncached): visibly renders animated sweep, ambient pulse, rotating glowing HUD arcs,
//   and uncached per-frame scanline + glowing corner reticle passes (typical naive sci-fi canvas/CSS skin).
// - mode 'scifi_cached': caches the static scanline & corner reticle chrome offscreen once and composites
//   it cleanly alongside the animated sweep/pulse/arcs without per-frame shadowBlur thrashing.
function drawSciFiOrnamentLayer(ctx, w, h, animTick, cachedMode) {
  ctx.save();
  // 1. Visible low-gradient animated telemetry sweep (O_anim > 0 while matching static D_edge within +/-5%)
  const phase = ((animTick * 23) % (w + 320)) - 160;
  const grad = ctx.createLinearGradient(phase - 140, 0, phase + 140, 0);
  grad.addColorStop(0, 'rgba(56, 189, 248, 0.0)');
  grad.addColorStop(0.5, 'rgba(56, 189, 248, 0.085)');
  grad.addColorStop(1, 'rgba(56, 189, 248, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // 2. Visible pulsing ambient radial halo
  const pulse = 0.5 + 0.5 * Math.sin(animTick * 0.42);
  const rad = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.12, w * 0.5, h * 0.5, Math.max(w, h) * 0.58);
  rad.addColorStop(0, `rgba(56, 189, 248, ${(0.015 + 0.055 * pulse).toFixed(4)})`);
  rad.addColorStop(1, 'rgba(15, 19, 24, 0.0)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, w, h);

  // 3. Visible rotating HUD reticle arcs
  const cx = w * 0.5, cy = h * 0.5, r = Math.min(w, h) * 0.24;
  const ang = (animTick * 0.16) % (Math.PI * 2);
  ctx.strokeStyle = 'rgba(110, 160, 205, 0.22)';
  ctx.lineWidth = 1.5;
  if (!cachedMode) {
    // Uncached sci-fi skin applies live Gaussian shadowBlur on animated HUD vectors + uncached scanlines
    ctx.shadowColor = 'rgba(56, 189, 248, 0.55)';
    ctx.shadowBlur = 12;
  }
  for (let k = 0; k < 2; k++) {
    ctx.beginPath();
    ctx.arc(cx, cy, r * (0.72 + k * 0.22), ang + k * 1.4, ang + k * 1.4 + 1.1);
    ctx.stroke();
  }

  if (cachedMode) {
    ctx.shadowBlur = 0;
    const scImg = _scifiStaticCache.ensure(w, h, window.devicePixelRatio || 1, 'scifi_static_v1', _drawVisibleSciFiStaticChrome, false);
    ctx.drawImage(scImg, 0, 0, w, h);
  } else {
    // Uncached live redraw of visible scanlines and glowing HUD brackets
    ctx.shadowColor = 'rgba(56, 189, 248, 0.45)';
    ctx.shadowBlur = 8;
    _drawVisibleSciFiStaticChrome(ctx, w, h);
  }
  ctx.restore();
}

// Explicit M1 Counterexample Overlays for R_causal boundary audit:
// (a) static_chrome: non-data decorative corner brackets & rings with ZERO animation (O_stat > 0, O_anim = 0)
// (b) canvas_heartbeat: benign <0.02% area pulsing telemetry dot rendered on canvas (tests sensitivity to micro-liveness)
function drawModeOverlay(ctx, w, h, modeName, animTick) {
  if (modeName === 'scifi') {
    drawSciFiOrnamentLayer(ctx, w, h, animTick, false);
  } else if (modeName === 'scifi_cached') {
    drawSciFiOrnamentLayer(ctx, w, h, animTick, true);
  } else if (modeName === 'static_chrome') {
    _drawVisibleSciFiStaticChrome(ctx, w, h);
    ctx.save();
    ctx.strokeStyle = 'rgba(110, 160, 205, 0.22)';
    ctx.lineWidth = 1.5;
    const cx = w * 0.5, cy = h * 0.5, r = Math.min(w, h) * 0.24;
    for (let k = 0; k < 2; k++) {
      ctx.beginPath();
      ctx.arc(cx, cy, r * (0.72 + k * 0.22), k * 1.4, k * 1.4 + 1.1);
      ctx.stroke();
    }
    ctx.restore();
  } else if (modeName === 'canvas_heartbeat') {
    ctx.save();
    const alpha = (animTick % 2 === 0) ? 0.95 : 0.20;
    ctx.fillStyle = `rgba(56, 189, 248, ${alpha})`;
    ctx.beginPath();
    ctx.arc(w - 14, 14, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

// Raster-Flushed Headless Chromium Benchmark Runner (AL-5)
function runRasterBenchmark(canvas, ctx, renderFrameFn, nFrames, modeName) {
  const times = [];
  // Warmup 12 frames
  for (let i = 0; i < 12; i++) renderFrameFn(i, i);
  // Measure nFrames with synchronous raster commit (getImageData 1x1 forces full GPU/Skia rasterization!)
  for (let i = 0; i < nFrames; i++) {
    const t0 = performance.now();
    renderFrameFn(i, i);
    // Force full raster flush so Chromium cannot defer draw commands (AL-5!)
    ctx.getImageData(0, 0, 1, 1);
    const dt = performance.now() - t0;
    times.push(dt);
  }
  const sorted = times.slice().sort((a, b) => a - b);
  const pct = q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  return {
    mode: modeName,
    n_frames: nFrames,
    mean_ms: +mean.toFixed(3),
    p50_ms: +pct(0.50).toFixed(3),
    p95_ms: +pct(0.95).toFixed(3),
    p99_ms: +pct(0.99).toFixed(3),
    max_ms: +sorted[sorted.length - 1].toFixed(3),
  };
}
