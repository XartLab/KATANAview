// render/imbalance-rays.ts —— 堆叠失衡第三层视觉 Retest Ray（CERE-335；PRD v2 footprint-panel.md §6，TapeDelta Display 层 3 = ATAS Imbalance lines）。
//
// 检测在 imbalance.ts（computeImbalanceDots 给出 stacked 圆点），区间的 tint / 括号在 imbalance-overlay.ts；本模块只回答
// "区间往右延到哪里、画成什么"：
//   1. computeImbalanceZones：stacked 圆点 → 每根起源 bar 的同侧价格相邻区间 [priceLo, priceHi]，再复用 Naked POC 的逐 bar
//      覆盖判定——从起源 bar 之后逐根检查 [low, high] 是否触及区间，命中即 filledIdx / filledAt（未触及 = -1，naked）。
//      对全部已加载 bars 判定（不只可见窗口——否则向左平移时状态会随窗口漂移），缓存由 engine 按 bars / dots 身份失效；
//   2. layoutImbalanceRays：区间上下沿两条水平线，从起源 bar 右缘画到触及 bar 中心（未触及画到绘图区右缘 = 轴列前）；
//      Keep Filled Rays 开时已触及线 alpha 0.35 保留并受 Max Filled Rays（最近触及者优先）截断；Origin Box 在起源 bar 后画
//      alpha 0.12 同色矩形（TapeDelta："shaded rectangle behind the source candle"，压在 chip 之下）；
//   3. drawOriginBoxes / drawImbalanceRays：提交到 Canvas2D（线宽 1–3、solid / dashed）。

import type { DrawBackend } from "../draw-backend";
import type { ImbalanceDot, ImbalanceSide } from "../imbalance";
import type { FootprintBar } from "../types";
import { withAlpha } from "../paint";

/** 射线线型（ATAS Imbalance lines：solid / dashed） */
export type RayLineStyle = "solid" | "dashed";
export const RAY_LINE_STYLES: readonly RayLineStyle[] = ["solid", "dashed"] as const;
/** 线宽允许区间（ATAS 1–3 px） */
export const RAY_LINE_WIDTH_MIN = 1;
export const RAY_LINE_WIDTH_MAX = 3;
/** 已触及线保留时的 alpha（TapeDelta "continues in a faded style"） */
export const RAY_FILLED_ALPHA = 0.35;
/** Origin Box 的 alpha */
export const ORIGIN_BOX_ALPHA = 0.12;
/** dashed 线型的 dash 模式（px） */
export const RAY_DASH: readonly number[] = [4, 3] as const;

/** 钳线宽到 [1, 3] 并取整；非有限值落回 1 */
export function clampRayLineWidth(w: number): number {
  return Number.isFinite(w)
    ? Math.min(RAY_LINE_WIDTH_MAX, Math.max(RAY_LINE_WIDTH_MIN, Math.round(w)))
    : RAY_LINE_WIDTH_MIN;
}

/** 一段堆叠失衡区间及其回测状态 */
export type ImbalanceZone = {
  side: ImbalanceSide;
  /** 起源 bar 的时间 / 在 bars 里的下标 */
  barTime: number;
  barIdx: number;
  /** 区间最低 / 最高档位价（聚合桶价，与 dots.price 同源） */
  priceLo: number;
  priceHi: number;
  /** 首个触及区间的后续 bar 下标（-1 = 尚未触及，naked）及其时间 */
  filledIdx: number;
  filledAt?: number;
};

export type ZoneOpts = {
  /** 原始 tick */
  tick: number;
  /** 档位步长 = tick × 聚合倍数（相邻档判定的距离；聚合桶的上沿 = priceHi + step − tick） */
  step: number;
};

/**
 * stacked 圆点 → 区间 + 回测扫描（纯函数）。
 * 同一 bar 内按价格降序扫描 stacked 圆点：同侧且价差 ≈ step 的归为一段，每段一个 zone；
 * 触及 = 后续 bar 的 [low, high] 与 [priceLo, priceHi + (step − tick)] 有交集（聚合桶上沿包含桶内全部原始 tick）。
 * 输出按 barIdx 升序、同 bar 按 priceHi 降序。O(zones × n) 最坏，n ≤ 500 时 < 1ms。
 */
export function computeImbalanceZones(
  bars: readonly FootprintBar[],
  dots: readonly ImbalanceDot[],
  o: ZoneOpts,
): ImbalanceZone[] {
  if (!bars.length || !dots.length) return [];
  const step = o.step > 0 ? o.step : o.tick > 0 ? o.tick : 1;
  const tol = step * 0.25;
  const eps = step * 0.01;
  const hiPad = Math.max(0, step - (o.tick > 0 ? o.tick : step));
  const idxOf = new Map<number, number>();
  for (let i = 0; i < bars.length; i++) idxOf.set(bars[i].time, i);
  const byBar = new Map<number, ImbalanceDot[]>();
  for (const d of dots) {
    if (!d.isStacked) continue;
    let list = byBar.get(d.barTime);
    if (!list) {
      list = [];
      byBar.set(d.barTime, list);
    }
    list.push(d);
  }
  const zones: ImbalanceZone[] = [];
  for (const [barTime, list] of byBar) {
    const i = idxOf.get(barTime);
    if (i === undefined) continue;
    list.sort((a, b) => b.price - a.price);
    let run: { side: ImbalanceSide; hi: number; lo: number } | null = null;
    const flush = () => {
      if (!run) return;
      let filledIdx = -1;
      let filledAt: number | undefined;
      const hiEdge = run.hi + hiPad + eps;
      const loEdge = run.lo - eps;
      for (let j = i + 1; j < bars.length; j++) {
        const nb = bars[j];
        if (nb.low <= hiEdge && nb.high >= loEdge) {
          filledIdx = j;
          filledAt = nb.time;
          break;
        }
      }
      zones.push({
        side: run.side,
        barTime,
        barIdx: i,
        priceLo: run.lo,
        priceHi: run.hi,
        filledIdx,
        filledAt,
      });
      run = null;
    };
    for (const d of list) {
      if (run && run.side === d.side && Math.abs(run.lo - d.price - step) <= tol) {
        run.lo = d.price;
      } else {
        flush();
        run = { side: d.side, hi: d.price, lo: d.price };
      }
    }
    flush();
  }
  zones.sort((a, b) => a.barIdx - b.barIdx || b.priceHi - a.priceHi);
  return zones;
}

export type RayGeom = {
  /** 可见窗口首根 bar 在 bars 里的下标与可见根数 */
  startIdx: number;
  visCount: number;
  barW: number;
  /** 绘图区宽（= 轴列左缘）与主图高 */
  plotW: number;
  plotH: number;
  /** 行高（chip 高） */
  rowPx: number;
  /** 档位价 → chip 顶边 y；可见下标 → bar 左缘 x */
  cellTop: (price: number) => number;
  xAt: (visIdx: number) => number;
};

export type RayOpts = {
  keepFilledRays: boolean;
  /** 已触及线保留上限（最近触及者优先；0 = 不保留） */
  maxFilledRays: number;
  originBox: boolean;
  /** Max Age 起算：早于该时间的起源 bar 不画（imbalanceMinBarTime） */
  minBarTime: number;
  colorOf: (side: ImbalanceSide) => string;
};

/** 一条水平射线（区间上沿或下沿） */
export type ImbalanceRay = {
  side: ImbalanceSide;
  x0: number;
  x1: number;
  y: number;
  filled: boolean;
  color: string;
  alpha: number;
};

/** 起源 bar 后的阴影矩形 */
export type OriginBox = {
  side: ImbalanceSide;
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  alpha: number;
};

export type ImbalanceRayLayout = { rays: ImbalanceRay[]; boxes: OriginBox[] };

/**
 * zones → 射线 + 起源框像素几何。
 * - 未触及：x0 = 起源 bar 右缘 → x1 = plotW（轴列前）；已触及：x1 = 触及 bar 中心；两端钳到 [0, plotW]，零长即不画。
 * - 已触及线：keepFilledRays 关不画；开则 alpha 0.35，只保留最近触及的 maxFilledRays 条（按 filledIdx 降序，再按起源 bar 降序）。
 * - 上下沿 y 落在主图 [0, plotH] 之外的那条不画（避免溢到子面板）；起源框只在起源 bar 可见且该区间有线可画时输出，钳到主图内。
 */
export function layoutImbalanceRays(
  zones: readonly ImbalanceZone[],
  g: RayGeom,
  o: RayOpts,
): ImbalanceRayLayout {
  const rays: ImbalanceRay[] = [];
  const boxes: OriginBox[] = [];
  if (!zones.length) return { rays, boxes };
  const eligible = zones.filter((z) => z.barTime >= o.minBarTime);
  const keepFilled = new Set<ImbalanceZone>();
  if (o.keepFilledRays && o.maxFilledRays > 0) {
    const filled = eligible
      .filter((z) => z.filledIdx >= 0)
      .sort((a, b) => b.filledIdx - a.filledIdx || b.barIdx - a.barIdx || b.priceHi - a.priceHi);
    for (const z of filled.slice(0, Math.round(o.maxFilledRays))) keepFilled.add(z);
  }
  for (const z of eligible) {
    const filled = z.filledIdx >= 0;
    if (filled && !keepFilled.has(z)) continue;
    const vi = z.barIdx - g.startIdx;
    const x0 = Math.max(0, g.xAt(vi) + g.barW);
    const x1 = Math.min(g.plotW, filled ? g.xAt(z.filledIdx - g.startIdx) + g.barW / 2 : g.plotW);
    if (x1 <= x0) continue;
    const yTop = g.cellTop(z.priceHi);
    const yBot = g.cellTop(z.priceLo) + g.rowPx;
    const color = o.colorOf(z.side);
    const alpha = filled ? RAY_FILLED_ALPHA : 1;
    let drawn = false;
    for (const y of [yTop, yBot]) {
      if (y < 0 || y > g.plotH) continue;
      rays.push({ side: z.side, x0, x1, y, filled, color, alpha });
      drawn = true;
    }
    if (drawn && o.originBox && vi >= 0 && vi < g.visCount) {
      const by = Math.max(0, yTop);
      const bh = Math.min(g.plotH, yBot) - by;
      if (bh > 0)
        boxes.push({
          side: z.side,
          x: g.xAt(vi),
          y: by,
          w: g.barW,
          h: bh,
          color,
          alpha: ORIGIN_BOX_ALPHA,
        });
    }
  }
  return { rays, boxes };
}

/** 提交起源框：同色 alpha 0.12 实心矩形（画在影线与 chip 之下） */
export function drawOriginBoxes(ctx: DrawBackend, boxes: readonly OriginBox[]) {
  for (const b of boxes) {
    ctx.fillStyle = withAlpha(b.color, b.alpha);
    ctx.fillRect(b.x, b.y, b.w, b.h);
  }
}

/** 提交射线：线宽 1–3（奇数宽 +0.5 对齐像素中心）、solid / dashed；已触及线用 alpha 0.35 的同色；结束后恢复 lineWidth 1 / 实线 */
export function drawImbalanceRays(
  ctx: DrawBackend,
  rays: readonly ImbalanceRay[],
  style: { lineWidth: number; lineStyle: RayLineStyle },
) {
  if (!rays.length) return;
  const lw = clampRayLineWidth(style.lineWidth);
  const off = lw % 2 === 1 ? 0.5 : 0;
  const dashed = style.lineStyle === "dashed";
  ctx.lineWidth = lw;
  if (dashed) ctx.setLineDash([...RAY_DASH]);
  for (const r of rays) {
    ctx.strokeStyle = r.alpha < 1 ? withAlpha(r.color, r.alpha) : r.color;
    ctx.beginPath();
    ctx.moveTo(r.x0, r.y + off);
    ctx.lineTo(r.x1, r.y + off);
    ctx.stroke();
  }
  if (dashed) ctx.setLineDash([]);
  ctx.lineWidth = 1;
}
