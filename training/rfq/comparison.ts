// SPDX-License-Identifier: AGPL-3.0-only
import { rankOption } from '../../src/ui/search-rank'
import type { RfqQuote, RfqRequest } from '../../packages/service/src/dev/rfq/model.ts'

// 保留服务端给出的可比性。历史版本仍可在事件记录里查询，不能参与本轮比价。
export function comparison(request: RfqRequest) {
  const latest = new Map<string, RfqQuote>()
  for (const q of request.quotes) {
    if (q.version > (latest.get(q.provider)?.version ?? -1)) latest.set(q.provider, q)
  }
  const rows = request.providers.flatMap((provider) => latest.get(provider) ?? [])
  const available = rows.filter((q) => !q.reason)
  const bid = available.length ? Math.max(...available.map((q) => q.bid)) : undefined
  const ask = available.length ? Math.min(...available.map((q) => q.ask)) : undefined
  return { rows, bid, ask, available }
}

// 本地训练场数量契约见 packages/service/src/dev/rfq，不把输入自动四舍五入。
export function quantity(text: string) {
  if (!/^(?:\d+(?:\.\d{0,8})?|\.\d{1,8})$/.test(text.trim())) return null
  const value = Number(text)
  return value > 0 && value <= 100 ? value : null
}

// 使用工作台的搜索词匹配。保留结果次序，排序交给 DataTable。
export function matchingRequests(rows: RfqRequest[], query: string, status: (r: RfqRequest) => string) {
  if (!query.trim()) return rows
  return rows.filter((r) => rankOption([r.id, r.symbol, status(r)], r.fill ? [r.fill.id, r.fill.order] : [], query) > 0)
}
