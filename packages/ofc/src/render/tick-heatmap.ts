// render/tick-heatmap.ts —— Tick · Heatmap chart type（CERE-342，PRD v2 复刻范围表 S5 最后一项 / Story 7「全深」读法）。
//
// TapeDelta chart-type 菜单里独立于 Candles / Footprint 的第三种主图：用 tick-by-tick 订单簿深度热图替代蜡烛，
// 每个深度 snapshot 一列（pushBookSnapshot / appendHeatmapColumn / pushDepth 建立的 ring 列），列宽 tickColumnWidth（2–12px）、
// 最新列右对齐贴绘图区右缘；价格轴按可见列的深度范围自适应并把现价放在绘图区正中（Smart DOM 风格：行高 rowHeight px、
// tick 聚合倍数 grouping，二者都可 0 = 自动）。
//
// 本模块只做纯几何 / 纯布局：列排布（layoutTickColumns）、深度范围（tickDepthRange）、以现价为中心的行网格（layoutTickRows）、
// 时间轴 / 时间标签 / 绘图 time→x 映射。热图格子的着色、归一化与离屏光栅仍由引擎既有 renderHeatLayer 走同一套
// heatIntensity / heatLutHex / intensityToAlpha（CERE-334）——这里不再实现一遍 LUT 或光栅。
// 行数由行高决定（通常 > 60），超出 VgpuHeatmapRenderer 固定 256 × 60 的实例网格，因此本模式恒走 Canvas2D 离屏光栅
//（与 GPU 同 LUT、同强度公式；GPU/2D 取色一致性已由 heat-lut.test.ts 证明）。

import type { DrawBackend } from "../draw-backend";
import type { EngineTheme } from "../types";
import { line } from "../paint";

/** 主图类型：candle = 只画蜡烛（footprint LOD 强制 candles）；footprint = 足迹（再按 clusterKind 分七种）；tickHeatmap = 逐 snapshot 深度热图 */
export type ChartType = "candle" | "footprint" | "tickHeatmap";
export const CHART_TYPES: readonly ChartType[] = ["candle", "footprint", "tickHeatmap"] as const;

/** 列宽 2–12px（TapeDelta Tick · Heatmap 列宽滑杆），默认 4 */
export const TICK_COLUMN_WIDTH_MIN = 2;
export const TICK_COLUMN_WIDTH_MAX = 12;
export const TICK_COLUMN_WIDTH_DEFAULT = 4;
/** 行高（Smart DOM Row height）：0 = 自动（按深度范围铺满绘图区）；手动 2–40px */
export const TICK_ROW_HEIGHT_AUTO = 0;
export const TICK_ROW_HEIGHT_MIN = 2;
export const TICK_ROW_HEIGHT_MAX = 40;
/** 自动行高的下限：行 < 2px 时自动抬高 tick 聚合倍数 */
export const TICK_ROW_MIN_PX = 2;
/** tick 聚合倍数（Smart DOM Tick aggregation）：0 = 自动（按行高推导）；手动 ≥ 1 */
export const TICK_GROUPING_AUTO = 0;
export const TICK_GROUPING_MAX = 1000;
/** 无深度数据时的占位范围：现价上下各 20 行 */
export const TICK_EMPTY_HALF_ROWS = 20;
/** 时间轴标签最小间距（px）：`HH:MM:SS` 10px 等宽约 48px */
export const TICK_TIME_LABEL_MIN_PX = 72;
/** 行数 ceil 的相对容差：引擎 tick 来自 deriveTick（相邻档价差的原始浮点差，如 0.009999999999990905），
 *  档价按 round(p / tick) × tick 键控后与现价的距离 / tick 会带 ~1e-8 级误差——不留容差会多算一行 */
const TICK_ROW_EPS = 1e-6;

export function isChartType(v: unknown): v is ChartType {
  return typeof v === "string" && (CHART_TYPES as readonly string[]).includes(v);
}

/** 列宽钳到 2–12 取整；非有限值回默认 */
export function clampTickColumnWidth(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return TICK_COLUMN_WIDTH_DEFAULT;
  return Math.min(TICK_COLUMN_WIDTH_MAX, Math.max(TICK_COLUMN_WIDTH_MIN, Math.round(v)));
}

/** 行高：≤ 0 / 非有限值 = 自动（0）；否则钳到 2–40 取整 */
export function clampTickRowHeight(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return TICK_ROW_HEIGHT_AUTO;
  return Math.min(TICK_ROW_HEIGHT_MAX, Math.max(TICK_ROW_HEIGHT_MIN, Math.round(v)));
}

/** 聚合倍数：< 1 / 非有限值 = 自动（0）；否则取整并钳到 ≤ TICK_GROUPING_MAX */
export function clampTickGrouping(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 1) return TICK_GROUPING_AUTO;
  return Math.min(TICK_GROUPING_MAX, Math.max(1, Math.round(v)));
}

/* ---------- 列排布 ---------- */

export type TickColumnLayout = {
  /** 可见列数（≤ 全部列数，≤ 绘图区能放下的列数） */
  cols: number;
  /** ring 里第一可见列的逻辑下标（= count − cols） */
  startIdx: number;
  slotW: number;
  /** 第一可见列左缘 x（最新列右缘贴 plotW） */
  x0: number;
  slotX: (slot: number) => number;
};

/** 列 = snapshot：全部 count 列按 colW 从右向左排，放不下的最旧列出屏（maxCols 另作硬上限） */
export function layoutTickColumns(
  count: number,
  plotW: number,
  colW: number,
  maxCols = Number.POSITIVE_INFINITY,
): TickColumnLayout {
  const w = colW > 0 ? colW : TICK_COLUMN_WIDTH_DEFAULT;
  const fit = Math.max(1, Math.floor(plotW / w));
  const cols = Math.max(0, Math.min(Math.floor(count), fit, maxCols));
  const x0 = plotW - cols * w;
  return {
    cols,
    startIdx: Math.max(0, Math.floor(count) - cols),
    slotW: w,
    x0,
    slotX: (slot) => x0 + slot * w,
  };
}

/** 指针 x → 可见列 slot；不在列上 → −1 */
export function tickSlotAt(x: number, l: Pick<TickColumnLayout, "cols" | "slotW" | "x0">): number {
  if (l.cols <= 0 || l.slotW <= 0) return -1;
  const s = Math.floor((x - l.x0) / l.slotW);
  return s >= 0 && s < l.cols ? s : -1;
}

/* ---------- 深度范围 ---------- */

export type TickDepthColumn = { levels: ReadonlyMap<number, { bid: number; ask: number }> };

/** 可见列里有挂单（bid > 0 或 ask > 0）的最低 / 最高价；无档 → null */
export function tickDepthRange(
  cols: readonly TickDepthColumn[],
): { lo: number; hi: number } | null {
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  for (const c of cols) {
    c.levels.forEach(({ bid, ask }, price) => {
      if (!(bid > 0 || ask > 0) || !Number.isFinite(price)) return;
      if (price < lo) lo = price;
      if (price > hi) hi = price;
    });
  }
  return Number.isFinite(lo) && Number.isFinite(hi) ? { lo, hi } : null;
}

/* ---------- 以现价为中心的行网格 ---------- */

export type TickRowGridInput = {
  plotH: number;
  /** 中心价（现价）；必须为有限正数 */
  last: number;
  tick: number;
  /** 可见列深度范围；null = 无数据 → 现价上下各 TICK_EMPTY_HALF_ROWS 行 */
  depth: { lo: number; hi: number } | null;
  /** 行高 px；0 = 自动 */
  rowHeight: number;
  /** tick 聚合倍数；0 = 自动 */
  grouping: number;
};

export type TickRowGrid = {
  /** 每行价格跨度 = tick × grouping */
  step: number;
  grouping: number;
  rowH: number;
  /** 绘图区内的行数（手动行高时最后一行可能被底边裁掉一截） */
  rows: number;
  /** 现价行上方 / 下方各 halfRows 行（自动行高时 rows = 2 × halfRows + 1，现价行正好在绘图区正中） */
  halfRows: number;
  /** 现价所在桶的桶价（= round(last / step) × step） */
  center: number;
  /** 绘图区顶边 / 底边对应的价格（连续映射） */
  hi: number;
  lo: number;
  /** 价格 → 行（0 = 顶行）；不在网格内 → −1 */
  rowOf: (price: number) => number;
  /** 价格 → y（连续；桶中心落在行中心） */
  y: (price: number) => number;
  /** y → 价格（y 的逆） */
  priceAt: (y: number) => number;
};

/**
 * 行网格：现价桶居中，行数 / 行高 / 聚合倍数按 Smart DOM 规则解出——
 *   手动行高：rows ≈ plotH / rowH（现价上下各 n = round(plotH / 2rowH − 0.5) 行）；聚合自动时取能把深度范围装进 n 行的最小倍数；
 *   自动行高：聚合 1（或手动倍数）先按深度半跨算 n = ceil(halfSpan / step)，行高 = plotH / (2n + 1)；
 *            行 < TICK_ROW_MIN_PX 时（聚合自动）抬高倍数直到放得下，（聚合手动）截掉超出的远端深度。
 * 桶 b 的价带 = [(b − 0.5) step, (b + 0.5) step)，行 r ↔ 桶 cb + n − r，rowOf 用 round(price / step) 定桶（对 tick 网格价稳定）。
 */
export function layoutTickRows(i: TickRowGridInput): TickRowGrid {
  const tick = i.tick > 0 && Number.isFinite(i.tick) ? i.tick : 0.01;
  const plotH = Math.max(1, i.plotH);
  const last = i.last;
  const halfSpan = i.depth
    ? Math.max(i.depth.hi - last, last - i.depth.lo, tick)
    : TICK_EMPTY_HALF_ROWS * tick;
  const manualG = i.grouping >= 1 ? Math.round(i.grouping) : 0;
  let grouping: number;
  let n: number;
  let rowH: number;
  let rows: number;
  if (i.rowHeight > 0) {
    rowH = i.rowHeight;
    n = Math.max(1, Math.round(plotH / (2 * rowH) - 0.5));
    grouping = manualG || Math.max(1, Math.ceil(halfSpan / (n * tick) - TICK_ROW_EPS));
    rows = Math.max(1, Math.ceil(plotH / rowH - TICK_ROW_EPS));
  } else {
    const maxN = Math.max(1, Math.floor((plotH / TICK_ROW_MIN_PX - 1) / 2));
    if (manualG) {
      grouping = manualG;
      n = Math.min(maxN, Math.max(1, Math.ceil(halfSpan / (grouping * tick) - TICK_ROW_EPS)));
    } else {
      grouping = Math.max(1, Math.ceil(halfSpan / (maxN * tick) - TICK_ROW_EPS));
      n = Math.max(1, Math.ceil(halfSpan / (grouping * tick) - TICK_ROW_EPS));
    }
    rows = 2 * n + 1;
    rowH = plotH / rows;
  }
  const step = tick * grouping;
  const cb = Math.round(last / step);
  const center = cb * step;
  const hi = center + (n + 0.5) * step;
  const lo = hi - rows * step;
  const rowsFinal = rows;
  const rowOf = (price: number) => {
    if (!Number.isFinite(price)) return -1;
    const r = n - (Math.round(price / step) - cb);
    return r >= 0 && r < rowsFinal ? r : -1;
  };
  return {
    step,
    grouping,
    rowH,
    rows,
    halfRows: n,
    center,
    hi,
    lo,
    rowOf,
    y: (price) => ((hi - price) / step) * rowH,
    priceAt: (y) => hi - (y / rowH) * step,
  };
}

/* ---------- 时间轴 / 时间标签 / 绘图映射 ---------- */

/** `HH:MM:SS`（本地时区；与 bar 时间轴的 `HH:MM` 同源，多秒位） */
export function tickTimeLabel(ts: number): string {
  const d = new Date(ts * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

export type TickTimeLabel = { slot: number; x: number; text: string };

/** 从最新列向左每 ceil(minPx / slotW) 列一个标签（最新列永远有标签），x = 列中心 */
export function layoutTickTimeLabels(
  tsAt: (slot: number) => number,
  l: Pick<TickColumnLayout, "cols" | "slotW" | "slotX">,
  minPx = TICK_TIME_LABEL_MIN_PX,
): TickTimeLabel[] {
  const out: TickTimeLabel[] = [];
  if (l.cols <= 0) return out;
  const every = Math.max(1, Math.ceil(minPx / Math.max(1, l.slotW)));
  for (let slot = l.cols - 1; slot >= 0; slot -= every) {
    const ts = tsAt(slot);
    if (!Number.isFinite(ts)) continue;
    out.push({ slot, x: l.slotX(slot) + l.slotW / 2, text: tickTimeLabel(ts) });
  }
  out.reverse();
  return out;
}

/** 底部时间轴（tick 模式）：与 layers.ts#drawTimeAxis 同样式（底 / 网格线 / 10px 等宽居中），标签取列 snapshot 时间 */
export function drawTickTimeAxis(
  ctx: DrawBackend,
  t: EngineTheme,
  labels: readonly TickTimeLabel[],
  w: number,
  axisTop: number,
  axisH: number,
) {
  ctx.fillStyle = t.bg;
  ctx.fillRect(0, axisTop, w, axisH);
  ctx.strokeStyle = t.grid;
  line(ctx, 0, axisTop + 0.5, w, axisTop + 0.5);
  ctx.fillStyle = t.text;
  ctx.font = "10px ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  for (const l of labels) ctx.fillText(l.text, l.x, axisTop + 5);
}

/** 十字光标时间标签（tick 模式）：与 layers.ts#drawTimeTag 同样式，文案 `HH:MM:SS` */
export function drawTickTimeTag(
  ctx: DrawBackend,
  t: EngineTheme,
  ts: number,
  x: number,
  plotW: number,
  axisTop: number,
  axisH: number,
) {
  const tl = tickTimeLabel(ts);
  ctx.font = "10px ui-monospace, monospace";
  const tw = ctx.measureText(tl).width + 10;
  ctx.fillStyle = t.text;
  ctx.fillRect(Math.min(plotW - tw, Math.max(0, x - tw / 2)), axisTop, tw, axisH);
  ctx.fillStyle = t.bg;
  ctx.textAlign = "center";
  ctx.textBaseline = "top";
  ctx.fillText(tl, Math.min(plotW - tw / 2, Math.max(tw / 2, x)), axisTop + 5);
}

/** time → x（tick 模式的绘图层映射）：按可见列 ts 二分插值，列中心代表该列时间；两端钳到首 / 末列中心；无列 → null */
export function tickXForTime(
  time: number,
  tsAt: (slot: number) => number,
  l: Pick<TickColumnLayout, "cols" | "slotW" | "slotX">,
): number | null {
  const n = l.cols;
  if (n <= 0) return null;
  const cx = (slot: number) => l.slotX(slot) + l.slotW / 2;
  if (time <= tsAt(0)) return cx(0);
  if (time >= tsAt(n - 1)) return cx(n - 1);
  let lo = 0;
  let hi = n - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (tsAt(mid) <= time) lo = mid;
    else hi = mid;
  }
  const t0 = tsAt(lo);
  const t1 = tsAt(hi);
  if (t1 === t0) return cx(lo);
  return cx(lo) + (cx(hi) - cx(lo)) * ((time - t0) / (t1 - t0));
}

/** x → time（指针侧放锚点）：列中心 ↔ 列 ts，列间线性插值；两端钳到首 / 末列 ts；不在列区 → null */
export function tickTimeAtX(
  x: number,
  tsAt: (slot: number) => number,
  l: Pick<TickColumnLayout, "cols" | "slotW" | "slotX" | "x0">,
): number | null {
  const n = l.cols;
  if (n <= 0 || x < l.x0 || x > l.x0 + n * l.slotW) return null;
  const f = (x - l.x0) / l.slotW - 0.5;
  if (f <= 0) return tsAt(0);
  if (f >= n - 1) return tsAt(n - 1);
  const i0 = Math.floor(f);
  const i1 = Math.min(n - 1, i0 + 1);
  const t0 = tsAt(i0);
  const t1 = tsAt(i1);
  return t0 + (t1 - t0) * (f - i0);
}
