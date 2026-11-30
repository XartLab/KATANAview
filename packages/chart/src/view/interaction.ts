// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartModel } from '../model/chart-model'
import { paneAt, resizePanes, separatorAt } from '../model/panes'
import type { ChartMouseEvent, PointerKind } from '../model/types'
import { VelocityTracker } from '../motion/motion'
import type { ChartPrimitive, PrimitiveDrag, PrimitiveHit } from '../primitives/primitive'
import type { Layout } from '../render/frame'
import { wheelAction, wheelPixels, WheelResidue } from './wheel'

// 指针与滚轮（照 TradingView）：拖图平移（竖直拖动转手动价格轴）、拖价格轴（左右两边）拉伸、拖时间轴缩放、拖分隔线调窗格高度；
// 双击价格轴回自动（锁着价格与 K 线比例的主图价格轴是重新贴合再锁）、双击时间轴复位、双击分隔线恢复默认高度；
// 图表区域里的单击 / 双击发事件。
// 按在能拖的可画层上（价格线开了 draggable）就拖它，不平移图表（照 TradingView 拖委托线、告警线）；Esc 取消。
// 手指与笔：单击在抬起时自己判（不靠浏览器的 click），要按下到抬起挪动不超过 TAP_SLOP；按了多久放在事件的 pressMs 里，由订阅者自己判（画图层按 240ms 不选中）；命中范围比鼠标宽
// （由可画层按 hitTest 的 pointer 参数定）；拖着可画层（含放置绘图点）时再来第二根手指，可画层要取消的就取消，
// 所有手指抬起之前图表不平移（这里没有双指缩放，所以只是「不动」）。
// 收成细条的窗格（折叠、别的格最大化了）高度是定的：它的分隔线不能拖、价格轴不响应、里面的可画层点不到、拖图不挪它的价格轴。
// 滚轮与触控板照 OpenMarket 分开处理（换算在 wheel.ts）。这里只把输入翻译成对视图的操作，状态与画法在 chart-view.ts。
// 坐标一进来就换成相对绘图区（减掉左价格轴的宽），x 小于 0 是左价格轴。

/** 视图给输入处理的操作。 */
export type InteractionHost = {
  model: ChartModel
  layout: Layout
  overlay: HTMLCanvasElement
  primitives(): readonly ChartPrimitive[]
  /** 鼠标在绘图区里（没有压在可画层上）时的指针样式，随光标选项变：十字、圆点、箭头。 */
  paneCursor(): string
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
  /** 鼠标中键在绘图区里点了一下（按下和松手没挪过 CLICK_SLOP）；坐标轴上不发。 */
  middleClick(event: ChartMouseEvent): void
}

/**
 * price：主价格轴（左边或右边，管全部窗格）；secondary：副价格轴（在主价格轴的另一边，只有主图那一格的那一段，下面几格的
 * 那一边是空的，算 corner）。
 */
export type Region = 'pane' | 'price' | 'secondary' | 'time' | 'corner' | 'separator'

const VERTICAL_DEAD_ZONE = 6
/** 按下后挪过 3px 以上的松手不算单击（鼠标）。 */
const CLICK_SLOP = 3
/**
 * 手指与笔：按下后挪过 10px 以上的松手不算单击（是滑动）。10px 取自 lightweight-charts-drawing 0.11.0 的 TAP_SLOP
 * （changelog #35：「released within 10 px of the press」），2026-11-29 读；手指比鼠标抖。
 */
const TAP_SLOP = 10
/** 绘图区（pane）的指针由 host.paneCursor() 给，这里是其余几块。 */
const CURSORS: Record<Exclude<Region, 'pane'>, string> = {
  price: 'ns-resize',
  secondary: 'ns-resize',
  time: 'ew-resize',
  corner: 'default',
  separator: 'row-resize',
}
const LAYERS = ['top', 'normal', 'bottom'] as const

type Drag =
  | { kind: 'pan'; pane: number; x: number; y: number; dy: number; vertical: boolean; moved: boolean; button?: 2 }
  | { kind: 'price'; pane: number; x: number; y: number }
  | { kind: 'secondary'; x: number; y: number }
  | { kind: 'time'; x: number; y: number }
  | { kind: 'separator'; index: number; y: number; stretches: number[]; heights: number[] }
  | { kind: 'primitive'; pane: number; handle: PrimitiveDrag; x: number; y: number; moved: boolean; pointerId: number }

export type Interaction = {
  /** 正在拖图平移（拖动中价格轴走包络）。 */
  panning(): boolean
  /** x 相对绘图区左边（左价格轴里是负的），y 相对图表顶边。 */
  region(x: number, y: number): Region
  /** y 所在的窗格序号；落在分隔线上算上面那格。 */
  paneAt(y: number): number
  /** (x, y) 处命中的可画层的 id；x 相对绘图区左边、y 相对图表顶边，不在绘图区或没命中是 null。 */
  hitId(x: number, y: number): string | null
  /** 光标选项变了：鼠标停在图上没动也按新的样子换指针（拖着时不换，松手时换）。 */
  refreshCursor(): void
  dispose(): void
}

export function attachInteraction(host: InteractionHost): Interaction {
  const { model, layout, overlay } = host
  const tracker = new VelocityTracker()
  const residue = new WheelResidue()
  let drag: Drag | null = null
  let press: { x: number; y: number; moved: boolean; time: number; pointer: PointerKind } | null = null
  /** 按在overlay上还没抬起的手指与笔（PointerEvent.pointerId）。 */
  const touches = new Set<number>()
  /** 第二根手指按下过：所有手指抬起前图表不平移。 */
  let held = false
  /** 拖动的可画层已经包办了这次按下到抬起（PrimitiveDrag.releases）：紧跟着的单击事件不发。 */
  let suppressClick = false
  /** 鼠标下面命中的可画层（悬停时的鼠标样式）。 */
  let hovered: PrimitiveHit | null = null
  /** 悬停的命中变了就告诉所有可画层（只在 id 变的时候）。 */
  function setHovered(next: PrimitiveHit | null) {
    const before = hovered?.id ?? null
    hovered = next
    const after = next?.id ?? null
    if (before === after) return
    for (const primitive of host.primitives()) primitive.hoverChanged?.(after)
  }
  /** 指针最后在图上的位置（相对绘图区）；不在图上是 null。 */
  let pointer: { x: number; y: number } | null = null
  let ctrlHeld = false
  /** 正在补发右键菜单事件（见 contextmenu 的处理）。 */
  let replaying = false
  const windows = /win/i.test(
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
      navigator.platform ||
      '',
  )

  /** 第 k 条分隔线能不能拖：两边有收成细条的格就不能。 */
  const separatorIndex = (y: number) => {
    const k = separatorAt(model.boxes(), y)
    return k >= 0 && !model.panes[k].collapsed && !model.panes[k + 1].collapsed ? k : -1
  }

  const region = (x: number, y: number): Region => {
    const right = x >= layout.paneWidth
    if (y >= layout.paneHeight) return right || x < 0 ? 'corner' : 'time'
    if (model.panes.length > 1 && separatorIndex(y) >= 0) return 'separator'
    if (x < 0) return column('left', y)
    return right ? column('right', y) : 'pane'
  }

  /**
   * 某一边那一列价格轴里 y 处是什么：主价格轴在的那一边是 price；另一边只有主图那一格有副价格轴；收成细条的那格没有价格轴。
   */
  const column = (side: 'left' | 'right', y: number): Region => {
    const index = paneIndex(y)
    if (model.panes[index]?.collapsed) return 'corner'
    return model.mainSide() === side ? 'price' : model.secondaryScale() && index === 0 ? 'secondary' : 'corner'
  }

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

  /** 这块区域里的指针样式：绘图区的由光标选项定。 */
  const cursorAt = (where: Region) => (where === 'pane' ? host.paneCursor() : CURSORS[where])

  /** 鼠标下面的可画层：从最上层、最后挂上的往下找，第一个命中的算。 */
  function hitAt(x: number, y: number, pointer: PointerKind = 'mouse'): PrimitiveHit | null {
    const pane = model.panes[paneIndex(y)]
    if (!pane || pane.collapsed) return null
    const primitives = host.primitives()
    for (const layer of LAYERS) {
      for (let k = primitives.length - 1; k >= 0; k--) {
        const primitive = primitives[k]
        if (!primitive.hitTest || (primitive.layer ?? 'normal') !== layer || (primitive.pane ?? 'main') !== pane.id)
          continue
        const hit = primitive.hitTest(x, y - pane.box.top, pointer)
        if (hit) return hit
      }
    }
    return null
  }

  /** 图表区域里某点的单击 / 双击事件；坐标轴、分隔线上返回 null。 */
  function mouseEvent(x: number, y: number, pointer: PointerKind, pressMs: number): ChartMouseEvent | null {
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
      hovered: hitAt(x, y, pointer)?.id ?? null,
      pointer,
      pressMs,
    }
  }

  /** 这次按下到现在（抬起）过了多少毫秒。 */
  const pressedFor = (event: Event) => (press ? Math.max(0, event.timeStamp - press.time) : 0)

  const kindOf = (event: PointerEvent): PointerKind =>
    event.pointerType === 'touch' || event.pointerType === 'pen' ? event.pointerType : 'mouse'

  overlay.addEventListener('pointermove', (event) => {
    // 拖着可画层时，别的手指的移动不算。
    if (drag?.kind === 'primitive' && kindOf(event) !== 'mouse' && event.pointerId !== drag.pointerId) return
    const point = local(event)
    pointer = point
    if (press && Math.hypot(point.x - press.x, point.y - press.y) > (press.pointer === 'mouse' ? CLICK_SLOP : TAP_SLOP))
      press.moved = true
    if (!drag) {
      const where = region(point.x, point.y)
      setHovered(where === 'pane' ? hitAt(point.x, point.y, kindOf(event)) : null)
      overlay.style.cursor = hovered?.cursor ?? cursorAt(where)
      host.setHoverSeparator(where === 'separator' ? separatorIndex(point.y) : -1)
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
      const pane = model.panes[drag.pane]
      drag.dy += dy
      if (!drag.vertical && Math.abs(drag.dy) > VERTICAL_DEAD_ZONE) {
        drag.vertical = true
        if (!pane.collapsed) pane.price.shift(drag.dy)
      } else if (drag.vertical && !pane.collapsed) pane.price.shift(dy)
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
    // 右键拖动平移（OpenMarket 的 Hyperzoom）：只在绘图区、没压在可画层上时；右键单击照旧弹菜单，拖过了不弹（见下面的 contextmenu）。
    if (event.button === 2) {
      const at = local(event)
      if (region(at.x, at.y) !== 'pane' || hitAt(at.x, at.y)) return
      host.stopMotion()
      tracker.reset()
      tracker.add(at.x, event.timeStamp)
      overlay.setPointerCapture(event.pointerId)
      press = { x: at.x, y: at.y, moved: false, time: event.timeStamp, pointer: kindOf(event) }
      drag = { kind: 'pan', pane: paneIndex(at.y), x: at.x, y: at.y, dy: 0, vertical: false, moved: false, button: 2 }
      overlay.style.cursor = 'grabbing'
      return
    }
    if (event.button === 1) {
      // 中键：只记按下的位置，松手（auxclick）时没挪过才算单击；不进拖动，也不让浏览器开自动滚动。
      const at = local(event)
      press = { x: at.x, y: at.y, moved: false, time: event.timeStamp, pointer: kindOf(event) }
      event.preventDefault()
      return
    }
    if (event.button !== 0) return
    const kind = kindOf(event)
    if (kind !== 'mouse') {
      if (event.isPrimary) {
        // 第一根手指：之前漏掉的抬起（被系统吞了）在这里清掉。
        touches.clear()
        held = false
      } else {
        // 第二根手指：拖着可画层时，可画层要取消的取消（放置一半的绘图），然后图表一直不动到所有手指抬起。
        // 没在拖可画层、也没被扣住（held）时照 main 往下走：从这根手指的位置重新起一次平移。
        touches.add(event.pointerId)
        if (drag?.kind === 'primitive') {
          if (drag.handle.cancelOnSecondFinger) {
            drag.handle.cancel()
            if (overlay.hasPointerCapture(drag.pointerId)) overlay.releasePointerCapture(drag.pointerId)
            drag = null
            host.invalidate()
          }
          held = true
          return
        }
        if (held) return
      }
      touches.add(event.pointerId)
    }
    suppressClick = false
    const point = local(event)
    press = { x: point.x, y: point.y, moved: false, time: event.timeStamp, pointer: kind }
    const where = region(point.x, point.y)
    if (where === 'corner') return
    host.stopMotion()
    tracker.reset()
    tracker.add(point.x, event.timeStamp)
    overlay.setPointerCapture(event.pointerId)
    if (where === 'separator') {
      drag = {
        kind: 'separator',
        index: separatorIndex(point.y),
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
    const hit = where === 'pane' ? hitAt(point.x, point.y, kind) : null
    if (hit?.drag) {
      drag = {
        kind: 'primitive',
        pane,
        handle: hit.drag,
        x: point.x,
        y: point.y,
        moved: false,
        pointerId: event.pointerId,
      }
      hit.drag.press?.()
      return
    }
    drag =
      where === 'price'
        ? { kind: 'price', pane, x: point.x, y: point.y }
        : { kind: 'pan', pane, x: point.x, y: point.y, dy: 0, vertical: false, moved: false }
    if (where === 'pane') overlay.style.cursor = 'grabbing'
  })

  const endDrag = (event: PointerEvent) => {
    // 手指与笔的单击在抬起时自己判，不等浏览器合成的 click：Windows 上的 Chromium 滑动之后紧跟的那一下轻点不发 click
    // （2026-11-30 在一台 Windows 机器上用 Playwright 自带的 Chromium 实测：一块只有 touch-action:none 的空 div 上也一样，第二下才有），
    // 真机上就是「滑完点不中图形」。只算一根手指、没第二根按下过、没挪过 TAP_SLOP 的那一下；浏览器随后补来的 click 由 suppressClick 吞掉。
    const tap =
      event.type === 'pointerup' &&
      kindOf(event) !== 'mouse' &&
      event.isPrimary &&
      !held &&
      touches.size === 1 &&
      press !== null &&
      !press.moved
    if (kindOf(event) !== 'mouse') {
      touches.delete(event.pointerId)
      if (touches.size === 0) held = false
      // 拖着可画层时，别的手指抬起不结束它。
      if (drag?.kind === 'primitive' && event.pointerId !== drag.pointerId) return
    }
    if (!drag) return
    if (overlay.hasPointerCapture(event.pointerId)) overlay.releasePointerCapture(event.pointerId)
    if (drag.kind === 'primitive' && (drag.moved || drag.handle.releases)) {
      if (event.type === 'pointerup') {
        const at = local(event)
        drag.handle.end(at.x, at.y - model.panes[drag.pane].box.top)
        suppressClick = drag.handle.releases === true
      } else if (drag.handle.interrupt) drag.handle.interrupt()
      else drag.handle.cancel()
    }
    // 松手时还在甩：照 OpenMarket 带惯性滑一段。
    if (drag.kind === 'pan' && event.type === 'pointerup') host.fling(tracker.velocity(event.timeStamp))
    if (drag.kind === 'pan' && drag.button === 2 && event.type === 'pointerup' && !drag.moved && !drag.vertical) {
      // 右键没拖：补发被压下的右键菜单事件。
      replaying = true
      overlay.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: event.clientX,
          clientY: event.clientY,
          button: 2,
        }),
      )
      replaying = false
    }
    drag = null
    host.invalidate()
    const point = local(event)
    overlay.style.cursor = cursorAt(region(point.x, point.y))
    if (tap && !suppressClick) {
      suppressClick = true
      const info = mouseEvent(point.x, point.y, kindOf(event), pressedFor(event))
      if (info) host.click(info)
    }
  }
  overlay.addEventListener('pointerup', endDrag)
  overlay.addEventListener('pointercancel', endDrag)
  overlay.addEventListener('pointerleave', () => {
    pointer = null
    setHovered(null)
    if (!drag) host.leave()
  })

  // Linux / macOS 的 contextmenu 在按下时就来、Windows 在松手时才来，拖不拖都还不知道：绘图区里的鼠标右键一律先压下，
  // 松手时没拖过再补发一个（endDrag），拖过就不弹。键盘菜单键与触屏长按的 button 不是 2，不拦。
  overlay.addEventListener('contextmenu', (event) => {
    if (replaying || event.button !== 2) return
    const point = local(event)
    if (region(point.x, point.y) !== 'pane' || hitAt(point.x, point.y)) return
    event.preventDefault()
    event.stopPropagation()
  })

  overlay.addEventListener('click', (event) => {
    if (suppressClick) {
      suppressClick = false
      return
    }
    if (press?.moved) return
    const point = local(event)
    const info = mouseEvent(point.x, point.y, press?.pointer ?? 'mouse', pressedFor(event))
    if (info) host.click(info)
  })

  // 中键松手浏览器发 auxclick（button 1），不发 click；按下的位置在 pointerdown 里记下。
  overlay.addEventListener('auxclick', (event) => {
    if (event.button !== 1 || press?.moved) return
    const point = local(event)
    const info = mouseEvent(point.x, point.y, 'mouse', pressedFor(event))
    if (info) host.middleClick(info)
  })

  overlay.addEventListener('dblclick', (event) => {
    const point = local(event)
    const where = region(point.x, point.y)
    if (where === 'pane') {
      const info = mouseEvent(point.x, point.y, press?.pointer ?? 'mouse', pressedFor(event))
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
        const action = wheelAction(event, {
          ctrlHeld,
          windows,
          page: layout.height,
          now: event.timeStamp,
          residue,
          mode: model.options.wheelMode,
        })
        if (action.kind === 'pan') {
          host.stopMotion()
          model.time.pan(-action.dx)
          host.wheelPanned()
        } else if (action.kind === 'zoom') {
          host.zoomTo(host.zoomBase() * action.factor)
          // 两轴同缩（ATAS X 的 ZoomXY）：时间轴放大的同时，鼠标所在窗格的价格范围按同样的倍数收窄（缩小则放宽）。
          if (model.options.wheelMode === 'zoomXY' && where === 'pane')
            model.stretchPane(paneIndex(point.y), 1 / action.factor)
        }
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
    hitId: (x, y) => (region(x, y) === 'pane' ? (hitAt(x, y)?.id ?? null) : null),
    refreshCursor() {
      if (drag) return
      overlay.style.cursor = pointer ? (hovered?.cursor ?? cursorAt(region(pointer.x, pointer.y))) : host.paneCursor()
    },
    dispose() {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', onBlur)
    },
  }
}
