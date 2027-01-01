// SPDX-License-Identifier: AGPL-3.0-only
import { MOTION } from '../motion/motion'
import type { ChartLabelId } from '../model/labels'
import type { ButtonsMode, ChartColors, LegendBox } from '../model/types'
import { BUTTON, createButton, createGroup, ICONS, paintGroup, setLabel, showGroup } from './button-kit'

// 导航按钮（照 TradingView 的 Canvas › Buttons，2026-10-10 读自帮助中心「How to configure your Supercharts」：
// 「Navigation buttons are located at the bottom of the chart. They help you zoom in or out, scroll to the left or to the right,
// or reset the chart view.」）：图下方居中一排五个——缩小、放大、向左滚、向右滚、重置视图；显示方式总是 / 悬停 / 隐藏。
// 帮助页没写悬停算指针在哪、按钮摆多高、点一下滚多远，下面是我们定的：指针在图上就显示（触屏、键盘焦点见 engagement.ts），摆在最后一格的时间轴上方 12px，
// 一次滚一屏的四分之一（动作在 chart-view.ts）。「隐藏」时按钮不在 DOM 里。

/** 离时间轴 12px（跟「回到最新」一样）。 */
export const NAV_GAP = 12

export type NavActions = {
  /** 缩放：factor 大于 1 是放大。 */
  zoom(factor: number): void
  /** 往更早（-1）或更新（1）滚一段。 */
  scroll(direction: -1 | 1): void
  reset(): void
  invalidate(): void
  /** 指针移到按钮上（外面藏起十字线）。 */
  enter(): void
}

export type NavState = {
  mode: ButtonsMode
  /** 人在图上：指针在图上、手指刚碰过、或键盘焦点在图上（engagement.ts）。 */
  hover: boolean
  /** 有 K 线可操作。 */
  data: boolean
  /** 绘图区的水平中线离图表左边多远、按钮组离图表底边多远（CSS 像素）。 */
  center: number
  bottom: number
}

export type NavButtons = {
  held(): ChartLabelId | null
  paint(colors: ChartColors): void
  /** 宿主换了界面文字：就地重写按钮的提示与读屏名。 */
  relabel(): void
  sync(state: NavState): void
  /**
   * 按钮组此刻盖在图上的矩形（相对图表左上角的 CSS 像素，chartHeight 是图表的高）；藏起或「隐藏」时是 null。
   * 按钮是 DOM、盖在画布上，画在上层画布的悬停牌据此躲开它（见 render/frame.ts 的 covers）。按常量算，不读 DOM 的尺寸（每帧都问，不触发排版）。
   */
  cover(chartHeight: number): LegendBox | null
  dispose(): void
}

/** 五个按钮；成组的底的宽高 = 按钮 + 缝 + 内边距 + 1px 的边（box-sizing 是 content-box，见 button-kit.ts 的 createGroup）。 */
// 跟图上标注底色保持相同通透度（render/study-marks.ts）。
const NAV_OPACITY = 0.86
const NAV_COUNT = 5
const GROUP_WIDTH = NAV_COUNT * BUTTON.nav + (NAV_COUNT - 1) * BUTTON.gap + 2 * BUTTON.padding + 2
const GROUP_HEIGHT = BUTTON.nav + 2 * BUTTON.padding + 2
/** 从绘图区底边到导航按钮上沿，悬停时也按此高度让位，避免移入图表引起价格轴跳动。 */
export const NAV_INSET = NAV_GAP + GROUP_HEIGHT

/** 放大 / 缩小一次的倍数：跟键盘 Ctrl+↑ / Ctrl+↓ 一样。 */
export const NAV_ZOOM = 1.25

export function createNavButtons(
  root: HTMLElement,
  text: (id: ChartLabelId) => string,
  actions: NavActions,
): NavButtons {
  let group: HTMLDivElement | null = null
  const buttons: [HTMLButtonElement, ChartLabelId][] = []
  let colors: ChartColors | null = null
  let shown: { center: number; bottom: number } | null = null

  let held: ChartLabelId | null = null
  let cancel: (() => void) | undefined

  function repeat(button: HTMLButtonElement, id: ChartLabelId) {
    button.style.touchAction = 'none'
    button.style.userSelect = 'none'
    let suppress = false
    button.addEventListener(
      'click',
      (event) => {
        if (suppress && event.detail) event.stopImmediatePropagation()
      },
      true,
    )
    button.addEventListener('contextmenu', (event) => event.preventDefault())
    button.addEventListener('pointerdown', (event) => {
      if (!event.isPrimary || event.button !== 0) return
      cancel?.()
      suppress = false
      button.setPointerCapture(event.pointerId)
      const controller = new AbortController()
      const options = { signal: controller.signal }
      const timer = window.setTimeout(() => {
        held = id
        suppress = true
        actions.invalidate()
      }, MOTION.scrollTweenMs)
      const stop = () => {
        clearTimeout(timer)
        controller.abort()
        held = null
        cancel = undefined
      }
      cancel = stop
      const release = (e: PointerEvent) => {
        if (e.pointerId === event.pointerId) stop()
      }
      button.addEventListener('pointerup', release, options)
      button.addEventListener('pointercancel', release, options)
      button.addEventListener('lostpointercapture', release, options)
      window.addEventListener('blur', stop, options)
      document.addEventListener('visibilitychange', stop, options)
    })
  }

  function mount(): HTMLDivElement {
    const element = createGroup(text('nav.group'))
    buttons.length = 0
    const add = (id: ChartLabelId, svg: string, run: () => void) => {
      const button = createButton(text(id), svg, BUTTON.nav, run, actions.enter)
      if (id !== 'nav.reset') repeat(button, id)
      buttons.push([button, id])
      element.append(button)
    }
    add('nav.zoomOut', ICONS.zoomOut, () => actions.zoom(1 / NAV_ZOOM))
    add('nav.zoomIn', ICONS.zoomIn, () => actions.zoom(NAV_ZOOM))
    add('nav.scrollLeft', ICONS.scrollLeft, () => actions.scroll(-1))
    add('nav.scrollRight', ICONS.scrollRight, () => actions.scroll(1))
    add('nav.reset', ICONS.reset, actions.reset)
    element.style.transform = 'translateX(-50%)'
    root.append(element)
    if (colors) paintGroup(element, colors, NAV_OPACITY)
    return element
  }

  return {
    held: () => held,
    relabel() {
      group?.setAttribute('aria-label', text('nav.group'))
      for (const [button, id] of buttons) setLabel(button, text(id))
    },
    paint(next) {
      colors = next
      if (group) paintGroup(group, next, NAV_OPACITY)
    },
    sync(state) {
      if (state.mode === 'hidden') {
        cancel?.()
        group?.remove()
        group = null
        shown = null
        return
      }
      group ??= mount()
      group.style.left = `${state.center}px`
      group.style.bottom = `${state.bottom}px`
      const visible = state.data && (state.mode === 'always' || state.hover)
      if (!visible) cancel?.()
      shown = visible ? { center: state.center, bottom: state.bottom } : null
      showGroup(group, visible)
    },
    cover(chartHeight) {
      if (!shown) return null
      return {
        left: shown.center - GROUP_WIDTH / 2,
        top: chartHeight - shown.bottom - GROUP_HEIGHT,
        width: GROUP_WIDTH,
        height: GROUP_HEIGHT,
      }
    },
    dispose() {
      cancel?.()
      group?.remove()
      group = null
      shown = null
    },
  }
}
