// render/heat-depth-profile.ts —— 订单簿热图 Depth Profile（CERE-338，PRD orderbook-heatmap.md §1 / §3 Depth Profile 组）。
//
// TapeDelta：图右缘水平 profile，累计 bid 在现价下、累计 ask 在现价上；Profile Source = OB Heatmap（可见热图列聚合）/
// Orderbook Exchange（实时深度，setHeatmapProfileLiveDepth ~4Hz 或最近一次 pushBookSample 的簿）/ both（live 叠在淡显聚合上）；
// Brightness Dim 60% / Soft 80% / Normal 100% / Bright 140% / Vivid 180% 乘在基础 alpha 上；Length 30–200%（100% = 绘图区宽 9%，
// 200% = 18% = RENDERING-SPEC §5 右缘叠加上限）。
//
// 行网格与热图光栅同一套（引擎 HEATMAP_ROWS 行横跨可见价格范围，rowOf 由引擎传入），因此 profile 行与热图格逐行对齐。
// 本模块纯函数 + 常量，不读引擎私有状态；GPU / 2D 热图路径共用（profile 只画在主 ctx）。

import type { DrawBackend } from "../draw-backend";
import { withAlpha } from "../paint";

/** 深度档位三元组 [price, bid, ask]（同价位一侧为 0） */
export type DepthLevel = readonly [price: number, bid: number, ask: number];
export type DepthProfileSource = "heatmap" | "live" | "both";
export type DepthProfileBrightness = "dim" | "soft" | "normal" | "bright" | "vivid";

export const DEPTH_PROFILE_SOURCES: readonly DepthProfileSource[] = [
  "heatmap",
  "live",
  "both",
] as const;
export const DEPTH_PROFILE_BRIGHTNESS: readonly DepthProfileBrightness[] = [
  "dim",
  "soft",
  "normal",
  "bright",
  "vivid",
] as const;
/** 五档亮度 → alpha 倍率（TapeDelta Dim 60% … Vivid 180%） */
export const DEPTH_PROFILE_BRIGHTNESS_MUL: Readonly<Record<DepthProfileBrightness, number>> = {
  dim: 0.6,
  soft: 0.8,
  normal: 1,
  bright: 1.4,
  vivid: 1.8,
};
export const DEPTH_PROFILE_LENGTH_MIN = 30;
export const DEPTH_PROFILE_LENGTH_MAX = 200;
export const DEPTH_PROFILE_LENGTH_DEFAULT = 100;
/** Length 100% 时 profile 最大长度 = 绘图区宽 × 0.09（200% → 18%） */
export const DEPTH_PROFILE_BASE_RATIO = 0.09;
/** Normal 亮度的基础 alpha */
export const DEPTH_PROFILE_ALPHA = 0.32;
/** both 模式下淡显聚合层的 alpha 倍率 */
export const DEPTH_PROFILE_DIM_MUL = 0.45;

/** 30–200 钳位；非法值回 100 */
export function clampProfileLength(v: number): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return DEPTH_PROFILE_LENGTH_DEFAULT;
  return Math.min(DEPTH_PROFILE_LENGTH_MAX, Math.max(DEPTH_PROFILE_LENGTH_MIN, Math.round(v)));
}

/** 亮度档 → 实际 alpha（钳到 1） */
export function profileBrightnessAlpha(
  b: DepthProfileBrightness,
  base = DEPTH_PROFILE_ALPHA,
): number {
  return Math.min(1, base * (DEPTH_PROFILE_BRIGHTNESS_MUL[b] ?? 1));
}

/** profile 最大像素长度：plotW × 9% × length% */
export function profileWidthPx(plotW: number, lengthPct: number): number {
  return plotW * DEPTH_PROFILE_BASE_RATIO * (clampProfileLength(lengthPct) / 100);
}

/** setHeatmapProfileLiveDepth 扁平入参 [price, size, isAsk, ...] → 档位；size ≤ 0 / 非有限价跳过 */
export function parseLiveDepth(flat: ArrayLike<number>): DepthLevel[] {
  const out: DepthLevel[] = [];
  for (let i = 0; i + 2 < flat.length; i += 3) {
    const price = flat[i];
    const size = flat[i + 1];
    const isAsk = flat[i + 2] !== 0;
    if (!Number.isFinite(price) || !(size > 0)) continue;
    out.push([price, isAsk ? 0 : size, isAsk ? size : 0]);
  }
  return out;
}

/** OrderBook 快照 → 档位（pushBookSample 的簿即 live 源） */
export function depthFromBook(book: {
  bids: readonly (readonly [number, number])[];
  asks: readonly (readonly [number, number])[];
}): DepthLevel[] {
  const out: DepthLevel[] = [];
  for (const [price, qty] of book.bids) if (qty > 0) out.push([price, qty, 0]);
  for (const [price, qty] of book.asks) if (qty > 0) out.push([price, 0, qty]);
  return out;
}

/** 热图列视图（引擎 HeatColumn 的只读子集）：levels 为原始累加值，除以 n 得均值；priceLo/Hi = 每 bar 模式的价格钳制 */
export type HeatDepthColumn = {
  levels: ReadonlyMap<number, { bid: number; ask: number }>;
  n: number;
  priceLo?: number;
  priceHi?: number;
};

export function inColumnRange(c: { priceLo?: number; priceHi?: number }, price: number): boolean {
  if (c.priceLo !== undefined && price < c.priceLo) return false;
  if (c.priceHi !== undefined && price > c.priceHi) return false;
  return true;
}

/** OB Heatmap 源：可见列聚合 = 各列均值再按非空列数取平均（按价升序） */
export function aggregateHeatDepth(cols: readonly HeatDepthColumn[]): DepthLevel[] {
  const sum = new Map<number, { bid: number; ask: number }>();
  let nonEmpty = 0;
  for (const c of cols) {
    if (!c.levels.size) continue;
    nonEmpty += 1;
    const n = c.n || 1;
    c.levels.forEach(({ bid, ask }, price) => {
      if (!inColumnRange(c, price)) return;
      let cur = sum.get(price);
      if (!cur) {
        cur = { bid: 0, ask: 0 };
        sum.set(price, cur);
      }
      cur.bid += bid / n;
      cur.ask += ask / n;
    });
  }
  if (!nonEmpty) return [];
  const out: DepthLevel[] = [];
  sum.forEach(({ bid, ask }, price) => out.push([price, bid / nonEmpty, ask / nonEmpty]));
  out.sort((a, b) => a[0] - b[0]);
  return out;
}

export type DepthProfileRow = { row: number; side: "bid" | "ask"; cum: number };

/**
 * 累计深度：bid 只取现价行以下（row > lastRow）从现价向下累加；ask 只取现价行以上（row < lastRow）向上累加。
 * lastRow 由调用方给出：现价高于范围顶 → −1（全部行为 bid 侧），低于范围底 → rows（全部为 ask 侧）。
 * 输出从现价邻行到该侧最远非空行的每一行（中间空行沿用累计值，形成阶梯）。
 */
export function cumulativeDepthRows(
  levels: readonly DepthLevel[],
  lastRow: number,
  rowOf: (price: number) => number,
  rows: number,
): DepthProfileRow[] {
  const bidByRow = new Float64Array(rows);
  const askByRow = new Float64Array(rows);
  let maxBidRow = -1;
  let minAskRow = rows;
  for (const [price, bid, ask] of levels) {
    const r = rowOf(price);
    if (r < 0 || r >= rows) continue;
    if (bid > 0 && r > lastRow) {
      bidByRow[r] += bid;
      if (r > maxBidRow) maxBidRow = r;
    }
    if (ask > 0 && r < lastRow) {
      askByRow[r] += ask;
      if (r < minAskRow) minAskRow = r;
    }
  }
  const out: DepthProfileRow[] = [];
  let cum = 0;
  for (let r = Math.max(0, lastRow + 1); r <= maxBidRow; r++) {
    cum += bidByRow[r];
    out.push({ row: r, side: "bid", cum });
  }
  cum = 0;
  for (let r = Math.min(rows - 1, lastRow - 1); r >= minAskRow; r--) {
    cum += askByRow[r];
    out.push({ row: r, side: "ask", cum });
  }
  return out;
}

export type DepthProfileBar = DepthProfileRow & { x: number; y: number; w: number; h: number };

export type DepthProfileGeom = {
  plotW: number;
  rowH: number;
  /** 最长条像素长（= profileWidthPx） */
  widthPx: number;
  /** 归一化分母；缺省取本组最大累计值（both 模式两组共用一个 max 才可比） */
  maxCum?: number;
};

/** 行累计 → 右缘贴齐的条：w = cum / maxCum × widthPx（≥ 1px），h = 行高 − 0.5 */
export function layoutDepthProfile(
  rowsCum: readonly DepthProfileRow[],
  g: DepthProfileGeom,
): { bars: DepthProfileBar[]; maxCum: number } {
  let max = g.maxCum ?? 0;
  if (!(max > 0)) for (const r of rowsCum) if (r.cum > max) max = r.cum;
  if (!(max > 0) || !(g.widthPx > 0)) return { bars: [], maxCum: 0 };
  const h = Math.max(1, g.rowH - 0.5);
  const bars: DepthProfileBar[] = [];
  for (const r of rowsCum) {
    if (!(r.cum > 0)) continue;
    const w = Math.max(1, Math.round((r.cum / max) * g.widthPx));
    bars.push({ ...r, x: g.plotW - w, y: r.row * g.rowH, w, h });
  }
  return { bars, maxCum: max };
}

export function maxCumOf(...groups: (readonly DepthProfileRow[] | null)[]): number {
  let max = 0;
  for (const rows of groups) if (rows) for (const r of rows) if (r.cum > max) max = r.cum;
  return max;
}

/** 画条：bid = colors.bid（现价下）/ ask = colors.ask（现价上），同一 alpha */
export function drawDepthProfile(
  ctx: DrawBackend,
  bars: readonly DepthProfileBar[],
  colors: { bid: string; ask: string },
  alpha: number,
) {
  let side: "bid" | "ask" | null = null;
  for (const b of bars) {
    if (b.side !== side) {
      side = b.side;
      ctx.fillStyle = withAlpha(side === "bid" ? colors.bid : colors.ask, alpha);
    }
    ctx.fillRect(b.x, b.y, b.w, b.h);
  }
}
