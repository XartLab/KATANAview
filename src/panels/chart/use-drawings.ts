// SPDX-License-Identifier: AGPL-3.0-only
import {
  DRAWING_HIT,
  drawingLayer,
  setDefaultStyleOverride,
  parseDrawings,
  type ChartApi,
  type Drawing,
  type DrawingKind,
  type DrawingLayer,
} from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef } from 'react'
import { localZoneName, type DisplayZone } from '../../time/zone'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { attachDrawingLayer, detachDrawingLayer, drawingsChanged, selectionChanged } from './chart-drawings'
import { drawingInterval } from './drawing-interval'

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
  const host = usePanelHost()
  // 存下的工具默认样式：新画的绘图从它起步（引擎的 defaultStyleFor 读这个钩子）。
  useEffect(() => {
    setDefaultStyleOverride((kind) => host.store.get().prefs.drawingTools.kindDefaults[kind])
    return () => setDefaultStyleOverride(() => undefined)
  }, [host])
  const layer = useRef<DrawingLayer | null>(null)
  const done = useEffectEvent(onToolDone)
  const openSettings = useEffectEvent((drawing: string) => ctx.openPanelDialog('drawingSettings', { id: drawing }))
  const timeZone = useEffectEvent(() => (zone === 'local' ? localZoneName() : zone === 'utc' ? 'UTC' : zone))
  // 存档里这个品种的绘图只在挂上绘图层（开图、换品种）时读一次；之后绘图层是正本，改了就存回去。
  const saved = useEffectEvent(() => parseDrawings(structuredClone(ctx.instance.drawings?.[symbol] ?? [])))
  const keep = useEffectEvent((drawings: readonly Drawing[]) => ctx.dispatch({ type: 'drawings', symbol, drawings }))
  useEffect(() => {
    if (!api) return
    const primitive = drawingLayer({
      onChange: (drawings) => drawingsChanged(id, drawings),
      onToolDone: () => done(),
      timeZone: () => timeZone(),
    })
    primitive.setDrawings(saved())
    layer.current = primitive
    attachDrawingLayer(id, primitive, (drawings) => keep(drawings))
    const detach = api.attachPrimitive(primitive)
    const stop = api.subscribeClick((event) => {
      const main = api.panes()[0]
      if (main && event.pane === main.id) {
        primitive.click({ x: event.x, y: event.y - main.top })
        selectionChanged(id)
      }
    })
    const stopDouble = api.subscribeDblClick((event) => {
      const main = api.panes()[0]
      if (!main || event.pane !== main.id) return
      // 折线类结束、文字类开编辑框；都不是，而且点在一个绘图上：开它的设置窗（照 TradingView 双击绘图）。
      if (primitive.doubleClick({ x: event.x, y: event.y - main.top })) return
      const hit = event.hovered?.startsWith(DRAWING_HIT) ? event.hovered.slice(DRAWING_HIT.length) : null
      if (hit && hit !== 'place') openSettings(hit)
    })
    return () => {
      stopDouble()
      stop()
      detach()
      detachDrawingLayer(id, primitive)
      layer.current = null
    }
  }, [api, id, symbol])
  const keepTool = ctx.settings.keepDrawing === true
  useEffect(() => {
    layer.current?.setTool(armed?.kind ?? null, (armed?.sticky ?? false) || keepTool)
  }, [api, armed, keepTool])
  const magnet = ctx.settings.magnet
  useEffect(() => {
    layer.current?.setMagnet(magnet === 'weak' || magnet === 'strong' ? magnet : 'off')
  }, [api, symbol, magnet])
  // 按周期显示：绘图自己的「可见性」矩阵对着图表现在的周期判。
  const interval = drawingInterval(ctx.settings)
  useEffect(() => {
    layer.current?.setInterval(interval)
  }, [api, symbol, interval])
  const hidden = ctx.settings.hideDrawings === true
  const locked = ctx.settings.lockDrawings === true
  useEffect(() => {
    layer.current?.setHidden(hidden)
    layer.current?.setLocked(locked)
    selectionChanged(id)
  }, [api, id, hidden, locked])
}
