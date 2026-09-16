// render/layers.ts —— 主图上 footprint 之外的独立图层（CERE-327 从 engine.draw() 搬出）：
// VRPOC 侧栏、影线/蜡烛、VWAP/现价线、价格轴、时间轴。每个函数只依赖传入的 view，不读引擎私有状态。
// 大单气泡自 CERE-346 起在 render/large-trades.ts（Large Trades：Flat/3D · 对数半径 · 窗口过滤 · 标签 · whale）。

import type { DrawBackend } from "../draw-backend";
import { fmt, label, line, line2, pricePill, withAlpha } from "../paint";
import { niceSteps } from "../scale";
import type { EngineTheme, FootprintBar } from "../types";
import { VRVP_POC_GOLD, type VolumeProfile } from "../volume-profile";
import {
  formatBarTime,
  lastPriceDash,
  timeAxisStep,
  type CandleColors,
  type LastPriceLine,
} from "./chart-appearance";

/** Chart Settings（CERE-341）传给轴 / 现价线的外观参数——全部可选，缺省 = 旧字面值（axis 10px / general 11 / 横网格开 / 本地时区） */
export type AxisDrawOpts = {
  /** 轴刻度 / 价格 pill / 时间标签字号（缺省 10） */
  axisFontPx?: number;
  /** 主图横网格线（缺省画） */
  gridH?: boolean;
  /** 时间轴时区 'local' | 'utc' | IANA（缺省 local） */
  timeZone?: string;
};

/** 主图像素视图（draw() 每帧算一次，各图层共享） */
export type MainView = {
  t: EngineTheme;
  vis: FootprintBar[];
  lo: number;
  hi: number;
  plotW: number;
  plotH: number;
  barW: number;
  tick: number;
  rawCellH: number;
  y: (price: number) => number;
  xAt: (i: number) => number;
};

export type VrvpDrawOpts = {
  /** 量柱横向最大长度（px），叠在绘图区右缘 */
  width: number;
  /** POC 行之外再画一条跨图虚线 */
  showPocLine: boolean;
  /** HVN / LVN 行左缘 ▲▼ 标记 */
  showNodes: boolean;
};

/** 三档饱和的 fill alpha：普通 / 高量 / POC 邻近 */
export const VRVP_TIER_ALPHA: readonly [number, number, number] = [0.16, 0.3, 0.46];
/** 价值区底带 / VAH·VAL 沿线 alpha */
const VRVP_VA_BAND_ALPHA = 0.05;
const VRVP_VA_EDGE_ALPHA = 0.4;

/**
 * VRVP 量分布侧栏（CERE-347）——画在足迹格之下：
 * 行条按 profile type 着色（volume 灰 / delta 按符号 / bidAsk 买右卖左分色 / trades accent），三档饱和，
 * POC 行金带（VRVP_POC_GOLD）+ 可选跨图虚线，价值区底带 + VAH/VAL 沿线，HVN ▲ / LVN ▼ 在 profile 左缘。
 */
export function drawVolumeProfileSidebar(
  ctx: DrawBackend,
  v: MainView,
  vp: VolumeProfile,
  o: VrvpDrawOpts,
) {
  const { t, plotW, plotH, y } = v;
  const { bins, pocPrice, maxVol, binSize } = vp;
  if (!bins.length || !(maxVol > 0)) return;
  const paneW = o.width;
  const left = plotW - paneW;
  let binPxH = v.rawCellH;
  if (binSize > 0) {
    const y0 = y(bins[0].price);
    const y1 = y(bins[0].price + binSize);
    if (Number.isFinite(y0) && Number.isFinite(y1)) binPxH = Math.max(1, Math.abs(y1 - y0));
  }
  const rowH = Math.max(1, binPxH - 1);

  // 价值区底带 + 上下沿
  const yVah = y(vp.vah);
  const yVal = y(vp.val);
  if (Number.isFinite(yVah) && Number.isFinite(yVal)) {
    const top = Math.max(0, Math.min(yVah, yVal));
    const bot = Math.min(plotH, Math.max(yVah, yVal));
    if (bot > top) {
      ctx.fillStyle = withAlpha(t.text, VRVP_VA_BAND_ALPHA);
      ctx.fillRect(left, top, paneW, bot - top);
    }
    ctx.strokeStyle = withAlpha(t.text, VRVP_VA_EDGE_ALPHA);
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    if (yVah >= 0 && yVah <= plotH)
      line(ctx, left, Math.round(yVah) + 0.5, plotW, Math.round(yVah) + 0.5);
    if (yVal >= 0 && yVal <= plotH)
      line(ctx, left, Math.round(yVal) + 0.5, plotW, Math.round(yVal) + 0.5);
  }

  const nodes: Array<{ cy: number; hvn: boolean }> = [];
  for (const bin of bins) {
    const cy = y(bin.price);
    if (!Number.isFinite(cy) || cy < -binPxH || cy > plotH + binPxH) continue;
    const bw = Math.round((bin.value / maxVol) * paneW);
    if (bw < 1) continue;
    const top = cy - binPxH / 2;
    if (bin.isPoc) {
      ctx.fillStyle = withAlpha(VRVP_POC_GOLD, 0.55);
      ctx.fillRect(plotW - bw, top, bw, rowH);
    } else if (vp.type === "bidAsk") {
      // 买右卖左：ask（主动买）贴轴，bid（主动卖）在外侧
      const alpha = VRVP_TIER_ALPHA[bin.tier];
      const buyW = bin.volume > 0 ? Math.round((bin.ask / bin.volume) * bw) : 0;
      const sellW = bw - buyW;
      if (sellW > 0) {
        ctx.fillStyle = withAlpha(t.down, alpha);
        ctx.fillRect(plotW - bw, top, sellW, rowH);
      }
      if (buyW > 0) {
        ctx.fillStyle = withAlpha(t.up, alpha);
        ctx.fillRect(plotW - buyW, top, buyW, rowH);
      }
    } else {
      const color =
        vp.type === "delta"
          ? bin.delta > 0
            ? t.up
            : bin.delta < 0
              ? t.down
              : t.fpNeutral
          : vp.type === "trades"
            ? t.accent
            : t.text;
      ctx.fillStyle = withAlpha(color, VRVP_TIER_ALPHA[bin.tier]);
      ctx.fillRect(plotW - bw, top, bw, rowH);
    }
    if (o.showNodes && (bin.hvn || bin.lvn)) nodes.push({ cy, hvn: bin.hvn });
  }

  // HVN ▲ / LVN ▼：profile 左缘外侧 6px
  if (nodes.length) {
    const r = Math.max(2, Math.min(4, binPxH / 2));
    const cx = left - 6;
    for (const n of nodes) {
      ctx.fillStyle = n.hvn ? withAlpha(t.sigHvn, 0.9) : withAlpha(t.text, 0.55);
      ctx.beginPath();
      if (n.hvn) {
        ctx.moveTo(cx, n.cy - r);
        ctx.lineTo(cx - r, n.cy + r);
        ctx.lineTo(cx + r, n.cy + r);
      } else {
        ctx.moveTo(cx, n.cy + r);
        ctx.lineTo(cx - r, n.cy - r);
        ctx.lineTo(cx + r, n.cy - r);
      }
      ctx.closePath();
      ctx.fill();
    }
  }

  const pocY = y(pocPrice);
  if (o.showPocLine && Number.isFinite(pocY)) {
    ctx.strokeStyle = withAlpha(VRVP_POC_GOLD, 0.45);
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    line(ctx, 0, pocY, plotW, pocY);
    ctx.setLineDash([]);
  }
}

/** 影线（贯穿 high..low，画在 chip 之下）；candles LOD 时再画细实体框。
 *  colorOf（CERE-341）：逐 bar 影线 / 实体色（按 delta 着色或 wick / border 分调）；缺省按收盘方向取 up / down */
export function drawWicks(
  ctx: DrawBackend,
  v: MainView,
  candlesOnly: boolean,
  colorOf?: (b: FootprintBar) => CandleColors,
) {
  const { t, vis, y, xAt, barW } = v;
  for (let i = 0; i < vis.length; i++) {
    const b = vis[i];
    const cx = Math.round(xAt(i) + barW / 2) + 0.5;
    const cc = colorOf ? colorOf(b) : null;
    const col = cc ? cc.wick : b.close >= b.open ? t.up : t.down;
    ctx.strokeStyle = withAlpha(col, 0.9);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, y(b.high));
    ctx.lineTo(cx, y(b.low));
    ctx.stroke();
    if (candlesOnly) {
      const bw = Math.max(2, Math.round(barW * 0.6));
      const top = y(Math.max(b.open, b.close));
      const bot = y(Math.min(b.open, b.close));
      if (cc && cc.body !== cc.wick) ctx.strokeStyle = withAlpha(cc.body, 0.9);
      ctx.strokeRect(cx - bw / 2, Math.round(top) + 0.5, bw, Math.max(1, Math.round(bot - top)));
    }
  }
}

/** 现价线外观（CERE-341）：lp 缺省 = 旧行为（accent 色 dash [4,3] 1px）；color 由调用方按 accent / 涨跌解析成色值 */
export type LastPriceDrawOpts = Pick<LastPriceLine, "enabled" | "width" | "dashLen" | "gapLen"> & {
  color: string;
};

/** VWAP 虚线 + 现价虚线 + 价格 pill；generalFontPx 决定 VWAP 标签字号（general − 2，缺省 9） */
export function drawVwapAndLast(
  ctx: DrawBackend,
  v: MainView,
  vwap: number,
  last: number,
  lp?: LastPriceDrawOpts,
  fonts?: { general?: number; axis?: number },
) {
  const { t, lo, hi, plotW, y, tick } = v;
  const labelPx = fonts?.general !== undefined ? Math.max(7, fonts.general - 2) : 9;
  const axisPx = fonts?.axis ?? 10;
  if (vwap > lo && vwap < hi) {
    ctx.strokeStyle = withAlpha(t.text, 0.7);
    ctx.setLineDash([2, 3]);
    line(ctx, 0, y(vwap), plotW, y(vwap));
    ctx.setLineDash([]);
    label(ctx, "VWAP", plotW - 40, y(vwap) - 6, t.text, labelPx);
  }
  if (last > lo && last < hi && (lp?.enabled ?? true)) {
    const yl = y(last);
    const color = lp?.color ?? t.accent;
    ctx.strokeStyle = color;
    ctx.lineWidth = lp?.width ?? 1;
    ctx.setLineDash(lp ? lastPriceDash(lp) : [4, 3]);
    line(ctx, 0, yl, plotW, yl);
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    pricePill(ctx, plotW, yl, fmt(last, tick), color, t.bg, axisPx);
  }
}

/** 右侧价格轴列（贯穿主图 + 子面板）+ 主图价格刻度/网格（gridH = false 只画刻度不画横线） */
export function drawPriceAxis(
  ctx: DrawBackend,
  v: MainView,
  axisW: number,
  h: number,
  axisTop: number,
  o?: AxisDrawOpts,
) {
  const { t, lo, hi, plotW, plotH, y, tick } = v;
  ctx.fillStyle = t.bg;
  ctx.fillRect(plotW, 0, axisW, h);
  ctx.strokeStyle = t.grid;
  line(ctx, plotW + 0.5, 0, plotW + 0.5, axisTop);
  ctx.fillStyle = t.text;
  ctx.font = `${o?.axisFontPx ?? 10}px ui-monospace, monospace`;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const steps = niceSteps(lo, hi, Math.max(3, Math.floor(plotH / 46)));
  for (const p of steps) {
    const yy = y(p);
    if (yy < 0 || yy > plotH) continue;
    if (o?.gridH ?? true) line2(ctx, 0, yy, plotW, yy, withAlpha(t.grid, 0.35));
    ctx.fillStyle = t.text;
    ctx.fillText(fmt(p, tick), plotW + 6, yy);
  }
}

/** 底部时间轴 */
export function drawTimeAxis(
  ctx: DrawBackend,
  v: MainView,
  w: number,
  axisTop: number,
  axisH: number,
  o?: AxisDrawOpts,
) {
  const { t, vis, xAt, barW } = v;
  ctx.fillStyle = t.bg;
  ctx.fillRect(0, axisTop, w, axisH);
  ctx.strokeStyle = t.grid;
  line(ctx, 0, axisTop + 0.5, w, axisTop + 0.5);
  ctx.fillStyle = t.text;
  ctx.font = `${o?.axisFontPx ?? 10}px ui-monospace, monospace`;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  const every = timeAxisStep(barW);
  for (let i = 0; i < vis.length; i += every) {
    ctx.fillText(formatBarTime(vis[i].time, o?.timeZone), xAt(i) + barW / 2, axisTop + 5);
  }
}

/** 十字光标时间标签（bar 时间，跨面板共享） */
export function drawTimeTag(
  ctx: DrawBackend,
  t: EngineTheme,
  b: FootprintBar,
  x: number,
  plotW: number,
  axisTop: number,
  axisH: number,
  o?: AxisDrawOpts,
) {
  const tl = formatBarTime(b.time, o?.timeZone);
  ctx.font = `${o?.axisFontPx ?? 10}px ui-monospace, monospace`;
  const tw = ctx.measureText(tl).width + 10;
  ctx.fillStyle = t.text;
  ctx.fillRect(Math.min(plotW - tw, Math.max(0, x - tw / 2)), axisTop, tw, axisH);
  ctx.fillStyle = t.bg;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(tl, Math.min(plotW - tw / 2, Math.max(tw / 2, x)), axisTop + 5);
}
