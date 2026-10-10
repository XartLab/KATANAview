import type { ChartModel } from '../model/chart-model'
import { paneAt, resizePanes, separatorAt } from '../model/panes'
import type { ChartMouseEvent } from '../model/types'
import { VelocityTracker } from '../motion/motion'
import type { ChartPrimitive, PrimitiveDrag, PrimitiveHit } from '../primitives/primitive'
import type { Layout } from '../render/frame'
import { wheelAction, wheelPixels, WheelResidue } from './wheel'

// 指针与滚轮（照 TradingView）：拖图平移（竖直拖动转手动价格轴）、拖价格轴（左右两边）拉伸、拖时间轴缩放、拖分隔线调窗格高度；
// 双击价格轴回自动（锁着价格与 K 线比例的主图价格轴是重新贴合再锁）、双击时间轴复位、双击分隔线恢复默认高度；
// 图表区域里的单击 / 双击发事件。
// 按在能拖的可画层上（价格线开了 draggable）就拖它，不平移图表（照 TradingView 拖委托线、告警线）；Esc 取消。
// 滚轮与触控板照 OpenMarket 分开处理（换算在 wheel.ts）。这里只把输入翻译成对视图的操作，状态与画法在 chart-view.ts。
// 坐标一进来就换成相对绘图区（减掉左价格轴的宽），x 小于 0 是左价格轴。

/** 视图给输入处理的操作。 */
export type InteractionHost = {
  model: ChartModel
  layout: Layout
  overlay: HTMLCanvasElement
  primitives(): readonly ChartPrimitive[]
  moveCrosshair(x: number, y: number): void
  /** 指针离开图表：藏起十字线与分隔线高亮。 */
  leave(): void
  setHoverSeparator(index: number): void
  invalidate(): void
  stopMotion(): void
  zoomTo(spacing: number): void
  /** 当前要缩放到的间距（缩放动画中是目标值）。 */
  zoomBase(): number
  cancelZoom(): void
  animateReset(): void
  fling(velocity: number): void
  /** 触控板横滑了一下：价格轴的包络再保持一会儿。 */
  wheelPanned(): void
  click(event: ChartMouseEvent): void
  dblClick(event: ChartMouseEvent): void
}

/**
 * price：主价格轴（左边或右边，管全部窗格）；secondary：副价格轴（在主价格轴的另一边，只有主图那一格的那一段，下面几格的
 * 那一边是空的，算 corner）。
 */
export type Region = 'pane' | 'price' | 'secondary' | 'time' | 'corner' | 'separator'

const VERTICAL_DEAD_ZONE = 6
/** 按下后挪过 3px 以上的松手不算单击。 */
const CLICK_SLOP = 3
const CURSORS: Record<Region, string> = {
  pane: 'crosshair',
  price: 'ns-resize',
  secondary: 'ns-resize',
  time: 'ew-resize',
  corner: 'default',
  separator: 'row-resize',
}
const LAYERS = ['top', 'normal', 'bottom'] as const

type Drag =
  | { kind: 'pan'; pane: number; x: number; y: number; dy: number; vertical: boolean; moved: boolean }
  | { kind: 'price'; pane: number; x: number; y: number }
  | { kind: 'secondary'; x: number; y: number }
  | { kind: 'time'; x: number; y: number }
  | { kind: 'separator'; index: number; y: number; stretches: number[]; heights: number[] }
  | { kind: 'primitive'; pane: number; handle: PrimitiveDrag; x: number; y: number; moved: boolean }

export type Interaction = {
  /** 正在拖图平移（拖动中价格轴走包络）。 */
  panning(): boolean
  /** x 相对绘图区左边（左价格轴里是负的），y 相对图表顶边。 */
  region(x: number, y: number): Region
  /** y 所在的窗格序号；落在分隔线上算上面那格。 */
  paneAt(y: number): number
  dispose(): void
}

export function attachInteraction(host: InteractionHost): Interaction {
  const { model, layout, overlay } = host
  const tracker = new VelocityTracker()
  const residue = new WheelResidue()
  let drag: Drag | null = null
  let press: { x: number; y: number; moved: boolean } | null = null
  /** 鼠标下面命中的可画层（悬停时的鼠标样式）。 */
  let hovered: PrimitiveHit | null = null
  let ctrlHeld = false
  const windows = /win/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
      navigator.platform ||
      '',
  )

  const region = (x: number, y: number): Region => {
    const right = x >= layout.paneWidth
    if (y >= layout.paneHeight) return right || x < 0 ? 'corner' : 'time'
    if (model.panes.length > 1 && separatorAt(model.boxes(), y) >= 0) return 'separator'
    if (x < 0) return column('left', y)
    return right ? column('right', y) : 'pane'
  }

  /** 某一边那一列价格轴里 y 处是什么：主价格轴在的那一边是 price；另一边只有主图那一格有副价格轴。 */
  const column = (side: 'left' | 'right', y: number): Region =>
    model.mainSide() === side ? 'price' : model.secondaryScale() && paneIndex(y) === 0 ? 'secondary' : 'corner'

  /** y 所在的窗格；落在分隔线上算上面那格。 */
  const paneIndex = (y: number) => {
    const index = paneAt(model.boxes(), y)
    return index >= 0 ? index : Math.max(0, model.panes.findIndex((pane) => y < pane.box.top) - 1)
  }

  /** 指针在哪：x 相对绘图区（左价格轴右边），y 相对图表顶部。 */
  const local = (event: { clientX: number; clientY: number }) => {
    const rect = overlay.getBoundingClientRect()
    return { x: event.clientX - rect.left - layout.leftWidth, y: event.clientY - rect.top }
  }

  /** 鼠标下面的可画层：从最上层、最后挂上的往下找，第一个命中的算。 */
  function hitAt(x: number, y: number): PrimitiveHit | null {
    const pane = model.panes[paneIndex(y)]
    if (!pane) return null
    const primitives = host.primitives()
    for (const layer of LAYERS) {
      for (let k = primitives.length - 1; k >= 0; k--) {
        const primitive = primitives[k]
        if (!primitive.hitTest || (primitive.layer ?? 'normal') !== layer || (primitive.pane ?? 'main') !== pane.id)
          continue
        const hit = primitive.hitTest(x, y - pane.box.top)
        if (hit) return hit
      }
    }
    return null
  }

  /** 图表区域里某点的单击 / 双击事件；坐标轴、分隔线上返回 null。 */
  function mouseEvent(x: number, y: number): ChartMouseEvent | null {
    if (region(x, y) !== 'pane') return null
    const logical = model.time.indexAt(x)
    const index = Math.round(logical)
    const bar =
      model.display.length > 0 && index >= 0 && index < model.display.length ? (model.raw[index] ?? null) : null
    const pane = model.panes[paneIndex(y)] ?? null
    return {
      x,
      y,
      logical,
      index: bar ? index : null,
      time: bar?.time ?? null,
      bar,
      pane: pane?.id ?? null,
      price: pane ? pane.price.priceAt(y - pane.box.top) : null,
      hovered: hitAt(x, y)?.id ?? null,
    }
  }

  overlay.addEventListener('pointermove', (event) => {
    const point = local(event)
    if (press && Math.hypot(point.x - press.x, point.y - press.y) > CLICK_SLOP) press.moved = true
    if (!drag) {
      const where = region(point.x, point.y)
      hovered = where === 'pane' ? hitAt(point.x, point.y) : null
      overlay.style.cursor = hovered?.cursor ?? CURSORS[where]
      host.setHoverSeparator(where === 'separator' ? separatorAt(model.boxes(), point.y) : -1)
      host.moveCrosshair(point.x, point.y)
      return
    }
    if (drag.kind === 'separator') {
      model.setStretches(resizePanes(drag.stretches, drag.heights, drag.index, point.y - drag.y))
      host.invalidate()
      return
    }
    if (drag.kind === 'primitive') {
      if (!drag.moved && Math.hypot(point.x - drag.x, point.y - drag.y) <= CLICK_SLOP) return
      drag.moved = true
      const pane = model.panes[drag.pane]
      drag.handle.move(point.x, Math.max(0, Math.min(pane.box.height, point.y - pane.box.top)))
      host.moveCrosshair(point.x, point.y)
      host.invalidate()
      return
    }
    const dx = point.x - drag.x
    const dy = point.y - drag.y
    drag.x = point.x
    drag.y = point.y
    if (drag.kind === 'pan') {
      if (dx !== 0) drag.moved = true
      model.time.pan(dx)
      tracker.add(point.x, event.timeStamp)
      const scale = model.panes[drag.pane].price
      drag.dy += dy
      if (!drag.vertical && Math.abs(drag.dy) > VERTICAL_DEAD_ZONE) {
        drag.vertical = true
        scale.shift(drag.dy)
      } else if (drag.vertical) scale.shift(dy)
      host.moveCrosshair(point.x, point.y)
    } else if (drag.kind === 'price') model.stretchPane(drag.pane, Math.exp(dy * 0.004))
    else if (drag.kind === 'secondary') model.secondaryScale()?.stretch(Math.exp(dy * 0.004))
    else {
      host.cancelZoom()
      model.time.setSpacing(model.time.barSpacing * Math.exp(dx * 0.004))
    }
    host.invalidate()
  })

  overlay.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    const point = local(event)
    press = { x: point.x, y: point.y, moved: false }
    const where = region(point.x, point.y)
    if (where === 'corner') return
    host.stopMotion()
    tracker.reset()
    tracker.add(point.x, event.timeStamp)
    overlay.setPointerCapture(event.pointerId)
    if (where === 'separator') {
      drag = {
        kind: 'separator',
        index: separatorAt(model.boxes(), point.y),
        y: point.y,
        stretches: model.panes.map((pane) => pane.stretch),
        heights: model.panes.map((pane) => pane.box.height),
      }
      return
    }
    if (where === 'time') {
      drag = { kind: 'time', x: point.x, y: point.y }
      return
    }
    if (where === 'secondary') {
      drag = { kind: 'secondary', x: point.x, y: point.y }
      return
    }
    const pane = paneIndex(point.y)
    const hit = where === 'pane' ? hitAt(point.x, point.y) : null
    if (hit?.drag) {
      drag = { kind: 'primitive', pane, handle: hit.drag, x: point.x, y: point.y, moved: false }
      return
    }
    drag =
      where === 'price'
        ? { kind: 'price', pane, x: point.x, y: point.y }
        : { kind: 'pan', pane, x: point.x, y: point.y, dy: 0, vertical: false, moved: false }
    if (where === 'pane') overlay.style.cursor = 'grabbing'
  })

  const endDrag = (event: PointerEvent) => {
    if (!drag) return
    if (overlay.hasPointerCapture(event.pointerId)) overlay.releasePointerCapture(event.pointerId)
    if (drag.kind === 'primitive' && drag.moved) {
      if (event.type === 'pointerup') drag.handle.end()
      else drag.handle.cancel()
    }
    // 松手时还在甩：照 OpenMarket 带惯性滑一段。
    if (drag.kind === 'pan' && event.type === 'pointerup') host.fling(tracker.velocity(event.timeStamp))
    drag = null
    host.invalidate()
    const point = local(event)
    overlay.style.cursor = CURSORS[region(point.x, point.y)]
  }
  overlay.addEventListener('pointerup', endDrag)
  overlay.addEventListener('pointercancel', endDrag)
  overlay.addEventListener('pointerleave', () => {
    if (!drag) host.leave()
  })

  overlay.addEventListener('click', (event) => {
    if (press?.moved) return
    const point = local(event)
    const info = mouseEvent(point.x, point.y)
    if (info) host.click(info)
  })

  overlay.addEventListener('dblclick', (event) => {
    const point = local(event)
    const where = region(point.x, point.y)
    if (where === 'pane') {
      const info = mouseEvent(point.x, point.y)
      if (info) host.dblClick(info)
      return
    }
    if (where === 'price') model.resetPane(paneIndex(point.y))
    else if (where === 'secondary') model.secondaryScale()?.setOptions({ autoScale: true })
    else if (where === 'time') host.animateReset()
    else if (where === 'separator') model.resetStretches()
    else return
    host.invalidate()
  })

  overlay.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      const point = local(event)
      const where = region(point.x, point.y)
      if (where === 'price')
        model.stretchPane(
          paneIndex(point.y),
          Math.exp(wheelPixels(event.deltaY, event.deltaMode, layout.height) * 0.002),
        )
      else if (where === 'secondary')
        model.secondaryScale()?.stretch(Math.exp(wheelPixels(event.deltaY, event.deltaMode, layout.height) * 0.002))
      else {
        const action = wheelAction(event, { ctrlHeld, windows, page: layout.height, now: event.timeStamp, residue })
        if (action.kind === 'pan') {
          host.stopMotion()
          model.time.pan(-action.dx)
          host.wheelPanned()
        } else if (action.kind === 'zoom') host.zoomTo(host.zoomBase() * action.factor)
      }
      host.moveCrosshair(point.x, point.y)
      host.invalidate()
    },
    { passive: false },
  )

  // 记住 Ctrl 是不是真按着：触控板捏合也报 ctrlKey，靠这个区分（照 OpenMarket）。
  const onKey = (event: KeyboardEvent) => {
    ctrlHeld = event.ctrlKey
    // 拖着可画层时按 Esc：放回原处。
    if (event.type === 'keydown' && event.key === 'Escape' && drag?.kind === 'primitive') {
      if (drag.moved) drag.handle.cancel()
      drag = null
      host.invalidate()
    }
  }
  const onBlur = () => {
    ctrlHeld = false
  }
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', onKey)
  window.addEventListener('blur', onBlur)

  return {
    panning: () => drag?.kind === 'pan' && drag.moved,
    region,
    paneAt: paneIndex,
    dispose() {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', onBlur)
    },
  }
}
