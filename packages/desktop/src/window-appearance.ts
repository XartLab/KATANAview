// SPDX-License-Identifier: AGPL-3.0-only
// 界面换主题时告诉外壳（#2734）：系统画的标题栏、窗口边框跟着深浅走（nativeTheme.themeSource），窗口底色（新开窗口、页面还没画出来时露出的那一块）
// 换成界面的地面色。纯函数，只做校验：界面传来的东西不信，深浅只认 light / dark，颜色只认 #rrggbb。

export type WindowAppearance = { scheme: 'light' | 'dark'; background: string }

/** 还没收到界面的主题时用的窗口底色（以前写死的深色，跟默认主题 Graphite 的地面接近）。 */
export const DEFAULT_WINDOW_BACKGROUND = '#0b0b0c'

export function parseWindowAppearance(value: unknown): WindowAppearance | null {
  if (typeof value !== 'object' || value === null) return null
  const { scheme, background } = value as Record<string, unknown>
  if (scheme !== 'light' && scheme !== 'dark') return null
  if (typeof background !== 'string' || !/^#[0-9a-f]{6}$/i.test(background)) return null
  return { scheme, background }
}
