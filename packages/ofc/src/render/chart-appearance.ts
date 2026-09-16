// render/chart-appearance.ts —— Chart Settings 外观项（CERE-341，RENDERING-SPEC §1 层序 / §2 主题默认）的纯模块：
// 网格横竖开关、十字光标线型 / 宽 / Magnet、现价线 dash、三档字号、水印、Session levels（SH / SL / PDC）、
// 蜡烛按 delta 着色、渐变背景、时间轴时区。引擎只持有一份 ChartAppearance（resolve / apply 在这里校验），
// draw() 按层序调用本文件的绘制函数；不读引擎私有状态，便于直接单测（chart-appearance.test.ts）。
//
// 出厂默认（DEFAULT_CHART_APPEARANCE = OFC_DEFAULT_OPTIONS 同名字段）全部等价于旧行为：
// 横网格开 / 竖网格关（引擎此前没有竖线）、十字光标 dashed [3,3] 1px、现价线 accent 色 dash 4/3、字号 11/11/10
//（axis 10 = 旧轴字面值；general/legend 只影响 VWAP 标签 / 面板标题等相对偏移）、水印关、Session levels 关、
// 蜡烛按方向、纯色背景、本地时区——engine.golden.test.ts 既有场景逐字节不变。
// 宿主（lib/chart-appearance-settings.ts）的默认值才是 RENDERING-SPEC §2 的 TapeDelta 值。

import type { DrawBackend } from "../draw-backend";
import { fmt, line, withAlpha } from "../paint";
import type { EngineTheme, FootprintBar } from "../types";
import { sessionStartOf } from "../volume-profile";
import type { MainView } from "./layers";

export type CrosshairStyle = "solid" | "dashed" | "dotted";
export const CROSSHAIR_STYLES: readonly CrosshairStyle[] = ["solid", "dashed", "dotted"] as const;
/** Magnet：off 自由；weak 吸附到最近 tick 档；strong 吸附到指针所在 bar 的 OHLC 四值中最近者 */
export type CrosshairMagnet = "off" | "weak" | "strong";
export const CROSSHAIR_MAGNETS: readonly CrosshairMagnet[] = ["off", "weak", "strong"] as const;
/** 蜡烛（影线 + 实体外框）取色：direction 按收盘方向；delta 按 bar delta 符号（ATAS "Color candles by delta"），delta = 0 取中性色 */
export type CandleColorMode = "direction" | "delta";
export const CANDLE_COLOR_MODES: readonly CandleColorMode[] = ["direction", "delta"] as const;
/** 现价线颜色：accent = 主题 accent（旧行为）；direction = 随最新 bar 涨跌取 up / down（TapeDelta 默认） */
export type LastPriceColor = "accent" | "direction";
export const LAST_PRICE_COLORS: readonly LastPriceColor[] = ["accent", "direction"] as const;

export type LastPriceLine = {
  enabled: boolean;
  width: number;
  dashLen: number;
  gapLen: number;
  color: LastPriceColor;
};
/** 三档字号（px）：general = 图上文字（VWAP / Session levels 标签，相对偏移 −2）；legend = 子面板标题（−1）与其刻度（−2）；axis = 轴刻度 / 价格 pill / 时间标签 */
export type FontSizes = { general: number; legend: number; axis: number };
/** 画布水印：opacity 2–30（%），size 50–200（%，相对自动字号） */
export type Watermark = { enabled: boolean; text: string; opacity: number; size: number };
export type SessionLevels = { high: boolean; low: boolean; prevClose: boolean };
export type BgGradient = { from: string; to: string } | null;

export type ChartAppearance = {
  gridHVisible: boolean;
  gridVVisible: boolean;
  crosshairStyle: CrosshairStyle;
  crosshairWidth: number;
  crosshairMagnet: CrosshairMagnet;
  lastPriceLine: LastPriceLine;
  fontSizes: FontSizes;
  watermark: Watermark;
  sessionLevels: SessionLevels;
  candleColorMode: CandleColorMode;
  bgGradient: BgGradient;
  /** 'local' | 'utc' | IANA 时区名（Intl 不认的名字被忽略） */
  timeZone: string;
};

/** 引擎出厂默认（= OFC_DEFAULT_OPTIONS 同名字段，一致性由 chart-appearance.test.ts 断言）——全部等价于 CERE-341 之前的画法 */
export const DEFAULT_CHART_APPEARANCE: ChartAppearance = {
  gridHVisible: true,
  gridVVisible: false,
  crosshairStyle: "dashed",
  crosshairWidth: 1,
  crosshairMagnet: "off",
  lastPriceLine: { enabled: true, width: 1, dashLen: 4, gapLen: 3, color: "accent" },
  fontSizes: { general: 11, legend: 11, axis: 10 },
  watermark: { enabled: false, text: "", opacity: 6, size: 100 },
  sessionLevels: { high: false, low: false, prevClose: false },
  candleColorMode: "direction",
  bgGradient: null,
  timeZone: "local",
};

export const CROSSHAIR_WIDTH_RANGE = [1, 3] as const;
export const LINE_WIDTH_RANGE = [1, 3] as const;
export const DASH_RANGE = [0, 20] as const;
export const FONT_SIZE_RANGE = [7, 24] as const;
export const WATERMARK_OPACITY_RANGE = [2, 30] as const;
export const WATERMARK_SIZE_RANGE = [50, 200] as const;

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const clampInt = (v: unknown, lo: number, hi: number, dflt: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt;
const bool = (v: unknown, dflt: boolean) => (typeof v === "boolean" ? v : dflt);
const oneOf = <T extends string>(v: unknown, list: readonly T[], dflt: T): T =>
  list.includes(v as T) ? (v as T) : dflt;

/** 外观项的 Partial 输入（EngineOptions / OfcOptions 同名字段；嵌套对象允许部分传入） */
export type ChartAppearanceInput = {
  gridHVisible?: boolean;
  gridVVisible?: boolean;
  crosshairStyle?: CrosshairStyle;
  crosshairWidth?: number;
  crosshairMagnet?: CrosshairMagnet;
  lastPriceLine?: Partial<LastPriceLine>;
  fontSizes?: Partial<FontSizes>;
  watermark?: Partial<Watermark>;
  sessionLevels?: Partial<SessionLevels>;
  candleColorMode?: CandleColorMode;
  bgGradient?: BgGradient;
  timeZone?: string;
};

/** 合并一次 setOptions 的外观补丁：非法枚举 / 非有限数忽略（保留现值），数值钳到各自区间，嵌套对象逐字段合并 */
export function applyChartAppearance(
  cur: ChartAppearance,
  patch: ChartAppearanceInput,
): ChartAppearance {
  const next: ChartAppearance = {
    ...cur,
    lastPriceLine: { ...cur.lastPriceLine },
    fontSizes: { ...cur.fontSizes },
    watermark: { ...cur.watermark },
    sessionLevels: { ...cur.sessionLevels },
  };
  if (patch.gridHVisible !== undefined)
    next.gridHVisible = bool(patch.gridHVisible, cur.gridHVisible);
  if (patch.gridVVisible !== undefined)
    next.gridVVisible = bool(patch.gridVVisible, cur.gridVVisible);
  if (patch.crosshairStyle !== undefined)
    next.crosshairStyle = oneOf(patch.crosshairStyle, CROSSHAIR_STYLES, cur.crosshairStyle);
  if (patch.crosshairWidth !== undefined)
    next.crosshairWidth = clampInt(
      patch.crosshairWidth,
      CROSSHAIR_WIDTH_RANGE[0],
      CROSSHAIR_WIDTH_RANGE[1],
      cur.crosshairWidth,
    );
  if (patch.crosshairMagnet !== undefined)
    next.crosshairMagnet = oneOf(patch.crosshairMagnet, CROSSHAIR_MAGNETS, cur.crosshairMagnet);
  if (patch.lastPriceLine && typeof patch.lastPriceLine === "object") {
    const lp = patch.lastPriceLine;
    const c = cur.lastPriceLine;
    next.lastPriceLine = {
      enabled: bool(lp.enabled, c.enabled),
      width: clampInt(lp.width, LINE_WIDTH_RANGE[0], LINE_WIDTH_RANGE[1], c.width),
      dashLen: clampInt(lp.dashLen, DASH_RANGE[0], DASH_RANGE[1], c.dashLen),
      gapLen: clampInt(lp.gapLen, DASH_RANGE[0], DASH_RANGE[1], c.gapLen),
      color: oneOf(lp.color, LAST_PRICE_COLORS, c.color),
    };
  }
  if (patch.fontSizes && typeof patch.fontSizes === "object") {
    const f = patch.fontSizes;
    const c = cur.fontSizes;
    next.fontSizes = {
      general: clampInt(f.general, FONT_SIZE_RANGE[0], FONT_SIZE_RANGE[1], c.general),
      legend: clampInt(f.legend, FONT_SIZE_RANGE[0], FONT_SIZE_RANGE[1], c.legend),
      axis: clampInt(f.axis, FONT_SIZE_RANGE[0], FONT_SIZE_RANGE[1], c.axis),
    };
  }
  if (patch.watermark && typeof patch.watermark === "object") {
    const w = patch.watermark;
    const c = cur.watermark;
    next.watermark = {
      enabled: bool(w.enabled, c.enabled),
      text: typeof w.text === "string" ? w.text : c.text,
      opacity: clampInt(
        w.opacity,
        WATERMARK_OPACITY_RANGE[0],
        WATERMARK_OPACITY_RANGE[1],
        c.opacity,
      ),
      size: clampInt(w.size, WATERMARK_SIZE_RANGE[0], WATERMARK_SIZE_RANGE[1], c.size),
    };
  }
  if (patch.sessionLevels && typeof patch.sessionLevels === "object") {
    const s = patch.sessionLevels;
    const c = cur.sessionLevels;
    next.sessionLevels = {
      high: bool(s.high, c.high),
      low: bool(s.low, c.low),
      prevClose: bool(s.prevClose, c.prevClose),
    };
  }
  if (patch.candleColorMode !== undefined)
    next.candleColorMode = oneOf(patch.candleColorMode, CANDLE_COLOR_MODES, cur.candleColorMode);
  if (patch.bgGradient !== undefined) {
    const g = patch.bgGradient;
    if (g === null) next.bgGradient = null;
    else if (g && typeof g === "object" && HEX6.test(g.from) && HEX6.test(g.to))
      next.bgGradient = { from: g.from, to: g.to };
  }
  if (typeof patch.timeZone === "string" && isValidTimeZone(patch.timeZone))
    next.timeZone = patch.timeZone;
  return next;
}

/** 构造期：从 OfcOptions 同名字段解析（走同一套校验，非法值落回出厂默认） */
export function resolveChartAppearance(opts: ChartAppearanceInput): ChartAppearance {
  return applyChartAppearance(DEFAULT_CHART_APPEARANCE, opts);
}

/* ---------- 十字光标 / 现价线 ---------- */

/** 十字光标线型 → setLineDash 参数（dashed = 旧 [3,3]；dotted = [1,2]；solid = []） */
export function crosshairDash(style: CrosshairStyle): number[] {
  return style === "dashed" ? [3, 3] : style === "dotted" ? [1, 2] : [];
}

/** 现价线 dash：dash 或 gap 为 0 = 实线 */
export function lastPriceDash(lp: Pick<LastPriceLine, "dashLen" | "gapLen">): number[] {
  return lp.dashLen > 0 && lp.gapLen > 0 ? [lp.dashLen, lp.gapLen] : [];
}

/** 十字光标颜色：theme.crosshair 为空时跟随 text 色 alpha 0.55（旧行为） */
export function crosshairColor(t: Pick<EngineTheme, "crosshair" | "text">): string {
  return t.crosshair || withAlpha(t.text, 0.55);
}

/** Magnet 吸附：weak → 最近 tick 档；strong → 指针所在 bar 的 OHLC 最近者（无 bar 时退回 weak）；off 原样 */
export function magnetPrice(
  price: number,
  tick: number,
  mode: CrosshairMagnet,
  bar: FootprintBar | undefined,
): number {
  if (mode === "off" || !(tick > 0) || !Number.isFinite(price)) return price;
  if (mode === "weak" || !bar) return Math.round(price / tick) * tick;
  let best = bar.close;
  let bestD = Infinity;
  for (const p of [bar.open, bar.high, bar.low, bar.close]) {
    const d = Math.abs(p - price);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

/* ---------- 时间轴时区 ---------- */

const tzFormatters = new Map<string, Intl.DateTimeFormat | null>();

function tzFormatter(tz: string): Intl.DateTimeFormat | null {
  const cached = tzFormatters.get(tz);
  if (cached !== undefined) return cached;
  let f: Intl.DateTimeFormat | null = null;
  try {
    f = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    f = null;
  }
  tzFormatters.set(tz, f);
  return f;
}

/** 'local' / 'utc' / Intl 认识的 IANA 名 */
export function isValidTimeZone(tz: string): boolean {
  return tz === "local" || tz === "utc" || tzFormatter(tz) !== null;
}

/** bar 时间（秒）→ `HH:MM`；local 走 Date 本地时（旧行为），utc 走 getUTC*，IANA 走 Intl（非法名退回 local） */
export function formatBarTime(timeSec: number, timeZone = "local"): string {
  const d = new Date(timeSec * 1000);
  if (timeZone === "utc")
    return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  if (timeZone !== "local") {
    const f = tzFormatter(timeZone);
    if (f) {
      const parts = f.formatToParts(d);
      const hh = parts.find((p) => p.type === "hour")?.value ?? "00";
      const mm = parts.find((p) => p.type === "minute")?.value ?? "00";
      return `${hh}:${mm}`;
    }
  }
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** 时间轴刻度步长（每 N 根 bar 一个标签；竖网格同步）：≥ 64px 一格 */
export function timeAxisStep(barW: number): number {
  return Math.max(1, Math.ceil(64 / barW));
}

/* ---------- 蜡烛取色 ---------- */

export type CandleColors = { wick: string; body: string };

/** 单根 bar 的影线 / 实体外框色：mode 决定"涨跌"判定（方向 / delta 符号），theme 的 wickUp/Down、borderUp/Down 为空时跟随 up / down */
export function candleColorsOf(
  b: Pick<FootprintBar, "open" | "close" | "delta">,
  mode: CandleColorMode,
  t: EngineTheme,
): CandleColors {
  if (mode === "delta" && b.delta === 0) return { wick: t.fpNeutral, body: t.fpNeutral };
  const up = mode === "delta" ? b.delta > 0 : b.close >= b.open;
  return up
    ? { wick: t.wickUp || t.up, body: t.borderUp || t.up }
    : { wick: t.wickDown || t.down, body: t.borderDown || t.down };
}

/** 需要逐 bar 取色时返回解析函数；direction 模式且 theme 没有 wick / border 覆盖时返回 null（调用方走旧的 up / down 路径） */
export function candleColorResolver(
  t: EngineTheme,
  mode: CandleColorMode,
): ((b: FootprintBar) => CandleColors) | null {
  if (mode === "direction" && !t.wickUp && !t.wickDown && !t.borderUp && !t.borderDown) return null;
  return (b) => candleColorsOf(b, mode, t);
}

/* ---------- Session levels ---------- */

export type SessionLevelValues = { high?: number; low?: number; prevClose?: number };

/** 最后一根 bar 所在 UTC 日（volume-profile.ts 的 session 口径）的 SH / SL，以及上一 session 最后一根 bar 的收盘 PDC；无数据的项缺省 */
export function sessionLevelsOf(
  bars: readonly FootprintBar[],
  which: SessionLevels,
): SessionLevelValues {
  const out: SessionLevelValues = {};
  if (!bars.length) return out;
  const start = sessionStartOf(bars[bars.length - 1].time);
  let i = bars.length - 1;
  while (i > 0 && bars[i - 1].time >= start) i--;
  if (which.high || which.low) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = i; k < bars.length; k++) {
      const b = bars[k];
      if (Number.isFinite(b.high) && b.high > hi) hi = b.high;
      if (Number.isFinite(b.low) && b.low < lo) lo = b.low;
    }
    if (which.high && Number.isFinite(hi)) out.high = hi;
    if (which.low && Number.isFinite(lo)) out.low = lo;
  }
  if (which.prevClose && i > 0 && Number.isFinite(bars[i - 1].close))
    out.prevClose = bars[i - 1].close;
  return out;
}

export const SESSION_LEVEL_DASH: readonly number[] = [6, 4];
export const SESSION_LEVEL_ALPHA = 0.7;

/** SH（up 色）/ SL（down 色）/ PDC（text 色）三条跨图虚线 + 右缘标签 `SH 100.05`；超出可见价格范围的不画 */
export function drawSessionLevels(
  ctx: DrawBackend,
  v: MainView,
  levels: SessionLevelValues,
  fontPx: number,
) {
  const { t, lo, hi, plotW, y, tick } = v;
  const items: Array<[string, number | undefined, string]> = [
    ["SH", levels.high, t.up],
    ["SL", levels.low, t.down],
    ["PDC", levels.prevClose, t.text],
  ];
  ctx.lineWidth = 1;
  for (const [tag, p, color] of items) {
    if (p === undefined || !(p > lo && p < hi)) continue;
    const yy = Math.round(y(p)) + 0.5;
    ctx.strokeStyle = withAlpha(color, SESSION_LEVEL_ALPHA);
    ctx.setLineDash([...SESSION_LEVEL_DASH]);
    line(ctx, 0, yy, plotW, yy);
    ctx.setLineDash([]);
    ctx.font = `${fontPx}px ui-monospace, monospace`;
    ctx.fillStyle = color;
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.fillText(`${tag} ${fmt(p, tick)}`, plotW - 6, yy - 2);
  }
}

/* ---------- 背景 / 网格 / 水印 ---------- */

/** 画布底：纯色，或自上而下 from → to 的线性渐变（轴列仍铺纯色 bg） */
export function drawChartBackground(
  ctx: DrawBackend,
  w: number,
  h: number,
  bg: string,
  gradient: BgGradient,
) {
  if (gradient) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, gradient.from);
    g.addColorStop(1, gradient.to);
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = bg;
  }
  ctx.fillRect(0, 0, w, h);
}

/** 竖网格：与时间轴标签同一步长（timeAxisStep），过 bar 中心，贯穿主图；颜色 = grid alpha 0.35（与横网格同款） */
export function drawVerticalGrid(ctx: DrawBackend, v: MainView, gridColor: string) {
  const { vis, xAt, barW, plotH } = v;
  const every = timeAxisStep(barW);
  ctx.strokeStyle = withAlpha(gridColor, 0.35);
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  for (let i = 0; i < vis.length; i += every) {
    const x = Math.round(xAt(i) + barW / 2) + 0.5;
    line(ctx, x, 0, x, plotH);
  }
}

/** 水印自动字号：受主图高 25% 与宽 90% 双重约束（字宽 ≈ 0.6 × 字号），再乘 size% */
export function watermarkFontPx(
  text: string,
  plotW: number,
  plotH: number,
  sizePct: number,
): number {
  const byH = plotH * 0.25;
  const byW = (plotW * 0.9) / (0.6 * Math.max(1, text.length));
  return Math.max(8, Math.round(Math.min(byH, byW) * (sizePct / 100)));
}

/** 画布水印（RENDERING-SPEC §2：`SYMBOL · TF`，opacity 6%）：主图中心，粗体无衬线，globalAlpha 画完复位为 1 */
export function drawWatermark(
  ctx: DrawBackend,
  plotW: number,
  plotH: number,
  wm: Watermark,
  color: string,
) {
  if (!wm.enabled || !wm.text) return;
  const px = watermarkFontPx(wm.text, plotW, plotH, wm.size);
  ctx.globalAlpha = wm.opacity / 100;
  ctx.fillStyle = color;
  ctx.font = `bold ${px}px system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(wm.text, plotW / 2, plotH / 2);
  ctx.globalAlpha = 1;
}
