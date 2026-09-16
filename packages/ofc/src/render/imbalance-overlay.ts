// render/imbalance-overlay.ts —— 堆叠失衡的渲染侧纯函数（CERE-344；PRD v2 footprint-panel.md §6，TapeDelta Display 层 1–2）。
//
// 检测在 imbalance.ts（computeImbalanceDots：diagonal/horizontal、ratio、stackedMinCount、volumeFilter、minimumDifference），
// 本模块只回答"画什么"：
//   1. imbalanceMarksByBar：圆点列表 → 按 bar.time 分组的 (price → mark) 索引，顺带套 Only stacked（ATAS）与 Max Age 过滤；
//   2. imbalanceTintAlpha：Cell Highlights 两档加浓——单行 +0.15、堆叠 +0.35（钳到 1）；
//   3. imbalanceSideColor：失衡色 = 自定义买/卖色（ATAS）或 footprint 色板同侧色；
//   4. layoutStackBrackets：起源 bar chip 列边缘的三段短线括号——买堆叠 `]` 在右缘、卖堆叠 `[` 在左缘，
//      高度 = 同侧连续堆叠档区间，锚定起源 bar 不前伸（TapeDelta："stays anchored to the origin candle"）；
//   5. drawStackBrackets：把括号提交到 Canvas2D。
// footprint-layout.ts 消费 2/3 给 chip 加浓 + 数字变色；engine.drawFootprint 消费 1/4/5。Retest Ray 另票（T5）。

import type { DrawBackend } from "../draw-backend";
import type { ImbalanceDot, ImbalanceSide } from "../imbalance";

export type ImbalanceMark = { side: ImbalanceSide; ratio: number; isStacked: boolean };
/** 一根 bar 的失衡索引：档位价 → mark（价与 layoutFootprintBar 的 row.price 同源，可直接 get） */
export type ImbalanceMarks = ReadonlyMap<number, ImbalanceMark>;

/** Cell Highlights 加浓量（PRD v2 §6："单行失衡浅、堆叠更浓"） */
export const IMBALANCE_TINT_SINGLE = 0.15;
export const IMBALANCE_TINT_STACKED = 0.35;
/** 括号几何：横向短线长度 / 与 chip 列边缘的间距（px） */
export const BRACKET_ARM = 4;
export const BRACKET_GAP = 2;

export type StackBracket = {
  side: ImbalanceSide;
  /** 竖线 x（买：chip 右缘 + gap；卖：chip 左缘 − gap） */
  x: number;
  /** 区间顶 / 底 y（最高档 chip 顶边 / 最低档 chip 底边） */
  y0: number;
  y1: number;
  /** 横向短线长度 */
  arm: number;
  color: string;
};

/** 失衡档的 chip alpha：单行 +0.15 / 堆叠 +0.35，钳到 1 */
export function imbalanceTintAlpha(alpha: number, isStacked: boolean): number {
  return Math.min(1, alpha + (isStacked ? IMBALANCE_TINT_STACKED : IMBALANCE_TINT_SINGLE));
}

/** 失衡色：自定义买/卖色（'' = 未设）优先，否则 footprint 色板同侧色（100% 不透明） */
export function imbalanceSideColor(
  side: ImbalanceSide,
  palette: { buy: string; sell: string },
  custom?: { buy?: string; sell?: string },
): string {
  return side === "buy" ? custom?.buy || palette.buy : custom?.sell || palette.sell;
}

/** Max Age 起算：距最新 bar ≤ maxAge 根的 bar 才渲染失衡；返回最早合格 bar 的 time（maxAge = Infinity → 第一根） */
export function imbalanceMinBarTime(bars: readonly { time: number }[], maxAge: number): number {
  if (!bars.length) return -Infinity;
  const age = Number.isFinite(maxAge) ? Math.max(0, Math.round(maxAge)) : Infinity;
  return bars[Math.max(0, bars.length - 1 - age)].time;
}

/**
 * 圆点 → 按 bar 分组的 (price → mark) 索引。
 * @param o.onlyStacked ATAS "Only stacked"：丢弃单行失衡，只留堆叠
 * @param o.minBarTime  早于该时间的 bar 不进索引（Max Age；-Infinity = 全部）
 */
export function imbalanceMarksByBar(
  dots: readonly ImbalanceDot[],
  o: { onlyStacked: boolean; minBarTime: number },
): Map<number, Map<number, ImbalanceMark>> {
  const out = new Map<number, Map<number, ImbalanceMark>>();
  for (const d of dots) {
    if (d.barTime < o.minBarTime) continue;
    if (o.onlyStacked && !d.isStacked) continue;
    let m = out.get(d.barTime);
    if (!m) {
      m = new Map();
      out.set(d.barTime, m);
    }
    m.set(d.price, { side: d.side, ratio: d.ratio, isStacked: d.isStacked });
  }
  return out;
}

export type BracketGeom = {
  /** chip 列左缘 x 与列宽 */
  chipX: number;
  chipW: number;
  /** 行高（chip 高）与一档像素高（含行距） */
  rowPx: number;
  cellH: number;
  /** 档位价 → chip 顶边 y */
  cellTop: (price: number) => number;
};

/**
 * 一根 bar 的堆叠括号：堆叠档按价格降序扫描，同侧且像素相邻（下一档顶边 = 上一档顶边 + cellH）的归为一段；
 * 每段一只括号，高度 = 段顶 chip 顶边 .. 段底 chip 底边。买 `]` 竖线在 chipX + chipW + gap，卖 `[` 在 chipX − gap。
 */
export function layoutStackBrackets(
  marks: ImbalanceMarks,
  g: BracketGeom,
  colorOf: (side: ImbalanceSide) => string,
): StackBracket[] {
  const stacked = [...marks.entries()].filter(([, m]) => m.isStacked).sort((a, b) => b[0] - a[0]);
  const out: StackBracket[] = [];
  let run: { side: ImbalanceSide; y0: number; y1: number; lastTop: number } | null = null;
  const flush = () => {
    if (!run) return;
    out.push({
      side: run.side,
      x: run.side === "buy" ? g.chipX + g.chipW + BRACKET_GAP : g.chipX - BRACKET_GAP,
      y0: run.y0,
      y1: run.y1,
      arm: BRACKET_ARM,
      color: colorOf(run.side),
    });
    run = null;
  };
  for (const [price, m] of stacked) {
    const top = g.cellTop(price);
    if (run && run.side === m.side && Math.abs(top - (run.lastTop + g.cellH)) < 0.5) {
      run.y1 = top + g.rowPx;
      run.lastTop = top;
    } else {
      flush();
      run = { side: m.side, y0: top, y1: top + g.rowPx, lastTop: top };
    }
  }
  flush();
  return out;
}

/** 括号的三段线（竖线 + 顶/底横向短线）；`]` 的短线朝左（指向 chip），`[` 的短线朝右 */
export function bracketSegments(
  b: StackBracket,
): Array<[x1: number, y1: number, x2: number, y2: number]> {
  const inward = b.side === "buy" ? -b.arm : b.arm;
  return [
    [b.x, b.y0, b.x, b.y1],
    [b.x, b.y0, b.x + inward, b.y0],
    [b.x, b.y1, b.x + inward, b.y1],
  ];
}

/** 提交括号：1px 实线，坐标 +0.5 对齐像素中心 */
export function drawStackBrackets(ctx: DrawBackend, brackets: readonly StackBracket[]) {
  if (!brackets.length) return;
  ctx.lineWidth = 1;
  for (const b of brackets) {
    ctx.strokeStyle = b.color;
    ctx.beginPath();
    for (const [x1, y1, x2, y2] of bracketSegments(b)) {
      ctx.moveTo(x1 + 0.5, y1 + 0.5);
      ctx.lineTo(x2 + 0.5, y2 + 0.5);
    }
    ctx.stroke();
  }
}
