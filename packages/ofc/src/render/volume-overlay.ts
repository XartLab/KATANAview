// render/volume-overlay.ts —— Volume 叠加层（CERE-347；RENDERING-SPEC §5：主图底部 20%，非独立面板）。
//
// TapeDelta 语义（clean-room，只按文档）：
//  - Classic：按蜡烛方向着色（收阳 up / 收阴 down），量级三档亮度——普通 / > MA×1.5 亮 / > MA×2.5 最亮 + 1px 外框 glow；
//  - Pressure：按收盘在 bar 区间内的位置着色——上 1/3 买压 up / 下 1/3 卖压 down / 中间 neutral；
//  - Delta：按 bar delta 符号着色（v1 Volume 子面板的旧配色，保留为第三种模式）；
//  - MA 线：totalVolume 的简单滑动平均（周期 2–200，默认 20），起始不足周期时取已有 bar 的均值；
//  - CLX（Climax）：量 > MA×2.5 且任一影线 ≥ 40% bar 区间 → 柱顶标 "CLX"；
//  - volumeMinFilter：低于阈值的 bar 不画柱（MA 与归一化仍按全部可见 bar 算，比例尺不跳）。
// 本模块只依赖传入的 MainView，不读引擎私有状态；纯判定函数单独导出以便单测。

import type { DrawBackend } from "../draw-backend";
import { withAlpha } from "../paint";
import type { EngineTheme, FootprintBar } from "../types";
import type { MainView } from "./layers";

export type VolumeColorMode = "classic" | "pressure" | "delta";
/** 量级三档：0 普通 / 1 高量（> MA×1.5）/ 2 高潮（> MA×2.5） */
export type VolumeTier = 0 | 1 | 2;
export type PressureSide = "up" | "down" | "neutral";

/** 叠加层占主图高度的比例（RENDERING-SPEC §5：底部 20%） */
export const VOLUME_OVERLAY_RATIO = 0.2;
export const VOLUME_MA_PERIOD_DEFAULT = 20;
export const VOLUME_MA_PERIOD_MIN = 2;
export const VOLUME_MA_PERIOD_MAX = 200;
export const VOLUME_TIER_HIGH_RATIO = 1.5;
export const VOLUME_TIER_CLIMAX_RATIO = 2.5;
/** CLX：任一影线占 bar 区间的最小比例 */
export const CLIMAX_WICK_RATIO = 0.4;
/** Pressure：收盘位置 ≥ 上阈值 → 买压；≤ 下阈值 → 卖压 */
export const PRESSURE_UPPER = 2 / 3;
export const PRESSURE_LOWER = 1 / 3;
/** 三档亮度（fill alpha）；Pressure / Delta 模式固定用中档 */
export const VOLUME_TIER_ALPHA: readonly [number, number, number] = [0.28, 0.5, 0.8];
/** 柱宽不足此值时不写 CLX 文字（写不下） */
const CLIMAX_LABEL_MIN_BAR_W = 10;

export function clampMaPeriod(period: number): number {
  if (!Number.isFinite(period)) return VOLUME_MA_PERIOD_DEFAULT;
  return Math.min(VOLUME_MA_PERIOD_MAX, Math.max(VOLUME_MA_PERIOD_MIN, Math.round(period)));
}

/** 简单滑动平均（尾随窗口）；前 period−1 个位置取已有样本均值，保证处处有限 */
export function volumeMa(volumes: ArrayLike<number>, period: number): Float64Array {
  const p = clampMaPeriod(period);
  const out = new Float64Array(volumes.length);
  let sum = 0;
  for (let i = 0; i < volumes.length; i++) {
    const v = Number.isFinite(volumes[i]) ? volumes[i] : 0;
    sum += v;
    if (i >= p) sum -= Number.isFinite(volumes[i - p]) ? volumes[i - p] : 0;
    out[i] = sum / Math.min(i + 1, p);
  }
  return out;
}

/** 量级档位：严格大于阈值才升档（= MA×1.5 仍是普通档） */
export function volumeTier(volume: number, ma: number): VolumeTier {
  if (!(ma > 0)) return 0;
  if (volume > ma * VOLUME_TIER_CLIMAX_RATIO) return 2;
  if (volume > ma * VOLUME_TIER_HIGH_RATIO) return 1;
  return 0;
}

/** Pressure 着色：收盘在 [low, high] 内的相对位置；十字星（high===low）为 neutral */
export function pressureSide(bar: Pick<FootprintBar, "high" | "low" | "close">): PressureSide {
  const range = bar.high - bar.low;
  if (!(range > 0)) return "neutral";
  const pos = (bar.close - bar.low) / range;
  if (pos >= PRESSURE_UPPER) return "up";
  if (pos <= PRESSURE_LOWER) return "down";
  return "neutral";
}

/** CLX 判定：量 > MA×2.5 且 max(上影, 下影) ≥ 40% bar 区间 */
export function isClimax(
  bar: Pick<FootprintBar, "open" | "high" | "low" | "close" | "totalVolume">,
  ma: number,
): boolean {
  if (volumeTier(bar.totalVolume, ma) !== 2) return false;
  const range = bar.high - bar.low;
  if (!(range > 0)) return false;
  const upper = bar.high - Math.max(bar.open, bar.close);
  const lower = Math.min(bar.open, bar.close) - bar.low;
  return Math.max(upper, lower) / range >= CLIMAX_WICK_RATIO;
}

/** 柱色（不含 alpha）：Classic 按蜡烛方向 / Pressure 按收盘位置 / Delta 按 delta 符号 */
export function volumeBarColor(bar: FootprintBar, mode: VolumeColorMode, t: EngineTheme): string {
  if (mode === "pressure") {
    const side = pressureSide(bar);
    return side === "up" ? t.up : side === "down" ? t.down : t.fpNeutral;
  }
  if (mode === "delta") return bar.delta > 0 ? t.up : bar.delta < 0 ? t.down : t.fpNeutral;
  return bar.close >= bar.open ? t.up : t.down;
}

export type VolumeOverlayParams = {
  /** 全部已加载 bar 的 MA 序列（与 vis 用 startIdx 对齐） */
  ma: ArrayLike<number>;
  startIdx: number;
  colorMode: VolumeColorMode;
  showMa: boolean;
  showClimax: boolean;
  /** 低于此量的 bar 不画柱（0 = 不过滤） */
  minFilter: number;
  hoverIdx: number;
};

/** 主图底部 20% 的量柱 + MA 线 + CLX 标记（画在足迹格之下） */
export function drawVolumeOverlay(ctx: DrawBackend, v: MainView, P: VolumeOverlayParams) {
  const { t, vis, plotH, barW, xAt } = v;
  if (!vis.length) return;
  const overlayH = plotH * VOLUME_OVERLAY_RATIO;
  const base = plotH;
  const usable = Math.max(1, overlayH - 2);
  let maxVol = 0;
  for (const b of vis) if (b.totalVolume > maxVol) maxVol = b.totalVolume;
  if (!(maxVol > 0)) return;
  const hOf = (vol: number) => Math.max(1, (vol / maxVol) * usable);

  type Climax = { x: number; top: number; color: string };
  const climaxes: Climax[] = [];
  for (let i = 0; i < vis.length; i++) {
    const b = vis[i];
    if (!(b.totalVolume > 0) || b.totalVolume < P.minFilter) continue;
    const ma = P.ma[P.startIdx + i] ?? 0;
    const tier = volumeTier(b.totalVolume, ma);
    const color = volumeBarColor(b, P.colorMode, t);
    const alpha = P.colorMode === "classic" ? VOLUME_TIER_ALPHA[tier] : VOLUME_TIER_ALPHA[1];
    const hgt = hOf(b.totalVolume);
    const x = xAt(i) + 0.5;
    const top = base - hgt;
    const w = Math.max(1, barW - 1);
    ctx.fillStyle = withAlpha(color, i === P.hoverIdx ? Math.min(1, alpha + 0.15) : alpha);
    ctx.fillRect(x, top, w, hgt);
    if (P.colorMode === "classic" && tier === 2) {
      // 最亮档：1px 外框 glow
      ctx.strokeStyle = withAlpha(color, 1);
      ctx.lineWidth = 1;
      ctx.strokeRect(
        x + 0.5,
        Math.round(top) + 0.5,
        Math.max(1, w - 1),
        Math.max(1, Math.round(hgt) - 1),
      );
    }
    if (P.showClimax && barW >= CLIMAX_LABEL_MIN_BAR_W && isClimax(b, ma))
      climaxes.push({ x: xAt(i) + barW / 2, top, color });
  }

  if (P.showMa) {
    ctx.strokeStyle = withAlpha(t.text, 0.75);
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < vis.length; i++) {
      const ma = P.ma[P.startIdx + i];
      if (!Number.isFinite(ma)) continue;
      const yy = Math.max(base - overlayH, base - hOf(ma));
      const xx = xAt(i) + barW / 2;
      if (started) ctx.lineTo(xx, yy);
      else ctx.moveTo(xx, yy);
      started = true;
    }
    if (started) ctx.stroke();
  }

  if (climaxes.length) {
    ctx.font = "bold 9px ui-monospace, monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    for (const c of climaxes) {
      ctx.fillStyle = withAlpha(c.color, 1);
      ctx.fillText("CLX", c.x, c.top - 2);
    }
  }
}
