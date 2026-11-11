// SPDX-License-Identifier: AGPL-3.0-only

// 品种搜索窗（在 shell 层）往自选里加了品种、或点「去到品种」时，告诉显示着这个列表的自选面板：
// 把这些行亮一下（500 ms）、滚到看得见、折叠的分组先展开。窗和面板互不引用，经这个小小的通道说话。
// 做法照 OpenTrader 的 add-symbols（highlightRows 亮 500 ms 并把最后一行滚进视野，goToSymbol 先展开折叠的分组，2026-11-11 读）。

export type WatchlistFocus = { list: string; refs: readonly string[]; kind: 'added' | 'goTo' }

type Handler = (focus: WatchlistFocus) => void
const handlers = new Set<Handler>()

/** 订阅；返回取消订阅。 */
export function onWatchlistFocus(handler: Handler): () => void {
  handlers.add(handler)
  return () => handlers.delete(handler)
}

export function announceWatchlistFocus(focus: WatchlistFocus): void {
  for (const handler of handlers) handler(focus)
}

/** 亮多久：500 ms（OpenTrader 的 highlightRows）。 */
export const FOCUS_MS = 500
