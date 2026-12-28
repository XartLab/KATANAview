// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-tab.tsx 里反复出现的
// applyOpacity(parseColor(x).hex, 100 - transparency) 与反过来拆 parseColor(c) 的写法抽成两个函数，取自 28b5ede（2026-10-22）。
// 设置窗里的「背景」类颜色格：颜色格读写的是带不透明度的颜色，存的是颜色加 transparency（0–100，100 是全透明）。

import { applyOpacity, parseColor } from '@katanaview/chart'

/** 颜色加透明度合成一个带不透明度的颜色（颜色格读它）。 */
export const backgroundWithOpacity = (hex: string, transparency: number) =>
  applyOpacity(parseColor(hex).hex, 100 - transparency)

/** 颜色格改了：拆回颜色和透明度。 */
export const splitOpacity = (color: string) => {
  const parsed = parseColor(color)
  return { hex: parsed.hex, transparency: 100 - parsed.opacity }
}
