// SPDX-License-Identifier: AGPL-3.0-only
// 改单卡上挂单的止盈止损（OrderEditCard）：卡上改过的跟图上原来的比，得出交给网关 setBrackets 的改动；新价下两条腿在不在对的一边。

export type EditLegs = { takeProfit: string | null; stopLoss: string | null }
export type LegChange = { takeProfit?: string | null; stopLoss?: string | null }

/** 改了哪边就给哪边：给价是挂或改，null 是撤；没改的不给（网关不动它）。 */
export function legChange(origin: EditLegs, next: EditLegs): LegChange {
  const change: LegChange = {}
  for (const leg of ['takeProfit', 'stopLoss'] as const) if (origin[leg] !== next[leg]) change[leg] = next[leg]
  return change
}

/** 这条腿放在改后的入场价 entry 对的一边：买单止盈在上、止损在下，卖单反过来；没设的算对。 */
export function legSideOk(
  side: 'buy' | 'sell' | undefined,
  entry: number,
  leg: keyof EditLegs,
  value: string | null,
): boolean {
  if (value === null || !side) return true
  const above = leg === 'takeProfit' ? side === 'buy' : side === 'sell'
  return above ? Number(value) > entry : Number(value) < entry
}
