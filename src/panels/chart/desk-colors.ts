// SPDX-License-Identifier: AGPL-3.0-only
import { paletteApplied } from '../../styles/appearance'
import { BOOK_COLORS } from '../kit/market/book-defaults'

/** 交易台首屏写进图表设置的颜色（workspace/store.ts），跟订单簿一套。 */
export const DESK_CHART_COLORS = { background: '#0f0f0f', upBody: BOOK_COLORS.ask, downBody: BOOK_COLORS.bid }

/**
 * 画图用的设置：选了扩展配色时，还是首屏原值的颜色当作没设，跟着配色走；改过的照旧。
 * 只在画的时候换，不改存下的设置，取消配色就回到原样。
 */
export function followPalette(settings: Record<string, unknown>): Record<string, unknown> {
  if (!paletteApplied()) return settings
  const next = { ...settings }
  for (const [key, value] of Object.entries(DESK_CHART_COLORS)) if (next[key] === value) next[key] = ''
  return next
}
