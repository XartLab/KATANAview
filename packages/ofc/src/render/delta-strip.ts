// render/delta-strip.ts —— Delta strip 薄面板（delta-histogram.md §2 / RENDERING-SPEC §5，CERE-333）。
//
// 主图下方 72px 薄面板（默认关，分隔手柄可拖到 PANE_MIN_H=40）：
//   bars     每根 bar 一根柱，高 ∝ |delta| / 可见最大 |delta|，正向上买色、负向下卖色（TapeDelta Per-bar delta strip）
//   candles  ATAS Delta candles：bar 内逐档累计 delta 的 OHLC——open 恒 0、close = bar.delta、high/low 为 bar 内路径极值
//            （路径复用 cvd.ts#computeCvdCandles 的价位顺序近似：阳 bar 低→高、阴 bar 高→低；无逐笔数据时的确定性退化）
//   累计线   可选运行累计 delta 折线（1.5px，颜色随最近 delta 方向，累计段按 never / session / daily 重置——
//            数据复用 cvd.ts#computeCvd），与柱各自独立定标但共用零线（±可见最大 |cum|），符号语义不丢
//   零线     1px #262635（= RENDERING-SPEC §2 grid），实线
// 本文件只做几何（layoutDeltaStrip，纯函数，可单测）+ 绘制（drawDeltaStrip）；标签 / 右轴刻度 / tooltip 仍在 render/panes.ts。

import type { DrawBackend } from "../draw-backend";
import { computeCvdCandles, type CvdPoint } from "../cvd";
import { line, withAlpha } from "../paint";
import type { EngineTheme, FootprintBar } from "../types";

/** Delta strip 画法：bars（默认，TapeDelta）/ candles（ATAS Delta candles） */
export type DeltaStripStyle = "bars" | "candles";
export const DELTA_STRIP_STYLES: readonly DeltaStripStyle[] = ["bars", "candles"] as const;
/** 零线颜色（delta-histogram.md §2：1px #262635） */
export const DELTA_STRIP_ZERO_LINE = "#262635";
/** 累计线线宽（delta-histogram.md §2：1.5px） */
export const DELTA_STRIP_CUM_LINE_WIDTH = 1.5;

/** ATAS Delta candle：bar 内 delta 路径的 OHLC，open 恒 0，close = bar.delta，high ≥ max(0, close)，low ≤ min(0, close) */
export type DeltaCandle = { high: number; low: number; close: number };

/** 每根 bar 的 delta candle：复用 computeCvdCandles 的 bar 内逐档路径，减去 open 归零（每根从 0 起，与累计重置无关） */
export function deltaStripCandles(bars: readonly FootprintBar[]): DeltaCandle[] {
  return computeCvdCandles(bars).map((c) => ({
    high: c.high - c.open,
    low: c.low - c.open,
    close: c.close - c.open,
  }));
}

export type DeltaStripInput = {
  /** 可见 bar（vis[i] 的全局下标 = startIdx + i） */
  vis: readonly FootprintBar[];
  startIdx: number;
  style: DeltaStripStyle;
  /** 全局下标的 delta candles（style=candles 时需要；缺省退回 bars） */
  candles?: readonly DeltaCandle[] | null;
  /** 全局下标的累计序列（computeCvd，showCumulativeLine 时传；缺省不画线） */
  cum?: readonly CvdPoint[] | null;
  /** 面板内容区（标签行之下、底边距之上） */
  innerTop: number;
  innerH: number;
  barW: number;
  xAt: (i: number) => number;
  hoverIdx: number;
};

export type DeltaStripBar = {
  i: number;
  x: number;
  y: number;
  w: number;
  h: number;
  up: boolean;
  hover: boolean;
};
export type DeltaStripCandle = {
  i: number;
  /** 实体左缘 / 宽；影线中心 x（对齐到半像素） */
  x: number;
  w: number;
  cx: number;
  yHigh: number;
  yLow: number;
  /** 实体：零线到 close */
  yBodyTop: number;
  bodyH: number;
  side: "up" | "down" | "flat";
  hover: boolean;
};
export type DeltaStripCumPoint = {
  i: number;
  x: number;
  y: number;
  cvd: number;
  delta: number;
  reset: boolean;
};

export type DeltaStripGeom = {
  /** 实际生效的画法（candles 缺数据时退回 bars） */
  style: DeltaStripStyle;
  /** 可见窗口定标用的最大绝对值（bars：max |delta|；candles：max(|high|, |low|)）；0 = 没东西可画 */
  maxAbs: number;
  /** 零线 y */
  y0: number;
  bars: DeltaStripBar[];
  candles: DeltaStripCandle[];
  /** 累计线折点（按可见顺序；reset=true 的点不与前一点相连） */
  cum: DeltaStripCumPoint[];
  /** 累计线定标：±cumMax 映射到内容区上下缘（0 = 全部落在零线） */
  cumMax: number;
};

/** 纯几何：柱 / 蜡烛 / 累计线折点的像素位置（不碰 canvas） */
export function layoutDeltaStrip(inp: DeltaStripInput): DeltaStripGeom {
  const { vis, startIdx, innerTop, innerH, barW, xAt, hoverIdx } = inp;
  const candlesSrc = inp.style === "candles" && inp.candles ? inp.candles : null;
  const style: DeltaStripStyle = candlesSrc ? "candles" : "bars";
  const half = innerH / 2;
  const y0 = innerTop + half;
  const amp = Math.max(0, half - 2);
  let maxAbs = 0;
  for (let i = 0; i < vis.length; i++) {
    if (candlesSrc) {
      const c = candlesSrc[startIdx + i];
      if (c) maxAbs = Math.max(maxAbs, Math.abs(c.high), Math.abs(c.low), Math.abs(c.close));
    } else {
      maxAbs = Math.max(maxAbs, Math.abs(vis[i].delta));
    }
  }
  const yv = (v: number) => y0 - (maxAbs ? (v / maxAbs) * amp : 0);
  const bars: DeltaStripBar[] = [];
  const candles: DeltaStripCandle[] = [];
  if (maxAbs) {
    if (candlesSrc) {
      const w = Math.max(1, barW - 2);
      for (let i = 0; i < vis.length; i++) {
        const c = candlesSrc[startIdx + i];
        if (!c) continue;
        const x = xAt(i);
        const yClose = yv(c.close);
        candles.push({
          i,
          x: x + 1,
          w,
          cx: Math.round(x + barW / 2) + 0.5,
          yHigh: yv(c.high),
          yLow: yv(c.low),
          yBodyTop: Math.min(y0, yClose),
          bodyH: Math.max(1, Math.abs(yClose - y0)),
          side: c.close > 0 ? "up" : c.close < 0 ? "down" : "flat",
          hover: i === hoverIdx,
        });
      }
    } else {
      for (let i = 0; i < vis.length; i++) {
        const d = vis[i].delta;
        if (!d) continue;
        const h = Math.max(1, (Math.abs(d) / maxAbs) * amp);
        bars.push({
          i,
          x: xAt(i) + 0.5,
          y: d > 0 ? y0 - h : y0,
          w: barW - 1,
          h,
          up: d > 0,
          hover: i === hoverIdx,
        });
      }
    }
  }
  // 累计线：与柱各自独立定标（±可见最大 |cum|），但共用零线——正累计在零线上方、负在下方
  const cum: DeltaStripCumPoint[] = [];
  let cumMax = 0;
  if (inp.cum) {
    for (let i = 0; i < vis.length; i++) {
      const c = inp.cum[startIdx + i];
      if (c) cumMax = Math.max(cumMax, Math.abs(c.cvd));
    }
    for (let i = 0; i < vis.length; i++) {
      const c = inp.cum[startIdx + i];
      if (!c) continue;
      cum.push({
        i,
        x: xAt(i) + barW / 2,
        y: y0 - (cumMax ? (c.cvd / cumMax) * amp : 0),
        cvd: c.cvd,
        delta: c.delta,
        reset: c.reset,
      });
    }
  }
  return { style, maxAbs, y0, bars, candles, cum, cumMax };
}

/** 绘制：柱 / 蜡烛 → 零线（1px #262635 实线）→ 累计线（1.5px，颜色随最近 delta 方向，reset 处断开） */
export function drawDeltaStrip(ctx: DrawBackend, g: DeltaStripGeom, t: EngineTheme, plotW: number) {
  if (g.style === "candles") {
    // ATAS delta candles：影线 high..low 1px + 实体 0..close（阳买色 / 阴卖色 / 0 中性灰），悬停 alpha 1 + 描边
    ctx.lineWidth = 1;
    for (const c of g.candles) {
      const col = c.side === "up" ? t.up : c.side === "down" ? t.down : t.fpNeutral;
      ctx.strokeStyle = col;
      line(ctx, c.cx, c.yHigh, c.cx, c.yLow);
      ctx.fillStyle = withAlpha(col, c.hover ? 1 : 0.9);
      ctx.fillRect(c.x, c.yBodyTop, c.w, c.bodyH);
      if (c.hover) {
        ctx.strokeStyle = withAlpha(t.text, 0.9);
        ctx.strokeRect(c.x + 0.5, c.yBodyTop + 0.5, c.w - 1, Math.max(0, c.bodyH - 1));
      }
    }
  } else {
    for (const b of g.bars) {
      ctx.fillStyle = withAlpha(b.up ? t.up : t.down, b.hover ? 1 : 0.8);
      ctx.fillRect(b.x, b.y, b.w, b.h);
      if (b.hover) {
        ctx.strokeStyle = withAlpha(t.text, 0.9);
        ctx.lineWidth = 1;
        ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
      }
    }
  }
  ctx.strokeStyle = DELTA_STRIP_ZERO_LINE;
  ctx.lineWidth = 1;
  line(ctx, 0, Math.round(g.y0) + 0.5, plotW, Math.round(g.y0) + 0.5);
  if (g.cum.length > 1) {
    ctx.lineWidth = DELTA_STRIP_CUM_LINE_WIDTH;
    let lastColor = t.up;
    for (let k = 1; k < g.cum.length; k++) {
      const a = g.cum[k - 1];
      const b = g.cum[k];
      const col = b.delta > 0 ? t.up : b.delta < 0 ? t.down : lastColor;
      lastColor = col;
      if (b.reset) continue; // 新累计段：不与上一段相连
      ctx.strokeStyle = col;
      line(ctx, a.x, a.y, b.x, b.y);
    }
    ctx.lineWidth = 1;
  }
}
