// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetDefinition } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

/**
 * 快要封板的票（#2453 第 2 块）：当天最高价离涨停价到过 3% 以内的沪深京股票，一只一行，封住的、炸开的、没碰到的都在。
 * - gap：最后离涨停价还差百分之几，0 是在涨停价上。limitPercent 是这只票今天的涨幅限制（5、10、20、30）。
 * - prevStreak：昨天收盘时连着封了几板，0 是昨天没涨停；昨日涨停池没取到时整列是空的。
 * - trail：JSON `[[第几分钟, 离涨停还差 %, 累计成交额], …]`，09:30 是 0、15:00 是 240，午休不占；差得比 10% 还远写 null。
 *   没写的分钟跟前一个点一样（一直在涨停价上、或者一直很远才会省）。
 */
export const CN_NEAR_LIMIT: DatasetDefinition<typeof cnTradeDateParams> = {
  id: 'cn.nearLimit',
  name: 'Stocks near limit-up',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    { name: 'symbol', label: 'Symbol', type: 'text', role: 'key' },
    { name: 'name', label: 'Name', type: 'text', role: 'label' },
    { name: 'gap', label: 'Distance to limit-up', type: 'number', unit: '%', role: 'percent' },
    { name: 'last', label: 'Last', type: 'number', unit: 'CNY', role: 'value' },
    { name: 'limitPrice', label: 'Limit-up price', type: 'number', unit: 'CNY', role: 'value' },
    { name: 'limitPercent', label: 'Daily limit', type: 'number', unit: '%', role: 'percent' },
    { name: 'volumeRatio', label: 'Volume ratio', type: 'number', role: 'value' },
    { name: 'amount', label: 'Turnover', type: 'number', unit: 'CNY', role: 'value', additive: true },
    { name: 'prevStreak', label: 'Previous consecutive limit-ups', type: 'number', role: 'value' },
    { name: 'trail', label: 'Trail', type: 'text', role: 'category' },
  ],
}
