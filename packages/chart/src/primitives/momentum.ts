// SPDX-License-Identifier: AGPL-3.0-only
import { Momentum, MOTION } from '../motion/motion'
import { withAlpha, themeInk } from '../render/canvas'
import type { ChartPrimitive, PrimitiveScope } from './primitive'

// 内置可画层：动量箭头。

/**
 * 动量箭头（照 OpenMarket）：最新价跳过可见范围 1% 时，最新 K 线右侧两个箭头亮起，涨朝上、跌朝下，每 1.4 秒依次闪一遍（状态机见 motion.ts 的 Momentum）。
 * 换了数据（第一根时间变了）就清零。
 */
export function momentumPrimitive(): ChartPrimitive {
  const momentum = new Momentum()
  let last = 0
  let first: number | undefined
  let active = false
  return {
    layer: 'top',
    draw(scope) {
      const { bars, options } = scope
      if (bars[0]?.time !== first) {
        momentum.reset()
        first = bars[0]?.time
      }
      const dt = last ? Math.min(scope.now - last, 50) : 16.67
      last = scope.now
      active = false
      if (!options.lastPrice.momentum || bars.length === 0) return
      let high = -Infinity
      let low = Infinity
      for (let index = scope.visible.from; index <= scope.visible.to; index++) {
        high = Math.max(high, bars[index].high)
        low = Math.min(low, bars[index].low)
      }
      active = momentum.step(bars[bars.length - 1].close, high - low, scope.now, dt)
      if (active) drawChevrons(scope, momentum.up, momentum.down)
    },
    animating: () => active,
  }
}

function drawChevrons(scope: PrimitiveScope, up: number, down: number) {
  const { ctx, dpr, bars } = scope
  const spec = MOTION.momentum
  const index = bars.length - 1
  const unit = dpr * Math.min(2, Math.max(0.85, scope.barSpacing / 16))
  const x = (scope.x(index) + scope.barSpacing / 2) * dpr + spec.gap * unit
  const y = scope.y(bars[index].close) * dpr
  const phase = (scope.now % spec.cycleMs) / spec.cycleMs
  const half = spec.half * unit
  const height = spec.height * unit
  const spacing = spec.spacing * unit
  const offset = spec.offset * unit
  ctx.save()
  ctx.strokeStyle = withAlpha(themeInk(scope.options.colors), spec.alpha)
  ctx.lineWidth = spec.line * unit
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  // sign = -1 画朝上的一组（下面那个先亮），+1 画朝下的一组。
  const chevrons = (sign: -1 | 1, strength: number) => {
    if (strength < 0.01) return
    for (let n = 0; n < 2; n++) {
      const r = phase - spec.stagger * n
      ctx.globalAlpha =
        strength *
        (spec.floor + (1 - spec.floor) * (r >= 0 && r < spec.window ? Math.sin((r / spec.window) * Math.PI) : 0))
      const tip = y + sign * (n * spacing - spacing / 2) + sign * offset
      ctx.beginPath()
      ctx.moveTo(x - half, tip - sign * height)
      ctx.lineTo(x, tip)
      ctx.lineTo(x + half, tip - sign * height)
      ctx.stroke()
    }
  }
  chevrons(-1, up)
  chevrons(1, down)
  ctx.restore()
}
