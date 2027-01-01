// SPDX-License-Identifier: AGPL-3.0-only
import { readableOn, withAlpha, labelColors } from '../render/canvas'
import type { ChartColors } from '../model/types'

// 图上按钮的共用部分（导航按钮、窗格按钮）：线条图标、按钮与成组的底的样子。颜色都来自 ChartColors，跟着图表的主题走。
// 按钮是图表根元素里的 DOM（不是画布），所以键盘、读屏、测试都认得到；指针移到按钮上时十字线由外面藏起。

const icon = (paths: string) =>
  `<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`

export const ICONS = {
  zoomIn: icon('<path d="M3.5 8h9M8 3.5v9"/>'),
  zoomOut: icon('<path d="M3.5 8h9"/>'),
  scrollLeft: icon('<path d="M10 3.5L5.5 8l4.5 4.5"/>'),
  scrollRight: icon('<path d="M6 3.5L10.5 8 6 12.5"/>'),
  reset: icon('<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v3h-3"/>'),
  moveUp: icon('<path d="M8 12.5v-9M4 7.5l4-4 4 4"/>'),
  moveDown: icon('<path d="M8 3.5v9M4 8.5l4 4 4-4"/>'),
  collapse: icon('<path d="M4 10.5l4-4 4 4"/>'),
  expand: icon('<path d="M4 6.5l4 4 4-4"/>'),
  maximize: icon('<path d="M9.5 3H13v3.5M13 3L9 7M6.5 13H3V9.5M3 13l4-4"/>'),
  restore: icon('<path d="M13 6.5H9.5V3M13 3L9.5 6.5M3 9.5h3.5V13M3 13l3.5-3.5"/>'),
} as const

/** 按钮边长（CSS 像素）：导航按钮要好点，窗格按钮要放进细条（28px）里与图例（一行 18px）对齐。按钮之间的缝、成组的底的内边距与圆角。 */
export const BUTTON = { nav: 26, pane: 20, gap: 1, padding: 2, radius: 6 }

const FADE = 'opacity 150ms cubic-bezier(.22,1,.36,1)'

/** 一个图标按钮：label 同时是 aria-label 与悬停提示；点了调 onClick，指针移上去调 onEnter（外面藏起十字线）。 */
export function createButton(
  label: string,
  svg: string,
  size: number,
  onClick: () => void,
  onEnter: () => void,
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.tabIndex = -1
  button.innerHTML = svg
  setLabel(button, label)
  button.style.cssText = `width:${size}px;height:${size}px;padding:0;display:grid;place-items:center;border:0;border-radius:${BUTTON.radius}px;background:transparent;cursor:pointer;transition:background 120ms,color 120ms`
  button.addEventListener('click', onClick)
  button.addEventListener('pointerenter', onEnter)
  return button
}

export function setLabel(button: HTMLButtonElement, label: string) {
  button.title = label
  button.setAttribute('aria-label', label)
}

/**
 * 浮动按钮底板的影子：深底上 0 2px 8px 35% 黑（原来的值）；亮底（浅色主题，按底色的明度判断，跟 readableOn 同一条线）上收成 0 1px 4px 12% 黑，
 * 浅底上 35% 的黑影是一圈脏边（KATANAview #2734 对照 TradingView 浅色图表：浮动工具条只有一层很淡的影子）。
 */
export const floatShadow = (background: string): string =>
  readableOn(background) === '#ffffff' ? '0 2px 8px rgba(0,0,0,.35)' : '0 1px 4px rgba(0,0,0,.12)'

/** 成组的底：圆角底板，一排按钮。放哪、显不显示由外面定（absolute，可见时淡入）。 */
export function createGroup(label: string): HTMLDivElement {
  const group = document.createElement('div')
  group.setAttribute('role', 'toolbar')
  group.setAttribute('aria-label', label)
  group.style.cssText = `position:absolute;display:flex;align-items:center;gap:${BUTTON.gap}px;padding:${BUTTON.padding}px;border-radius:${BUTTON.radius + BUTTON.padding}px;opacity:0;pointer-events:none;transition:${FADE}`
  return group
}

/** 按钮的颜色：字用坐标轴文字色，指到时提亮并垫一层白色透明度；不能点（到头了）的压暗。 */
export function paintGroup(group: HTMLElement, colors: ChartColors, opacity = 1) {
  const label = labelColors(colors)
  group.style.background = opacity < 1 ? withAlpha(label.background, opacity) : label.background
  group.style.border = `1px solid ${colors.axisLine}`
  group.style.boxShadow = floatShadow(colors.background)
  const hover = withAlpha(label.text, 0.1)
  for (const button of group.querySelectorAll('button')) {
    button.style.color = colors.text
    button.onpointerenter = () => {
      if (button.disabled) return
      button.style.background = hover
      button.style.color = label.text
    }
    button.onpointerleave = () => {
      button.style.background = 'transparent'
      button.style.color = colors.text
    }
  }
}

/** 显示 / 藏起一组按钮：藏起时不接指针、不进 Tab 顺序。 */
export function showGroup(group: HTMLElement, shown: boolean) {
  if (group.dataset.shown === String(shown)) return
  group.dataset.shown = String(shown)
  group.style.opacity = shown ? '1' : '0'
  group.style.pointerEvents = shown ? 'auto' : 'none'
  group.setAttribute('aria-hidden', String(!shown))
  for (const button of group.querySelectorAll('button')) button.tabIndex = shown ? 0 : -1
}
