// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartOptions } from '../model/types'
import { easeOutCubic, MOTION } from '../motion/motion'
import { lineSeriesColor, withAlpha } from '../render/canvas'
import type { ChartPrimitive } from './primitive'

// 内置可画层：线类图最新一点的脉冲。

const PULSE_SERIES = new Set(['line', 'lineMarkers', 'step', 'area', 'baseline'])
const wantsPulse = (options: ChartOptions, count: number) =>
  options.lastPrice.pulse && count > 0 && PULSE_SERIES.has(options.seriesType)

/** 线类图最新一点的呼吸脉冲（照 OpenMarket）：实心点 + 光晕，每 1.5 秒向外扩一圈。 */
export function pulsePrimitive(): ChartPrimitive {
  let on = false
  return {
    layer: 'top',
    draw(scope) {
      const { ctx, dpr, bars, options } = scope
      on = wantsPulse(options, bars.length)
      if (!on) return
      const index = bars.length - 1
      const x = scope.x(index)
      const y = scope.y(bars[index].close)
      if (x < 0 || x > scope.width || y < 0 || y > scope.height) return
      const spec = MOTION.pulse
      const color = lineSeriesColor(options.colors)
      const phase = scope.now % spec.intervalMs
      if (phase < spec.durationMs) {
        const p = easeOutCubic(phase / spec.durationMs)
        ctx.strokeStyle = withAlpha(color, spec.alpha * (1 - p))
        ctx.lineWidth = spec.width * dpr
        ctx.beginPath()
        ctx.arc(x * dpr, y * dpr, (spec.startRadius + spec.expand * p) * dpr, 0, Math.PI * 2)
        ctx.stroke()
      }
      ctx.fillStyle = withAlpha(color, 0.25)
      ctx.beginPath()
      ctx.arc(x * dpr, y * dpr, spec.outerRadius * dpr, 0, Math.PI * 2)
      ctx.fill()
      ctx.shadowColor = color
      ctx.shadowBlur = spec.glow * dpr
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.arc(x * dpr, y * dpr, spec.innerRadius * dpr, 0, Math.PI * 2)
      ctx.fill()
    },
    animating: () => on,
  }
}
