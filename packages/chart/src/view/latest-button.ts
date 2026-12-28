// SPDX-License-Identifier: AGPL-3.0-only
import { labelColors } from '../render/canvas'
import type { ChartLabelId } from '../model/labels'
import type { ChartColors, LegendBox } from '../model/types'
import { floatShadow } from './button-kit'

// 回到最新（照 TradingView 的「滚动到最新的 K 线」）：最新一根滚出视野时在主图右下角淡入，点了平滑滚回去。

/** 离价格轴、时间轴各 12px。 */
const BUTTON = { size: 28, gap: 12 }
const ICON =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 4l4 4-4 4M8.5 4l4 4-4 4"/></svg>'

export type LatestButton = {
  paint(colors: ChartColors): void
  /** 宿主换了界面文字：重写提示与读屏名。 */
  relabel(): void
  /** away：最新一根在不在视野外；axisWidth / axisHeight 决定它离右下角多远。 */
  sync(away: boolean, axisWidth: number, axisHeight: number): void
  /** 按钮此刻盖在图上的矩形（相对图表左上角的 CSS 像素，传图表的宽高）；藏起时是 null。悬停牌据此躲开它，同导航按钮的 cover。 */
  cover(chartWidth: number, chartHeight: number): LegendBox | null
}

/** onEnter：鼠标移上按钮时（外面藏起十字线）。 */
export function createLatestButton(
  root: HTMLElement,
  text: (id: ChartLabelId) => string,
  onClick: () => void,
  onEnter: () => void,
): LatestButton {
  const button = document.createElement('button')
  button.type = 'button'
  const relabel = () => {
    button.title = text('nav.latest')
    button.setAttribute('aria-label', text('nav.latest'))
  }
  relabel()
  button.tabIndex = -1
  button.innerHTML = ICON
  button.style.cssText = `position:absolute;width:${BUTTON.size}px;height:${BUTTON.size}px;padding:0;display:grid;place-items:center;border-radius:50%;cursor:pointer;opacity:0;transform:scale(.85);pointer-events:none;transition:opacity 180ms cubic-bezier(.22,1,.36,1),transform 180ms cubic-bezier(.22,1,.36,1),filter 120ms`
  root.append(button)
  button.addEventListener('click', onClick)
  button.addEventListener('pointerenter', () => {
    onEnter()
    button.style.filter = 'brightness(1.25)'
  })
  button.addEventListener('pointerleave', () => {
    button.style.filter = ''
  })
  let shown = false
  let place = { right: 0, bottom: 0 }

  return {
    relabel,
    paint(colors) {
      const label = labelColors(colors)
      button.style.background = label.background
      button.style.color = label.text
      button.style.border = `1px solid ${colors.axisLine}`
      button.style.boxShadow = floatShadow(colors.background)
    },
    sync(away, axisWidth, axisHeight) {
      place = { right: axisWidth + BUTTON.gap, bottom: axisHeight + BUTTON.gap }
      button.style.right = `${place.right}px`
      button.style.bottom = `${place.bottom}px`
      if (away === shown) return
      shown = away
      button.style.opacity = away ? '1' : '0'
      button.style.transform = away ? 'scale(1)' : 'scale(.85)'
      button.style.pointerEvents = away ? 'auto' : 'none'
      button.tabIndex = away ? 0 : -1
    },
    cover(chartWidth, chartHeight) {
      if (!shown) return null
      // 28px 的圆加 1px 的边（content-box）。
      const size = BUTTON.size + 2
      return {
        left: chartWidth - place.right - size,
        top: chartHeight - place.bottom - size,
        width: size,
        height: size,
      }
    },
  }
}
