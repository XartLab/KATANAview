// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  dec,
  marketValue,
  parseDec,
  sumMoney,
  unrealizedPnl,
  ZERO,
  type BookLeaf,
  type InstrumentSpec,
  type PositionRow,
} from '@katanaview/ledger'
import { ownerKey, UNKNOWN_OWNER, type Owner } from './attribution'

// 账户级可卖量、挂单和保护单不能复制给各策略。虚拟行不参与下单、平仓、再平衡。
export const isSlice = (leaf: BookLeaf) => 'strategySlice' in leaf
const pair = (account: string, instrument: string, leg: string, mode?: string) =>
  JSON.stringify([account, instrument, leg, mode])

export function strategyLots(
  positions: readonly PositionRow[],
  specs: ReadonlyMap<string, InstrumentSpec>,
  ownerOf: (id: string) => Owner,
) {
  const lotsByPair = new Map(positions.map((p) => [pair(p.accountId, p.instrument, p.leg, p.mode), p.lots]))
  return (leaf: BookLeaf): { leaf: BookLeaf; owner: Owner }[] => {
    const unknown = [{ leaf: { ...leaf, strategy: null }, owner: UNKNOWN_OWNER }]
    const lots = lotsByPair.get(pair(leaf.account.id, leaf.instrument, leaf.leg, leaf.mode))
    if (!leaf.held || !lots?.length) return unknown
    // 即使所有批次只指向一个来源，也要先核平数量、方向。部分历史不能认领整笔持仓。
    const held = parseDec(leaf.qty)
    if (!held || held.isZero()) return unknown
    const direction = held.lt(0) ? 'short' : 'long'
    if (lots.some((l) => l.direction !== direction || !parseDec(l.qty)?.gt(0) || !parseDec(l.price)?.gt(0)))
      return unknown
    if (!lots.reduce((v, l) => v.plus(l.qty), ZERO).eq(held.abs())) return unknown
    const groups = new Map<string, { owner: Owner; lots: PositionRow['lots'][number][] }>()
    for (const lot of lots) {
      const owner = ownerOf(lot.id)
      const key = ownerKey(owner)
      const group = groups.get(key) ?? { owner, lots: [] }
      group.lots.push(lot)
      groups.set(key, group)
    }
    const name = (o: Owner) => (o.kind === 'strategy' ? o.name : null)
    if (groups.size === 1) {
      const owner = ownerOf(lots[0]!.id)
      // 账户累计已平盈亏可能来自已全部离场的另一策略，只展示可核实的未平批次费用。
      return [
        {
          leaf: { ...leaf, strategy: name(owner), closedPnl: [], fees: sumMoney(lots.flatMap((l) => l.fees ?? [])) },
          owner,
        },
      ]
    }
    const spec = specs.get(leaf.instrument)
    return [...groups.entries()].map(([key, { lots: parts, owner }]) => {
      const units = parts.reduce((v, l) => v.plus(l.qty), ZERO)
      const qty = canon(held.lt(0) ? units.negated() : units)
      const avgPrice = canon(parts.reduce((v, l) => v.plus(dec(l.price).times(l.qty)), ZERO).div(units))
      const openPnl =
        spec && leaf.openPnl !== null
          ? (unrealizedPnl({ qty, avgPrice, lots: parts }, spec, leaf.mark)?.amount ?? null)
          : null
      const mv = spec && leaf.mark !== null ? marketValue(dec(qty), leaf.mark, spec) : null
      return {
        owner,
        leaf: {
          ...leaf,
          strategySlice: true,
          id: JSON.stringify([leaf.id, key]),
          strategy: name(owner),
          qty,
          avgPrice,
          openPnl,
          mv,
          weight: null,
          closedPnl: [],
          fees: sumMoney(parts.flatMap((l) => l.fees ?? [])),
          takeProfit: null,
          stopLoss: null,
          flightOrders: 0,
        },
      }
    })
  }
}
