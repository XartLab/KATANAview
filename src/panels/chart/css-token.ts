// SPDX-License-Identifier: AGPL-3.0-only
/** 取主题色 token 的当前值（CSS 变量），没有就用 fallback：画布上的线、箭头要用主题色，画布读不到 CSS 变量，得先取出来。 */
export function token(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return value || fallback
}
