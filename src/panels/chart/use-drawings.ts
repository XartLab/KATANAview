// SPDX-License-Identifier: AGPL-3.0-only
import { drawingLayer, type ChartApi, type DrawingKind, type DrawingLayer } from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef } from 'react'
import { localZoneName, type DisplayZone } from '../../time/zone'
import type { PanelContext } from '../kit/types'
import { attachDrawingLayer, detachDrawingLayer, keepDrawings, keptDrawings } from './chart-drawings'

/** 拿着的绘图工具：kind 是引擎绘图核心里的工具；sticky 是这一次连着画（双击工具、或开着「保持绘图模式」）。 */
export type ArmedDrawing = { kind: DrawingKind; sticky: boolean }

/**
 * 图上的绘图层（#156）：挂一个 drawingLayer，单击转给它落点或选中；工具跟着绘图栏走，画完一个工具自己放下时告诉 onToolDone。
 * 隐藏、锁定全部绘图跟着设置。
 */
export function useDrawings(
  api: ChartApi | null,
  ctx: PanelContext,
  symbol: string,
  zone: DisplayZone,
  armed: ArmedDrawing | null,
  onToolDone: () => void,
) {
  const id = ctx.instance.id
  const layer = useRef<DrawingLayer | null>(null)
  const done = useEffectEvent(onToolDone)
  const timeZone = useEffectEvent(() => (zone === 'local' ? localZoneName() : zone === 'utc' ? 'UTC' : zone))
  useEffect(() => {
    if (!api) return
    const primitive = drawingLayer({
      onChange: (drawings) => keepDrawings(id, symbol, drawings),
      onToolDone: () => done(),
      timeZone: () => timeZone(),
    })
    primitive.setDrawings(keptDrawings(id, symbol))
    layer.current = primitive
    attachDrawingLayer(id, symbol, primitive)
    const detach = api.attachPrimitive(primitive)
    const stop = api.subscribeClick((event) => {
      const main = api.panes()[0]
      if (main && event.pane === main.id) primitive.click({ x: event.x, y: event.y - main.top })
    })
    return () => {
      stop()
      detach()
      detachDrawingLayer(id, primitive)
      layer.current = null
    }
  }, [api, id, symbol])
  const keep = ctx.settings.keepDrawing === true
  useEffect(() => {
    layer.current?.setTool(armed?.kind ?? null, (armed?.sticky ?? false) || keep)
  }, [api, armed, keep])
  const hidden = ctx.settings.hideDrawings === true
  const locked = ctx.settings.lockDrawings === true
  useEffect(() => {
    layer.current?.setHidden(hidden)
    layer.current?.setLocked(locked)
  }, [api, hidden, locked])
}
