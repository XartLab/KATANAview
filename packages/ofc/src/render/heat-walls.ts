// render/heat-walls.ts —— 热图 Wall Signals + ATAS DOM 拉单 / 冰山标记（CERE-338，PRD orderbook-heatmap.md §1 / §3 Walls 组，
// dom-widget.md §2.1 / §2.2 / §2.4 的按列（bar）离散版）。
//
//   墙（wall）：同价位同侧挂单名义价值（均值 × 价）≥ 阈值，连续 ≥ WALL_MIN_RUN（3）列 → 该串最后一列的格右缘画 2px 竖线 + `W 12.4M`
//   拉单（pulled）：墙串结束的那一列该档跌破阈值，且该列价格未触及该价位（tradedLo..tradedHi 不含）→ 灰色 × 标在消失列
//   冰山（iceberg）：墙串结束的那一列价格触及该价位（被吃掉 = breached，不标），其后 ≤ ICEBERG_MAX_GAP（2）列内同价位重新 ≥ 阈值 → 蓝色 ↻ 标在回填列
//   阈值：wallMinNotional > 0 手动；0 = 自动 = 可见列全部非零档名义价值的 p90（与格子标量的墙格白字同口径 heatWallThreshold）
//
// 列 = 引擎热图 slot（每 bar 模式一列一 bar；网格模式一列一热图列），priceLo/Hi 沿用每 bar 模式的价格钳制，
// 保证只对光栅里画出来的格子做标记。纯函数 + 常量，GPU / 2D 热图路径共用（标记画在主 ctx）。

import type { DrawBackend } from "../draw-backend";
import { fmtNotional, withAlpha } from "../paint";
import { heatWallThreshold } from "./heat-lut";
import { inColumnRange, type HeatDepthColumn } from "./heat-depth-profile";

export type WallSide = "bid" | "ask";
/** 检测输入列：热图档位 + 该列成交触及的价格区间（每 bar 模式 = bar low..high；网格模式 = 该列 lastPrice） */
export type WallColumn = HeatDepthColumn & { tradedLo: number; tradedHi: number };
export type WallMarkKind = "wall" | "pulled" | "iceberg";
export type WallMark = {
  kind: WallMarkKind;
  price: number;
  side: WallSide;
  /** wall：串最后一列；pulled：消失列；iceberg：回填列 */
  col: number;
  /** wall / pulled：串起始列；iceberg：被吃掉（breached）的列 */
  fromCol: number;
  /** wall / pulled：串内峰值名义价值；iceberg：回填列名义价值 */
  notional: number;
};

export const WALL_MIN_RUN = 3;
export const ICEBERG_MAX_GAP = 2;
export const WALL_SIGNAL_COLOR = "#FFFFFF";
export const WALL_SIGNAL_ALPHA = 0.9;
export const WALL_SIGNAL_FONT = "bold 10px ui-monospace, monospace";
export const WALL_LINE_WIDTH = 2;
export const WALL_LABEL_PREFIX = "W ";
export const WALL_GLYPH_FONT = "bold 12px ui-monospace, monospace";
export const PULLED_GLYPH = "×";
export const PULLED_COLOR = "#8A93A6";
export const ICEBERG_GLYPH = "↻";
export const ICEBERG_COLOR = "#3B7DD8";

export type WallDetectOpts = { minRun?: number; icebergGap?: number };

function sideValue(c: WallColumn, price: number, side: WallSide): number {
  if (!inColumnRange(c, price)) return 0;
  const lv = c.levels.get(price);
  if (!lv) return 0;
  return (side === "bid" ? lv.bid : lv.ask) / (c.n || 1);
}

/** 阈值：手动 > 0 原样；0 = 自动 p90（无非零档 → +∞，即无墙） */
export function wallThresholdOf(cols: readonly WallColumn[], wallMinNotional: number): number {
  if (wallMinNotional > 0) return wallMinNotional;
  const values: number[] = [];
  for (const c of cols) {
    const n = c.n || 1;
    c.levels.forEach(({ bid, ask }, price) => {
      if (!inColumnRange(c, price)) return;
      if (bid > 0) values.push((bid / n) * price);
      if (ask > 0) values.push((ask / n) * price);
    });
  }
  return heatWallThreshold(values);
}

export function wallLabel(notional: number): string {
  return `${WALL_LABEL_PREFIX}${fmtNotional(notional)}`;
}

/** 逐价位 × 侧扫描列序列（0 = 最旧），产出墙 / 拉单 / 冰山标记（按价升序、bid 先于 ask、列升序，顺序稳定） */
export function detectWallMarks(
  cols: readonly WallColumn[],
  threshold: number,
  opts: WallDetectOpts = {},
): WallMark[] {
  const minRun = Math.max(1, Math.round(opts.minRun ?? WALL_MIN_RUN));
  const gap = Math.max(0, Math.round(opts.icebergGap ?? ICEBERG_MAX_GAP));
  const n = cols.length;
  const marks: WallMark[] = [];
  if (!n || !(threshold > 0) || !Number.isFinite(threshold)) return marks;
  const prices = new Set<number>();
  for (const c of cols) c.levels.forEach((_, price) => prices.add(price));
  const sorted = [...prices].sort((a, b) => a - b);
  for (const price of sorted) {
    for (const side of ["bid", "ask"] as const) {
      let run = 0;
      let peak = 0;
      let breachedAt = -1;
      for (let c = 0; c < n; c++) {
        const notional = sideValue(cols[c], price, side) * price;
        if (notional >= threshold) {
          if (breachedAt >= 0) {
            if (c - breachedAt <= gap)
              marks.push({ kind: "iceberg", price, side, col: c, fromCol: breachedAt, notional });
            breachedAt = -1;
          }
          run += 1;
          if (notional > peak) peak = notional;
          continue;
        }
        if (run >= minRun) {
          marks.push({ kind: "wall", price, side, col: c - 1, fromCol: c - run, notional: peak });
          const col = cols[c];
          const traded = col.tradedLo <= price && price <= col.tradedHi;
          if (traded) breachedAt = c;
          else
            marks.push({ kind: "pulled", price, side, col: c, fromCol: c - run, notional: peak });
        } else if (breachedAt >= 0 && c - breachedAt > gap) {
          breachedAt = -1;
        }
        run = 0;
        peak = 0;
      }
      if (run >= minRun)
        marks.push({ kind: "wall", price, side, col: n - 1, fromCol: n - run, notional: peak });
    }
  }
  return marks;
}

export type WallGlyph =
  | {
      kind: "wall";
      x: number;
      y0: number;
      y1: number;
      text: string;
      textX: number;
      textY: number;
      align: "left" | "right";
    }
  | { kind: "pulled" | "iceberg"; x: number; y: number; text: string; color: string };

export type WallLayoutGeom = {
  slotX: (col: number) => number;
  slotW: number;
  rowOf: (price: number) => number;
  rowH: number;
  plotW: number;
  /** 文本宽（WALL_SIGNAL_FONT 下的 measureText） */
  measure: (text: string) => number;
};

/** 标记 → 像素：wall 竖线贴串末列格右缘、标签在线右（放不下翻到线左）；pulled / iceberg 字形在格中心。行不在范围 / 列出屏 → 丢 */
export function layoutWallMarks(marks: readonly WallMark[], g: WallLayoutGeom): WallGlyph[] {
  const out: WallGlyph[] = [];
  for (const m of marks) {
    const row = g.rowOf(m.price);
    if (row < 0) continue;
    const y0 = row * g.rowH;
    if (m.kind === "wall") {
      const x = g.slotX(m.col) + g.slotW;
      if (x <= 0 || x > g.plotW) continue;
      const text = wallLabel(m.notional);
      const fits = x + 4 + g.measure(text) <= g.plotW;
      out.push({
        kind: "wall",
        x,
        y0,
        y1: y0 + g.rowH,
        text,
        textX: fits ? x + 4 : x - 4,
        textY: y0 + g.rowH / 2,
        align: fits ? "left" : "right",
      });
    } else {
      const x = g.slotX(m.col) + g.slotW / 2;
      if (x < 0 || x > g.plotW) continue;
      out.push({
        kind: m.kind,
        x,
        y: y0 + g.rowH / 2,
        text: m.kind === "pulled" ? PULLED_GLYPH : ICEBERG_GLYPH,
        color: m.kind === "pulled" ? PULLED_COLOR : ICEBERG_COLOR,
      });
    }
  }
  return out;
}

export function drawWallMarks(ctx: DrawBackend, glyphs: readonly WallGlyph[]) {
  if (!glyphs.length) return;
  ctx.textBaseline = "middle";
  for (const gl of glyphs) {
    if (gl.kind === "wall") {
      ctx.strokeStyle = withAlpha(WALL_SIGNAL_COLOR, WALL_SIGNAL_ALPHA);
      ctx.lineWidth = WALL_LINE_WIDTH;
      ctx.beginPath();
      ctx.moveTo(gl.x, gl.y0);
      ctx.lineTo(gl.x, gl.y1);
      ctx.stroke();
      ctx.font = WALL_SIGNAL_FONT;
      ctx.fillStyle = WALL_SIGNAL_COLOR;
      ctx.textAlign = gl.align;
      ctx.fillText(gl.text, gl.textX, gl.textY);
    } else {
      ctx.font = WALL_GLYPH_FONT;
      ctx.fillStyle = gl.color;
      ctx.textAlign = "center";
      ctx.fillText(gl.text, gl.x, gl.y);
    }
  }
  ctx.lineWidth = 1;
}
