// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { LegendValues } from './LiveChart'
import { joinSentences } from '../kit/summary-text'
import { barReadout } from './readout'

// 图表的读屏摘要（#474）：绘图区对读屏只有名字（品种 + 面板），具体内容放在这段视觉隐藏的描述里：
// 品种、周期、最新一根的开高低收与涨跌、现价，最后是交互提示。画布本身对读屏隐藏。
// 结构取自 W3C WAI 的「短名称 + 长描述」，2026-10-23 读自其文档；数值与图例、数据窗口同源（readout.ts）。没连上读「未连接」，不放样本数。

/** 最新一根的读数，会随行情变；调用方用 useThrottledText 限频后再写进 DOM。 */
export function chartSummary(code: string, frame: string, latest: LegendValues | null, live: boolean): string {
  const hint = t`敲数字改周期，直接打字搜品种，右键打开菜单`
  if (!live || latest === null) return joinSentences(t`${code} ${frame}：未连接`, hint)
  const { ohlc, change } = barReadout(latest)
  const when = latest.barTime.clock === null ? latest.barTime.date : `${latest.barTime.date} ${latest.barTime.clock}`
  const { open, high, low, close } = {
    open: ohlc.open.text,
    high: ohlc.high.text,
    low: ohlc.low.text,
    close: ohlc.close.text,
  }
  const delta = change.text
  return joinSentences(
    t`${code} ${frame}，最新一根 ${when}：开 ${open}，高 ${high}，低 ${low}，收 ${close}，涨跌 ${delta}，现价 ${close}`,
    hint,
  )
}
