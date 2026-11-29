// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 绘图工具的可画层：所有图形、落点预览与锚点在一次画里画完；手势照 TradingView（落点、选中、拖动锚点或整体、Esc、删除）。
// 照 lightweight-charts-drawing（Copyright (c) 2026 deepentropy，MIT 许可，全文见包的 NOTICE）src/runtime/manager.ts 改写，
// 取自 0291d9c（2026-10-22），命中与手指的部分追到 0.11.1 与 1524fef（2026-11-29 读 CHANGELOG #30 #31 #32 #33 #35 #37 #39 #40）。
// 那边自己挂 DOM 指针事件；这里改走引擎的可画层接口：指针位置、悬停、拖动与按住画经
// hitTest / drag，单击与双击由宿主从 subscribeClick / subscribeDblClick 转进来，Shift / Ctrl 由层自己听窗口按键（宿主也可用 setModifiers 给）。
// 上游 manager 的逻辑已全部接上：双击结束与再点最后一个顶点结束、按住画、Shift / Ctrl 约束与 Ctrl 拖动复制、磁吸强弱、多选与批量删除移动、Ctrl / Cmd 拖框选（TradingView 有、上游没有，我们加的）、
// 悬停与锁定锚点、单个与全部隐藏锁定、按周期显示、文字与表格编辑事件、图片。
// 没有照搬的：撤销栈与 gestureEnd（宿主没有撤销）、exportJSON / importJSON（存档走 setDrawings / parseDrawings）、Z 序、
// 时间轴标签（引擎的可画层暂时只有价格轴标签）、holdChart（引擎的 drag 已经接管指针）。

import { drawScene } from '../drawings/canvas'
import type { Coords } from '../drawings/coords'
import { toggleAnchored as toggleAnchoredDrawing } from '../drawings/interact/anchor'
import {
  FREEHAND_SAMPLE_PX,
  MIN_DISTANCE_BETWEEN_POINTS,
  TAP_MAX_DURATION,
  TOUCH_HIT_TOLERANCE,
} from '../drawings/interact/constants'
import { anchorCursor, applyDrag, type DragState } from '../drawings/interact/drag'
import { buildNewDrawing, finishPlacement, SEGMENT_PREVIEW_KINDS, snapGannSquare } from '../drawings/interact/placement'
import {
  MAGNET_WEAK_RADIUS_PX,
  magnetSnap,
  projectAll,
  projectPoint,
  screenPoints,
  translateDrawing,
  unproject,
} from '../drawings/interact/project'
import { lockAxisDelta, shiftPlacementPoint } from '../drawings/interact/shift'
import { drawingAxisLabels } from '../drawings/kinds/axis-labels'
import { hitTestKind, pickTopmostHit } from '../drawings/kinds/hit-tests'
import { drawingImageFailed, imageInitialSize, onImagesChanged } from '../drawings/kinds/images'
import { signpostPositionFor } from '../drawings/kinds/signpost'
import {
  tableCanRemove,
  tableEdgeOf,
  tableInsert,
  tableLayout,
  tableRemove,
  tableWithText,
  type TableCellRef,
  type TableUi,
} from '../drawings/kinds/table'
import { sceneLockedAnchors, sceneOf } from '../drawings/scene'
import type { Scene } from '../drawings/scene/types'
import type { HitResult, Pt } from '../drawings/shared'
import { defaultStyleFor, findOverlaySpec, type OverlaySpec } from '../drawings/specs'
import { isVisibleOnInterval, type DataPoint, type Drawing, type DrawingKind, type NewDrawing } from '../drawings/types'
import type { PointerKind } from '../model/types'
import { scopeCoords } from './drawing-coords'
import type { ChartPrimitive, PrimitiveAxisLabel, PrimitiveDrag, PrimitiveHost, PrimitiveScope } from './primitive'

/** 命中测试给的 id 前缀：单击 / 双击事件的 hovered 以它开头就是绘图。 */
export const DRAWING_HIT = 'drawing:'

/** 框选框的颜色：TradingView 选中蓝（#2962ff）的淡填充加细边。 */
const MARQUEE_FILL = 'rgba(41, 98, 255, 0.08)'
const MARQUEE_STROKE = 'rgba(41, 98, 255, 0.6)'

/** 磁吸（照 TradingView）：弱只在 K 线的开高低收离指针够近（50px）时吸，强总是吸最近的。 */
export type MagnetMode = 'off' | 'weak' | 'strong'

/** 表格右键动作（照 TradingView）：在活动格后插一列 / 一行（没有活动格就加在末尾），删活动格所在的行 / 列。 */
export type TableOp = 'insert-column' | 'insert-row' | 'remove-row' | 'remove-column'

export type DrawingLayerOptions = {
  /** 图形增删改了（落点、拖完、删除）：宿主存下来。 */
  onChange(drawings: readonly Drawing[]): void
  /** 画完一个后工具自己放下了（没开「保持绘图模式」时）。 */
  onToolDone(): void
  /** 日期标签用的时区（IANA 名）。 */
  timeZone(): string
  /** 选中的图形变了（点选、加选、拖动时选中、删除、Esc）：宿主的编辑条跟着它。 */
  onSelect?(ids: readonly string[]): void
  /**
   * 文字类工具落点之后、或双击了文字类图形：宿主在 screen（窗格内 CSS 像素）处开编辑框，编辑完调 setText。
   * created 是刚落下的新图形（真）还是双击已有的（假）：新图形取消、留空时宿主要把它删掉，不留空图形。
   */
  onTextEdit?(drawing: Drawing, screen: Pt, created: boolean): void
  /** 单击了已选中表格的一格：宿主在 box（窗格内 CSS 像素）处开单元格编辑框，编辑完调 setTableCellText，关了调 endTableEdit。 */
  onTableEdit?(
    drawing: Drawing,
    cell: TableCellRef,
    box: { left: number; top: number; width: number; height: number },
  ): void
}

export type DrawingLayer = ChartPrimitive & {
  /**
   * 拿起一个工具（null 放下）；sticky 是「保持绘图模式」：画完一个接着画。glyph 是图标工具要落的字形。
   * 拿着隐藏中的绘图时不会自动显示（宿主先 setHidden(false)）。
   */
  setTool(kind: DrawingKind | null, sticky?: boolean, options?: { glyph?: string }): void
  /** 拿着的工具；没有是 null。 */
  tool(): DrawingKind | null
  /** 磁吸强弱，默认关。Shift 在落了第一个点之后或拖锚点时临时关，Ctrl / Cmd 反转（关时变强）。 */
  setMagnet(mode: MagnetMode, radius?: number): void
  /** 磁吸时也吸到主图上叠加的指标（均线、布林带轨等）在那根 K 线的值，默认关；磁吸关着时不起作用，十字线的吸附不受影响。 */
  setSnapToIndicators(on: boolean): void
  /** 图表的周期（上游写法：'30' 是 30 分钟、'1D'、'1W'、'1M'、'5T'…），按周期显示用；undefined 是都显示。 */
  setInterval(interval: string | undefined): void
  /** 宿主告诉层 Shift / Ctrl（Cmd）按没按着；层自己也听窗口的按键，两边写的是同一个状态。 */
  setModifiers(modifiers: { shift?: boolean; ctrl?: boolean }): void
  /** 换掉全部图形（读存档、换品种），不触发 onChange。 */
  setDrawings(drawings: readonly Drawing[]): void
  drawings(): readonly Drawing[]
  /** 增 / 改 / 删单个图形（触发 onChange）。add 没给 id 与样式时补上，返回 id。 */
  add(drawing: NewDrawing | Drawing): string
  update(drawing: Drawing): void
  remove(id: string): void
  /** 改一个图形的文字（文字类工具的编辑框用）。 */
  setText(id: string, text: string): void
  /** 隐藏 / 显示一个图形（它自己的 hidden，随图形存）：隐藏的不画、点不中、选不中。 */
  setDrawingHidden(id: string, hidden: boolean): void
  /** 锁定 / 解锁一个图形（它自己的 locked，随图形存）。 */
  setDrawingLocked(id: string, locked: boolean): void
  /** 隐藏全部绘图（照 TradingView 的 Hide all drawings）：不画、点不中，也放下工具、取消选中。 */
  setHidden(hidden: boolean): void
  /** 锁定全部绘图（照 TradingView 的 Lock all drawings）：能选中，不能拖、不能删。 */
  setLocked(locked: boolean): void
  /**
   * 主图上单击（窗格内 CSS 像素）：拿着工具时落一个点；否则选中点到的图形（Shift / Ctrl 加选或减选）、点空白处取消选中。返回是否用掉了这次单击。
   * pointer 是这一下的指针种类（ChartMouseEvent.pointer，默认鼠标）：手指点在填充区上算点中这个绘图，鼠标不算；手指与笔的命中范围更宽。
   * pressMs 是按下到抬起的毫秒数（ChartMouseEvent.pressMs）：手指与笔按住超过 240ms 是长按，点在图形上不选中；点在空白处照旧取消选中。
   */
  click(point: Pt, pointer?: PointerKind, pressMs?: number): boolean
  /** 主图上双击：拿着折线 / 路径类工具时结束它；双击文字类图形时请宿主开编辑框。返回是否用掉了。pointer 同 click。 */
  doubleClick(point: Pt, pointer?: PointerKind): boolean
  /** Esc（照 TradingView 的次序）：先撤落了一半的点，再放下工具，再取消选中。返回是否做了事。 */
  cancel(): boolean
  /** 删掉选中的（锁定的不删）。返回是否删了。 */
  removeSelected(): boolean
  /** 按 id 选中图形（照 TradingView 对象树里点一行）；隐藏的或不存在的选不中，null 取消选中。返回是否选中了。 */
  select(ids: string | readonly string[] | null): boolean
  selection(): readonly string[]
  /** 最近一次画出来时的坐标桥（价格、时间、K 线序号、屏幕位置互转；设置窗的坐标页用）；还没画过是 null。 */
  coords(): Coords | null
  /** 图片工具（照 TradingView）：落在窗格中心、初始大小最多窗格的四分之一，并选中。文件要已在图片缓存里（cacheImage / setImageReader）。 */
  addImage(image: { name: string; width: number; height: number; transparency?: number }): string | null
  /** 锚定绘图（文字、图钉、表格）：切换成跟窗格位置走 / 回到时间价格点。返回图形是否变了。 */
  toggleAnchored(id: string): boolean
  /** 选中表格的界面状态（活动格、编辑框开没开、悬停的行列边）。 */
  tableState(): TableUi | null
  setTableCellText(id: string, cell: TableCellRef, text: string): void
  /** 把表格的某一格设为活动格并请宿主开编辑框（Tab / Shift+Tab 换格用）；表格要是选中的。 */
  openTableCell(id: string, cell: TableCellRef): void
  /** 单元格编辑框关了（活动格保留）。 */
  endTableEdit(): void
  tableOp(id: string, op: TableOp): void
}

const newId = () => `dw_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

type Frame = { coords: Coords; w: number; h: number }
type Hit = { drawing: Drawing; mode: HitResult; pts: Pt[] }

/** 文字编辑框的位置：落点、气泡中心（标注、便签）、线中点（价格标签）。 */
function textAnchor(d: Drawing, pts: Pt[]): Pt {
  if ((d.kind === 'callout' || d.kind === 'note') && pts[1]) return pts[1]
  if (d.kind === 'price-note' && pts[1]) return { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 }
  return pts[0]
}

const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i])

export function drawingLayer(options: DrawingLayerOptions): DrawingLayer {
  let host: PrimitiveHost | null = null
  let list: Drawing[] = []
  let selected: string[] = []
  let hovered: { id: string; anchor: number } | null = null
  let spec: OverlaySpec | null = null
  let glyph: string | undefined
  let sticky = false
  let pending: DataPoint[] = []
  /** 指针最后在主图里的位置（窗格内 CSS 像素）：引擎每次指针移动都做命中测试，从那里记下；落点预览跟着它。 */
  let cursor: Pt | null = null
  let hidden = false
  let locked = false
  let magnetMode: MagnetMode = 'off'
  let magnetRadius = MAGNET_WEAK_RADIUS_PX
  let snapToIndicators = false
  let interval: string | undefined
  let shift = false
  let ctrl = false
  /** 正在拖锚点（磁吸在 Shift 下临时关）。 */
  let handleDrag = false
  let tableUi: TableUi | null = null
  /** Ctrl / Cmd 在空白处拖出的框选框（窗格内 CSS 像素），松手选中框里的图形。 */
  let marquee: { x0: number; y0: number; x1: number; y1: number } | null = null
  /** 上一帧的坐标桥：命中测试、单击、拖动都在两帧之间发生，用最近画过的那一帧换算。 */
  let frame: Frame | null = null
  let stopImages: (() => void) | null = null
  let stopKeys: (() => void) | null = null
  /**
   * Shift 点击测量（照 TradingView 的 Measure）：没拿工具时按住 Shift 单击开始量，再点一下结束；量出来的那个
   * 不存进图形（不进 onChange、drawings()），下一次单击收掉。measuring 是正在落点，measure 是量好的那个的 id。
   */
  let measuring = false
  let measure: string | null = null

  const redraw = () => host?.requestUpdate()
  // 宿主拿 drawings() 当外部存储的快照（useSyncExternalStore）：list 没变时要给同一个数组。
  let keptCache: { from: Drawing[]; kept: Drawing[] } | null = null
  const kept = () => {
    if (!measure) return list
    if (keptCache?.from !== list) keptCache = { from: list, kept: list.filter((d) => d.id !== measure) }
    return keptCache.kept
  }
  const changed = () => {
    options.onChange(kept())
    redraw()
  }
  const get = (id: string) => list.find((d) => d.id === id)
  const shown = (d: Drawing) =>
    !hidden && !d.hidden && (interval == null || isVisibleOnInterval(d.visibility, interval))
  const isSelected = (id: string) => selected.includes(id)

  function setSelection(ids: readonly string[]) {
    const next = ids.filter((id, i) => ids.indexOf(id) === i && get(id) !== undefined)
    if (tableUi && !next.includes(tableUi.id)) tableUi = null
    if (sameIds(next, selected)) return
    selected = next
    options.onSelect?.(selected)
    redraw()
  }

  /** 不再显示的图形退出选中与悬停：Delete 不能删用户看不见的。 */
  function dropHidden() {
    if (hovered && !(get(hovered.id) && shown(get(hovered.id)!))) hovered = null
    setSelection(selected.filter((id) => shown(get(id)!)))
  }

  function paneSize() {
    return { w: frame?.w ?? 0, h: frame?.h ?? 0 }
  }

  // 磁吸（照 TradingView 的 magnet 模块）：Shift 在创建中（落了第一个点之后）或拖锚点时临时关；Ctrl / Cmd 反转（关时变强）。
  function magnet(): { enabled: boolean; mode: 'weak' | 'strong' } {
    const mode = magnetMode === 'strong' ? 'strong' : 'weak'
    if (shift && (pending.length > 0 || handleDrag)) return { enabled: false, mode }
    if (ctrl) return { enabled: magnetMode === 'off', mode: 'strong' }
    return { enabled: magnetMode !== 'off', mode }
  }
  function snapFn(coords: Coords): (p: DataPoint) => DataPoint {
    const m = magnet()
    return m.enabled ? (p) => magnetSnap(p, coords, m.mode, snapToIndicators, true, magnetRadius) ?? p : (p) => p
  }
  function dataAt(coords: Coords, point: Pt): DataPoint | null {
    const data = unproject(coords, point)
    return data ? snapFn(coords)(data) : null
  }
  /** 预览的瞄准点：磁吸吸上时 x、y 一起锁到那根 K 线上。 */
  function aimAt(coords: Coords, point: Pt): Pt {
    const m = magnet()
    if (!m.enabled) return point
    const data = unproject(coords, point)
    const snapped = data ? magnetSnap(data, coords, m.mode, snapToIndicators, true, magnetRadius) : null
    return (snapped && projectPoint(coords, snapped)) || point
  }

  /**
   * 点下面最上面的图形（#30、#31、#33）：先找所有图形的手柄、线、文字，没有才轮到填充区（背景命中）；
   * 鼠标与笔点在填充区上算没点到（图表照常平移），手指算点到（上游 0.10.0：手指点填充区仍是图形的本体）。
   * 手指与笔的命中范围放宽到 TOUCH_HIT_TOLERANCE，但鼠标范围里够得到的图形优先于只有宽范围够得到的。
   */
  function hitTopmost(point: Pt, pointer: PointerKind = 'mouse'): Hit | null {
    if (!frame) return null
    const { coords, w, h } = frame
    if (point.x < 0 || point.x > w || point.y < 0 || point.y > h) return null
    const test =
      (tolerance?: number) =>
      (d: Drawing): HitResult | null => {
        if (!shown(d)) return null
        const pts = screenPoints(coords, d, { w, h })
        return pts ? hitTestKind(d, pts, point, w, h, coords, isSelected(d.id), tolerance) : null
      }
    const wide = pointer === 'mouse' ? undefined : TOUCH_HIT_TOLERANCE
    let pick: { item: Drawing; hit: HitResult } | null = null
    if (wide !== undefined) {
      const exact = pickTopmostHit(list, test(), { fills: false })
      if (exact) pick = { item: exact.item, hit: test(wide)(exact.item) ?? exact.hit }
    }
    pick ??= pickTopmostHit(list, test(wide), { fills: pointer === 'touch' })
    const pts = pick && screenPoints(coords, pick.item, { w, h })
    return pick && pts ? { drawing: pick.item, mode: pick.hit, pts } : null
  }

  function add(drawing: NewDrawing | Drawing): string {
    const full = { id: newId(), style: defaultStyleFor(drawing.kind), ...drawing } as Drawing
    list = [...list, full]
    changed()
    return full.id
  }

  /** 拖动中的换入：不触发 onChange，松手才存。 */
  function replace(drawing: Drawing) {
    list = list.map((d) => (d.id === drawing.id ? drawing : d))
    redraw()
  }

  function update(drawing: Drawing) {
    if (!get(drawing.id)) return
    replace(drawing)
    dropHidden()
    changed()
  }

  function remove(ids: readonly string[]) {
    const gone = list.filter((d) => ids.includes(d.id))
    if (gone.length === 0) return
    list = list.filter((d) => !ids.includes(d.id))
    hovered = null
    setSelection(selected.filter((id) => !ids.includes(id)))
    changed()
  }

  /** 每个新图形落下后都选中（保持绘图模式时不选）；文字类请宿主开编辑框；工具画完放下。 */
  function placeNew(placed: NewDrawing | null, textAt: Pt | null) {
    if (placed && measuring) {
      measuring = false
      measure = newId()
      list = [...list, { id: measure, style: defaultStyleFor(placed.kind), ...placed } as Drawing]
    } else if (placed) {
      const id = add(placed)
      if (!sticky) setSelection([id])
      const drawing = get(id)
      if (drawing && textAt) options.onTextEdit?.(drawing, textAt, true)
    }
    afterPlacement()
  }
  function afterPlacement() {
    if (!sticky) {
      spec = null
      options.onToolDone()
    }
    redraw()
  }

  function finishVariable(closed: boolean) {
    if (!frame || !spec?.variableLength || pending.length < 2) return
    const { coords, w, h } = frame
    const placed = finishPlacement(spec.kind, pending, coords, { w, h }, { closed })
    pending = []
    cursor = null
    placeNew(placed, null)
  }

  function placementClick(point: Pt) {
    if (!frame || !spec) return
    // 图片由宿主的文件对话框放（addImage），不靠单击；画笔类按住画（hitTest 的 drag），单击不落点。
    if (spec.kind === 'image' || spec.freehand) return
    const { coords, w, h } = frame
    // 变长工具（照 TradingView 的 addPoint）：点在最后一个顶点上结束，点在折线的第一个顶点上封闭。
    if (spec.variableLength && pending.length >= 1) {
      const near = (v: DataPoint) => {
        const p = projectPoint(coords, v)
        return !!p && Math.hypot(p.x - point.x, p.y - point.y) < MIN_DISTANCE_BETWEEN_POINTS
      }
      if (near(pending[pending.length - 1])) {
        if (pending.length >= 2) finishVariable(false)
        return
      }
      if (spec.kind === 'polyline' && pending.length >= 2 && near(pending[0])) {
        finishVariable(true)
        return
      }
    }
    const raw = dataAt(coords, point)
    if (!raw) return
    // Shift：照 TradingView 每个工具自己的约束（跟上一个点成 45°、正方形、江恩固定步长；椭圆收成圆）。
    const shifted = shift ? shiftPlacementPoint(spec.kind, pending, raw, coords) : { point: raw }
    const next = shifted.extra ? [...pending, shifted.point, shifted.extra] : [...pending, shifted.point]
    if (spec.variableLength || next.length < spec.pointCount) {
      pending = next
      cursor = point
      redraw()
      return
    }
    let placed = finishPlacement(spec.kind, next, coords, { w, h }, { glyph })
    // 路标：落点的高度决定标签在上还是下。
    if (placed && spec.kind === 'signpost') {
      placed = {
        ...placed,
        style: { ...defaultStyleFor('signpost'), signpostPosition: signpostPositionFor(coords, next[0], h) },
      } as NewDrawing
    }
    pending = []
    cursor = null
    placeNew(placed, spec.textEditable ? point : null)
  }

  /** 落点预览：没落的点由指针顶上，画出真的图形（照 TradingView）；形态类画折线加跟着指针的一段；画笔类画真的笔迹。 */
  function previewScene(): Scene | null {
    if (!frame || !spec || pending.length === 0 || !cursor) return null
    const { coords, w, h } = frame
    const placed = pending.map((p) => projectPoint(coords, p)).filter((p): p is Pt => p !== null)
    if (placed.length === 0) return null
    const style = defaultStyleFor(spec.kind)
    const cur = aimAt(coords, cursor)
    const dots: Scene = placed.map((p) => ({ t: 'circle', cx: p.x, cy: p.y, r: 3, fill: style.color }))
    if (
      !spec.variableLength &&
      !spec.freehand &&
      !SEGMENT_PREVIEW_KINDS.has(spec.kind) &&
      placed.length === pending.length &&
      placed.length < spec.pointCount
    ) {
      const at = dataAt(coords, cur)
      const shifted = at && shift ? shiftPlacementPoint(spec.kind, pending, at, coords) : null
      const point = shifted ? shifted.point : at
      if (point) {
        const full = [...pending, point]
        if (shifted?.extra) full.push(shifted.extra)
        while (full.length < spec.pointCount) full.push(point)
        const built = buildNewDrawing(spec.kind, full)
        const snapped = built && spec.kind === 'gann-square' ? snapGannSquare(built, coords) : built
        const drawing = snapped ? ({ ...snapped, id: '__preview__', style } as Drawing) : null
        const screen = drawing ? projectAll(coords, drawing.points) : null
        if (drawing && screen) return [...sceneOf(drawing, screen, { w, h, coords, selected: false }), ...dots]
      }
    }
    if (spec.freehand) {
      if (placed.length < 2) return null
      return sceneOf({ id: '__preview__', kind: spec.kind, points: pending, style } as Drawing, placed, {
        w,
        h,
        coords,
        selected: false,
      })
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
    out.push({ t: 'line', a: last, b: cur, stroke: style.color, strokeWidth: style.width, cap: 'round' })
    return [...out, ...dots]
  }

  /** 画笔、荧光笔：按下开始，挪动每 FREEHAND_SAMPLE_PX 采一个顶点，松手落下（不吸磁，照 TradingView）。 */
  function freehandDrag(start: Pt): PrimitiveDrag {
    let began = false
    let last = start
    return {
      cancelOnSecondFinger: true,
      move(x, y) {
        if (!frame) return
        const at = { x, y }
        if (!began) {
          const first = unproject(frame.coords, start)
          if (!first) return
          pending = [first]
          began = true
        }
        cursor = at
        if (Math.hypot(at.x - last.x, at.y - last.y) >= FREEHAND_SAMPLE_PX) {
          const data = unproject(frame.coords, at)
          if (data) {
            last = at
            pending = [...pending, data]
          }
        }
        redraw()
      },
      end() {
        const points = pending
        const kind = spec?.kind
        pending = []
        cursor = null
        placeNew(kind && points.length >= 2 ? buildNewDrawing(kind, points) : null, null)
      },
      cancel() {
        pending = []
        cursor = null
        redraw()
      },
    }
  }

  /**
   * 手指与笔放置绘图点（上游 #37）：多点工具的第一个点落在按下处；后面的点与单点工具的点跟着手指走、落在抬起处
   * （点一下也算）；松手前预览跟着手指。第二根手指取消没画完的图（工具仍拿着）；中断（pointercancel）与抬起在窗格外都只是这一下不落点，已落的点留着。
   */
  function touchPlaceDrag(start: Pt): PrimitiveDrag {
    const first = pending.length === 0 && !!spec && (spec.variableLength || spec.pointCount > 1)
    return {
      releases: true,
      cancelOnSecondFinger: true,
      press() {
        cursor = start
        if (first) placementClick(start)
        else redraw()
      },
      move(x, y) {
        cursor = { x, y }
        redraw()
      },
      end(x, y) {
        const at = { x: x ?? start.x, y: y ?? start.y }
        // 抬起在窗格外（价格轴、时间轴上）不落点（上游 clampToPane 默认关）。
        const inside = !!frame && at.x >= 0 && at.x <= frame.w && at.y >= 0 && at.y <= frame.h
        if (!first && inside) placementClick(at)
        else {
          cursor = null
          redraw()
        }
      },
      // 第二根手指：取消没画完的图，已落的点也丢。
      cancel() {
        pending = []
        cursor = null
        redraw()
      },
      // 系统打断：只是这一下不落点，已落的点留着（上游 liftPlace 的 pointercancel）。
      interrupt() {
        cursor = null
        redraw()
      },
    }
  }

  /** 框里有哪些图形：锚点围出的外框跟框相交就算（隐藏的不算，锁定的算，跟点选一样）。 */
  function inMarquee(box: { x0: number; y0: number; x1: number; y1: number }): string[] {
    if (!frame) return []
    const { coords, w, h } = frame
    const left = Math.min(box.x0, box.x1)
    const right = Math.max(box.x0, box.x1)
    const top = Math.min(box.y0, box.y1)
    const bottom = Math.max(box.y0, box.y1)
    return list
      .filter((d) => {
        if (!shown(d)) return false
        const pts = screenPoints(coords, d, { w, h })
        if (!pts || pts.length === 0) return false
        const xs = pts.map((p) => p.x)
        const ys = pts.map((p) => p.y)
        return (
          Math.max(...xs) >= left && Math.min(...xs) <= right && Math.max(...ys) >= top && Math.min(...ys) <= bottom
        )
      })
      .map((d) => d.id)
  }

  /** 照 TradingView：按住 Ctrl / Cmd 在空白处拖出框，松手把框里的图形加进选中。 */
  function marqueeDrag(start: Pt): PrimitiveDrag {
    // 原有的选中在真开始拖时才取：命中测试在悬停时就跑，悬停到按下之间选中可能变了（如按 Esc 清掉）。
    let before: string[] | null = null
    return {
      move(x, y) {
        before ??= [...selected]
        marquee = { x0: start.x, y0: start.y, x1: x, y1: y }
        redraw()
      },
      end() {
        const picked = marquee ? inMarquee(marquee) : []
        marquee = null
        setSelection([...(before ?? selected), ...picked])
        redraw()
      },
      cancel() {
        marquee = null
        redraw()
      },
    }
  }

  function dragFor(hit: Hit, start: Pt): PrimitiveDrag {
    const pane = frame ? { w: frame.w, h: frame.h } : undefined
    const inGroup = isSelected(hit.drawing.id) && selected.length > 1
    // 多选里按在任一个的整体上：整组一起挪（锁定的、隐藏的不动）。
    const group =
      inGroup && hit.mode.hit === 'body' && frame
        ? selected
            .map((id) => get(id))
            .filter((d): d is Drawing => !!d && !d.locked && shown(d))
            .map((d) => ({ start: d, startScreen: screenPoints(frame!.coords, d, frame!) }))
            .filter((m): m is { start: Drawing; startScreen: Pt[] } => !!m.startScreen)
        : undefined
    // Ctrl 按住整体拖单个图形：留下一份复制（照 TradingView），原来的挪走。
    const copy = ctrl && hit.mode.hit === 'body' && !group
    const state: DragState = {
      id: hit.drawing.id,
      start: hit.drawing,
      startCursor: start,
      startScreen: hit.pts,
      mode: hit.mode,
      active: true,
      group,
      pane,
    }
    let began = false
    let copyId: string | null = null
    return {
      move(x, y) {
        if (!frame) return
        const at = { x, y }
        if (!began) {
          began = true
          handleDrag = hit.mode.hit === 'handle'
          if (!isSelected(hit.drawing.id)) setSelection([hit.drawing.id])
          if (copy) {
            const { id: _id, ...rest } = hit.drawing
            copyId = add(rest as NewDrawing)
          }
        }
        if (group) {
          // Shift：整体挪动锁在水平或竖直（照 TradingView）。
          const raw = { dx: x - state.startCursor.x, dy: y - state.startCursor.y }
          const { dx, dy } = shift ? lockAxisDelta(raw.dx, raw.dy) : raw
          for (const member of group) {
            const next = translateDrawing(frame.coords, member.start, member.startScreen, dx, dy, pane)
            if (next) replace(next)
          }
          return
        }
        const next = applyDrag(state, at, frame.coords, snapFn(frame.coords), shift)
        if (next) replace(next)
      },
      end() {
        handleDrag = false
        // 图片松手：中心回到它所在的那根 K 线（照 TradingView 的 endChanging）。
        const current = get(hit.drawing.id)
        if (current?.kind === 'image' && current.image?.dx != null) {
          const { dx: _dx, ...image } = current.image
          replace({ ...current, image } as Drawing)
        }
        changed()
      },
      cancel() {
        handleDrag = false
        if (copyId) list = list.filter((d) => d.id !== copyId)
        for (const member of group ?? [{ start: hit.drawing }]) replace(member.start)
      },
    }
  }

  function openCell(drawing: Drawing, cell: TableCellRef) {
    tableUi = { id: drawing.id, cell, editing: true, edge: null }
    redraw()
    if (!frame) return
    const pts = screenPoints(frame.coords, drawing, frame)
    if (!pts) return
    const layout = tableLayout(drawing, pts[0])
    const [row, col] = cell
    options.onTableEdit?.(drawing, cell, {
      left: layout.xs[col],
      top: layout.ys[row],
      width: layout.xs[col + 1] - layout.xs[col],
      height: layout.ys[row + 1] - layout.ys[row],
    })
  }

  /** 悬停在选中表格上时它的行列边（调整行高列宽的把手）；离开清掉。 */
  function hoverTableEdge(hit: Hit | null): ReturnType<typeof tableEdgeOf> {
    const table = hit?.drawing.kind === 'table' ? hit.drawing : null
    const edge = table && hit!.mode.hit === 'handle' ? tableEdgeOf(hit!.mode.handleIndex) : null
    const ui = tableUi
    if (table && isSelected(table.id)) {
      if (
        (ui?.edge?.row ?? -1) !== (edge?.row ?? -1) ||
        (ui?.edge?.col ?? -1) !== (edge?.col ?? -1) ||
        ui?.id !== table.id
      ) {
        tableUi = ui && ui.id === table.id ? { ...ui, edge } : { id: table.id, cell: null, editing: false, edge }
        redraw()
      }
    } else if (ui?.edge) {
      tableUi = { ...ui, edge: null }
      redraw()
    }
    return edge
  }

  const setModifiers = (modifiers: { shift?: boolean; ctrl?: boolean }) => {
    if (modifiers.shift !== undefined) shift = modifiers.shift
    if (modifiers.ctrl !== undefined) ctrl = modifiers.ctrl
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Shift') shift = event.type === 'keydown'
    else if (event.key === 'Control' || event.key === 'Meta') ctrl = event.type === 'keydown'
  }
  const onBlur = () => {
    shift = false
    ctrl = false
  }

  return {
    layer: 'normal',
    attached(next) {
      host = next
      if (typeof window !== 'undefined') {
        window.addEventListener('keydown', onKey)
        window.addEventListener('keyup', onKey)
        window.addEventListener('blur', onBlur)
        stopKeys = () => {
          window.removeEventListener('keydown', onKey)
          window.removeEventListener('keyup', onKey)
          window.removeEventListener('blur', onBlur)
        }
      }
      // 图片是异步载入的：载完重画；文件读不出来的图片图形删掉（照 TradingView）。
      stopImages = onImagesChanged(() => {
        const failed = list.filter((d) => d.kind === 'image' && drawingImageFailed(d.image?.name)).map((d) => d.id)
        if (failed.length > 0) remove(failed)
        redraw()
      })
    },
    detached() {
      host = null
      stopKeys?.()
      stopKeys = null
      stopImages?.()
      stopImages = null
      shift = false
      ctrl = false
    },
    setTool(kind, keep = false, toolOptions = {}) {
      measuring = false
      spec = kind ? (findOverlaySpec(kind) ?? null) : null
      sticky = keep
      glyph = toolOptions.glyph
      pending = []
      cursor = null
      if (spec) hovered = null
      redraw()
    },
    tool: () => spec?.kind ?? null,
    setMagnet(mode, radius) {
      magnetMode = mode
      magnetRadius = radius !== undefined && Number.isFinite(radius) && radius > 0 ? radius : MAGNET_WEAK_RADIUS_PX
    },
    setSnapToIndicators(on) {
      snapToIndicators = on
    },
    setInterval(next) {
      interval = next
      dropHidden()
      redraw()
    },
    setModifiers,
    setDrawings(drawings) {
      list = [...drawings]
      measuring = false
      measure = null
      tableUi = null
      setSelection(selected)
      hovered = null
      redraw()
    },
    drawings: () => kept(),
    add,
    update,
    remove: (id) => remove([id]),
    setText(id, text) {
      const drawing = get(id)
      if (drawing) update({ ...drawing, text } as Drawing)
    },
    setDrawingHidden(id, next) {
      const drawing = get(id)
      if (drawing && !!drawing.hidden !== next) update({ ...drawing, hidden: next } as Drawing)
    },
    setDrawingLocked(id, next) {
      const drawing = get(id)
      if (drawing && !!drawing.locked !== next) update({ ...drawing, locked: next } as Drawing)
    },
    setHidden(next) {
      if (hidden === next) return
      hidden = next
      if (hidden) {
        if (spec) {
          spec = null
          pending = []
          options.onToolDone()
        }
        dropHidden()
      }
      redraw()
    },
    setLocked(next) {
      locked = next
    },
    click(point, pointer = 'mouse', pressMs = 0) {
      if (measure) {
        list = list.filter((d) => d.id !== measure)
        measure = null
        redraw()
        return true
      }
      if (spec) {
        placementClick(point)
        return true
      }
      const hit = hitTopmost(point, pointer)
      // 手指与笔长按（上游 #39 的 tapMaxDuration）：按在图形上不选中。
      if (hit && pointer !== 'mouse' && pressMs > TAP_MAX_DURATION) return false
      const multi = shift || ctrl
      // 有选中时 Shift 单击空白是加选里的「保持选中」（下面），不开测量。
      if (!hit && shift && selected.length === 0 && !locked && !hidden) {
        spec = findOverlaySpec('date-and-price-range') ?? null
        sticky = false
        measuring = true
        hovered = null
        placementClick(point)
        return true
      }
      if (!hit) {
        // 加选时点空白处保持选中（照 TradingView）；否则取消选中。
        if (multi || selected.length === 0) return false
        setSelection([])
        return true
      }
      const id = hit.drawing.id
      const was = isSelected(id)
      if (multi) {
        setSelection(was ? selected.filter((s) => s !== id) : [...selected, id])
        return true
      }
      // 照 TradingView：点已选中表格的一格，那格成为活动格并开编辑框；点角上的锚点清掉活动格。
      if (hit.drawing.kind === 'table' && was) {
        if (hit.mode.hit === 'body' && hit.mode.cell) {
          openCell(hit.drawing, hit.mode.cell)
          return true
        }
        if (hit.mode.hit === 'handle' && hit.mode.handleIndex < 4 && tableUi?.id === id) {
          tableUi = { ...tableUi, cell: null, editing: false }
          redraw()
          return true
        }
      }
      if (was && selected.length === 1) return true
      setSelection([id])
      return true
    },
    doubleClick(point, pointer = 'mouse') {
      // 折线、路径、Ghost feed：双击结束。
      if (spec?.variableLength) {
        finishVariable(false)
        return true
      }
      if (spec) return false
      const hit = hitTopmost(point, pointer)
      if (hit && findOverlaySpec(hit.drawing.kind)?.textEditable) {
        options.onTextEdit?.(hit.drawing, textAnchor(hit.drawing, hit.pts), false)
        return true
      }
      return false
    },
    cancel() {
      if (measure) {
        list = list.filter((d) => d.id !== measure)
        measure = null
      } else if (pending.length > 0) {
        pending = []
        // Shift 测量量到一半：工具是层自己拿起的，宿主不知道，一起放下（不报 onToolDone）
        if (measuring) {
          measuring = false
          spec = null
        }
      } else if (spec) {
        measuring = false
        spec = null
        options.onToolDone()
      } else if (selected.length > 0) setSelection([])
      else return false
      redraw()
      return true
    },
    removeSelected() {
      if (locked) return false
      const ids = selected.filter((id) => !get(id)?.locked)
      if (ids.length === 0) return false
      remove(ids)
      return true
    },
    select(ids) {
      const wanted = ids === null ? [] : typeof ids === 'string' ? [ids] : ids
      setSelection(
        wanted.filter((id) => {
          const drawing = get(id)
          return drawing !== undefined && shown(drawing)
        }),
      )
      return selected.length > 0
    },
    selection: () => selected,
    coords: () => frame?.coords ?? null,
    addImage(image) {
      if (!frame) return null
      const { coords, w, h } = frame
      const centre = unproject(coords, { x: w / 2, y: h / 2 })
      if (!centre) return null
      const style = defaultStyleFor('image')
      const id = add({
        kind: 'image',
        points: [centre],
        image: { name: image.name, ...imageInitialSize(image.width, image.height, w, h) },
        style: { ...style, transparency: image.transparency ?? style.transparency },
      } as NewDrawing)
      setSelection([id])
      return id
    },
    toggleAnchored(id) {
      const drawing = get(id)
      if (!drawing || !frame) return false
      const next = toggleAnchoredDrawing(drawing, frame.coords, paneSize())
      if (!next) return false
      update(next)
      return true
    },
    tableState: () => tableUi,
    setTableCellText(id, cell, text) {
      const drawing = get(id)
      if (drawing?.kind !== 'table') return
      update({ ...drawing, style: { ...drawing.style, ...tableWithText(drawing.style, cell, text) } } as Drawing)
    },
    openTableCell(id, cell) {
      const drawing = get(id)
      if (drawing?.kind === 'table' && isSelected(id)) openCell(drawing, cell)
    },
    endTableEdit() {
      if (tableUi) tableUi = { ...tableUi, editing: false }
      redraw()
    },
    tableOp(id, op) {
      const drawing = get(id)
      if (drawing?.kind !== 'table') return
      const cell = tableUi?.id === id ? tableUi.cell : null
      if (op === 'insert-column' || op === 'insert-row') {
        const patch = tableInsert(drawing.style, op === 'insert-row' ? 'row' : 'column', cell)
        update({ ...drawing, style: { ...drawing.style, ...patch } } as Drawing)
        return
      }
      const axis = op === 'remove-row' ? 'row' : 'column'
      if (!cell || !tableCanRemove(drawing.style, axis)) return
      const removed = tableRemove(drawing.style, axis, cell)
      update({ ...drawing, style: { ...drawing.style, ...removed.patch } } as Drawing)
      tableUi = { id, cell: removed.cell, editing: tableUi?.editing ?? false, edge: null }
    },
    // 拿着工具时整个主图是十字指针、单击归落点；不拦拖动，图照样能平移（画笔类除外：按住拖是画）。
    hitTest(x, y, pointer = 'mouse') {
      const point = { x, y }
      cursor = point
      if (spec) {
        if (pending.length > 0) redraw()
        const id = `${DRAWING_HIT}place`
        if (spec.freehand) return { id, cursor: 'crosshair', drag: freehandDrag(point) }
        return pointer === 'mouse'
          ? { id, cursor: 'crosshair' }
          : { id, cursor: 'crosshair', drag: touchPlaceDrag(point) }
      }
      const hit = hitTopmost(point, pointer)
      const next = hit ? { id: hit.drawing.id, anchor: hit.mode.hit === 'handle' ? hit.mode.handleIndex : -1 } : null
      if (next?.id !== hovered?.id || next?.anchor !== hovered?.anchor) {
        hovered = next
        redraw()
      }
      const edge = hoverTableEdge(hit)
      // 空白处按住 Ctrl / Cmd：按下拖是框选，不平移图表（不拖只点照旧是单击，加选时点空白处保持选中）。
      if (!hit)
        return ctrl && !hidden ? { id: `${DRAWING_HIT}place`, cursor: 'crosshair', drag: marqueeDrag(point) } : null
      const id = `${DRAWING_HIT}${hit.drawing.id}`
      if (hit.drawing.locked || locked) return { id, cursor: 'default' }
      // 手指按在没选中的图形上（连它的手柄）：不扣住图表，滑动平移，点一下才选中（上游 #35）。
      if (pointer !== 'mouse' && !isSelected(hit.drawing.id)) return { id, cursor: 'pointer' }
      if (edge) {
        const cursorOfEdge =
          edge.col != null && edge.row != null ? 'default' : edge.col != null ? 'ew-resize' : 'ns-resize'
        return { id, cursor: cursorOfEdge, drag: dragFor(hit, point) }
      }
      // 照 TradingView：锚点一按就能拖；图形本身要先选中才能整体拖，没选中时按住拖是平移图表。
      if (hit.mode.hit === 'handle')
        return { id, cursor: anchorCursor(hit.pts[hit.mode.handleIndex] ?? point, hit.pts), drag: dragFor(hit, point) }
      return isSelected(hit.drawing.id) ? { id, cursor: 'move', drag: dragFor(hit, point) } : { id, cursor: 'pointer' }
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
        const chosen = isSelected(d.id)
        const fixed = locked || d.locked === true
        // 悬停也显示锚点（照 TradingView）；锁定的、拿着工具时不给悬停反馈。
        const isHovered = hovered?.id === d.id && !fixed
        const active = chosen || (isHovered && !spec)
        const scene = sceneOf(d, pts, {
          w,
          h,
          coords,
          selected: active && !fixed,
          hovered: isHovered,
          textSelected: chosen,
          tableUi: d.kind === 'table' && chosen && tableUi?.id === d.id ? tableUi : null,
        })
        drawScene(ctx, scene, {
          fontFamily,
          anchors: { fillAt, selected: chosen, hovered: isHovered ? hovered!.anchor : -1 },
          onAsyncLoad: redraw,
        })
        if (chosen && fixed)
          drawScene(ctx, sceneLockedAnchors(pts, d.style.color), {
            fontFamily,
            anchors: { fillAt, selected: true },
          })
      }
      const preview = previewScene()
      if (preview) drawScene(ctx, preview, { fontFamily, anchors: { fillAt, selected: false } })
      if (marquee) {
        const x = Math.min(marquee.x0, marquee.x1)
        const y = Math.min(marquee.y0, marquee.y1)
        const bw = Math.abs(marquee.x1 - marquee.x0)
        const bh = Math.abs(marquee.y1 - marquee.y0)
        ctx.fillStyle = MARQUEE_FILL
        ctx.fillRect(x, y, bw, bh)
        ctx.strokeStyle = MARQUEE_STROKE
        ctx.lineWidth = 1
        ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(bw), Math.round(bh))
      }
      ctx.restore()
    },
  }
}
