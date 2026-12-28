// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, ZERO } from './num.ts'
import type { MatchRow } from './derive.ts'
import type { MatchFlag } from './pairing.ts'
import type { AccountSource, InstrumentSpec, Money, Trade } from './types.ts'

// 交易日志的一行（#238）：一次平仓对一次开仓的一段（配对 Match），加上账户、挂在平仓那笔成交上的备注与剧本、成交额。
// 照 ATAS X Trading Journal 的 Journal 页（#232 实测）：每笔开平仓一行。FIFO 下一笔平仓吃掉几个开仓批次就是几行，
// 每行的盈亏和手续费都是这一段的；备注和剧本挂在平仓那笔成交上，同一笔平仓拆出的几行共用同一份。

export type JournalRow = {
  /** 稳定到足够当 React 的 key：同一笔平仓对同一笔开仓的第几段。 */
  key: string
  accountId: string
  /** 账户的来源（手工 / 导入 / 模拟 / 回放 / 实盘）：日志按来源筛出历次回放。 */
  accountSource: AccountSource
  /** 按 K 线估算的回放交易（决策记录 0032）：成交不是交易所的真实成交，统计默认和真实成交分开算。 */
  estimated: boolean
  instrument: string
  /** 平仓那笔成交的 id：备注与剧本改在它上面（trade.annotate）。 */
  closeId: string
  openId: string | null
  direction: 'long' | 'short'
  qty: string
  openPrice: string | null
  closePrice: string
  openTime: number | null
  closeTime: number
  /** 每合约的价差跳数；不知道最小价位或缺开仓数据时是 null。 */
  ticks: string | null
  /** 毛盈亏；缺开仓数据时是 null（不猜）。 */
  pnl: string | null
  pnlCurrency: string
  /** 这一段分摊到的手续费，按币种。 */
  fees: Money[]
  flags: MatchFlag[]
  /** 这一段是被本机模拟盘强平掉的；不是就没有这一项。 */
  liquidated?: true
  note: string
  playbookId: string | null
  /** 成交额（数量 × 合约乘数 × 价格，开仓价与平仓价各算一次）与它的币种（品种的计价币）；缺开仓数据的只算平仓那一边。 */
  notional: string
  notionalCurrency: string
}

export type JournalSource = {
  matches: readonly MatchRow[]
  tradeOf: (id: string) => Pick<Trade, 'note' | 'playbookId' | 'pricing'> | undefined
  specOf: (instrument: string) => Pick<InstrumentSpec, 'contractSize' | 'quote'> | undefined
  sourceOf: (accountId: string) => AccountSource
  estimatedOf: (accountId: string) => boolean
  /** 不进日志的账户（归档的）。 */
  skipAccount: (accountId: string) => boolean
}

export function buildJournalRows(source: JournalSource): JournalRow[] {
  const seen = new Map<string, number>()
  const rows: JournalRow[] = []
  for (const match of source.matches) {
    if (source.skipAccount(match.accountId)) continue
    const base = `${match.accountId}|${match.instrument}|${match.leg}|${match.closeId}|${match.openId ?? '-'}`
    const ordinal = seen.get(base) ?? 0
    seen.set(base, ordinal + 1)
    const trade = source.tradeOf(match.closeId)
    const spec = source.specOf(match.instrument)
    const size = dec(match.qty).times(dec(spec?.contractSize ?? '1'))
    const notional = size
      .times(dec(match.closePrice))
      .plus(match.openPrice === null ? ZERO : size.times(dec(match.openPrice)))
    rows.push({
      key: `${base}|${ordinal}`,
      accountId: match.accountId,
      accountSource: source.sourceOf(match.accountId),
      estimated: source.estimatedOf(match.accountId),
      instrument: match.instrument,
      closeId: match.closeId,
      openId: match.openId,
      direction: match.direction,
      qty: match.qty,
      openPrice: match.openPrice,
      closePrice: match.closePrice,
      openTime: match.openTime,
      closeTime: match.closeTime,
      ticks: match.ticks,
      pnl: match.pnl,
      pnlCurrency: match.pnlCurrency,
      fees: match.fees,
      flags: match.flags,
      ...(trade?.pricing?.basis === 'liquidation' ? { liquidated: true as const } : {}),
      note: trade?.note ?? '',
      playbookId: trade?.playbookId ?? null,
      notional: canon(notional),
      notionalCurrency: spec?.quote ?? match.pnlCurrency,
    })
  }
  return rows
}
