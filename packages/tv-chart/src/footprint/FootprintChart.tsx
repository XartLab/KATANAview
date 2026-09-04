import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { barDelta, levelDelta, type OfBar, type OfPriceLevel, type OrderflowFeed } from '../datafeed/orderflow-types';

// Self-made footprint / orderflow chart. Spec: docs/tv-study/04-footprint-orderflow.md
// route 3 (canvas2d, standalone, NOT overlaid on TV — sits beside it). Owns its
// own viewport (pan/zoom + visible-range clipping); no TV pixel queries. CN colors:
// ask-dominant (buyers aggressive) = red/up, bid-dominant = green/down.
//
// Render discipline (impl-playbook): single rAF coalesced by a dirty flag, DPR-aware
// backing store, ResizeObserver-driven sizing, only visible columns drawn, text
// skipped when cells get too small. NO WebGPU (route 3 hard constraint).

export interface FootprintColors {
  bg: string;
  grid: string;
  text: string;
  textDim: string;
  ask: string;   // buyer aggressive (CN up)
  bid: string;   // seller aggressive (CN down)
  poc: string;
  crosshair: string;
}

const DEFAULT_COLORS: FootprintColors = {
  bg: '#0a0d13',
  grid: '#1b2230',
  text: '#c7d0dc',
  textDim: '#6b7686',
  ask: '#e5484d',
  bid: '#2bb24a',
  poc: '#e6b450',
  crosshair: '#5b6b80',
};

export interface FootprintChartProps {
  feed: OrderflowFeed;
  symbol: string;
  resolution?: string;
  /** Diagonal bid/ask ratio that flags an imbalance (ATAS default 3×). */
  imbalanceRatio?: number;
  colors?: Partial<FootprintColors>;
  className?: string;
  style?: CSSProperties;
}

const HEADER = 18;
const FOOTER = 30;
const PRICE_AX = 60;
const MIN_COL = 30;
const MAX_COL = 180;
const DEFAULT_COL = 76;

interface View {
  colW: number;
  /** Bars hidden off the right edge (0 = newest visible). */
  offset: number;
}

interface Hover {
  x: number;
  y: number;
  barIndex: number; // absolute index into bars
  level?: OfPriceLevel;
}

const fmtTime = (ms: number): string => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
};

const fmtPrice = (p: number, decimals: number): string => p.toFixed(decimals);

export function FootprintChart({
  feed,
  symbol,
  resolution = '60',
  imbalanceRatio = 3,
  colors,
  className,
  style,
}: FootprintChartProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const barsRef = useRef<OfBar[]>([]);
  const viewRef = useRef<View>({ colW: DEFAULT_COL, offset: 0 });
  const hoverRef = useRef<Hover | null>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const dirtyRef = useRef(false);
  const rafRef = useRef(0);
  const [empty, setEmpty] = useState(true);

  const col = { ...DEFAULT_COLORS, ...colors };

  // ---- render ----
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const requestDraw = () => {
      if (dirtyRef.current) return;
      dirtyRef.current = true;
      rafRef.current = requestAnimationFrame(() => {
        dirtyRef.current = false;
        draw();
      });
    };

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      sizeRef.current = { w, h, dpr };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      draw(); // direct: paint immediately on size change (rAF is paused in hidden tabs)
    };

    function draw() {
      const { w: W, h: H, dpr } = sizeRef.current;
      if (!ctx || W === 0 || H === 0) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = col.bg;
      ctx.fillRect(0, 0, W, H);

      const bars = barsRef.current;
      if (bars.length === 0) return;

      const { colW, offset } = viewRef.current;
      const plotX1 = W - PRICE_AX;
      const plotY0 = HEADER;
      const plotY1 = H - FOOTER;
      const plotH = plotY1 - plotY0;
      const visibleCount = Math.max(1, Math.floor(plotX1 / colW));
      const endIdx = bars.length - offset;
      const startIdx = Math.max(0, endIdx - visibleCount);
      const visible = bars.slice(startIdx, endIdx);
      if (visible.length === 0) return;

      // Price range across visible bars + representative tick.
      let pMin = Infinity;
      let pMax = -Infinity;
      let tick = Infinity;
      let maxLevelVol = 1;
      for (const b of visible) {
        for (let i = 0; i < b.levels.length; i++) {
          const lv = b.levels[i];
          if (!lv) continue;
          if (lv.price < pMin) pMin = lv.price;
          if (lv.price > pMax) pMax = lv.price;
          const v = lv.bidVol + lv.askVol;
          if (v > maxLevelVol) maxLevelVol = v;
          const prev = b.levels[i - 1];
          if (prev) tick = Math.min(tick, lv.price - prev.price);
        }
      }
      if (!isFinite(tick) || tick <= 0) tick = (pMax - pMin) / 20 || 1;
      // pad one row each side
      pMin -= tick;
      pMax += tick;
      const span = pMax - pMin || 1;
      const decimals = Math.max(0, Math.min(8, -Math.floor(Math.log10(tick)) + 1));
      const yFor = (price: number) => plotY0 + ((pMax - price) / span) * plotH;
      const rowPx = (tick / span) * plotH;
      const showText = rowPx >= 9 && colW >= 46;
      const cellW = colW - 2;
      const half = cellW / 2;

      // ---- columns ----
      ctx.textBaseline = 'middle';
      ctx.font = '10px ui-monospace,SFMono-Regular,Menlo,monospace';
      for (let k = 0; k < visible.length; k++) {
        const bar = visible[k];
        if (!bar) continue;
        const xLeft = plotX1 - (visible.length - k) * colW + 1;
        const xMid = xLeft + cellW / 2;
        // build price->level map for diagonal imbalance
        const byPrice = new Map<number, OfPriceLevel>();
        for (const lv of bar.levels) byPrice.set(+lv.price.toFixed(decimals + 2), lv);

        for (const lv of bar.levels) {
          const cy = yFor(lv.price);
          const yTop = cy - rowPx / 2;
          const total = lv.bidVol + lv.askVol;
          const d = levelDelta(lv);
          const intensity = 0.08 + 0.5 * (total / maxLevelVol);
          // cell bg by dominant side
          ctx.fillStyle = hexA(d >= 0 ? col.ask : col.bid, intensity);
          ctx.fillRect(xLeft, yTop, cellW, Math.max(1, rowPx));

          // diagonal imbalance (ATAS): ask@P vs bid@P+tick ; bid@P vs ask@P-tick
          const askUp = byPrice.get(+(lv.price + tick).toFixed(decimals + 2));
          const bidDn = byPrice.get(+(lv.price - tick).toFixed(decimals + 2));
          if (askUp && lv.askVol >= imbalanceRatio * Math.max(1, askUp.bidVol)) {
            ctx.fillStyle = hexA(col.ask, 0.9);
            ctx.fillRect(xMid, yTop, half, Math.max(1, rowPx));
          }
          if (bidDn && lv.bidVol >= imbalanceRatio * Math.max(1, bidDn.askVol)) {
            ctx.fillStyle = hexA(col.bid, 0.9);
            ctx.fillRect(xLeft, yTop, half, Math.max(1, rowPx));
          }

          if (showText) {
            ctx.fillStyle = col.text;
            ctx.textAlign = 'right';
            ctx.fillText(String(lv.bidVol), xMid - 3, cy);
            ctx.textAlign = 'left';
            ctx.fillText(String(lv.askVol), xMid + 3, cy);
          }
        }

        // POC outline
        const pocLv = bar.levels.find((l: OfPriceLevel) => l.price === bar.poc);
        if (pocLv) {
          const cy = yFor(bar.poc);
          ctx.strokeStyle = col.poc;
          ctx.lineWidth = 1;
          ctx.strokeRect(xLeft + 0.5, cy - rowPx / 2 + 0.5, cellW - 1, Math.max(1, rowPx) - 1);
        }

        // mid split line
        ctx.strokeStyle = col.grid;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(xMid) + 0.5, plotY0);
        ctx.lineTo(Math.round(xMid) + 0.5, plotY1);
        ctx.stroke();

        // Candle in the column gutter (TT SeriesCandlesPaneView geometry: body =
        // open<->close rect, wick = high<->low line at center, doji -> 1px; CN
        // up=red/down=green). Slim while numbers show (sits in the bid|ask gutter),
        // widens when zoomed out so price action stays legible.
        {
          const up = bar.close >= bar.open;
          ctx.fillStyle = up ? col.ask : col.bid;
          const yHigh = yFor(bar.high);
          const yLow = yFor(bar.low);
          const bodyTop = Math.min(yFor(bar.open), yFor(bar.close));
          const bodyBot = Math.max(yFor(bar.open), yFor(bar.close));
          const bodyW = showText ? Math.max(2, Math.min(6, colW * 0.1)) : Math.max(3, colW - 4);
          ctx.fillRect(Math.round(xMid) - 0.5, Math.round(yHigh), 1, Math.max(1, Math.round(yLow - yHigh)));
          ctx.fillRect(Math.round(xMid - bodyW / 2), Math.round(bodyTop), Math.round(bodyW), Math.max(1, Math.round(bodyBot - bodyTop)));
        }

        // header: bar delta
        if (colW >= 44) {
          const bd = barDelta(bar);
          ctx.fillStyle = bd >= 0 ? col.ask : col.bid;
          ctx.textAlign = 'center';
          ctx.font = '10px ui-monospace,monospace';
          ctx.fillText((bd >= 0 ? '+' : '') + bd, xMid, HEADER / 2);
          // footer: total vol + time
          ctx.fillStyle = col.textDim;
          ctx.fillText(String(bar.totalBid + bar.totalAsk), xMid, H - FOOTER + 9);
          if (k % 2 === 0 || colW >= 70) ctx.fillText(fmtTime(bar.time), xMid, H - FOOTER + 21);
        }
      }

      // ---- price axis ----
      ctx.fillStyle = col.bg;
      ctx.fillRect(plotX1, 0, PRICE_AX, H);
      ctx.strokeStyle = col.grid;
      ctx.beginPath();
      ctx.moveTo(plotX1 + 0.5, 0);
      ctx.lineTo(plotX1 + 0.5, H);
      ctx.stroke();
      ctx.fillStyle = col.textDim;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const labelN = Math.max(2, Math.floor(plotH / 40));
      for (let i = 0; i <= labelN; i++) {
        const price = pMax - (span * i) / labelN;
        const y = plotY0 + (plotH * i) / labelN;
        ctx.fillText(fmtPrice(price, decimals), plotX1 + 6, y);
        ctx.strokeStyle = hexA(col.grid, 0.5);
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(plotX1, Math.round(y) + 0.5);
        ctx.stroke();
      }

      // ---- crosshair + readout ----
      const hv = hoverRef.current;
      if (hv && hv.x < plotX1 && hv.y > plotY0 && hv.y < plotY1) {
        ctx.strokeStyle = col.crosshair;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, Math.round(hv.y) + 0.5);
        ctx.lineTo(plotX1, Math.round(hv.y) + 0.5);
        ctx.moveTo(Math.round(hv.x) + 0.5, plotY0);
        ctx.lineTo(Math.round(hv.x) + 0.5, plotY1);
        ctx.stroke();
        ctx.setLineDash([]);
        const price = pMax - ((hv.y - plotY0) / plotH) * span;
        // price tag on axis
        ctx.fillStyle = col.crosshair;
        ctx.fillRect(plotX1, hv.y - 8, PRICE_AX, 16);
        ctx.fillStyle = '#0a0d13';
        ctx.textAlign = 'left';
        ctx.fillText(fmtPrice(price, decimals), plotX1 + 6, hv.y);
        // readout box
        const bar = barsRef.current[hv.barIndex];
        if (bar) {
          const lv = hv.level;
          const lines = lv
            ? [`${fmtPrice(lv.price, decimals)}`, `bid ${lv.bidVol}  ask ${lv.askVol}`, `Δ ${levelDelta(lv)}`]
            : [fmtTime(bar.time), `ΣΔ ${barDelta(bar)}`, `vol ${bar.totalBid + bar.totalAsk}`];
          const bw = 96;
          const bx = Math.min(hv.x + 12, plotX1 - bw - 4);
          const by = Math.min(hv.y + 12, plotY1 - 50);
          ctx.fillStyle = 'rgba(16,20,28,0.95)';
          ctx.fillRect(bx, by, bw, 14 * lines.length + 8);
          ctx.strokeStyle = col.grid;
          ctx.strokeRect(bx + 0.5, by + 0.5, bw, 14 * lines.length + 8);
          ctx.fillStyle = col.text;
          ctx.textAlign = 'left';
          lines.forEach((ln, i) => ctx.fillText(ln, bx + 6, by + 12 + i * 14));
        }
      }
    }

    // map mouse x/y to bar index + level
    const hitTest = (mx: number, my: number): Hover | null => {
      const { w: W, h: H } = sizeRef.current;
      const bars = barsRef.current;
      if (bars.length === 0) return null;
      const { colW, offset } = viewRef.current;
      const plotX1 = W - PRICE_AX;
      const plotY0 = HEADER;
      const plotY1 = H - FOOTER;
      if (mx >= plotX1) return null;
      const visibleCount = Math.max(1, Math.floor(plotX1 / colW));
      const endIdx = bars.length - offset;
      const startIdx = Math.max(0, endIdx - visibleCount);
      const visible = bars.slice(startIdx, endIdx);
      const fromRight = Math.floor((plotX1 - mx) / colW);
      const k = visible.length - 1 - fromRight;
      if (k < 0 || k >= visible.length) return null;
      const barIndex = startIdx + k;
      const bar = bars[barIndex];
      if (!bar) return null;
      // price range (recompute light) to find level
      let pMin = Infinity;
      let pMax = -Infinity;
      let tick = Infinity;
      for (const b of visible) for (let i = 0; i < b.levels.length; i++) {
        const lv = b.levels[i];
        if (!lv) continue;
        if (lv.price < pMin) pMin = lv.price;
        if (lv.price > pMax) pMax = lv.price;
        const prev = b.levels[i - 1];
        if (prev) tick = Math.min(tick, lv.price - prev.price);
      }
      if (!isFinite(tick) || tick <= 0) tick = (pMax - pMin) / 20 || 1;
      pMin -= tick; pMax += tick;
      const span = pMax - pMin || 1;
      const price = pMax - ((my - plotY0) / (plotY1 - plotY0)) * span;
      const level = bar.levels.reduce<OfPriceLevel | undefined>((best: OfPriceLevel | undefined, lv: OfPriceLevel) =>
        !best || Math.abs(lv.price - price) < Math.abs(best.price - price) ? lv : best, undefined);
      return { x: mx, y: my, barIndex, level };
    };

    // ---- pointer interaction: drag-pan + wheel-zoom + hover ----
    let dragging = false;
    let dragStartX = 0;
    let dragStartOffset = 0;

    const onDown = (e: PointerEvent) => {
      dragging = true;
      dragStartX = e.offsetX;
      dragStartOffset = viewRef.current.offset;
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      if (dragging) {
        const dx = e.offsetX - dragStartX;
        const shift = Math.round(dx / viewRef.current.colW);
        const maxOffset = Math.max(0, barsRef.current.length - 1);
        viewRef.current.offset = Math.min(maxOffset, Math.max(0, dragStartOffset + shift));
      }
      hoverRef.current = hitTest(e.offsetX, e.offsetY);
      requestDraw();
    };
    const onUp = (e: PointerEvent) => {
      dragging = false;
      try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    };
    const onLeave = () => { hoverRef.current = null; requestDraw(); };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      const next = e.deltaY < 0 ? v.colW * 1.15 : v.colW / 1.15;
      v.colW = Math.min(MAX_COL, Math.max(MIN_COL, next));
      requestDraw();
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();

    // ---- data: history + live ----
    let uid: string | undefined;
    let cancelled = false;
    viewRef.current.offset = 0;
    barsRef.current = [];
    setEmpty(true);
    feed.getFootprint(symbol, resolution, 0, Date.now()).then((bars) => {
      if (cancelled) return;
      barsRef.current = bars;
      setEmpty(bars.length === 0);
      draw(); // direct: data is in, paint now (don't depend on rAF firing)
      uid = feed.subscribeFootprint(symbol, resolution, (bar) => {
        const arr = barsRef.current;
        const lastBar = arr[arr.length - 1];
        if (lastBar && lastBar.time === bar.time) arr[arr.length - 1] = bar;
        else arr.push(bar);
        requestDraw();
      });
    });

    return () => {
      cancelled = true;
      if (uid) feed.unsubscribeFootprint(uid);
      ro.disconnect();
      cancelAnimationFrame(rafRef.current);
      // Reset the coalescing flag: cancelAnimationFrame kills the pending frame
      // before draw() can clear dirty, so without this the next mount's
      // requestDraw() sees dirty===true and never schedules (StrictMode double
      // mount => blank canvas). Must clear here.
      dirtyRef.current = false;
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feed, symbol, resolution, imbalanceRatio]);

  return (
    <div ref={wrapRef} className={className} style={{ position: 'relative', width: '100%', height: '100%', ...style }}>
      <canvas ref={canvasRef} style={{ display: 'block', cursor: 'crosshair' }} />
      {empty && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: col.textDim, font: '12px ui-sans-serif,system-ui', pointerEvents: 'none' }}>
          无逐笔数据 — 等待 orderflow 源
        </div>
      )}
    </div>
  );
}

/** Hex (#rrggbb) + alpha 0..1 -> rgba(). */
function hexA(hex: string, a: number): string {
  const h = hex.replace('#', '');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r},${g},${b},${a})`;
}
