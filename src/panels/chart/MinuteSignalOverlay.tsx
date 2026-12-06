// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'
import { useEffect } from 'react'
import { useSignalMarks } from '../../analysis/minute-signal-marks'
import { ASHARE_SYMBOL } from '../../analysis/minute-signal-replay'
import { useThemeRevision } from '../../styles/appearance'
import type { PanelContext } from '../kit/types'
import { token } from './css-token'
import { signalMarkers } from './minute-signal-overlay'
import { setStrategyMarkers } from './strategy-overlay'

// 图上的盘中信号标记（TSP G03，#2760）：画法见 minute-signal-overlay.ts。图表包没有「K 线变了」的事件，所以按指纹轮询：
// 根数、最后一根的开盘时刻、现在是哪一分钟，三样变了才重算（一分钟走完、新开一根、换了品种或周期都会变）。

/** 多久看一次指纹：新收一根 1 分钟线到出标记最多晚这么久。推导：一分钟一根，晚 2 秒看不出；只比指纹，不变不重算。 */
const POLL_MS = 2_000

export function MinuteSignalOverlay({ api, ctx, symbol }: { api: ChartApi | null; ctx: PanelContext; symbol: string }) {
  const marks = useSignalMarks(ctx.instance.group)
  const minute = ctx.settings.barType === 'time' && String(ctx.settings.timeframe) === 'M1'
  const theme = useThemeRevision()
  useEffect(() => {
    if (!api) return
    if (!marks || !ASHARE_SYMBOL.test(symbol)) {
      setStrategyMarkers(api, 'signal', [])
      return
    }
    const colors = { up: token('--pnl-up', '#5bd36b'), down: token('--pnl-down', '#ff5a5a') }
    let last = ''
    const draw = () => {
      const bars = api.mainSeries().bars()
      const now = Date.now()
      const print = `${bars.length}:${bars.at(-1)?.time}:${Math.floor(now / 60_000)}`
      if (print === last) return
      last = print
      setStrategyMarkers(api, 'signal', signalMarkers(bars, marks, symbol, minute, now, colors))
    }
    draw()
    const timer = setInterval(draw, POLL_MS)
    return () => {
      clearInterval(timer)
      setStrategyMarkers(api, 'signal', [])
    }
  }, [api, marks, symbol, minute, theme])
  return null
}
