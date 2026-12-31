// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, ZERO } from '@katanaview/ledger'
import type { Trade } from '@katanaview/chart'
import type { ExecutionRow } from './execution-monitor'
import type { CostFill } from './execution-cost'
import { orderMismatch, orderCost, intervalSnapshot, type WindowSpec } from './interval-cost'

type Snapshot = ReturnType<typeof intervalSnapshot>

// 只把价格已生效的逐笔算入各段。原窗口中改价与成交同毫秒或逐笔不完整，不能靠切小区间绕过核对。
export function executionPhases(
  snapshot: Snapshot,
  rows: readonly ExecutionRow[],
  selected: ExecutionRow,
  fills: readonly CostFill[],
  rawQuantity = false,
) {
  const w = snapshot.window
  if (!snapshot.verified) return []
  const issue = orderMismatch(w, rows, selected, fills)
  if (issue && issue !== 'empty') return []
  const groups = [{ time: w.start, limit: w.limit }, ...(w.changes ?? [])].map((entry) => ({
    ...entry,
    prints: [] as Trade[],
    fills: [] as CostFill[],
  }))
  const sorted = [...fills].sort((a, b) => a.time! - b.time!)
  let index = 0
  for (const { print } of snapshot.tape) {
    while (groups[index + 1]?.time < print.time) index++
    groups[index].prints.push(print)
  }
  index = 0
  for (const fill of sorted) {
    while (groups[index + 1]?.time < fill.time!) index++
    groups[index].fills.push(fill)
  }
  const spec = fills[0]?.spec
  const comparable = !rawQuantity && spec && spec.kind !== 'future'
  return groups.map(({ time, limit, prints, fills: mine }, i) => {
    const window: WindowSpec = {
      instrument: w.instrument,
      side: w.side,
      limit,
      start: time,
      end: groups[i + 1]?.time ?? w.end,
    }
    const market = intervalSnapshot(window, prints, snapshot.coverage)
    const total = dec(market.volume.total)
    const eligible = dec(market.volume.eligible)
    const qty = mine.reduce((sum, fill) => sum.plus(fill.qty), ZERO)
    const units = comparable ? qty.times(spec.contractSize) : null
    const own = units ? canon(units) : null
    const participation = units && eligible.gt(0) && units.lte(eligible) ? canon(units.times(100).div(eligible)) : null
    const unrestricted = total.gt(0)
      ? canon(prints.reduce((sum, p) => sum.plus(dec(String(p.price)).times(String(p.amount))), ZERO).div(total))
      : null
    const price = (basis: 'vwap' | 'twap', px: string | null | undefined) =>
      px && mine.length
        ? orderCost(mine.map((f) => ({ ...f, bench: { basis, price: px, time, dataTime: null } })))
        : null
    const vwap = price('vwap', market.bench?.vwap)
    const twap = price('twap', market.bench?.twap)
    const raw = price('vwap', unrestricted)
    const difference = vwap && raw ? canon(dec(vwap.stats.slippage).minus(raw.stats.slippage)) : null
    return {
      window,
      market,
      fills: mine,
      qty: canon(qty),
      own,
      participation,
      unrestricted,
      vwap,
      twap,
      raw,
      difference,
    }
  })
}
