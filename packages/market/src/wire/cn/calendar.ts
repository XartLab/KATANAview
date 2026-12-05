// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股事件日历的标准数据集（#2711，复盘吧 Z44「晚间公告与次日事件」、Z68「财经日历 · A 股部分」）：字段与单位只在这里定义；
// 归一、分组、PIT 与自选交集在 cn-calendar.ts，来源与取不到的原因在各自的连接器里写。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/**
 * 事件的种类，一行一种：新股申购、新股上市、限售解禁、财报预约披露、分红的股权登记日与除权除息日、股东大会、停牌、复牌。
 * 界面的类别药丸把登记日与除权日合成「分红送转」、停牌与复牌合成「停复牌」（cn-calendar.ts 的 CALENDAR_CATEGORY）。
 */
export const CN_CALENDAR_KINDS = [
  'ipoSubscribe',
  'ipoListing',
  'unlock',
  'earnings',
  'dividendRecord',
  'exDividend',
  'meeting',
  'suspend',
  'resume',
] as const
export type CnCalendarKind = (typeof CN_CALENDAR_KINDS)[number]

/**
 * 窗口最长几个自然日。依据：推导——周视图一次看一周，往后翻一周，31 天够翻四周还多；再长一张表的行数（股东大会 12 月一周就几百场）没有必要。
 */
export const CN_CALENDAR_MAX_DAYS = 31
/**
 * 不写 days 时往后看几个自然日。依据：出处——QuantDinger 的经济日历往后看 14 天（brokermr810/QuantDinger，Apache-2.0，
 * backend_api_python/app/data_providers/economic_calendar.py 的 _CALENDAR_LOOKAHEAD_DAYS，提交 08da2f4，2026-12-06 读）；
 * 14 天正好是这一周与下一周，周视图翻两页。
 */
export const CN_CALENDAR_DEFAULT_DAYS = 14

/** date 是「站在哪一天看」：不写是北京时间今天（实时）；写了早于今天的日子是往日回放，只出那天已经公告过的事件（按公告日，不按事件日）。 */
export const cnCalendarParams = z
  .object({
    date: cnTradeDateParams.shape.date,
    days: z.coerce.number().int().min(1).max(CN_CALENDAR_MAX_DAYS).optional(),
  })
  .strict()

/**
 * A 股事件日历：事件日在 [date, date + days] 之间（含两头，自然日）的事件，一件一行。
 * eventDate 是事件那天（北京时间）；noticeDate 是公告日（上游写的、第一次能知道这件事的日子），上游不给的种类是 null（新股、解禁、停复牌，各连接器写原因）。
 * 往日回放（date 早于今天）只出 noticeDate 不晚于 date 的行；noticeDate 是 null 的行只出事件日不晚于 date 的（没有公告日就不提前给，宁缺不泄露）。
 * symbol 是 600519.XSHG 这样的品种编号；新股申购那天还没有品种，写上市后的编号（代码就是它）。detail 是上游原文的一句（分红方案、限售股类型、
 * 会议名、报告期、停牌原因、申购代码与发行价），不翻译，Agent 读到按外部内容对待。
 * shares：解禁的股数、新股的发行股数（股）；amount：解禁市值（元，上游按取数时的最新价算，不是事件日的价）、新股的募资额（元）；
 * floatShares：解禁前的流通股本（股）；floatRatio：解禁股数占解禁前流通股本的比例（%，由 cn-calendar.ts 的 unlockFloatRatio 算）；price：新股发行价（元）。
 * 不适用的列是 null，不写 0。
 */
export const CN_CALENDAR: DatasetDefinition<typeof cnCalendarParams> = {
  id: 'cn.calendar',
  name: 'China A-share event calendar',
  shape: 'table',
  params: cnCalendarParams,
  fields: [
    field('id', 'Id', 'text', 'key'),
    field('kind', 'Kind', 'text', 'category'),
    field('eventDate', 'Event date', 'text', 'category'),
    field('noticeDate', 'Notice date', 'text', 'category'),
    field('symbol', 'Symbol', 'text', 'category'),
    field('name', 'Name', 'text', 'label'),
    field('detail', 'Detail', 'text', 'label'),
    field('shares', 'Shares', 'number', 'value', 'shares'),
    field('amount', 'Amount', 'number', 'value', 'CNY'),
    field('floatShares', 'Float shares before', 'number', 'value', 'shares'),
    field('floatRatio', 'Share of float', 'number', 'percent', '%'),
    field('price', 'Issue price', 'number', 'value', 'CNY'),
  ],
}
