// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// 竞价基准（#2762）：交易日 D 的竞价评分要的、D 之前就定了的每只票的基准，D−1 收盘后就有（表的 availableAt 写那一刻），
// 复盘往日时不会用到后来才有的数。由全市场日线存档算（本机服务的 day-bars），算法是市场包的 auctionBaseOf（cn-auction-score.ts），
// 真实源与模拟源跑同一份。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/**
 * 一只票一行：prevClose D−1 收盘；prevAmount D−1 成交额；avgAmount5 D−5…D−1 的日均成交额（五天都有数才算，缺一天是 null：
 * 新股、停过牌、存档缺日）；prevStreak D−1 收盘时的连续涨停数（0 是没涨停，判不了是 null）；listedOn 上市日（见字段说明）。D−1 没有存档时整张表回原因。
 */
export const CN_AUCTION_BASE: DatasetDefinition<typeof cnTradeDateParams> = {
  id: 'cn.auctionBase',
  name: 'Opening auction baseline',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('prevClose', 'Previous close', 'number', 'value', 'CNY'),
    field('prevAmount', 'Previous turnover', 'number', 'value', 'CNY'),
    field('avgAmount5', '5-day average turnover', 'number', 'value', 'CNY'),
    field('prevStreak', 'Previous consecutive limit-ups', 'number', 'value'),
    /** 上市日 YYYY-MM-DD：存档开头之后才出现的票取第一天有行情的交易日（新股上市初期不设涨跌幅要用）；老股是 null。 */
    field('listedOn', 'Listing date', 'text', 'category'),
  ],
}
