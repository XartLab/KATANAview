// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { CN_BOARD_TYPES } from './boards.ts'
import { cnTradeDateParams } from './pools.ts'

// 板块分析的标准数据集（#2645，tick-stock-panel 第 11 节「概念与行业分析」）：板块轮动矩阵 cn.boardRotation、板块龙头 cn.boardLeaders。
// 两张都用新浪一家的板块（cn.fundFlow 的板块、cn.boardMembers 的成分），不跟东方财富的板块名混（#2167 的实现决定 4）。
// 算法是市场包的纯函数（cn-sectors.ts），真实源与模拟源跑同一份。名字与列名用英文（决策记录 0034）。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const PERCENT = '%'

/**
 * 轮动矩阵看几个交易日：7 到 30，默认 12。范围与默认照 tick-stock-panel（backend/app/services/rps_rotation.py 的 build_rps_rotation，
 * `days = max(7, min(30, days))`、默认 12，MIT，2026-12-04 读）。参数收字符串也收数（界面下拉写进参数的是字符串）。
 */
export const CN_ROTATION_DAYS = { min: 7, max: 30, default: 12 } as const

export const cnBoardRotationParams = z
  .object({
    type: z.enum(CN_BOARD_TYPES),
    days: z.coerce.number().int().min(CN_ROTATION_DAYS.min).max(CN_ROTATION_DAYS.max).optional(),
    date: cnTradeDateParams.shape.date,
  })
  .strict()
export type CnBoardRotationParams = z.infer<typeof cnBoardRotationParams>

/**
 * 板块轮动矩阵：最近 days 个交易日（最后一天是 date，不写是最近一个有数据的交易日），每天把所有板块按当天涨跌幅从高到低排，一个（交易日，板块）一行。
 * 同一天 rank 从 1 起、count 是那天排了几个板块。那天没有数据（本机没存过档、上游取不到）只留一行：板块列是空的，missing 写原因（横轴不少一天，不拿别的日子顶）。
 * 涨跌幅是上游给的板块涨跌幅（新浪板块页的口径），不是 tick-stock-panel 的成分简单平均：两家各自的板块指数，排名的意思一样。
 */
export const CN_BOARD_ROTATION: DatasetDefinition<typeof cnBoardRotationParams> = {
  id: 'cn.boardRotation',
  name: 'Sector rotation',
  shape: 'table',
  params: cnBoardRotationParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('rank', 'Rank', 'number', 'value'),
    field('count', 'Boards that day', 'number', 'value'),
    /** 上游的板块代码（新浪是 new_ysbz、gn_rzrq 这种），同 cn.fundFlow 的 code。 */
    field('code', 'Code', 'text', 'category'),
    field('name', 'Name', 'text', 'label'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('netInflow', 'Net inflow', 'number', 'value', CNY),
    field('missing', 'Missing', 'text', 'category'),
  ],
}

/** 板块：新浪板块代码或名字，同 cn.boardMembers（空串是还没选板块，回空表）。 */
export const cnBoardLeadersParams = z.object({ board: z.string().max(60), date: cnTradeDateParams.shape.date }).strict()
export type CnBoardLeadersParams = z.infer<typeof cnBoardLeadersParams>

/**
 * 板块龙头：一个板块的成分，一只一行，按龙头分从高到低，rank 从 1 起。成分与行情是新浪的（同 cn.boardMembers），量比取全市场快照（cn.snapshot），
 * 连板数取涨停梯队（cn.ladder，封住的那一档；没涨停是 0）。
 * date 是往日时：行情与量比取那天的全市场快照存档，连板取那天的梯队，成分是今天的（新浪不给往日成分，来源的 incomplete 写明）；
 * 那天没有快照存档就报「没有存档」，不拿今天的顶（#2646 评审）。
 * 龙头分（0–100）照 tick-stock-panel 的 6 因子（frontend/src/custom/concept-analysis/Page.tsx 的 leaderScore，MIT，2026-12-04 读）：
 * 动能 35%、换手 22%、成交 18%、市值 15%、量比 7%、连板 3%，每项先压到 0–100（*Part 列），口径见 cn-sectors.ts。缺的输入按 TSP 的默认补
 * （涨跌幅、换手、成交、市值缺是 0，量比缺是 1），那一项的分照算，不是 null；缺了什么写在 missing 里。
 */
export const CN_BOARD_LEADERS: DatasetDefinition<typeof cnBoardLeadersParams> = {
  id: 'cn.boardLeaders',
  name: 'Sector leaders',
  shape: 'table',
  params: cnBoardLeadersParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('last', 'Last', 'number', 'value', CNY),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('turnoverRate', 'Turnover rate', 'number', 'percent', PERCENT),
    field('amount', 'Turnover value', 'number', 'value', CNY),
    field('floatMarketCap', 'Float market cap', 'number', 'value', CNY),
    field('volumeRatio', 'Volume ratio', 'number', 'value'),
    field('streak', 'Boards', 'number', 'value'),
    field('leaderScore', 'Leader score', 'number', 'value'),
    field('momentumPart', 'Momentum', 'number', 'value'),
    field('turnoverPart', 'Turnover', 'number', 'value'),
    field('amountPart', 'Turnover value', 'number', 'value'),
    field('capPart', 'Market cap', 'number', 'value'),
    field('volumePart', 'Volume ratio', 'number', 'value'),
    field('streakPart', 'Boards', 'number', 'value'),
    field('missing', 'Missing', 'text', 'category'),
  ],
}

export const CN_SECTOR_DATASETS: readonly DatasetDefinition[] = [CN_BOARD_ROTATION, CN_BOARD_LEADERS]
