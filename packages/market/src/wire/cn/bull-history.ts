// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// 历史牛股 cn.bullHistory（#2729，复盘吧 Z63）：口径与算法在市场包 cn-bull-history.ts（真实源与模拟源跑同一份），这里只定字段与单位。
// 本机服务由全市场日线存档逐日回算（day-bars.ts），回看跨度就是存档覆盖的跨度（archiveFrom），存档以外的日子不补。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/** N 取几个交易日。依据：#2729「实现决定」（复盘吧 Z63 的 10、20、60 日，docs/parity/fupanba.md）。 */
export const CN_BULL_WINDOWS = ['10', '20', '60'] as const
export type CnBullWindow = (typeof CN_BULL_WINDOWS)[number]
/** 每只票最多取几段。依据：#2729「实现决定」。 */
export const CN_BULL_MAX_SEGMENTS = 3
/** 每个 N 取涨幅前多少段。依据：待定（起始值 200，#2729「实现决定」；够不够、多不多由测量票 #2730 定）。 */
export const CN_BULL_TOP = 200
/** 新股上市后剔除的交易日数。依据：#2729「实现决定」，TSP 上市窗口口径（#2687）。 */
export const CN_BULL_IPO_SKIP = 20

/** days 是 N（10、20、60 个交易日），写成字符串跟界面的值一致；date 是回放的那天（不写是存档里最后一天）。 */
export const cnBullHistoryParams = z
  .object({ days: z.enum(CN_BULL_WINDOWS), date: cnTradeDateParams.shape.date })
  .strict()

/**
 * 历史牛股：一段一行，按区间涨幅从高到低，rank 从 1 起，取前 CN_BULL_TOP 段（同一只票最多 CN_BULL_MAX_SEGMENTS 段、互不重叠）。
 * 区间涨幅 = 段内最高的前复权收盘 ÷ 起点前一日的前复权收盘 − 1（%）；startDate 起点、peakDate 见顶日，同一只票的段起点到见顶不重叠。
 * limitUps 段内收在涨停价上的天数，maxStreak 段内最长的连续涨停；theme 是段内涨停原因存档里出现最多的题材，没有存档是 null（不猜）。
 * ongoing：见顶日就是 date（到那天还在创新高），段还没走完。st 按存档里最近的简称认。archiveFrom 是日线存档的头一天（回看从哪天起）。
 * 新股上市后自己的前 CN_BULL_IPO_SKIP 个交易日不进段。只用 date 及以前的日线（PIT）。
 */
export const CN_BULL_HISTORY: DatasetDefinition<typeof cnBullHistoryParams> = {
  id: 'cn.bullHistory',
  name: 'Historical top gainers',
  shape: 'table',
  params: cnBullHistoryParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('st', 'ST', 'boolean', 'category'),
    field('startDate', 'Start', 'text', 'category'),
    field('peakDate', 'Peak', 'text', 'category'),
    field('changePercent', 'Gain', 'number', 'percent', '%'),
    field('limitUps', 'Limit-ups in run', 'number', 'value'),
    field('maxStreak', 'Longest streak', 'number', 'value'),
    field('theme', 'Theme', 'text', 'category'),
    field('ongoing', 'Ongoing', 'boolean', 'category'),
    field('archiveFrom', 'Archive from', 'text', 'category'),
  ],
}
