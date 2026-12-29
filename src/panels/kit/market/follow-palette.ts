// SPDX-License-Identifier: AGPL-3.0-only
import { paletteApplied } from '../../../styles/appearance'
import { BOOK_COLORS } from './book-defaults'

/** 交易台首屏写进图表设置的颜色（workspace/store.ts），跟订单簿一套。 */
export const DESK_CHART_COLORS = { background: '#0f0f0f', upBody: BOOK_COLORS.ask, downBody: BOOK_COLORS.bid }

/** 图表、订单簿、DOM、新增减少图出厂写死的颜色：设置名 → 原值。 */
const SHIPPED: Readonly<Record<string, string>> = {
  ...DESK_CHART_COLORS,
  bidColor: BOOK_COLORS.bid,
  askColor: BOOK_COLORS.ask,
  bidBarColor: BOOK_COLORS.bid,
  askBarColor: BOOK_COLORS.ask,
  deltaUpColor: BOOK_COLORS.bid,
  deltaDownColor: BOOK_COLORS.ask,
  buyAccent: BOOK_COLORS.bid,
  sellAccent: BOOK_COLORS.ask,
}

/**
 * 画图用的设置：选了扩展配色时，还是出厂原值的颜色当作没设，跟着配色走；改过的照旧。
 * 只在画的时候换，不改存下的设置，取消配色就回到原样。
 */
export function followPalette<T extends Readonly<Record<string, unknown>>>(settings: T): T {
  if (!paletteApplied()) return settings
  const next: Record<string, unknown> = { ...settings }
  for (const [key, value] of Object.entries(SHIPPED)) if (next[key] === value) next[key] = ''
  return next as T
}
