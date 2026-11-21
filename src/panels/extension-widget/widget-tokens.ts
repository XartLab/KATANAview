// SPDX-License-Identifier: AGPL-3.0-only
import { WIDGET_APPEARANCE, WIDGET_TOKENS, type WidgetContext } from '@katana/widget-sdk'

/** 读当前主题下 WIDGET_TOKENS 的值（getComputedStyle 把 var() 都展开了）；主题切换后重读（styles/appearance.ts 的 useThemeRevision）。 */
export function readWidgetTokens(root: Element = document.documentElement): Record<string, string> {
  const style = getComputedStyle(root)
  const tokens: Record<string, string> = {}
  for (const name of WIDGET_TOKENS) {
    const value = style.getPropertyValue(`--${name}`).trim()
    if (value) tokens[`--${name}`] = value
  }
  return tokens
}

/** 读根节点上的外观开关（主题、涨跌色、减少透明度）：styles/appearance.ts 写在 `<html>` 的 data-*，没设的不出现。 */
export function readWidgetAppearance(
  root: { dataset: DOMStringMap } = document.documentElement,
): WidgetContext['appearance'] {
  const out: WidgetContext['appearance'] = {}
  for (const name of WIDGET_APPEARANCE) {
    const value = root.dataset[name]
    if (value) out[name] = value
  }
  return out
}
