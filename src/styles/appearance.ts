// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 外观：主题与「减少透明度」。主题只换根节点上的 data-theme，颜色、圆角、玻璃都是 CSS 变量（design/tokens.json 生成的 tokens.css），
// 组件、画布的元素都不重建。画在画布上的面板读不到变量的变化，订阅 useThemeRevision()，变了再读一遍、applyOptions / 重发画法参数。
// 出处（2026-10-17 读取）：Apple「Adopting Liquid Glass」说「减少透明度」「增强对比」下玻璃要退化
// https://developer.apple.com/documentation/technologyoverviews/adopting-liquid-glass ；
// 浏览器的 prefers-reduced-transparency 是 CSS Media Queries Level 5 的媒体特性，跟系统的「降低透明度」，所以我们两处都认：系统的或设置里的开关，任一开着就实色。
// 用户 2026-10-17 定的：冷灰中性暗色，结合 Apple 新设计标准；默认主题等用户定，这一版仍是 Console。

export const THEMES = [
  ['console', 'Console'],
  ['graphite', 'Graphite'],
] as const satisfies readonly (readonly [string, string])[]
export type Theme = (typeof THEMES)[number][0]
export const DEFAULT_THEME: Theme = 'console'

export const isTheme = (value: unknown): value is Theme => THEMES.some(([id]) => id === value)

/** 外观偏好：跟账户走（个人偏好），所有工作区和标签页共用。 */
export type Appearance = { theme: Theme; reduceTransparency: boolean }
export const DEFAULT_APPEARANCE: Appearance = { theme: DEFAULT_THEME, reduceTransparency: false }

/** 从存储读回来的外观：不认识的主题用默认的，开关只认 true。 */
export function decodeAppearance(value: unknown): Appearance {
  const raw = (value ?? {}) as Partial<Appearance>
  return { theme: isTheme(raw.theme) ? raw.theme : DEFAULT_THEME, reduceTransparency: raw.reduceTransparency === true }
}

export const sameAppearance = (a: Appearance, b: Appearance) =>
  a.theme === b.theme && a.reduceTransparency === b.reduceTransparency

let revision = 0
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 主题或透明度变过几次：读 CSS 变量画画的组件把它放进依赖，变了就重读。 */
export const useThemeRevision = (): number =>
  useSyncExternalStore(
    subscribe,
    () => revision,
    () => 0,
  )

/**
 * 套到根节点：data-theme 是主题；data-transparency="reduced" 让玻璃变实色（tokens.json 里各 token 的 reduced 值）。
 * 系统要求减少透明度（osReduces）或设置里开了，都算。套完通知订阅了 useThemeRevision 的组件。
 */
export function applyAppearance(root: HTMLElement, appearance: Appearance, osReduces: boolean): void {
  root.dataset.theme = appearance.theme
  if (appearance.reduceTransparency || osReduces) root.dataset.transparency = 'reduced'
  else delete root.dataset.transparency
  // 浏览器标签栏、PWA 外框的颜色跟着地面色走。
  const ground = getComputedStyle(root).getPropertyValue('--bg-100').trim()
  const meta = root.ownerDocument.querySelector('meta[name="theme-color"]')
  if (ground && meta) meta.setAttribute('content', ground)
  revision += 1
  for (const listener of listeners) listener()
}
