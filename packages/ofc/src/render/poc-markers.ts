// render/poc-markers.ts —— POC 叠加件（CERE-331；PRD footprint-panel.md §7 + §9、RENDERING-SPEC §1 "POC marker（glow / ticks）"）。
//
// 纯几何 / 纯算法 + 三个薄绘制函数，不读引擎私有状态：
//  - POC Marker 四态（TapeDelta，默认 Both）：glow = POC chip 外 4px 同色 alpha 0.35 光晕（多画一圈 lineWidth 4 的
//    strokeRect，路径外扩 2px 使描边整段落在 chip 之外；不用 shadowBlur——它不进记录型替身、GPU/2D 两路也不一致）；
//    ticks = POC 行左右各 6px 金色短横（只在 labels LOD 画，blocks LOD 的 bar 间距 ≥ 6px 放不下两侧各 6px）；
//  - bar 级 Value Area（ATAS）：按 bar 内档量从 POC 向两侧贪心扩到 valueAreaPct%（volume-profile.ts#valueAreaBounds，
//    与 VRVP 同口径；只对非空行扩张——足迹不画空行），VAH/VAL 行在 chip 左缘 3px 淡金标记 + 两者之间的细轨；
//  - Session POC / VAH / VAL：volume-profile.ts 的 profile（visible / session 范围）三条跨图虚线；
//  - developing POC：从 session（UTC 日）起点逐 bar 累计档量，POC 取累计总量最大档（相等保留现值，不来回跳），
//    每根 bar 一个点，跨 session 边界断开折线。
// Naked POC（Flowsurface 算法）仍在 footprint-layout.ts / engine.npocStatusMap()，本票只把它转正为 Display 组设置。

import type { DrawBackend } from "../draw-backend";
import { label, line, withAlpha } from "../paint";
import type { FootprintLevel } from "../types";
import {
  sessionStartOf,
  valueAreaBounds,
  VRVP_POC_GOLD,
  type VolumeProfile,
} from "../volume-profile";
import type { FootprintLod, FpLine, FpOutline, FpRect } from "./footprint-layout";
import type { MainView } from "./layers";
import type { PocMarker } from "../options";

/** glow：chip 外光晕宽度（px）与 alpha */
export const POC_GLOW_PX = 4;
export const POC_GLOW_ALPHA = 0.35;
/** ticks：短横长度 / 粗细 / 与 chip 的间隙（px） */
export const POC_TICK_LEN = 6;
export const POC_TICK_WIDTH = 2;
export const POC_TICK_GAP = 1;
/** bar 级 VA 标记：chip 左缘外 3px 宽、间隙 1px；VAH/VAL 行实心，之间细轨淡显 */
export const VA_MARK_W = 3;
export const VA_MARK_GAP = 1;
export const VA_CAP_ALPHA = 0.85;
export const VA_RAIL_ALPHA = 0.3;
/** Session POC / VAH·VAL 跨图虚线 */
export const SESSION_POC_ALPHA = 0.7;
export const SESSION_VA_ALPHA = 0.45;
export const SESSION_POC_DASH: readonly number[] = [6, 3];
export const SESSION_VA_DASH: readonly number[] = [2, 3];
/** developing POC 折线 */
export const DEVELOPING_POC_WIDTH = 1.5;
export const DEVELOPING_POC_ALPHA = 0.9;

export type PocRect = { x: number; y: number; w: number; h: number };

/** 四态 → 要不要 glow / ticks */
export function pocMarkerWants(mode: PocMarker): { glow: boolean; ticks: boolean } {
  return { glow: mode === "glow" || mode === "both", ticks: mode === "ticks" || mode === "both" };
}

/**
 * glow 光晕：engine 以 strokeRect(x+0.5, y+0.5, w−1, h−1) 描 lineWidth=4 的路径——路径落在 chip 外扩 2px 处，
 * 描边两侧各 2px，整段光晕恰好覆盖 chip 边缘外 [0, 4px]，不压住 chip 底色与 1px 金框。
 */
export function pocGlowOutline(
  rect: PocRect,
  color: string,
  alpha: (hex: string, a: number) => string = withAlpha,
): FpOutline {
  const pad = POC_GLOW_PX / 2 + 0.5;
  return {
    x: rect.x - pad,
    y: rect.y - pad,
    w: rect.w + pad * 2,
    h: rect.h + pad * 2,
    color: alpha(color, POC_GLOW_ALPHA),
    width: POC_GLOW_PX,
  };
}

/** ticks：POC 行垂直中心，chip 左右各一段 6px 短横（离 chip 1px） */
export function pocTickLines(rect: PocRect, color: string): FpLine[] {
  const y = Math.round(rect.y + rect.h / 2);
  const left = rect.x - POC_TICK_GAP;
  const right = rect.x + rect.w + POC_TICK_GAP;
  return [
    { x1: left - POC_TICK_LEN, y1: y, x2: left, y2: y, color, width: POC_TICK_WIDTH },
    { x1: right, y1: y, x2: right + POC_TICK_LEN, y2: y, color, width: POC_TICK_WIDTH },
  ];
}

/** POC marker 的全部元素（glow 描边要排在 1px 金框之前，ticks 只在 labels LOD） */
export function layoutPocMarker(
  rect: PocRect,
  mode: PocMarker,
  lod: FootprintLod,
  color: string,
  alpha?: (hex: string, a: number) => string,
): { glow: FpOutline | null; ticks: FpLine[] } {
  const want = pocMarkerWants(mode);
  return {
    glow: want.glow ? pocGlowOutline(rect, color, alpha) : null,
    ticks: want.ticks && lod === "labels" ? pocTickLines(rect, color) : [],
  };
}

export type BarValueArea = {
  /** 价值区最高 / 最低行的档位价 */
  vah: number;
  val: number;
  /** 落在价值区内的行档位价（按价格升序） */
  prices: number[];
};

/**
 * bar 级价值区：rows 为该 bar 的非空行（顺序任意），按价格升序后从 POC 行贪心扩张（valueAreaBounds）。
 * POC 行找不到（pocPrice 不在 rows 里）时退回量最大的行；无行返回 null。
 */
export function barValueArea(
  rows: readonly { price: number; total: number }[],
  pocPrice: number,
  vaPct: number,
): BarValueArea | null {
  const sorted = rows.filter((r) => r.total > 0).sort((a, b) => a.price - b.price);
  if (!sorted.length) return null;
  let pocIdx = sorted.findIndex((r) => r.price === pocPrice);
  if (pocIdx < 0) {
    pocIdx = 0;
    for (let i = 1; i < sorted.length; i++) if (sorted[i].total > sorted[pocIdx].total) pocIdx = i;
  }
  const { lo, hi } = valueAreaBounds(
    sorted.map((r) => r.total),
    pocIdx,
    vaPct,
  );
  return {
    vah: sorted[hi].price,
    val: sorted[lo].price,
    prices: sorted.slice(lo, hi + 1).map((r) => r.price),
  };
}

/**
 * VA 标记的矩形：VAH / VAL 行各一块 3px × 行高实心（alpha 0.85），两者之间一条同宽细轨（alpha 0.3）；
 * 全部贴在 chip 左缘外（chipX − 4 .. chipX − 1）。VAH 与 VAL 同行时只有一块。
 */
export function valueAreaMarks(
  vah: { y: number; h: number },
  val: { y: number; h: number },
  chipX: number,
  color: string,
  alpha: (hex: string, a: number) => string = withAlpha,
): FpRect[] {
  const x = chipX - VA_MARK_GAP - VA_MARK_W;
  const marks: FpRect[] = [
    { x, y: vah.y, w: VA_MARK_W, h: vah.h, color: alpha(color, VA_CAP_ALPHA) },
  ];
  if (val.y !== vah.y) {
    const railTop = vah.y + vah.h;
    const railH = val.y - railTop;
    if (railH > 0)
      marks.push({ x, y: railTop, w: VA_MARK_W, h: railH, color: alpha(color, VA_RAIL_ALPHA) });
    marks.push({ x, y: val.y, w: VA_MARK_W, h: val.h, color: alpha(color, VA_CAP_ALPHA) });
  }
  return marks;
}

export type DevelopingPocPoint = {
  /** 累计 profile 的 POC 档位价；session 起点尚无成交时 null */
  price: number | null;
  /** 本 bar 是新 session（UTC 日）的第一根：折线在此断开 */
  sessionStart: boolean;
};

/**
 * developing POC：逐 bar 累计档量（按 tick 索引落桶），每根 bar 输出当时的累计 POC——点数恒 = bars 数。
 * session 边界（sessionStartOf 变化）重置累计；总量相等时保留现有 POC（不来回跳）。
 */
export function developingPocSeries(
  bars: readonly { time: number; levels: readonly FootprintLevel[] }[],
  tick: number,
): DevelopingPocPoint[] {
  const out: DevelopingPocPoint[] = [];
  const key = tick > 0 ? (p: number) => Math.round(p / tick) : (p: number) => p;
  let acc = new Map<number, { price: number; vol: number }>();
  let pocPrice: number | null = null;
  let pocVol = 0;
  let session = NaN;
  for (const b of bars) {
    const s = sessionStartOf(b.time);
    const sessionStart = s !== session;
    if (sessionStart) {
      session = s;
      acc = new Map();
      pocPrice = null;
      pocVol = 0;
    }
    for (const lv of b.levels) {
      const total = lv.bidVolume + lv.askVolume;
      if (!(total > 0)) continue;
      const k = key(lv.price);
      let cur = acc.get(k);
      if (cur) cur.vol += total;
      else {
        cur = { price: lv.price, vol: total };
        acc.set(k, cur);
      }
      if (cur.vol > pocVol) {
        pocVol = cur.vol;
        pocPrice = cur.price;
      }
    }
    out.push({ price: pocPrice, sessionStart });
  }
  return out;
}

/** bar 级 VA 标记（fillRect）+ POC ticks（2px 线段）——在 chip 描边之后、数字之前 */
export function drawPocMarkElements(
  ctx: DrawBackend,
  marks: readonly FpRect[],
  lines: readonly FpLine[],
) {
  for (const m of marks) {
    ctx.fillStyle = m.color;
    ctx.fillRect(m.x, m.y, m.w, m.h);
  }
  for (const l of lines) {
    ctx.strokeStyle = l.color;
    ctx.lineWidth = l.width;
    line(ctx, l.x1, l.y1, l.x2, l.y2);
  }
  ctx.lineWidth = 1;
}

/** Session POC / VAH / VAL 三条跨图虚线 + 左缘 9px 文字标签（POC 金实 [6,3]，VAH/VAL 淡金 [2,3]） */
export function drawSessionValueArea(ctx: DrawBackend, v: MainView, vp: VolumeProfile) {
  const { lo, hi, plotW, y } = v;
  if (!vp.bins.length) return;
  const rows: Array<{ price: number; text: string; alpha: number; dash: readonly number[] }> = [
    { price: vp.vah, text: "VAH", alpha: SESSION_VA_ALPHA, dash: SESSION_VA_DASH },
    { price: vp.pocPrice, text: "POC", alpha: SESSION_POC_ALPHA, dash: SESSION_POC_DASH },
    { price: vp.val, text: "VAL", alpha: SESSION_VA_ALPHA, dash: SESSION_VA_DASH },
  ];
  ctx.lineWidth = 1;
  for (const r of rows) {
    if (!(r.price > lo && r.price < hi)) continue;
    const yy = Math.round(y(r.price)) + 0.5;
    const color = withAlpha(VRVP_POC_GOLD, r.alpha);
    ctx.strokeStyle = color;
    ctx.setLineDash([...r.dash]);
    line(ctx, 0, yy, plotW, yy);
    ctx.setLineDash([]);
    label(ctx, r.text, 4, yy - 2, color);
  }
}

/**
 * developing POC 折线：点 = bar 中心 × 累计 POC 行中心（yOf），跨 session 边界断开；
 * 从可见窗口前一根 bar 起画，让折线从左缘进入而不是突然开始。
 */
export function drawDevelopingPoc(
  ctx: DrawBackend,
  v: MainView,
  series: readonly DevelopingPocPoint[],
  startIdx: number,
  yOf: (price: number) => number,
) {
  const { xAt, barW, plotW } = v;
  const endIdx = Math.min(series.length, startIdx + v.vis.length);
  const from = Math.max(0, startIdx - 1);
  ctx.strokeStyle = withAlpha(VRVP_POC_GOLD, DEVELOPING_POC_ALPHA);
  ctx.lineWidth = DEVELOPING_POC_WIDTH;
  ctx.setLineDash([]);
  ctx.beginPath();
  let open = false;
  for (let i = from; i < endIdx; i++) {
    const p = series[i];
    if (p.price === null || p.sessionStart) open = false;
    if (p.price === null) continue;
    const x = xAt(i - startIdx) + barW / 2;
    const yy = yOf(p.price);
    if (x > plotW || !Number.isFinite(yy)) continue;
    if (open) ctx.lineTo(x, yy);
    else ctx.moveTo(x, yy);
    open = true;
  }
  ctx.stroke();
  ctx.lineWidth = 1;
}
