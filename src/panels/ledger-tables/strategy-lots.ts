// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  dec,
  marketValue,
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
    if (
      !leaf.qty ||
      lots.some(
        (l) =>
          !l.qty || !l.price || !l.direction || dec(l.qty).lte(0) || (l.direction === 'short') !== dec(leaf.qty).lt(0),
      )
    )
      return unknown
    const size = lots.reduce((v, l) => v.plus(l.qty), ZERO)
    if (!size.eq(dec(leaf.qty).abs())) return unknown
    const spec = specs.get(leaf.instrument)
    return [...groups.entries()].map(([key, { lots: parts, owner }]) => {
      const units = parts.reduce((v, l) => v.plus(l.qty), ZERO)
      const qty = canon(dec(leaf.qty).lt(0) ? units.negated() : units)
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
