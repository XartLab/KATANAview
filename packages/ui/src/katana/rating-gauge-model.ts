// SPDX-License-Identifier: AGPL-3.0-only
// 评级仪表的几何与分档（纯函数）：半圆从左（−1，强烈卖出）到右（+1，强烈买入）分五段，指针按分数转。

export const RATING_ZONES = 5
export const GAUGE_CX = 100
export const GAUGE_CY = 100
export const GAUGE_R = 84

const clampScore = (score: number) => (Number.isFinite(score) ? Math.min(1, Math.max(-1, score)) : 0)

/** 分数（−1 到 +1）落在第几段（0 到 4，从左到右）；不是有限数落在中间那段。 */
export const ratingZone = (score: number): number =>
  Math.min(RATING_ZONES - 1, Math.floor(((clampScore(score) + 1) / 2) * RATING_ZONES))

/** 指针转角（度，0 指正上方，−90 指最左，+90 指最右）。 */
export const ratingAngle = (score: number): number => clampScore(score) * 90

const point = (deg: number, r: number) => {
  const rad = (deg * Math.PI) / 180
  return [GAUGE_CX + r * Math.sin(rad), GAUGE_CY - r * Math.cos(rad)] as const
}

/** 第 index 段的弧（SVG path 的 d）：段与段之间留 gap 度的缝。 */
export function zoneArc(index: number, gap = 3): string {
  const span = 180 / RATING_ZONES
  const a0 = -90 + index * span + gap / 2
  const a1 = -90 + (index + 1) * span - gap / 2
  const [x0, y0] = point(a0, GAUGE_R)
  const [x1, y1] = point(a1, GAUGE_R)
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${GAUGE_R} ${GAUGE_R} 0 0 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`
}
