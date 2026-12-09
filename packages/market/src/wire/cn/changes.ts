// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import { additive, type DatasetDefinition, type DatasetField } from '../dataset.ts'

// A 股全市场盘口异动的标准数据集（#630，跟踪票 #626）。字段与单位只在这里定义，哪个连接能提供就在能力声明里写上。
// 类型的英文编号照 stock-sdk 的 StockChangeType（chengzuopeng/stock-sdk 2.4.6，src/types/marketEvent.ts，ISC，2026-10-26 读）；
// 分组照 #448：富途智能盯盘的「成交量类 / 价格类」，看板的药丸按它分。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/** 异动类型分两组：成交量类（大单、大买卖盘）、价格类（其余）。 */
export type CnChangeGroup = 'volume' | 'price'

/** 全部 22 类，顺序照 stock-sdk 的 StockChangeType：先偏多的十一类，再偏空的十一类。 */
export const CN_CHANGE_TYPES = [
  { id: 'rocket_launch', group: 'price' },
  { id: 'quick_rebound', group: 'price' },
  { id: 'large_buy', group: 'volume' },
  { id: 'limit_up_seal', group: 'price' },
  { id: 'limit_down_open', group: 'price' },
  { id: 'big_buy_order', group: 'volume' },
  { id: 'auction_up', group: 'price' },
  { id: 'high_open_5d', group: 'price' },
  { id: 'gap_up', group: 'price' },
  { id: 'high_60d', group: 'price' },
  { id: 'surge_60d', group: 'price' },
  { id: 'accelerate_down', group: 'price' },
  { id: 'high_dive', group: 'price' },
  { id: 'large_sell', group: 'volume' },
  { id: 'limit_down_seal', group: 'price' },
  { id: 'limit_up_open', group: 'price' },
  { id: 'big_sell_order', group: 'volume' },
  { id: 'auction_down', group: 'price' },
  { id: 'low_open_5d', group: 'price' },
  { id: 'gap_down', group: 'price' },
  { id: 'low_60d', group: 'price' },
  { id: 'drop_60d', group: 'price' },
] as const satisfies readonly { id: string; group: CnChangeGroup }[]

export type CnChangeType = (typeof CN_CHANGE_TYPES)[number]['id']

const TYPE_IDS = CN_CHANGE_TYPES.map((type) => type.id) as [CnChangeType, ...CnChangeType[]]

/** 类型，多选；不写是全部 22 类。 */
export const cnChangesParams = z
  .object({ types: z.array(z.enum(TYPE_IDS)).min(1).max(TYPE_IDS.length).optional() })
  .strict()
export type CnChangesParams = z.infer<typeof cnChangesParams>

/**
 * 盘口异动：一条一行，最新的在前（上游的顺序）。上游只有最近一个交易日的，没有日期参数。
 * 价格、涨跌幅每类都有；成交量、成交额只有成交量类有，别的是 null。detail 是上游的原文（逗号分隔，各类的列不同），解析不了的数在那里看。
 */
export const CN_CHANGES: DatasetDefinition<typeof cnChangesParams> = {
  id: 'cn.changes',
  name: 'Market changes',
  shape: 'event',
  params: cnChangesParams,
  fields: [
    field('time', 'Time', 'time', 'time'),
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('type', 'Type', 'text', 'category'),
    field('group', 'Group', 'text', 'category'),
    field('price', 'Price', 'number', 'value', 'CNY'),
    field('changePercent', 'Change', 'number', 'percent', '%'),
    additive(field('volume', 'Volume', 'number', 'value', 'shares')),
    additive(field('amount', 'Turnover value', 'number', 'value', 'CNY')),
    field('detail', 'Detail', 'text', 'label'),
  ],
}
