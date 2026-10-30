// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartLabelId } from '../model/labels'
import type { ButtonsMode, ChartColors } from '../model/types'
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
  paint(colors: ChartColors): void
  /** 宿主换了界面文字：就地重写按钮的提示与读屏名。 */
  relabel(): void
  sync(state: NavState): void
  dispose(): void
}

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

  function mount(): HTMLDivElement {
    const element = createGroup(text('nav.group'))
    buttons.length = 0
    const add = (id: ChartLabelId, svg: string, run: () => void) => {
      const button = createButton(text(id), svg, BUTTON.nav, run, actions.enter)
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
    if (colors) paintGroup(element, colors)
    return element
  }

  return {
    relabel() {
      group?.setAttribute('aria-label', text('nav.group'))
      for (const [button, id] of buttons) setLabel(button, text(id))
    },
    paint(next) {
      colors = next
      if (group) paintGroup(group, next)
    },
    sync(state) {
      if (state.mode === 'hidden') {
        group?.remove()
        group = null
        return
      }
      group ??= mount()
      group.style.left = `${state.center}px`
      group.style.bottom = `${state.bottom}px`
      showGroup(group, state.data && (state.mode === 'always' || state.hover))
    },
    dispose() {
      group?.remove()
      group = null
    },
  }
}
