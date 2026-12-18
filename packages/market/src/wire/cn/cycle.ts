// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// 情绪周期与主线（功能与口径照 tick-stock-panel 的 market_phase.py、market_mainline.py、abnormal_moves.py，MIT）：
// 情绪周期阶段 cn.marketPhase 与阶段段 cn.phaseSegments、市场主线 cn.mainline 与窗口排行 cn.mainlineLeaders、异动边缘 cn.abnormalEdge。计算在 Rust（packages/data-engine 的 src/ashare/）。
// 比例一律是小数（unit 'ratio'），不是百分数。现在只有模拟行情源提供这三张表。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const RATIO = 'ratio'
const CNY = 'CNY'

export const CN_PHASES = ['ice', 'ignite', 'rally', 'climax', 'ebb', 'repair'] as const
export type CnPhase = (typeof CN_PHASES)[number]

export const cnMarketPhaseParams = z
  .object({ days: z.coerce.number().int().min(1).max(400).optional(), date: cnTradeDateParams.shape.date })
  .strict()

/**
 * 情绪周期阶段：一个交易日一行，从早到晚，最近 days 个交易日（不写是 60）。阶段由连板梯队判：高度（最高连板）、首板与二板以上家数、
 * 晋级率（昨天连板池今天接着封的比例，池子不到 10 家是 null）、封板率、梯队完整度（2 板到最高板之间有票的档位占比，最高板不到 3 板是 null）；
 * 各量先做约 5 日的指数平滑，同一个新阶段连着两天才切换；大盘五档是弱势、偏弱的日子不判主升、高潮、启动。
 */
export const CN_MARKET_PHASE: DatasetDefinition<typeof cnMarketPhaseParams> = {
  id: 'cn.marketPhase',
  name: 'Market phase',
  shape: 'series',
  params: cnMarketPhaseParams,
  fields: [
    field('date', 'Date', 'text', 'key'),
    field('phase', 'Phase', 'text', 'category'),
    field('state', 'Market state', 'text', 'category'),
    field('height', 'Highest tier', 'number', 'value'),
    field('firstBoard', 'First boards', 'number', 'value'),
    field('ge2', 'Two or more boards', 'number', 'value'),
    field('ge3', 'Three or more boards', 'number', 'value'),
    field('ge5', 'Five or more boards', 'number', 'value'),
    field('ladderCompleteness', 'Ladder completeness', 'number', 'percent', RATIO),
    field('promoPool', 'Promotion pool', 'number', 'value'),
    field('promoRate', 'Promotion rate', 'number', 'percent', RATIO),
    field('sealRate', 'Seal rate', 'number', 'percent', RATIO),
  ],
}

export const cnMainlineParams = z
  .object({ kind: z.enum(['concept', 'industry']).optional(), date: cnTradeDateParams.shape.date })
  .strict()

/**
 * 市场主线：一个交易日里按概念（或前两级行业）聚合的涨停梯队，主线分 = 涨停家数、最高连板、梯队档位数、二板以上家数各自的截面名次归一后
 * 按 0.35、0.25、0.25、0.15 加权（0–100）。当天至少 3 家涨停的才排，只给前 30；成分数不在 4–600 之间的标签（宽基、风格）与 ST 不算。
 */
export const CN_MAINLINE: DatasetDefinition<typeof cnMainlineParams> = {
  id: 'cn.mainline',
  name: 'Mainline themes',
  shape: 'table',
  params: cnMainlineParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('member', 'Theme', 'text', 'key'),
    field('score', 'Score', 'number', 'value'),
    field('limitUpCount', 'Limit-ups', 'number', 'value'),
    field('ge2Count', 'Two or more boards', 'number', 'value'),
    field('maxBoards', 'Highest tier', 'number', 'value'),
    field('boardsSum', 'Boards total', 'number', 'value'),
    field('rungsFilled', 'Tiers filled', 'number', 'value'),
    field('symbol', 'Leader', 'text', 'category'),
    field('name', 'Leader name', 'text', 'label'),
  ],
}

/**
 * 阶段段：最近 days 个交易日（不写是 120）里连续同阶段合成一段，从早到晚；段内高度、首板、二板以上取平均，晋级率只平均有数的日子，
 * 封板率缺数按 0 算；nextPhase 是下一段的阶段（最后一段没有）。mainlines 是段内主导的概念主线前 3：进当天前 5 的天数多的在前，
 * 同天数比累计主线分，写成「名字（天数）」用「 · 」连起来；symbol、name 是第一条主线的龙头。
 */
export const CN_PHASE_SEGMENTS: DatasetDefinition<typeof cnMarketPhaseParams> = {
  id: 'cn.phaseSegments',
  name: 'Market phase segments',
  shape: 'table',
  params: cnMarketPhaseParams,
  fields: [
    field('start', 'Start', 'text', 'key'),
    field('end', 'End', 'text', 'category'),
    field('phase', 'Phase', 'text', 'category'),
    field('days', 'Days', 'number', 'value'),
    field('avgHeight', 'Average highest tier', 'number', 'value'),
    field('avgFirstBoard', 'Average first boards', 'number', 'value'),
    field('avgGe2', 'Average two or more boards', 'number', 'value'),
    field('avgPromo', 'Average promotion rate', 'number', 'percent', RATIO),
    field('avgSealRate', 'Average seal rate', 'number', 'percent', RATIO),
    field('nextPhase', 'Next phase', 'text', 'category'),
    field('mainlines', 'Leading themes', 'text', 'label'),
    field('symbol', 'Leader', 'text', 'category'),
    field('name', 'Leader name', 'text', 'label'),
  ],
}

export const cnMainlineLeadersParams = z
  .object({
    days: z.coerce.number().int().min(1).max(250).optional(),
    kind: z.enum(['concept', 'industry']).optional(),
    date: cnTradeDateParams.shape.date,
  })
  .strict()

/** 主线排行：最近 days 个交易日（不写是 20）里当过当天第一的主线，按当第一的天数、再按平均主线分排，前 10。 */
export const CN_MAINLINE_LEADERS: DatasetDefinition<typeof cnMainlineLeadersParams> = {
  id: 'cn.mainlineLeaders',
  name: 'Mainline leaders',
  shape: 'table',
  params: cnMainlineLeadersParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('member', 'Theme', 'text', 'key'),
    field('top1Days', 'Days at first', 'number', 'value'),
    field('avgScore', 'Average score', 'number', 'value'),
    field('maxBoards', 'Highest tier', 'number', 'value'),
  ],
}

export const cnLimitLadderParams = z
  .object({ direction: z.enum(['up', 'down']).optional(), date: cnTradeDateParams.shape.date })
  .strict()

/**
 * 由日线推的连板 / 连跌梯队（direction 不写是 up）：一只票一行，从高档到低档，档内先封住、再炸板（翘板）、再断板（止跌）。
 * 涨停 = 收盘 ≥ 涨停价，炸板 = 收盘 < 涨停价且最高 ≥ 涨停价；跌停 = 收盘 ≤ 跌停价，翘板 = 最低 ≤ 跌停价、收盘 > 跌停价且收阳；
 * 断板（止跌）= 昨天在梯队里、今天两样都不是。封住的档是当天的连板（连跌）数，其余记在昨天的数 + 1 那一档。
 * tierSealed、tierCandidates 是这一档封住的只数与候选只数（首板档没有候选）。
 */
export const CN_LIMIT_LADDER: DatasetDefinition<typeof cnLimitLadderParams> = {
  id: 'cn.limitLadder',
  name: 'Day-bar ladder',
  shape: 'table',
  params: cnLimitLadderParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('boards', 'Tier', 'number', 'value'),
    field('status', 'Status', 'text', 'category'),
    field('change', 'Change', 'number', 'percent', RATIO),
    field('close', 'Close', 'number', 'value', CNY),
    field('oneWord', 'One-price board', 'boolean', 'category'),
    field('tierSealed', 'Sealed in tier', 'number', 'value'),
    field('tierCandidates', 'Candidates in tier', 'number', 'value'),
  ],
}

export const cnAbnormalEdgeParams = cnTradeDateParams

/**
 * 异动边缘：离交易所异常波动披露阈值近的票，按接近度从高到低，最多 200 行，只列接近度 ≥ 0.5 的。
 * 偏离值 = 个股 3、10、30 日累计涨跌幅 − 板块基准指数同期涨跌幅；阈值主板 3 日 ±20%、创业板与科创板 ±30%、北交所 ±40%，
 * 10 日 +100% / −50%、30 日 +200% / −70%。接近度 = |偏离| ÷ 那个方向的阈值：≥ 1 已触发（triggered），≥ 0.7 边缘（edge），其余观察（watch）。
 */
export const CN_ABNORMAL_EDGE: DatasetDefinition<typeof cnAbnormalEdgeParams> = {
  id: 'cn.abnormalEdge',
  name: 'Abnormal fluctuation edge',
  shape: 'table',
  params: cnAbnormalEdgeParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('board', 'Board', 'text', 'category'),
    field('st', 'Risk warning', 'boolean', 'category'),
    field('status', 'Status', 'text', 'category'),
    field('maxCloseness', 'Closeness', 'number', 'percent', RATIO),
    field('close', 'Close', 'number', 'value', CNY),
    field('change', 'Change', 'number', 'percent', RATIO),
    field('deviate3', '3-day deviation', 'number', 'percent', RATIO),
    field('threshold3', '3-day threshold', 'number', 'percent', RATIO),
    field('closeness3', '3-day closeness', 'number', 'percent', RATIO),
    field('deviate10', '10-day deviation', 'number', 'percent', RATIO),
    field('threshold10', '10-day threshold', 'number', 'percent', RATIO),
    field('closeness10', '10-day closeness', 'number', 'percent', RATIO),
    field('deviate30', '30-day deviation', 'number', 'percent', RATIO),
    field('threshold30', '30-day threshold', 'number', 'percent', RATIO),
    field('closeness30', '30-day closeness', 'number', 'percent', RATIO),
  ],
}

export const CN_CYCLE_DATASETS: readonly DatasetDefinition[] = [
  CN_MARKET_PHASE,
  CN_PHASE_SEGMENTS,
  CN_MAINLINE,
  CN_MAINLINE_LEADERS,
  CN_LIMIT_LADDER,
  CN_ABNORMAL_EDGE,
]
