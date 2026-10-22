// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartColors } from '../model/types'

// 回到最新（照 TradingView 的「滚动到最新的 K 线」）：最新一根滚出视野时在主图右下角淡入，点了平滑滚回去。

/** 离价格轴、时间轴各 12px。 */
const BUTTON = { size: 28, gap: 12 }
const ICON =
  '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 4l4 4-4 4M8.5 4l4 4-4 4"/></svg>'

export type LatestButton = {
  paint(colors: ChartColors): void
  /** away：最新一根在不在视野外；axisWidth / axisHeight 决定它离右下角多远。 */
  sync(away: boolean, axisWidth: number, axisHeight: number): void
}

/** onEnter：鼠标移上按钮时（外面藏起十字线）。 */
export function createLatestButton(root: HTMLElement, onClick: () => void, onEnter: () => void): LatestButton {
  const button = document.createElement('button')
  button.type = 'button'
  button.title = '回到最新'
  button.setAttribute('aria-label', '回到最新')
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

  return {
    paint(colors) {
      button.style.background = colors.crosshairLabel
      button.style.color = colors.crosshairLabelText
      button.style.border = `1px solid ${colors.axisLine}`
      button.style.boxShadow = '0 2px 8px rgba(0,0,0,.35)'
    },
    sync(away, axisWidth, axisHeight) {
      button.style.right = `${axisWidth + BUTTON.gap}px`
      button.style.bottom = `${axisHeight + BUTTON.gap}px`
      if (away === shown) return
      shown = away
      button.style.opacity = away ? '1' : '0'
      button.style.transform = away ? 'scale(1)' : 'scale(.85)'
      button.style.pointerEvents = away ? 'auto' : 'none'
      button.tabIndex = away ? 0 : -1
    },
  }
}
