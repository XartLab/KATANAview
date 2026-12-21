// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股事件日历的标准数据集 cn.events（#2699，复盘吧 Z44「次日事件」、Z68「财经日历 · A 股部分」）：限售解禁、新股申购与上市、分红送转、
// 业绩披露预约、停复牌，一行一个事件。字段与单位只在这里定义；来源与取不到的原因在连接器里写（service exchanges/ashare/events.ts）。
// 事件日归到上海交易日、顺延、分档、去重在 data-engine（ashare/events.rs），名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/** 五个类别（界面的药丸）：限售解禁、新股、分红送转、业绩披露预约、停复牌。 */
export const CN_EVENT_CATEGORIES = ['unlock', 'ipo', 'dividend', 'earnings', 'suspension'] as const
export type CnEventCategory = (typeof CN_EVENT_CATEGORIES)[number]

/** 事件的细分：一个类别下有几种日子（新股的申购、中签号公布、上市；分红的股权登记、除权除息；停牌、复牌）。 */
export const CN_EVENT_KINDS = {
  unlock: 'unlock',
  ipoApply: 'ipo',
  ipoBallot: 'ipo',
  ipoListing: 'ipo',
  dividendRecord: 'dividend',
  dividendEx: 'dividend',
  earnings: 'earnings',
  suspend: 'suspension',
  resume: 'suspension',
} as const satisfies Record<string, CnEventCategory>
export type CnEventKind = keyof typeof CN_EVENT_KINDS

/**
 * A 股事件：参数 date 是锚定的交易日（联动组的交易日，不写是北京时间今天），窗口是它所在的周一到下一周的周日（两周）。
 * date 是上游写的事件日，tradeDate 是归到的上海交易日（非交易日顺延到下一个交易日，shifted 为 true）；time 是 tradeDate 北京时间 0 点。
 * group 是相对锚定日的组：today、next（下一个交易日）、thisWeek、nextWeek、earlier、later。
 * value 与 unit：解禁是解禁市值（元）、新股是发行价（元，未定价是 null）、分红是每 10 股派现（元）；业绩与停复牌没有数（null）。
 * shares 是解禁股数（股）；ratio 是解禁股占解禁前流通股的比例（小数，0.05 是 5%）；tier 是按 ratio 分的档（small / medium / large，缺值是 null）；
 * bonus 是每 10 股送转的股数；period 是业绩的报告期（YYYY-MM-DD）；detail 是上游的原文（解禁类型、分配方案、停牌原因），按外部内容对待；
 * source 是上游的报表名。表的 asOf 是定锚的那一刻（没写 date 时锚定日就是它的北京日期，界面照它定今天 / 明天与两周窗口），availableAt 是读取时刻；某一类没取到时 source.incomplete 写哪一类、为什么，其余几类照样给。
 */
export const CN_EVENTS: DatasetDefinition<typeof cnTradeDateParams> = {
  id: 'cn.events',
  name: 'A-share event calendar',
  shape: 'event',
  params: cnTradeDateParams,
  fields: [
    field('id', 'Id', 'text', 'key'),
    field('time', 'Trading day', 'time', 'time'),
    field('symbol', 'Symbol', 'text', 'category'),
    field('name', 'Name', 'text', 'label'),
    field('category', 'Category', 'text', 'category'),
    field('kind', 'Kind', 'text', 'category'),
    field('date', 'Event date', 'text', 'label'),
    field('tradeDate', 'Trading day', 'text', 'label'),
    field('shifted', 'Moved to next trading day', 'boolean', 'category'),
    field('group', 'Relative to anchor', 'text', 'category'),
    field('value', 'Value', 'number', 'value'),
    field('unit', 'Unit', 'text', 'category'),
    field('shares', 'Unlocked shares', 'number', 'value', 'shares'),
    field('ratio', 'Share of float before unlock', 'number', 'percent', 'ratio'),
    field('tier', 'Unlock size tier', 'text', 'category'),
    field('bonus', 'Bonus shares per 10', 'number', 'value', 'shares'),
    field('period', 'Report period', 'text', 'label'),
    field('detail', 'Detail', 'text', 'label'),
    field('source', 'Source', 'text', 'category'),
  ],
}

/** 上游的一个事件，归一之前：日子是上游写的（YYYY-MM-DD），数已换成我们的单位。 */
export type RawCnEvent = {
  kind: CnEventKind
  symbol: string
  name: string
  date: string
  value?: number | null
  unit?: string | null
  shares?: number | null
  ratio?: number | null
  bonus?: number | null
  period?: string | null
  detail?: string | null
  source: string
}
