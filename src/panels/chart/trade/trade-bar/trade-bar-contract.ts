// SPDX-License-Identifier: AGPL-3.0-only
// 图例下面的快捷买卖条的契约：组件只认这几个类型，不读面板上下文、网关与盘口。图表里由 ../use-trade-bar.ts 从 ctx 填，组件工作台用夹具填。

import type { AccountSource } from '@katanaview/ledger'

export type TradeSide = 'buy' | 'sell'

export type TradeQtyProps = {
  /** 设置里存的数量（空 = 用品种的默认数量）。 */
  stored: string
  /** 品种的默认数量。 */
  fallback: string
  /** 品种的数量步长；不知道是 null。 */
  least: string | null
  /** 框里怎么写：数量带单位（0.01 BTC）。不给就只写数。 */
  describe?: (qty: string) => string
  /** 存数量：0 = 用品种的默认数量。 */
  onChange: (value: number) => void
}

export type TradeBarProps = {
  /** 读屏用的名字，带账户来源与名字。 */
  label: string
  /** 单下到哪个账户；回放交易不写。 */
  account?: { name: string; source: AccountSource }
  /** 块上的价：卖写买一、买写卖一，没有盘口写最新价；都没有是 null。 */
  prices: Record<TradeSide, string | null>
  qty: TradeQtyProps
  clickTrading?: { checked: boolean; onChange: (checked: boolean) => void }
  /** 下不了单的原因（未连接、没有价）；块照样能聚焦，悬停写原因。 */
  blocked?: string
  /** 一股都卖不了（现货、股票不能卖空）时的原因：卖出块照样摆着，灰掉、悬停写它。 */
  sellBlocked?: string
  /** 交易锁着：只许减仓，悬停写出来。 */
  locked: boolean
  /** 上一笔被拒的原因，写在条的右边。 */
  note: string | null
  onTrade: (side: TradeSide) => void
}
