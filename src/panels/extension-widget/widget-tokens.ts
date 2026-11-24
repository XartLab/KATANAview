// SPDX-License-Identifier: AGPL-3.0-only
import { WIDGET_TOKENS } from '@katana/widget-sdk'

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
