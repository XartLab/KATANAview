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
