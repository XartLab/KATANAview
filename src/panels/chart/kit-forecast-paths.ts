// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartPrimitive } from '@katanaview/chart'

export function forecastPaths(
  anchor: number,
  paths: readonly (readonly number[])[],
  times: readonly number[],
  color: string,
  input: { inputEnd: number; intervalMs: number; bars: () => readonly { time: number }[]; foreground: string },
): ChartPrimitive {
  const fractions = [0.05, 0.95, 0.5]
  const quantilePaths = paths.length < 2 ? [] : fractions.map(() => [] as number[])
  if (quantilePaths.length) {
    for (let index = 0; index < times.length; index++) {
      const values = paths.map((path) => path[index]).sort((a, b) => a - b)
      fractions.forEach((fraction, series) => {
        const rank = (values.length - 1) * fraction
        const lower = Math.floor(rank)
        quantilePaths[series].push(values[lower] + (values[Math.ceil(rank)] - values[lower]) * (rank - lower))
      })
    }
  }
  const position = (bars: readonly { time: number }[]) => {
    let index = bars.length - 1
    while (index >= 0 && bars[index].time >= input.inputEnd) index--
    if (index < 0 || input.inputEnd > bars[index].time + input.intervalMs) return null
    return index + (input.inputEnd - bars[index].time - input.intervalMs) / input.intervalMs
  }
  return {
    draw({ ctx, dpr, x, y, bars, height, width }) {
      const start = position(bars)
      if (start === null) return
      ctx.save()
      ctx.strokeStyle = color
      ctx.globalAlpha = 0.25
      ctx.lineWidth = Math.max(1, dpr)
      for (const path of paths) {
        ctx.beginPath()
        ctx.moveTo(x(start) * dpr, y(anchor) * dpr)
        path.forEach((value, index) =>
          ctx.lineTo(x(start + (times[index] - input.inputEnd) / input.intervalMs) * dpr, y(value) * dpr),
        )
        ctx.stroke()
      }
      if (quantilePaths.length) {
        ctx.strokeStyle = input.foreground
        ctx.globalAlpha = 0.8
        ctx.setLineDash([4 * dpr, 4 * dpr])
        for (let index = 0; index < 2; index++) {
          const path = quantilePaths[index]
          ctx.beginPath()
          ctx.moveTo(x(start) * dpr, y(anchor) * dpr)
          path.forEach((value, index) =>
            ctx.lineTo(x(start + (times[index] - input.inputEnd) / input.intervalMs) * dpr, y(value) * dpr),
          )
          ctx.stroke()
        }
        ctx.setLineDash([])
        ctx.lineWidth = Math.max(2, 2 * dpr)
        ctx.beginPath()
        ctx.moveTo(x(start) * dpr, y(anchor) * dpr)
        quantilePaths[2].forEach((value, index) =>
          ctx.lineTo(x(start + (times[index] - input.inputEnd) / input.intervalMs) * dpr, y(value) * dpr),
        )
        ctx.stroke()
      }
      ctx.globalAlpha = 0.85
      ctx.fillStyle = color
      ctx.font = `${Math.round(10 * dpr)}px sans-serif`
      ctx.textBaseline = 'bottom'
      ctx.textAlign = 'right'
      let previous = Infinity
      for (const index of new Set([times.length - 1, Math.floor((times.length - 1) / 2), 0])) {
        const px = x(start + (times[index] - input.inputEnd) / input.intervalMs)
        if (px < 0 || px > width || previous - px < 100) continue
        ctx.fillText(new Date(times[index]).toISOString().slice(5, 16).replace('T', ' '), px * dpr, (height - 4) * dpr)
        previous = px
      }
      ctx.restore()
    },
    autoscale(from, to) {
      const start = position(input.bars())
      if (start === null || start > to || start + (times.at(-1)! - input.inputEnd) / input.intervalMs < from)
        return null
      let low = anchor
      let high = anchor
      for (const path of paths)
        for (const value of path) {
          low = Math.min(low, value)
          high = Math.max(high, value)
        }
      return { low, high }
    },
  }
}
