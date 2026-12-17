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
  type TableCellRef,
  tableNextCell,
} from '@katanaview/chart'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { localZoneName, type DisplayZone } from '../../time/zone'
import { sharedDrawings } from '../kit/drawing-scope'
import { usePanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import {
  attachDrawingLayer,
  detachDrawingLayer,
  drawingsChanged,
  removeDrawing,
  selectionChanged,
} from './chart-drawings'
import { drawingInterval } from './drawing-interval'
import { imageBudget } from './drawing-images'
import { textEditResult, type TextEditEnd } from './drawing-text'
import { magnetRadius } from './shared'

/** 拿着的绘图工具：kind 是引擎绘图核心里的工具；sticky 是这一次连着画（双击工具、或开着「保持绘图模式」）。 */
export type ArmedDrawing = { kind: DrawingKind; sticky: boolean; glyph?: string }

/** 开着的行内文字编辑框：at 是图表区内的 CSS 像素；created 是刚落下的新图形（取消、留空时删掉它）。 */
export type TextEdit = {
  id: string
  kind: DrawingKind
  at: { x: number; y: number }
  before: string
  created: boolean
}

/** 表格右键动作的名字（绘图层的 tableOp）。 */
export type TableOpName = 'insert-column' | 'insert-row' | 'remove-row' | 'remove-column'

/** 开着的表格单元格编辑框：box 是这一格（图表区内的 CSS 像素），字号、颜色、背景、对齐跟着表格。 */
export type TableEdit = {
  id: string
  cell: TableCellRef
  box: { left: number; top: number; width: number; height: number }
  before: string
  fontSize: number
  color: string
  background: string
  align: 'left' | 'center' | 'right'
  rows: number
  cols: number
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
  const host = usePanelHost()
  // 存下的工具默认样式：新画的绘图从它起步（引擎的 defaultStyleFor 读这个钩子）。
  useEffect(() => {
    setDefaultStyleOverride((kind) => host.store.get().prefs.drawingTools.kindDefaults[kind])
    return () => setDefaultStyleOverride(() => undefined)
  }, [host])
  const layer = useRef<DrawingLayer | null>(null)
  const [text, setText] = useState<TextEdit | null>(null)
  const [table, setTable] = useState<TableEdit | null>(null)
  const done = useEffectEvent(onToolDone)
  const isArmed = useEffectEvent(() => armed?.kind != null)
  const openSettings = useEffectEvent((drawing: string) => ctx.openPanelDialog('drawingSettings', { id: drawing }))
  // 文字类图形落点与双击时开行内编辑框（#1038）：位置换成图表区内的坐标（绘图层给的是主窗格内的）。
  const openText = useEffectEvent((drawing: Drawing, at: { x: number; y: number }, created: boolean) => {
    const top = api?.panes()[0]?.top ?? 0
    setText({ id: drawing.id, kind: drawing.kind, at: { x: at.x, y: at.y + top }, before: drawing.text ?? '', created })
  })
  const openTable = useEffectEvent(
    (drawing: Drawing, cell: TableCellRef, box: { left: number; top: number; width: number; height: number }) => {
      const style = drawing.style
      const top = api?.panes()[0]?.top ?? 0
      const cells = style.tableCells ?? [[], [], []]
      setTable({
        id: drawing.id,
        cell,
        box: { ...box, top: box.top + top },
        before: style.tableCells?.[cell[0]]?.[cell[1]] ?? '',
        fontSize: style.fontSize ?? 14,
        color: style.textColor ?? '#dbdbdb',
        background: style.backgroundColor ?? '#0f0f0f',
        align: style.horzLabelsAlign ?? 'left',
        rows: cells.length,
        cols: style.tableCells?.[0]?.length ?? 3,
      })
    },
  )
  const timeZone = useEffectEvent(() => (zone === 'local' ? localZoneName() : zone === 'utc' ? 'UTC' : zone))
  // 存档里这个品种的绘图只在挂上绘图层（开图、换品种）时读一次；之后绘图层是正本，改了就存回去。
  // 同步范围里没存过这个品种的图读范围里那一份（kit/drawing-scope.ts 的 sharedDrawings）。
  const stored = useSelector(host.store, (state) => sharedDrawings(state.workspace.workspaces, id, symbol))
  // 这张图最后存下（或读进来）的那一份：存档里换成别的了，就是同步过来的（见下面同步绘图那段）。
  const lastKept = useRef<readonly Drawing[] | undefined>(undefined)
  const saved = useEffectEvent(() => {
    lastKept.current = sharedDrawings(host.store.get().workspace.workspaces, id, symbol)
    return parseDrawings(structuredClone(lastKept.current ?? []))
  })
  const keep = useEffectEvent((drawings: readonly Drawing[]) => {
    lastKept.current = drawings
    ctx.dispatch({ type: 'drawings', symbol, drawings })
  })
  const allLocked = useEffectEvent(() => ctx.settings.lockDrawings === true)
  useEffect(() => {
    if (!api) return
    const primitive = drawingLayer({
      onChange: (drawings) => drawingsChanged(id, drawings),
      onToolDone: () => done(),
      // 框选松手没有单击事件：编辑条靠这条知道选中变了。
      onSelect: () => selectionChanged(id),
      timeZone: () => timeZone(),
      onTextEdit: (drawing, at, created) => openText(drawing, at, created),
      onTableEdit: (drawing, cell, box) => openTable(drawing, cell, box),
    })
    primitive.setDrawings(saved())
    layer.current = primitive
    attachDrawingLayer(id, primitive, (drawings) => keep(drawings))
    const detach = api.attachPrimitive(primitive)
    // 折线类在双击的第二下单击上就结束并放下工具，随后的 dblclick 到时工具已经没了：记下这一下单击落下时工具还拿着，
    // 这次双击是画图用的，不再当成「双击绘图开设置窗」。
    const drawing = { armed: false }
    const stop = api.subscribeClick((event) => {
      const main = api.panes()[0]
      if (main && event.pane === main.id) {
        drawing.armed = isArmed()
        primitive.click({ x: event.x, y: event.y - main.top })
        selectionChanged(id)
      }
    })
    const stopDouble = api.subscribeDblClick((event) => {
      const main = api.panes()[0]
      if (!main || event.pane !== main.id) return
      // 折线类结束、文字类开编辑框；都不是，而且点在一个绘图上：开它的设置窗（照 TradingView 双击绘图）。
      if (primitive.doubleClick({ x: event.x, y: event.y - main.top })) return
      if (drawing.armed) return
      const hit = event.hovered?.startsWith(DRAWING_HIT) ? event.hovered.slice(DRAWING_HIT.length) : null
      if (hit && hit !== 'place') openSettings(hit)
    })
    // 中键点一个绘图就删掉它（照 TradingView）；锁定的、整张图锁着绘图的不删，点在别处什么也不做。
    // Ctrl / Cmd + 中键点在斐波那契回撤、扩展的一档上只去掉那一档（照 TradingView，对齐表 3.133）。
    const stopMiddle = api.subscribeMiddleClick((event) => {
      const main = api.panes()[0]
      if (event.ctrl) {
        if (main && event.pane === main.id) primitive.hideLevelAt({ x: event.x, y: event.y - main.top })
        return
      }
      const target = event.hovered?.startsWith(DRAWING_HIT) ? event.hovered.slice(DRAWING_HIT.length) : null
      if (target && target !== 'place' && !allLocked()) removeDrawing(id, target)
    })
    return () => {
      setText(null)
      setTable(null)
      stopMiddle()
      stopDouble()
      stop()
      detach()
      detachDrawingLayer(id, primitive)
      layer.current = null
    }
  }, [api, id, symbol])
  // 同步绘图（#694）：开着布局内或全局同步时，别的图改了同品种的画图，存档里这张图的这一份跟着换；
  // 跟这张图自己最后存下的不是同一份，就换进绘图层（两边都空算同一份）。
  useEffect(() => {
    const current = layer.current
    const mine = lastKept.current
    if (!current || stored === mine || (!stored?.length && !mine?.length)) return
    lastKept.current = stored
    current.setDrawings(parseDrawings(structuredClone(stored ?? [])))
    selectionChanged(id)
  }, [api, id, stored])
  const keepTool = ctx.settings.keepDrawing === true
  useEffect(() => {
    layer.current?.setTool(armed?.kind ?? null, (armed?.sticky ?? false) || keepTool, { glyph: armed?.glyph })
  }, [api, armed, keepTool])
  const magnet = ctx.settings.magnet
  const radius = magnetRadius(ctx.settings)
  useEffect(() => {
    layer.current?.setMagnet(magnet === 'weak' || magnet === 'strong' ? magnet : 'off', radius)
  }, [api, symbol, magnet, radius])
  const snapToIndicators = ctx.settings.snapToIndicators === true
  useEffect(() => {
    layer.current?.setSnapToIndicators(snapToIndicators)
  }, [api, symbol, snapToIndicators])
  // 按周期显示：绘图自己的「可见性」矩阵对着图表现在的周期判。
  const interval = drawingInterval(ctx.settings)
  useEffect(() => {
    layer.current?.setInterval(interval)
  }, [api, symbol, interval])
  // 橡皮擦光标（#836）：点哪个绘图删哪个，由绘图层做（锁定的不删）；删了经 onChange 存进工作区，能撤销。
  const eraser = ctx.settings.cursor === 'eraser'
  useEffect(() => {
    layer.current?.setEraser(eraser)
    selectionChanged(id)
  }, [api, id, symbol, eraser])
  const hidden = ctx.settings.hideDrawings === true
  const locked = ctx.settings.lockDrawings === true
  useEffect(() => {
    layer.current?.setHidden(hidden)
    layer.current?.setLocked(locked)
    selectionChanged(id)
  }, [api, id, hidden, locked])
  // 编辑框收场：新图形没打字就删掉，其余写回图形文字（取舍见 textEditResult）。
  const endText = (typed: string, how: TextEditEnd) => {
    const edit = text
    setText(null)
    if (!edit) return
    const result = textEditResult(edit.created, how, edit.before, typed)
    if (result === 'remove') layer.current?.remove(edit.id)
    else if (result === 'set') layer.current?.setText(edit.id, typed)
  }
  // 表格单元格：确认才写字（没改不动），框关了活动格保留；Tab 换格、行列操作先把这格的字存下。
  const saveCell = (edit: TableEdit, typed: string) => {
    if (typed !== edit.before) layer.current?.setTableCellText(edit.id, edit.cell, typed)
  }
  const endTable = (typed: string, how: TextEditEnd) => {
    const edit = table
    setTable(null)
    if (!edit) return
    if (how === 'commit') saveCell(edit, typed)
    layer.current?.endTableEdit()
  }
  const moveTable = (typed: string, back: boolean) => {
    const edit = table
    if (!edit) return
    saveCell(edit, typed)
    const drawing = layer.current?.drawings().find((item) => item.id === edit.id)
    if (drawing) layer.current?.openTableCell(edit.id, tableNextCell(drawing.style, edit.cell, back))
  }
  const opTable = (typed: string, op: TableOpName) => {
    const edit = table
    setTable(null)
    if (!edit) return
    saveCell(edit, typed)
    layer.current?.tableOp(edit.id, op)
    layer.current?.endTableEdit()
  }
  // 图片：对话框选好文件后放在窗格中心（文件已在图片缓存里，见 drawing-images）。
  const addImage = (image: { name: string; width: number; height: number; transparency: number }) =>
    layer.current?.addImage(image)
  const imageRoom = () => imageBudget(ctx.instance.drawings)
  return { text, endText, table, endTable, moveTable, opTable, addImage, imageRoom }
}
