// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi, PrimitiveHost } from '@katanaview/chart'
import { useEffect, useRef, useState } from 'react'
import { scheduleAnimationFrame, uiNow } from '../../../time/ui-clock'
import { usePanelHost } from '../../kit/host'
import { closePaths, landPath, pointPath, rewriteNumber, usePaths, type Paths } from '../../kit/order/paths'
import type { PanelContext } from '../../kit/types'
import { drawPaths, pathAt, type FanView } from './path-fan'

/** 代码里点中一个数，K 线退暗，这个数的每一条走法沿同一条时间轴散开；点哪条，代码就改成哪条。 */
export function PathFan({ api, ctx }: { api: ChartApi | null; ctx: PanelContext }) {
  const host = usePanelHost()
  const open = usePaths(ctx.instance.id)
  const latest = useRef<Paths | null>(null)
  const here = useRef({ ctx, host })
  const redraw = useRef<PrimitiveHost | null>(null)
  const spot = open?.spot ?? null
  const [failure, setFailure] = useState('')
  if (failure && open) setFailure('')

  useEffect(() => {
    latest.current = open
    here.current = { ctx, host }
    redraw.current?.requestUpdate()
  }, [open, ctx, host])

  // 图没了、换了品种或策略重跑过，扇面就对不上了。
  const layers = ctx.instance.config.layers
  useEffect(() => closePaths, [ctx.instance.id, ctx.instance.symbol, layers])

  useEffect(() => {
    if (!api || !spot) return
    let view: FanView | null = null
    const born = new Map<number, number>()
    const detach = api.attachPrimitive({
      attached: (next) => void (redraw.current = next),
      detached: () => void (redraw.current = null),
      draw(scope) {
        if (!latest.current) return
        const drawn = drawPaths(scope, latest.current, born, uiNow())
        view = drawn.view
        if (drawn.moving) scheduleAnimationFrame(() => redraw.current?.requestUpdate())
      },
    })
    const { element } = api
    const at = (event: PointerEvent) => {
      const box = element.getBoundingClientRect()
      return view && latest.current ? pathAt(view, event.clientX - box.left, event.clientY - box.top) : null
    }
    let down: { x: number; y: number } | null = null
    const onMove = (event: PointerEvent) => event.buttons === 0 && pointPath(at(event))
    const onLeave = () => pointPath(null)
    const onDown = (event: PointerEvent) =>
      void (down = event.button === 0 ? { x: event.clientX, y: event.clientY } : null)
    const onUp = (event: PointerEvent) => {
      const still = down && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 4
      down = null
      const paths = latest.current
      // 还在算的时候线会挪：亮着哪条就是哪条，不按松手的位置重认。
      const index = still && at(event) !== null ? (paths?.at ?? null) : null
      if (index === null || !paths) return
      landPath(event)
      void keep(paths, paths.values[index]!)
    }
    const keep = async ({ run, code, knob, spot, base, values }: Paths, value: number) => {
      const { ctx, host } = here.current
      const layer = ctx.instance.config.layers.find(({ id }) => id === run.layerId)
      if (!layer || value === values[base]) return
      const source = rewriteNumber(code, spot, value)
      const saved = await host.saveStrategyLayer(ctx.instance, layer.id, source, () => true)
      if (!saved.ok) return setFailure(saved.message)
      // 参数窗口里改过这个数的，那份也跟着换，不然还是它说了算。
      if (knob.kind === 'input' && layer.params && knob.id in layer.params)
        host.panelAction(ctx.instance.id, {
          type: 'layer',
          id: layer.id,
          params: { ...layer.params, [knob.id]: value },
        })
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      closePaths()
    }
    element.addEventListener('pointermove', onMove)
    element.addEventListener('pointerleave', onLeave)
    element.addEventListener('pointerdown', onDown, true)
    element.addEventListener('pointerup', onUp, true)
    window.addEventListener('keydown', onKey, true)
    return () => {
      detach()
      element.removeEventListener('pointermove', onMove)
      element.removeEventListener('pointerleave', onLeave)
      element.removeEventListener('pointerdown', onDown, true)
      element.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [api, spot])
  return failure ? (
    <p className="kc-fan-failure" role="alert">
      {failure}
    </p>
  ) : null
}
