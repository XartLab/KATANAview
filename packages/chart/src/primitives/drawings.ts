// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 绘图工具的可画层：所有图形、落点预览与锚点在一次画里画完；手势照 TradingView（落点、选中、拖动锚点或整体、Esc、删除）。
// 照 lightweight-charts-drawing（Copyright (c) 2026 deepentropy，MIT 许可，全文见包的 NOTICE）src/runtime/manager.ts 改写，
// 取自 0291d9c（2026-10-22）。那边自己挂 DOM 指针事件；这里改走引擎的可画层接口：指针位置、悬停与拖动经 hitTest / drag，
// 单击由宿主从 subscribeClick 转进来。还没接的：画笔类（按住画）、表格与图片、文字编辑、
// Shift / Ctrl 约束、磁吸、多选与按住 Ctrl 复制。

import { drawScene } from '../drawings/canvas'
import type { Coords } from '../drawings/coords'
import { anchorCursor, applyDrag, type DragState } from '../drawings/interact/drag'
import { buildNewDrawing, finishPlacement, SEGMENT_PREVIEW_KINDS } from '../drawings/interact/placement'
import { projectAll, projectPoint, screenPoints, unproject } from '../drawings/interact/project'
import { drawingAxisLabels } from '../drawings/kinds/axis-labels'
import { hitTestKind } from '../drawings/kinds/hit-tests'
import { sceneLockedAnchors, sceneOf } from '../drawings/scene'
import type { Scene } from '../drawings/scene/types'
import type { Pt } from '../drawings/shared'
import { defaultStyleFor, findOverlaySpec, type OverlaySpec } from '../drawings/specs'
import type { DataPoint, Drawing, DrawingKind } from '../drawings/types'
import { scopeCoords } from './drawing-coords'
import type { ChartPrimitive, PrimitiveAxisLabel, PrimitiveHit, PrimitiveHost, PrimitiveScope } from './primitive'

/** 命中测试给的 id 前缀：单击 / 双击事件的 hovered 以它开头就是绘图。 */
export const DRAWING_HIT = 'drawing:'

export type DrawingLayerOptions = {
  /** 图形增删改了（落点、拖完、删除）：宿主存下来。 */
  onChange(drawings: readonly Drawing[]): void
  /** 画完一个后工具自己放下了（没开「保持绘图模式」时）。 */
  onToolDone(): void
  /** 日期标签用的时区（IANA 名）。 */
  timeZone(): string
}

export type DrawingLayer = ChartPrimitive & {
  /** 拿起一个工具（null 放下）；sticky 是「保持绘图模式」：画完一个接着画。 */
  setTool(kind: DrawingKind | null, sticky?: boolean): void
  /** 换掉全部图形（读存档、换品种），不触发 onChange。 */
  setDrawings(drawings: readonly Drawing[]): void
  drawings(): readonly Drawing[]
  /** 隐藏全部绘图（照 TradingView 的 Hide all drawings）：不画、点不中，也放下工具、取消选中。 */
  setHidden(hidden: boolean): void
  /** 锁定全部绘图（照 TradingView 的 Lock all drawings）：能选中，不能拖、不能删。 */
  setLocked(locked: boolean): void
  /** 主图上单击（窗格内 CSS 像素）：拿着工具时落一个点；否则选中点到的图形、点空白处取消选中。返回是否用掉了这次单击。 */
  click(point: Pt): boolean
  /** Esc（照 TradingView 的次序）：先撤落了一半的点，再放下工具，再取消选中。返回是否做了事。 */
  cancel(): boolean
  /** 删掉选中的（锁定的不删）。返回是否删了。 */
  removeSelected(): boolean
  /** 按 id 选中一个图形（照 TradingView 对象树里点一行）；隐藏的或不存在的选不中，null 取消选中。返回是否选中了。 */
  select(id: string | null): boolean
}

const newId = () => `dw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

type Frame = { coords: Coords; w: number; h: number }

export function drawingLayer(options: DrawingLayerOptions): DrawingLayer {
  let host: PrimitiveHost | null = null
  let list: Drawing[] = []
  let selected: string | null = null
  let hovered: { id: string; anchor: number } | null = null
  let spec: OverlaySpec | null = null
  let sticky = false
  let pending: DataPoint[] = []
  /** 指针最后在主图里的位置（窗格内 CSS 像素）：引擎每次指针移动都做命中测试，从那里记下；落点预览跟着它。 */
  let cursor: Pt | null = null
  let hidden = false
  let locked = false
  /** 上一帧的坐标桥：命中测试、单击、拖动都在两帧之间发生，用最近画过的那一帧换算。 */
  let frame: Frame | null = null

  const redraw = () => host?.requestUpdate()
  const changed = () => {
    options.onChange(list)
    redraw()
  }
  const get = (id: string) => list.find((d) => d.id === id)
  const shown = (d: Drawing) => !hidden && !d.hidden

  function hitTopmost(point: Pt): { drawing: Drawing; mode: ReturnType<typeof hitTestKind> & {}; pts: Pt[] } | null {
    if (!frame) return null
    const { coords, w, h } = frame
    if (point.x < 0 || point.x > w || point.y < 0 || point.y > h) return null
    for (let i = list.length - 1; i >= 0; i--) {
      const d = list[i]
      if (!shown(d)) continue
      const pts = screenPoints(coords, d, { w, h })
      if (!pts) continue
      const mode = hitTestKind(d, pts, point, w, h, coords, selected === d.id)
      if (mode) return { drawing: d, mode, pts }
    }
    return null
  }

  function add(drawing: Drawing) {
    list = [...list, drawing]
    changed()
  }

  function update(drawing: Drawing) {
    list = list.map((d) => (d.id === drawing.id ? drawing : d))
    redraw()
  }

  function placementClick(point: Pt) {
    if (!frame || !spec) return
    const { coords, w, h } = frame
    const data = unproject(coords, point)
    if (!data) return
    const next = [...pending, data]
    if (spec.variableLength || next.length < spec.pointCount) {
      pending = next
      cursor = point
      redraw()
      return
    }
    const placed = finishPlacement(spec.kind, next, coords, { w, h })
    pending = []
    cursor = null
    if (placed) {
      const drawing = { id: newId(), style: defaultStyleFor(placed.kind), ...placed } as Drawing
      if (!sticky) selected = drawing.id
      add(drawing)
    }
    if (!sticky) {
      spec = null
      options.onToolDone()
    }
    redraw()
  }

  /** 落点预览：没落的点由指针顶上，画出真的图形（照 TradingView）；形态类画折线加跟着指针的一段。 */
  function previewScene(): Scene | null {
    if (!frame || !spec || pending.length === 0 || !cursor) return null
    const { coords, w, h } = frame
    const placed = pending.map((p) => projectPoint(coords, p)).filter((p): p is Pt => p !== null)
    if (placed.length === 0) return null
    const style = defaultStyleFor(spec.kind)
    const dots: Scene = placed.map((p) => ({ t: 'circle', cx: p.x, cy: p.y, r: 3, fill: style.color }))
    if (!spec.variableLength && !SEGMENT_PREVIEW_KINDS.has(spec.kind) && placed.length < spec.pointCount) {
      const at = unproject(coords, cursor)
      if (at) {
        const full = [...pending, at]
        while (full.length < spec.pointCount) full.push(at)
        const built = buildNewDrawing(spec.kind, full)
        const drawing = built ? ({ ...built, id: '__preview__', style } as Drawing) : null
        const screen = drawing ? projectAll(coords, drawing.points) : null
        if (drawing && screen) return [...sceneOf(drawing, screen, { w, h, coords, selected: false }), ...dots]
      }
    }
    const last = placed[placed.length - 1]
    const out: Scene = []
    if (placed.length >= 2)
      out.push({
        t: 'polyline',
        pts: placed,
        fill: 'none',
        stroke: style.color,
        strokeWidth: style.width,
        cap: 'round',
      })
    out.push({ t: 'line', a: last, b: cursor, stroke: style.color, strokeWidth: style.width, cap: 'round' })
    return [...out, ...dots]
  }

  function dragFor(hit: NonNullable<ReturnType<typeof hitTopmost>>, start: Pt): PrimitiveHit['drag'] {
    const state: DragState = {
      id: hit.drawing.id,
      start: hit.drawing,
      startCursor: start,
      startScreen: hit.pts,
      mode: hit.mode,
      active: true,
      pane: frame ? { w: frame.w, h: frame.h } : undefined,
    }
    return {
      move(x, y) {
        if (!frame) return
        selected = hit.drawing.id
        const next = applyDrag(state, { x, y }, frame.coords, (p) => p)
        if (next) update(next)
      },
      end: changed,
      cancel() {
        update(state.start)
      },
    }
  }

  return {
    layer: 'normal',
    attached(next) {
      host = next
    },
    detached() {
      host = null
    },
    setTool(kind, keep = false) {
      spec = kind ? (findOverlaySpec(kind) ?? null) : null
      sticky = keep
      pending = []
      if (spec) hovered = null
      redraw()
    },
    setDrawings(drawings) {
      list = [...drawings]
      if (selected !== null && !get(selected)) selected = null
      hovered = null
      redraw()
    },
    drawings: () => list,
    setHidden(next) {
      if (hidden === next) return
      hidden = next
      if (hidden) {
        if (spec) {
          spec = null
          options.onToolDone()
        }
        selected = null
        hovered = null
      }
      redraw()
    },
    setLocked(next) {
      locked = next
    },
    click(point) {
      if (spec) {
        placementClick(point)
        return true
      }
      const hit = hitTopmost(point)
      const next = hit ? hit.drawing.id : null
      if (next === selected) return hit !== null
      selected = next
      redraw()
      return true
    },
    cancel() {
      if (pending.length > 0) pending = []
      else if (spec) {
        spec = null
        options.onToolDone()
      } else if (selected !== null) selected = null
      else return false
      redraw()
      return true
    },
    removeSelected() {
      const drawing = selected === null ? undefined : get(selected)
      if (!drawing || drawing.locked || locked) return false
      list = list.filter((d) => d.id !== drawing.id)
      selected = null
      hovered = null
      changed()
      return true
    },
    select(id) {
      const drawing = id === null ? undefined : get(id)
      const next = drawing && shown(drawing) ? drawing.id : null
      if (next !== selected) {
        selected = next
        redraw()
      }
      return next !== null
    },
    // 拿着工具时整个主图是十字指针、单击归落点；不拦拖动，图照样能平移。
    hitTest(x, y) {
      const point = { x, y }
      cursor = point
      if (spec) {
        if (pending.length > 0) redraw()
        return { id: `${DRAWING_HIT}place`, cursor: 'crosshair' }
      }
      const hit = hitTopmost(point)
      const next = hit ? { id: hit.drawing.id, anchor: hit.mode.hit === 'handle' ? hit.mode.handleIndex : -1 } : null
      if (next?.id !== hovered?.id || next?.anchor !== hovered?.anchor) {
        hovered = next
        redraw()
      }
      if (!hit) return null
      const id = `${DRAWING_HIT}${hit.drawing.id}`
      if (hit.drawing.locked || locked) return { id, cursor: 'default' }
      // 照 TradingView：锚点一按就能拖；图形本身要先选中才能整体拖，没选中时按住拖是平移图表。
      if (hit.mode.hit === 'handle')
        return { id, cursor: anchorCursor(hit.pts[hit.mode.handleIndex] ?? point, hit.pts), drag: dragFor(hit, point) }
      return selected === hit.drawing.id ? { id, cursor: 'move', drag: dragFor(hit, point) } : { id, cursor: 'pointer' }
    },
    // 价格轴标签照各图形自己的样式（Price labels、仓位的三个价、锚定 VWAP 的现值），不只选中的那个。
    axisLabels(scope) {
      const coords = scopeCoords(scope, options.timeZone())
      const pane = { w: scope.width, h: scope.height }
      return list.flatMap((drawing) => {
        const pts = shown(drawing) ? screenPoints(coords, drawing, pane) : null
        if (!pts) return []
        return drawingAxisLabels(drawing, pts, coords).price.map((label): PrimitiveAxisLabel => ({
          price: label.price,
          text: scope.format(label.price),
          background: label.back,
          color: label.color,
        }))
      })
    },
    draw(scope: PrimitiveScope) {
      const { ctx, dpr, width: w, height: h } = scope
      const coords = scopeCoords(scope, options.timeZone())
      frame = { coords, w, h }
      const fontFamily = scope.options.font.replace(/^\s*\d+(\.\d+)?px\s+/, '')
      const fillAt = () => scope.options.colors.background
      ctx.save()
      ctx.scale(dpr, dpr)
      for (const d of list) {
        if (!shown(d)) continue
        const pts = screenPoints(coords, d, { w, h })
        if (!pts) continue
        const isSelected = selected === d.id
        const fixed = locked || d.locked === true
        const isHovered = hovered?.id === d.id && !fixed
        const active = isSelected || (isHovered && !spec)
        const scene = sceneOf(d, pts, {
          w,
          h,
          coords,
          selected: active && !fixed,
          hovered: isHovered,
          textSelected: isSelected,
        })
        drawScene(ctx, scene, {
          fontFamily,
          anchors: { fillAt, selected: isSelected, hovered: isHovered ? hovered!.anchor : -1 },
          onAsyncLoad: redraw,
        })
        if (isSelected && fixed)
          drawScene(ctx, sceneLockedAnchors(pts, d.style.color), {
            fontFamily,
            anchors: { fillAt, selected: true },
          })
      }
      const preview = previewScene()
      if (preview) drawScene(ctx, preview, { fontFamily, anchors: { fillAt, selected: false } })
      ctx.restore()
    },
  }
}
