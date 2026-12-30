// SPDX-License-Identifier: AGPL-3.0-only
import { ashareUpDown, type UpDown } from '../../../styles/appearance'
import { isAshareRef } from '../../kit/symbol/symbol-identity'

export function chartUpDown(symbol: string | null, choice: UpDown) {
  return symbol && isAshareRef(symbol) ? ashareUpDown(choice) : undefined
}

/** 取主题色 token 的当前值（CSS 变量），没有就用 fallback：画布上的线、箭头要用主题色，画布读不到 CSS 变量，得先取出来。 */
export function token(name: string, fallback: string, element: Element = document.documentElement): string {
  const value = getComputedStyle(element).getPropertyValue(name).trim()
  return value || fallback
}

/** 画布和叠加层共用图表所在区域的默认涨跌色。 */
export function chartColors(element: Element | undefined) {
  // 蜡烛、量柱这些是面积，用面积涨跌色；--pnl-up 是给文字的。
  return { up: token('--pnl-up-area', '#69aa77', element), down: token('--pnl-down-area', '#cf4e5c', element) }
}

/**
 * 取尺寸 token 的 CSS 像素数，没有就用 fallback。尺寸 token 常写成 `round(nearest, calc(9px * var(--k-text-scale, 1)), 1px)`，
 * 自定义属性读出来是这串原文，不是算好的值：挂一个看不见的探针，让浏览器把它当宽度算一遍再读。
 */
export function tokenPx(name: string, fallback: number): number {
  const probe = document.createElement('span')
  probe.style.cssText = `position:absolute;visibility:hidden;pointer-events:none;width:var(${name})`
  document.body.append(probe)
  const px = Number.parseFloat(getComputedStyle(probe).width)
  probe.remove()
  return Number.isFinite(px) && px > 0 ? px : fallback
}
