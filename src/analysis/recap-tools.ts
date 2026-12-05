// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AnalysisDefinition } from './definition'

// 复盘的两个内置工具（#2704）：「复盘四时段」（复盘吧 Z40 的四个时段解读；也嵌在看板格「复盘总结」的上半，BriefTile.tsx）
// 与「竞价 vs 收盘」（TSP R08）。交易日都绑联动组的 /tradeDate，只用那一天的数。

const DATE = { '@path': '/tradeDate' }
const query = (dataset: string, params: Record<string, unknown>) => ({ '@call': 'query', args: { dataset, params } })

/**
 * 竞价对照列几只。依据：同「竞价」工具的竞价榜（premarket-tools.ts 的 ROWS.auction = 60，按一屏放得下的行数估，测量票 #1969），
 * 两张表对得上同一批票。
 */
const AUCTION_ROWS = 60

/** 盘口异动里四段要用的三类：封涨停、打开涨停（炸板）、火箭发射（涨速）。 */
const RECAP_CHANGE_TYPES = ['limit_up_seal', 'limit_up_open', 'rocket_launch']

export const cnRecapSessions = (): AnalysisDefinition => ({
  title: t`复盘四时段`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['sessions', 'note'] },
    {
      id: 'sessions',
      component: 'SessionRecap',
      intraday: query('cn.intraday', { date: DATE }),
      changes: query('cn.changes', { types: RECAP_CHANGE_TYPES }),
      date: DATE,
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`四段：开盘 09:30–10:00、上午 10:00–11:30、午后 13:00–14:30、尾盘 14:30–15:00。段内涨跌对段起点（开盘段对昨收）；成交是沪市综指加深证综指；比昨天是同一段对上一个交易日同一段。涨停、炸板、涨速取盘口异动的时刻，异动只有最近一个交易日的，往日写「—」。平盘线 ±0.1%、持平线 ±10% 是待定的起始值。解读是规则拼的句子，不是 Agent 写的。`,
    },
  ],
})

export const cnAuctionClose = (): AnalysisDefinition => ({
  title: t`竞价 vs 收盘`,
  components: [
    { id: 'root', component: 'Column', gap: 'tight', children: ['compare', 'note'] },
    {
      id: 'compare',
      component: 'AuctionClose',
      auction: query('cn.auction', { date: DATE }),
      close: query('cn.snapshot', { date: DATE }),
      limitUp: query('cn.limitUp', { date: DATE }),
      date: DATE,
      limit: AUCTION_ROWS,
    },
    {
      id: 'note',
      component: 'Text',
      variant: 'note',
      text: t`竞价榜按竞价金额取前 60 只，逐只对上那天的收盘涨幅；差值是收盘减竞价（百分点），开盘到收盘按竞价价就是开盘价算。收盘涨停是收盘时在涨停池里。看当天时要等收盘定稿（15:05）以后才对照，之前的涨幅还会变。上面的汇总只算竞价高开的票，停牌的不算进平均。口径照 tick-stock-panel 的盘前风向标对照。`,
    },
  ],
})
