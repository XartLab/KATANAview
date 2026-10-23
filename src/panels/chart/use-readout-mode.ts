// SPDX-License-Identifier: AGPL-3.0-only
import { useState, type RefObject } from 'react'
import { readoutBar, readoutEntered, readoutExited } from './chart-summary'
import type { LegendValues } from './LiveChart'
import { liveCharts } from './live-charts'
import { indexAtOrBefore, readoutStart, readoutStep, type ReadoutMove } from './readout-mode'

// 图表的键盘读数模式（#474）。模式只是这张图的瞬时状态，不进面板配置、不存档。
// 十字线走图表包的 setCrosshair（宿主摆的十字线，图例和数据窗口照常跟着读那一根），读出的数从图例读数（LegendValues）来：
// setCrosshair 同步发十字线事件，ChartBody 的 onLegend 把读数写进 seen，这里直接拿，不另算一套。
// 读出文字只在用户按键后写一次，行情推送不碰它。

export type ReadoutMode = {
  /** 模式开着（并且图连着、还是进模式时的那个品种）。 */
  on: boolean
  /** 视觉隐藏的 status 区域要写的字；只在按键后变。 */
  text: string
  toggle: () => void
  move: (move: ReadoutMove) => void
  /** announce：要不要在读出区写「已退出」；焦点走开时的退出不写（读屏的焦点已经不在这张图上）。 */
  exit: (announce?: boolean) => void
}

/** seen：ChartBody 的 onLegend 写进去的最新图例读数。 */
export function useReadoutMode(
  id: string,
  symbol: string | null,
  live: boolean,
  seen: RefObject<LegendValues | null>,
): ReadoutMode {
  /** time：十字线所在那一根的开盘时间（柱补历史时序号会变，按时间记）。 */
  const [mode, setMode] = useState<{ symbol: string | null; time: number } | null>(null)
  const [text, setText] = useState('')
  const on = mode !== null && mode.symbol === symbol && live

  const exit = (announce = true) => {
    if (!on) return
    // 十字线撤掉，回到鼠标控制（主会话在 #474 定的：退出不保留位置）。
    liveCharts.get(id)?.setCrosshair(null)
    setMode(null)
    setText(announce ? readoutExited() : '')
  }

  const move = (direction: ReadoutMove) => {
    const chart = liveCharts.get(id)
    const bars = chart?.mainSeries().bars() ?? []
    if (!chart || bars.length === 0) return
    const visible = chart.visibleLogicalRange()
    // 进模式的第一次按键只是进入；已经在模式里才逐根走。
    const entering = !on || mode === null
    const step = entering
      ? { index: readoutStart(bars.length, visible), scroll: null, blocked: false }
      : readoutStep(
          bars.length,
          indexAtOrBefore(
            bars.map((bar) => bar.time),
            mode.time,
          ),
          visible,
          direction,
        )
    if (step.scroll) chart.setVisibleLogicalRange(step.scroll)
    const bar = bars[step.index]
    chart.setCrosshair({ time: bar.time, price: bar.close })
    setMode({ symbol, time: bar.time })
    if (entering) return setText(readoutEntered())
    const values = seen.current
    // setCrosshair 同步发事件，读数就是这一根的；对不上（极端：事件没发）就不写，不拿旧的冒充。
    if (!values || values.bar.time !== bar.time) return
    const edge = !step.blocked ? null : step.index === 0 ? 'first' : step.index === bars.length - 1 ? 'last' : null
    setText(readoutBar(values, edge))
  }

  const toggle = () => (on ? exit() : move('last'))

  return { on, text, toggle, move, exit }
}
