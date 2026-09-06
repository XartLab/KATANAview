// render/heat-magnifier.ts —— 热图 Magnifier（CERE-338，PRD orderbook-heatmap.md §1 / §4）：
// 悬停热图格 → 单行 tooltip `Price: 67500 | Time: 12:35 | Depth: 250 BTC`，复用 CERE-336 的 drawTooltip 盒样式
//（#0d0d0d 底 alpha 0.92 / #262635 边 / 10px 等宽），宽度按文本自适应。
//
// 命中规则与热图光栅同口径：指针所在行（HEATMAP_ROWS 网格）内取该列主导侧量最大的档位（同 renderHeatLayer 的 labelCells 规则），
// 因此 tooltip 报的价位 = 画出来的那格所代表的档。Depth 为均值挂单量（coin），单位后缀由引擎 heatmapDepthUnit 给（'' = 不带）。
// 位置：优先放指针左侧垂直居中（bar tooltip 在右侧），左侧放不下时放右侧并避开 bar tooltip 盒。

import type { DrawBackend } from "../draw-backend";
import { fmt, fmtQty } from "../paint";
import type { EngineTheme } from "../types";
import { inColumnRange } from "./heat-depth-profile";
import {
  drawTooltip,
  tooltipHeight,
  TOOLTIP_FONT,
  TOOLTIP_PAD,
  type TooltipColors,
  type TooltipModel,
} from "./tooltip";

export const MAGNIFIER_OFFSET = 12;
export const MAGNIFIER_MARGIN = 4;

export type HeatCellHit = { price: number; depth: number; side: "bid" | "ask" };

/** 行内主导档：同行多个档位取 max(bid/n, ask/n) 最大者；无档 / 量 0 → null */
export function findHeatCell(
  levels: ReadonlyMap<number, { bid: number; ask: number }>,
  n: number,
  row: number,
  rowOf: (price: number) => number,
  range: { priceLo?: number; priceHi?: number } = {},
): HeatCellHit | null {
  let best: HeatCellHit | null = null;
  const div = n || 1;
  levels.forEach(({ bid, ask }, price) => {
    if (!inColumnRange(range, price)) return;
    if (rowOf(price) !== row) return;
    const ab = bid / div;
    const aa = ask / div;
    const v = ab > aa ? ab : aa;
    if (v <= 0) return;
    if (!best || v > best.depth) best = { price, depth: v, side: ab > aa ? "bid" : "ask" };
  });
  return best;
}

const hhmm = (ts: number) => {
  const d = new Date(ts * 1000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

export type MagnifierInput = {
  price: number;
  tick: number;
  /** 列时间（秒） */
  time: number;
  depth: number;
  /** Depth 单位后缀（'BTC'）；'' = 不带 */
  unit: string;
  timeLabel?: (ts: number) => string;
};

/** `Price: 67500 | Time: 12:35 | Depth: 250 BTC` */
export function magnifierText(i: MagnifierInput): string {
  const tl = i.timeLabel ?? hhmm;
  const unit = i.unit ? ` ${i.unit}` : "";
  return `Price: ${fmt(i.price, i.tick)} | Time: ${tl(i.time)} | Depth: ${fmtQty(i.depth)}${unit}`;
}

export function buildMagnifierModel(text: string): TooltipModel {
  return { title: "", sections: [[{ kind: "text", text }]] };
}

export function magnifierWidth(measure: (text: string) => number, text: string): number {
  return Math.ceil(measure(text)) + TOOLTIP_PAD * 2;
}

export type MagnifierPlacement = {
  x: number;
  y: number;
  w: number;
  h: number;
  plotW: number;
  plotH: number;
  /** 要避开的盒（bar tooltip）：只在被迫放到右侧时生效 */
  avoid?: { x: number; y: number; w: number; h: number };
};

/** 左侧优先（指针左 12px、垂直居中）；放不下 → 右侧 12px，纵向避开 avoid 盒（先上后下）；最终钳在绘图区内 */
export function magnifierPosition(p: MagnifierPlacement): { x: number; y: number } {
  const clampY = (y: number) =>
    Math.max(MAGNIFIER_MARGIN, Math.min(p.plotH - p.h - MAGNIFIER_MARGIN, y));
  const leftX = p.x - MAGNIFIER_OFFSET - p.w;
  if (leftX >= MAGNIFIER_MARGIN) return { x: leftX, y: clampY(p.y - p.h / 2) };
  const x = Math.min(p.x + MAGNIFIER_OFFSET, p.plotW - p.w - MAGNIFIER_MARGIN);
  let y = p.y - p.h / 2;
  const a = p.avoid;
  if (a && x < a.x + a.w && x + p.w > a.x) {
    const above = a.y - p.h - MAGNIFIER_MARGIN;
    y = above >= MAGNIFIER_MARGIN ? above : a.y + a.h + MAGNIFIER_MARGIN;
  }
  return { x: Math.max(MAGNIFIER_MARGIN, x), y: clampY(y) };
}

/** 画 Magnifier：测宽 → 定位 → drawTooltip（自适应宽） */
export function drawMagnifier(
  ctx: DrawBackend,
  model: TooltipModel,
  at: { x: number; y: number; plotW: number; plotH: number; avoid?: MagnifierPlacement["avoid"] },
  t: EngineTheme,
  colors: TooltipColors,
) {
  const text = model.sections[0]?.[0];
  if (!text || text.kind !== "text") return;
  ctx.font = TOOLTIP_FONT;
  const w = magnifierWidth((s) => ctx.measureText(s).width, text.text);
  const h = tooltipHeight(model);
  const pos = magnifierPosition({
    x: at.x,
    y: at.y,
    w,
    h,
    plotW: at.plotW,
    plotH: at.plotH,
    avoid: at.avoid,
  });
  drawTooltip(ctx, model, pos.x, pos.y, t, colors, w);
}
