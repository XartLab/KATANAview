// SPDX-License-Identifier: AGPL-3.0-only
import { plural, t } from '@lingui/core/macro'
import type { ActionResult } from '../types'

// 品种收藏（#234）：跟账户走，所有工作区共用一份，存在个人偏好里（决策记录 0010）。
// 照 ATAS Instruments Manager 的 Favorites 页（2026-10-11 读自 ATAS 帮助「Instruments Manager」）：Favorites 页放选来交易的品种，
// 在 All 页找到品种后用「Add to Favorites」加进去，也能从列表里移除；收藏和自选（Watchlist）是两样东西。帮助里没写空页显示什么、
// 也没写星标。TradingView 的品种搜索（2026-10-11 读自其帮助「Symbol Search: tips for finding assets」）没有收藏：只有按资产类型的页签
// 和各页签自己的筛选。所以星的位置（每行最左，同指标库）、「只看收藏」的空态说法都是我们自己定的，行为以 ATAS 为准。
// 收藏的是资产（搜索结果里的一行，如 BTC），不是某个交易所的合约：品种搜索的列表一行就是一个资产，右栏才分合约。
// 收藏的任何修改都是一个 SymbolFavoriteAction：界面经控制器、Agent 经 window.katana.symbolFavorite，走同一个入口。

export const MAX_SYMBOL_FAVORITES = 200
/** 资产代码的长度上限。 */
const MAX_BASE = 32

export type SymbolFavoriteAction =
  | { type: 'toggle'; base: string }
  | { type: 'set'; base: string; on: boolean }
  | { type: 'clear' }

/** 读存档：不是字符串的、空的、过长的、重复的丢掉，超出上限的部分丢掉。 */
export function decodeSymbolFavorites(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value as unknown[]) {
    if (typeof item !== 'string' || item.length === 0 || item.length > MAX_BASE || out.includes(item)) continue
    out.push(item)
    if (out.length >= MAX_SYMBOL_FAVORITES) break
  }
  return out
}

/** 应用一个动作：没变化时原样返回同一个数组（调用方据此判断要不要写）。 */
export function applySymbolFavoriteAction(
  favorites: readonly string[],
  action: SymbolFavoriteAction,
): { favorites: readonly string[]; result: ActionResult } {
  if (action.type === 'clear')
    return { favorites: favorites.length === 0 ? favorites : [], result: { ok: true, message: t`已清空收藏` } }
  if (typeof action.base !== 'string' || action.base.length === 0 || action.base.length > MAX_BASE)
    return { favorites, result: { ok: false, message: t`资产代码不对` } }
  const has = favorites.includes(action.base)
  const on = action.type === 'toggle' ? !has : action.on
  if (on === has) return { favorites, result: { ok: true } }
  if (!on)
    return {
      favorites: favorites.filter((item) => item !== action.base),
      result: { ok: true, message: t`已取消收藏 ${action.base}` },
    }
  if (favorites.length >= MAX_SYMBOL_FAVORITES)
    return { favorites, result: { ok: false, message: t`${plural(MAX_SYMBOL_FAVORITES, { other: '收藏最多 # 个' })}` } }
  return { favorites: [...favorites, action.base], result: { ok: true, message: t`已收藏 ${action.base}` } }
}
