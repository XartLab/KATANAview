// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股主线排行的标准数据集（#2688，TSP E09 / E12、复盘吧 Z06）：字段与单位只在这里定义；算法在 cn-mainline.ts，来源与取不到的原因在各自的连接器里写。
// 名字与列名用英文（决策记录 0034）。

const field = (name: string, label: string, type: DatasetField['type'], role: DatasetField['role']): DatasetField => ({
  name,
  label,
  type,
  role,
})

/** days 收字符串也收数（界面下拉写进参数的是字符串）；上限 30：上游涨停原因只留约 30 天（#447）。date 是窗口最后一天，不写是最近一个有数据的交易日。 */
export const cnMainlineParams = z
  .object({ days: z.coerce.number().int().min(1).max(30).optional(), date: cnTradeDateParams.shape.date })
  .strict()

/**
 * 主线（按题材的涨停梯队）：到 date 为止最近 days 个交易日（不写是 10），每天按名次一个题材一行，最多 30 名。
 * 题材是每只票当天的涨停原因（同花顺原文按「+」拆，cn.limitUpReasons），板数是东方财富涨停池的连板数（cn.limitUp；对不上的票退回原因里的「N天M板」）。
 * score 是 0–100 的主线分：当天涨停家数、最高板、梯队档位数（rungs，二板及以上出现了几种板数）、二板以上家数各在当天截面里排名归一，按 0.35 / 0.25 / 0.25 / 0.15 加权；
 * 当天涨停少于 3 家的题材不参与，简称带 ST 的票不算（口径照 tick-stock-panel market_mainline.py）。members 是成员（代码、名称、板数）的 JSON 文字，龙头在前。
 * 那天没有题材行时放一行 theme 为 null 的占位：covered 是那天有没有数据，missing 写没数据的原因（或那天的数要说明的地方）；不拿别的日子顶、不插值。
 * 窗口只到 date 那天，不看它之后的数据。
 */
export const CN_MAINLINE: DatasetDefinition<typeof cnMainlineParams> = {
  id: 'cn.mainline',
  name: 'Mainline themes',
  shape: 'series',
  params: cnMainlineParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('theme', 'Theme', 'text', 'label'),
    field('rank', 'Rank', 'number', 'value'),
    field('score', 'Mainline score', 'number', 'value'),
    field('limitUpCount', 'Limit-ups', 'number', 'value'),
    field('tier2Plus', 'Two or more boards', 'number', 'value'),
    field('maxBoards', 'Highest tier', 'number', 'value'),
    field('boardsSum', 'Boards total', 'number', 'value'),
    field('rungs', 'Ladder rungs', 'number', 'value'),
    field('leader', 'Leader', 'text', 'label'),
    field('leaderSymbol', 'Leader symbol', 'text', 'category'),
    field('members', 'Members', 'text', 'category'),
    field('covered', 'Has data', 'boolean', 'category'),
    field('missing', 'Missing', 'text', 'category'),
  ],
}
