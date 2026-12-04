// SPDX-License-Identifier: AGPL-3.0-only
import type { Seat } from '@katana-ui/react/cn'
import type { SeatChip } from '@katanaview/market/cn-dragon-tiger-derived'

// 龙虎榜两种格子（#2663）的纯函数：席位弹层里买入前五、卖出前五怎么分；营业部 Top5 那一格的「它碰的票」怎么读、怎么排。

/** 弹层里的席位：营业部写简称，机构与北向写上游的席位名；标签是类别，营业部是战绩（没有就不标）。 */
export function seatOf(
  chip: SeatChip,
  kinds: Readonly<Record<string, string>>,
  record: (chip: SeatChip) => string | null,
) {
  const tag = chip.kind === 'branch' ? record(chip) : (kinds[chip.kind] ?? chip.kind)
  return {
    name: chip.kind === 'branch' ? chip.short || chip.seat : chip.seat,
    ...(tag ? { tag } : {}),
    buy: chip.buy,
    sell: chip.sell,
  } satisfies Seat
}

/**
 * 买入前五、卖出前五：有名次的按名次取（全日席位记了两边的名次，又买又卖的席位两边都有）；
 * 旧存档里一个名次都没有：两边都给全部席位，由 SeatTable 按那一边的金额取前五。
 */
export function seatSides(chips: readonly SeatChip[]): { buy: SeatChip[]; sell: SeatChip[] } {
  const ranked = chips.some((chip) => chip.buyRank !== null || chip.sellRank !== null)
  if (!ranked) return { buy: [...chips], sell: [...chips] }
  const side = (rank: 'buyRank' | 'sellRank') =>
    chips.filter((chip) => chip[rank] !== null).sort((a, b) => (a[rank] ?? 0) - (b[rank] ?? 0))
  return { buy: side('buyRank'), sell: side('sellRank') }
}

/**
 * 一行里画几只票：两只。依据：Top5 表在模板下半格里约 590px 宽（1600×900，2026-12-05 在浏览器里量），营业部一列最宽到文字列上限 260px
 * （超长的营业部名），净买一列约 130px，剩约 200px；「N 只」按钮约 40px、一块只写票名约 80px，放得下两块。三块时整列被收进「+N 列」，
 * 下钻的入口就没了。多的不悄悄丢：按钮上写总数，弹层里是全部。
 */
export const STOCKS_SHOWN = 2

/** 营业部碰过的一只票（Top5 表里那一格的值：transform 的 aggregate values 给的原行）。 */
export type StockTouch = { symbol: string; name: string; net: number | null; buy: number | null; sell: number | null }

const numberOf = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 那一格的值 → 它碰过的票，按净额的绝对值从大到小（没有净额的排最后）；同一只票出现两次（几条上榜原因）只留第一次。不是数组回空数组。 */
export function stockTouches(value: unknown): StockTouch[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const list: StockTouch[] = []
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue
    const row = item as Record<string, unknown>
    const symbol = typeof row.symbol === 'string' ? row.symbol : ''
    if (!symbol || seen.has(symbol)) continue
    seen.add(symbol)
    list.push({
      symbol,
      name: typeof row.name === 'string' && row.name ? row.name : symbol,
      net: numberOf(row.netAmount),
      buy: numberOf(row.buyAmount),
      sell: numberOf(row.sellAmount),
    })
  }
  const size = (touch: StockTouch) => (touch.net === null ? -1 : Math.abs(touch.net))
  return list.sort((a, b) => size(b) - size(a))
}
