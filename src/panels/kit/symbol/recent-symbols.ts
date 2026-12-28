// SPDX-License-Identifier: AGPL-3.0-only

// 最近选过的品种：品种块点开的搜索里顶上列出来，所有面板共用一份，存在个人偏好里（跟收藏一样跟账户走）。
// 条数照 OpenMarket 订单簿文档「up to 5 recently selected symbols」（openmarket.xyz/learn/core/terminal/order-book，2026-11-14 读）。

export const MAX_RECENT_SYMBOLS = 5

/** 品种代码的长度上限，跟面板换品种的校验一致（workspace/store.ts 的 1–32）。 */
const MAX_SYMBOL_LENGTH = 32

/** 读存档：不是字符串的、空的、过长的、重复的丢掉，超出上限的部分丢掉。 */
export function decodeRecentSymbols(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const out: string[] = []
  for (const item of value as unknown[]) {
    if (typeof item !== 'string' || item.length === 0 || item.length > MAX_SYMBOL_LENGTH || out.includes(item)) continue
    out.push(item)
    if (out.length >= MAX_RECENT_SYMBOLS) break
  }
  return out
}

/** 选了一个品种：放到最前面，已有的挪上来，超出上限的挤掉最老的。 */
export const rememberSymbol = (recents: readonly string[], symbol: string): string[] =>
  [symbol, ...recents.filter((item) => item !== symbol)].slice(0, MAX_RECENT_SYMBOLS)

/**
 * 面板换品种成功后记一笔：控制器（workspace/store.ts）和测试台（e2e/harness/panel.tsx）都调它。
 * 口径：「最近」就是面板最近换过的品种，不分是谁换的（界面、Agent、window.katana 都记）；清空品种（null）不记。
 */
export const recordSymbolChange = (recents: readonly string[], symbol: string | null): string[] =>
  symbol === null || symbol === '' ? [...recents] : rememberSymbol(recents, symbol)

/** 快速搜索顶上列哪些：只列还在目录里的（连接关掉、品种下线以后点不动的不列）；目录没取到（null）一个都不列，不凭空写。 */
export const listRecentSymbols = (recents: readonly string[], directory: ReadonlySet<string> | null): string[] =>
  directory === null ? [] : recents.filter((item) => directory.has(item))
