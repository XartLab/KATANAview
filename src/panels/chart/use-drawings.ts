// SPDX-License-Identifier: AGPL-3.0-only
import {
  drawingLayer,
  parseDrawings,
  type ChartApi,
  type Drawing,
  type DrawingKind,
  type DrawingLayer,
} from '@katanaview/chart'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { localZoneName, type DisplayZone } from '../../time/zone'
import type { PanelContext } from '../kit/types'
import { attachDrawingLayer, detachDrawingLayer, drawingsChanged } from './chart-drawings'
import { textEditResult, type TextEditEnd } from './drawing-text'

/** 拿着的绘图工具：kind 是引擎绘图核心里的工具；sticky 是这一次连着画（双击工具、或开着「保持绘图模式」）。 */
export type ArmedDrawing = { kind: DrawingKind; sticky: boolean }

/** 开着的行内文字编辑框：at 是图表区内的 CSS 像素；created 是刚落下的新图形（取消、留空时删掉它）。 */
export type TextEdit = {
  id: string
  kind: DrawingKind
  at: { x: number; y: number }
  before: string
  created: boolean
}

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
  const [text, setText] = useState<TextEdit | null>(null)
  const done = useEffectEvent(onToolDone)
  // 文字类图形落点与双击时开行内编辑框（#1038）：位置换成图表区内的坐标（绘图层给的是主窗格内的）。
  const openText = useEffectEvent((drawing: Drawing, at: { x: number; y: number }, created: boolean) => {
    const top = api?.panes()[0]?.top ?? 0
    setText({ id: drawing.id, kind: drawing.kind, at: { x: at.x, y: at.y + top }, before: drawing.text ?? '', created })
  })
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
      onTextEdit: (drawing, at, created) => openText(drawing, at, created),
    })
    primitive.setDrawings(saved())
    layer.current = primitive
    attachDrawingLayer(id, primitive, (drawings) => keep(drawings))
    const detach = api.attachPrimitive(primitive)
    const stop = api.subscribeClick((event) => {
      const main = api.panes()[0]
      if (main && event.pane === main.id) primitive.click({ x: event.x, y: event.y - main.top })
    })
    const stopDouble = api.subscribeDblClick((event) => {
      const main = api.panes()[0]
      if (main && event.pane === main.id) primitive.doubleClick({ x: event.x, y: event.y - main.top })
    })
    return () => {
      setText(null)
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
  const hidden = ctx.settings.hideDrawings === true
  const locked = ctx.settings.lockDrawings === true
  useEffect(() => {
    layer.current?.setHidden(hidden)
    layer.current?.setLocked(locked)
  }, [api, hidden, locked])
  // 编辑框收场：新图形没打字就删掉，其余写回图形文字（取舍见 textEditResult）。
  const endText = (typed: string, how: TextEditEnd) => {
    const edit = text
    setText(null)
    if (!edit) return
    const result = textEditResult(edit.created, how, edit.before, typed)
    if (result === 'remove') layer.current?.remove(edit.id)
    else if (result === 'set') layer.current?.setText(edit.id, typed)
  }
  return { text, endText }
}
