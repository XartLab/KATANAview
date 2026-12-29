// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// 历史牛股（复盘吧 Z63 / Z102，#2990）：由本机服务的全市场日线存档算，口径在市场包 cn-bull-history.ts。
// 回看范围就是日线存档覆盖的交易日（最近约 260 个），不外推、不另取 2010 年以来的人工清单；每一行都带存档的起止与天数，界面照写。
// 名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const PERCENT = '%'
const CNY = 'CNY'

/** 窗口 N（交易日），字符串，跟界面分段控件的值一致；同 cn-bull-history.ts 的 CN_BULL_WINDOWS。 */
export const CN_BULL_DAYS = ['10', '20', '60'] as const
export type CnBullDays = (typeof CN_BULL_DAYS)[number]

/** date：存档用到哪一天为止（复盘往日时不看之后的日线）；不写是存档的最后一天。 */
export const cnBullHistoryParams = z.object({ days: z.enum(CN_BULL_DAYS), date: cnTradeDateParams.shape.date }).strict()

/**
 * 历史牛股：每只股票在窗口 N 里涨幅最大的一段（只有涨过的票才有行），按涨幅从高到低，rank 从 1 起。
 * gainPercent 是前复权收盘的涨幅（启动日收盘到见顶日收盘）；days 是这只票自己的交易日数（停牌不算）。startClose / topClose 是那两天的不复权收盘
 * （当时盘面上的价；中间有除权时两者之比不等于涨幅）。
 * startIndex / topIndex 是启动日、见顶日在存档交易日历里的序号（同一张表里可比，给同期对照算重叠）。
 * limitUps、maxStreak：启动日之后到见顶日（含）收在涨停价的天数与最高连板。
 * theme 是这段区间里涨停原因存档出现最多的题材；没有时 themeNote 写为什么：noArchive（这段没有一天的涨停原因存档）、noReason（有存档，这只票没上过）。
 * themeDays 是这段区间里有涨停原因存档的天数。
 * drawdownPercent 是见顶后 5 个交易日里最低收盘相对见顶收盘的跌幅（≤ 0，不跌是 0）；afterDays 是见顶后能接上的交易日数，不足 5 时 drawdownPercent 是 null。
 * archiveFrom / archiveTo / archiveDays：这张表用到的日线存档的起止与存下的交易日数，每行一样。
 * st 按见顶日那天的简称判（PIT）；board 是 main、chinext、star、bse。
 * 存档的交易日不到 N + 1 天时给够得着的最大一档（window 写实际是几日，source.incomplete 写「存档覆盖 X 天，不足 N 日，先给 M 日」）；
 * 哪一档都不够（不到 11 天）才回 not_ready（写明存档覆盖几天、不足 10 日），不回空表；存档还在回补时 source.incomplete 也写覆盖了几天。
 */
export const CN_BULL_HISTORY: DatasetDefinition<typeof cnBullHistoryParams> = {
  id: 'cn.bullHistory',
  name: 'Historical big winners',
  shape: 'table',
  params: cnBullHistoryParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('st', 'ST', 'boolean', 'category'),
    field('gainPercent', 'Gain', 'number', 'percent', PERCENT),
    field('startDate', 'Start date', 'text', 'category'),
    field('topDate', 'Top date', 'text', 'category'),
    field('days', 'Trading days', 'number', 'value'),
    field('startClose', 'Start close', 'number', 'value', CNY),
    field('topClose', 'Top close', 'number', 'value', CNY),
    field('limitUps', 'Limit-ups', 'number', 'value'),
    field('maxStreak', 'Highest streak', 'number', 'value'),
    field('theme', 'Theme', 'text', 'category'),
    field('themeNote', 'Theme note', 'text', 'category'),
    field('themeDays', 'Days with reason archive', 'number', 'value'),
    field('drawdownPercent', 'Drawdown in 5 days after top', 'number', 'percent', PERCENT),
    field('afterDays', 'Days after top', 'number', 'value'),
    field('startIndex', 'Start index', 'number', 'value'),
    field('topIndex', 'Top index', 'number', 'value'),
    /** 实际是几日窗口：要的 N 存档不够时比 days 小。 */
    field('window', 'Window', 'number', 'value'),
    field('archiveFrom', 'Archive from', 'text', 'category'),
    field('archiveTo', 'Archive to', 'text', 'category'),
    field('archiveDays', 'Archive days', 'number', 'value'),
  ],
}

/** symbol 是「代码.交易所」；空串是还没选，回空表（不是错）。date 同 cn.bullHistory。 */
export const cnBullPathParams = z.object({ symbol: z.string().max(20), date: cnTradeDateParams.shape.date }).strict()

/**
 * 历史牛股的走势：一只票在日线存档里的每个交易日一行（停牌的日子没有行），从早到晚。close 是前复权收盘（每段以段里最后一天为准，那天等于不复权收盘）；
 * segment 是能接上的段号，存档缺日或昨收缺失处换段，跨段的价格不可比（画图时断开）。rawClose 是不复权收盘。
 * limitUp 是这天收在涨停价（同 cn.bullHistory 的判法）。
 */
export const CN_BULL_PATH: DatasetDefinition<typeof cnBullPathParams> = {
  id: 'cn.bullPath',
  name: 'Historical big winner path',
  shape: 'series',
  params: cnBullPathParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('close', 'Adjusted close', 'number', 'value', CNY),
    field('rawClose', 'Close', 'number', 'value', CNY),
    field('limitUp', 'Limit-up close', 'boolean', 'category'),
    field('segment', 'Segment', 'number', 'value'),
  ],
}

export const CN_BULL_DATASETS: readonly DatasetDefinition[] = [CN_BULL_HISTORY, CN_BULL_PATH]
