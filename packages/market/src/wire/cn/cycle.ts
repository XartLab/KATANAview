// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// 情绪周期与主线（功能与口径照 tick-stock-panel 的 market_phase.py、market_mainline.py、abnormal_moves.py，MIT）：
// 情绪周期阶段 cn.marketPhase 与阶段段 cn.phaseSegments、市场主线 cn.mainline 与窗口排行 cn.mainlineLeaders。异动边缘 cn.abnormalEdge 由市场包按交易规则计算。
// 比例一律是小数（unit 'ratio'），不是百分数。情绪周期、主线与梯队共用日线计算，停牌不打断连板。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const RATIO = 'ratio'
const CNY = 'CNY'

/**
 * 主线的标签过滤（照 TSP 的 mainline filter）：成分数不在 [minMembers, maxMembers] 里的标签（宽基、风格）与 blacklist 里的不参与排名；
 * 不写用 TSP 的默认（4、600、空）。blacklist 是逗号（顿号、分号、空格也行）分开的标签名。
 */
const mainlineFilter = {
  minMembers: z.coerce.number().int().min(1).max(10_000).optional(),
  maxMembers: z.coerce.number().int().min(1).max(10_000).optional(),
  blacklist: z.string().max(1_000).optional(),
}

export const CN_PHASES = ['ice', 'ignite', 'rally', 'climax', 'ebb', 'repair'] as const
export type CnPhase = (typeof CN_PHASES)[number]

export const cnMarketPhaseParams = z
  .object({ days: z.coerce.number().int().min(1).max(400).optional(), date: cnTradeDateParams.shape.date })
  .strict()

/**
 * 情绪周期阶段：一个交易日一行，从早到晚，最近 days 个交易日（不写是 60）。阶段由连板梯队判：高度（最高连板）、首板与二板以上家数、
 * 晋级率（昨天连板池今天接着封的比例，池子不到 10 家是 null）、封板率、梯队完整度（2 板到最高板之间有票的档位占比，最高板不到 3 板是 null）；
 * 各量先做约 5 日的指数平滑，同一个新阶段连着两天才切换；大盘五档 state 是弱势、偏弱的日子不判主升、高潮、启动；
 * 往日没有综合分的源 state 是 null，不做这一条。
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
  .object({ kind: z.enum(['concept', 'industry']).optional(), date: cnTradeDateParams.shape.date, ...mainlineFilter })
  .strict()

/**
 * 市场主线：一个交易日里按概念（或前两级行业）聚合的涨停梯队，主线分 = 涨停家数、最高连板、梯队档位数、二板以上家数各自的截面名次归一后
 * 按 0.35、0.25、0.25、0.15 加权（0–100）。当天至少 3 家涨停的才排，只给前 30；ST 不算；标签过滤见 mainlineFilter（默认成分数 4–600、黑名单空）。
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
 * 同天数比累计主线分，写成「名字 天数」用「 · 」连起来；symbol、name 是第一条主线的龙头；还没有板块成分时这三列是 null。
 */
export const cnPhaseSegmentsParams = cnMarketPhaseParams.extend(mainlineFilter).strict()

export const CN_PHASE_SEGMENTS: DatasetDefinition<typeof cnPhaseSegmentsParams> = {
  id: 'cn.phaseSegments',
  name: 'Market phase segments',
  shape: 'table',
  params: cnPhaseSegmentsParams,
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
    ...mainlineFilter,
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

export const cnBoardRankRotationParams = z
  .object({
    days: z.coerce.number().int().min(7).max(30).optional(),
    kind: z.enum(['concept', 'industry']).optional(),
    date: cnTradeDateParams.shape.date,
  })
  .strict()

/**
 * 板块涨幅轮动：最近 days 个交易日（7–30，不写是 12）每天把概念（行业）按板块涨幅排名（真实源是板块指数的涨跌幅，模拟源是成分股平均涨幅），一个成员一行，按最新名次排。
 * 某天没数的名次记 999。真实源盘中的最后一天是此刻的涨跌幅。signal 是主信号（signals 里的第一个）：主线 persistent（近 3 天平均与最新都在前 10）、新晋 rising
 * （最早在 30 外、最新进前 20、升了至少 20 名）、退潮 fading（最早在前 10、最新掉到 30 外、降了至少 20 名）、稳定 institutional
 * （名次标准差 ≤ 5 且平均在前 20）、波动 hot_money（标准差 ≥ 20），每类只给前 8。pcts、ranks 是从早到晚的 JSON 数组，cumulative 是从首日起的累计涨幅。
 */
export const CN_BOARD_RANK_ROTATION: DatasetDefinition<typeof cnBoardRankRotationParams> = {
  id: 'cn.boardRankRotation',
  name: 'Board rank rotation',
  shape: 'table',
  params: cnBoardRankRotationParams,
  fields: [
    field('member', 'Board', 'text', 'key'),
    field('latestRank', 'Latest rank', 'number', 'value'),
    field('earliestRank', 'Earliest rank', 'number', 'value'),
    field('rankChange', 'Rank change', 'number', 'value'),
    field('avgRank', 'Average rank', 'number', 'value'),
    field('rankStd', 'Rank spread', 'number', 'value'),
    field('latestChange', 'Latest change', 'number', 'percent', RATIO),
    field('signal', 'Signal', 'text', 'category'),
    field('signals', 'Signals', 'text', 'category'),
    field('pcts', 'Daily changes', 'text', 'label'),
    field('cumulative', 'Cumulative change', 'text', 'label'),
    field('ranks', 'Daily ranks', 'text', 'label'),
  ],
}

export const cnThemeMembersParams = z
  .object({ board: z.string().max(60).optional(), date: cnTradeDateParams.shape.date })
  .strict()

/** 概念（行业）成分：一只票一行，按当天涨跌幅从高到低；boards 是当天的连板数（没涨停是 0）。 */
export const CN_THEME_MEMBERS: DatasetDefinition<typeof cnThemeMembersParams> = {
  id: 'cn.themeMembers',
  name: 'Theme members',
  shape: 'table',
  params: cnThemeMembersParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('change', 'Change', 'number', 'percent', RATIO),
    field('boards', 'Limit-up streak', 'number', 'value'),
    field('amount', 'Turnover value', 'number', 'value', CNY),
  ],
}

export const cnAbnormalEdgeParams = cnTradeDateParams

/**
 * 异动边缘：离交易所异常波动披露阈值近的票，判得了的按接近度从高到低最多 200 行、只列接近度 ≥ 0.5 的；判不了的排在后面写 reason。
 * 偏离值 = 个股区间涨跌幅（按交易所昨收，除权不算跌）− 基准指数同期涨跌幅，连续 3 / 10 / 30 个交易日「内」取最接近阈值的那段；
 * 公告过异动后下一个交易日起重新起算。阈值、基准按板块和日期取自交易规则（rules-cn.ts，那里写着条号与链接）。
 * 接近度 = |偏离| ÷ 那个方向的阈值：≥ 1 已触发（triggered），≥ 0.7 边缘（edge），其余观察（watch）；判不了是 na。
 * reason：suspended 停牌、newListing 新股不设涨跌幅、archiveGap 缺日线、noBenchmark 指数缺数据、oldRules 旧规则未核对。
 * nextMove：nextDate 那天（数据日的下一个交易日，盘中就是今天）收盘再涨（正）或跌（负）这么多会触发，指数按不动估；涨跌停以内够不着是 null，date（这行数据的日期）不是最后一个收完盘的交易日也是 null。
 * 判不了的每种原因最多列 20 只，其余合成一行（symbol、name 空，count 是只数）。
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
    field('nextMove', 'Move to trigger tomorrow', 'number', 'percent', RATIO),
    field('benchmark', 'Benchmark', 'text', 'category'),
    field('reason', 'Reason', 'text', 'category'),
    field('nextDate', 'Trigger session', 'text', 'category'),
    field('date', 'Data date', 'text', 'category'),
    field('count', 'More stocks', 'number', 'value'),
  ],
}

export const CN_DAILY_CYCLE: readonly DatasetDefinition[] = [
  CN_MARKET_PHASE,
  CN_PHASE_SEGMENTS,
  CN_MAINLINE,
  CN_MAINLINE_LEADERS,
  CN_LIMIT_LADDER,
]

export const CN_CYCLE_DATASETS: readonly DatasetDefinition[] = [
  ...CN_DAILY_CYCLE,
  CN_BOARD_RANK_ROTATION,
  CN_THEME_MEMBERS,
  CN_ABNORMAL_EDGE,
]
