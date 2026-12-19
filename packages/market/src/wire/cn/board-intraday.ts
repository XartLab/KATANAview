// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { CN_BOARD_TYPES } from './boards.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股板块盘中轮动的三个标准数据集（TSP L16、复盘吧 Z103）：板块 × 分钟的累计涨跌幅与净流入曲线、切换走势、带派生量的榜单。
// 原料是板块资金流向（cn.fundFlow，新浪的一套板块：涨跌幅是成分等权的平均涨跌幅，净流入是全部成交的「流入 − 流出」）在盘中每分钟的快照，
// 由本机服务在交易时段里存（上游只给此刻的一张表，不存就没有）。派生量的口径照 tick-stock-panel 的 sector_rotation.py 文件头（MIT，2026-12-05 读），
// 算法在 cn-board-intraday.ts，三个数据集共用。名字与列名用英文（决策记录 0034）。
// PIT：每行的 time 是那一分钟（数据时点），availableAt 是服务存下那份快照的时刻（可用时刻）；表的 asOf 是最后一分钟、availableAt 是它存下的时刻。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const PERCENT = '%'

/** 选线依据：flow 按净流入取流入前 N 与流出前 N（复盘吧的取法）、change 按涨跌幅取领涨前 N 与领跌前 N。 */
export const CN_BOARD_INTRADAY_BY = ['flow', 'change'] as const
export type CnBoardIntradayBy = (typeof CN_BOARD_INTRADAY_BY)[number]

/** 线的分组：top 是流入（领涨）那一组、bottom 是流出（领跌）那一组、pinned 是另外点名要看的板块。 */
export const CN_BOARD_INTRADAY_GROUPS = ['top', 'bottom', 'pinned'] as const
export type CnBoardIntradayGroup = (typeof CN_BOARD_INTRADAY_GROUPS)[number]

/** 每组最多几条线：复盘吧是 10 + 10；20 + 20 = 40 条已经是一张图能分辨的上限之外，再多不给。 */
export const CN_BOARD_INTRADAY_MAX_LIMIT = 20

const common = {
  type: z.enum(CN_BOARD_TYPES),
  /** 不写是最近一个有盘中快照的交易日（交易日 09:30 之后是今天，否则是上一个交易日）；往日的只有本机存过的。 */
  date: cnTradeDateParams.shape.date,
}

export const cnBoardIntradayParams = z
  .object({
    ...common,
    by: z.enum(CN_BOARD_INTRADAY_BY).optional(),
    /** 每组几条线，默认 10。 */
    limit: z.number().int().min(1).max(CN_BOARD_INTRADAY_MAX_LIMIT).optional(),
    /** 另外要看的板块名（同 cn.fundFlow 的 name）；空字符串当没写。不在前 N 里也画出来，分组写 pinned。 */
    pin: z.string().max(64).optional(),
  })
  .strict()
export type CnBoardIntradayParams = z.infer<typeof cnBoardIntradayParams>

export const cnBoardDayParams = z.object(common).strict()
export type CnBoardDayParams = z.infer<typeof cnBoardDayParams>

/**
 * 板块盘中曲线：选中的板块一分钟一行（长表），板块之间按组（top、bottom、pinned）与最后一分钟的名次、同一板块从早到晚。
 * 选哪些板块按每个板块最后一次出现时的读数定：by=flow 是净流入为正的里最多的 N 个与为负的里最少的 N 个，by=change 是涨的里涨得最多与跌的里跌得最多的；一边不足 N 个就少给，不拿另一边凑。
 * 某分钟没存到快照、或这个板块那一分钟不在快照里，就没有那一行（不插值、不补）；涨跌幅超出 ±30% 的点当脏点去掉（A 股单只票的涨跌停最宽是 ±30%，
 * 成分等权平均不会超出）。rank 是这一分钟按 by 的那个量在全部板块里的名次（1 最强），十字线读出的排序用它。
 */
export const CN_BOARD_INTRADAY: DatasetDefinition<typeof cnBoardIntradayParams> = {
  id: 'cn.boardIntraday',
  name: 'Sector intraday lines',
  shape: 'series',
  params: cnBoardIntradayParams,
  fields: [
    field('code', 'Code', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('group', 'Group', 'text', 'category'),
    field('time', 'Time', 'time', 'time'),
    field('clock', 'Clock', 'text', 'category'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('netInflow', 'Net inflow', 'number', 'value', CNY),
    field('rank', 'Rank', 'number', 'value'),
    /** 是不是 pin 点名的那个板块（它在 top、bottom 组里也标出来，界面据此高亮联动的板块）。 */
    field('pinned', 'Pinned', 'boolean', 'category'),
    field('availableAt', 'Available at', 'time', 'value'),
  ],
}

/**
 * 切换走势：一分钟一行。rotation = 1 − 这一分钟与对照那一分钟各自涨幅前 10 的板块的重合率（0 到 1，越高领涨梯队换血越剧烈）；
 * 对照那一分钟是往前数满 60 个交易分钟（午休不算）的最近一份快照，不满 60 分钟时拿当天最早一份比，window 写实际隔了几分钟。
 * 第一份快照没有对照，rotation 是空。leader 是这一分钟涨得最多的板块。
 */
export const CN_BOARD_ROTATION: DatasetDefinition<typeof cnBoardDayParams> = {
  id: 'cn.boardRotation',
  name: 'Sector rotation',
  shape: 'series',
  params: cnBoardDayParams,
  fields: [
    field('time', 'Time', 'time', 'time'),
    field('clock', 'Clock', 'text', 'category'),
    field('rotation', 'Rotation', 'number', 'value', 'ratio'),
    field('window', 'Window', 'number', 'value', 'min'),
    field('leader', 'Leader', 'text', 'label'),
    field('leaderChangePercent', 'Leader change', 'number', 'percent', PERCENT),
    field('boards', 'Boards', 'number', 'value'),
    field('availableAt', 'Available at', 'time', 'value'),
  ],
}

/**
 * 盘中板块榜：一个板块一行，是最后一分钟的读数加派生量，按 rank（涨跌幅名次）排。
 * - rankPrev / rankChange：对照那一分钟（同 cn.boardRotation 的 window）的名次与名次变化（正数是切入、负数是退潮）；
 * - momentum：现涨跌幅 − 对照那一分钟的涨跌幅（百分点）；
 * - activity：近 30 个交易分钟的成交额（成交额 = 新浪的流入 + 流出，待核对）；开盘不满 30 分钟时就是开盘以来的；服务中途才开始存、
 *   30 分钟前没有快照的，是空，不估；
 * - score：涨跌幅与净流入各自在全部板块里 min-max 归一到 0–100 后各占一半；没有净流入的只用涨跌幅。
 */
export const CN_BOARD_INTRADAY_RANK: DatasetDefinition<typeof cnBoardDayParams> = {
  id: 'cn.boardIntradayRank',
  name: 'Sector intraday ranking',
  shape: 'table',
  params: cnBoardDayParams,
  fields: [
    field('rank', 'Rank', 'number', 'value'),
    field('code', 'Code', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('netInflow', 'Net inflow', 'number', 'value', CNY),
    field('turnover', 'Turnover value', 'number', 'value', CNY),
    field('activity', 'Activity', 'number', 'value', CNY),
    field('rankPrev', 'Previous rank', 'number', 'value'),
    field('rankChange', 'Rank change', 'number', 'value'),
    field('window', 'Window', 'number', 'value', 'min'),
    field('momentum', 'Momentum', 'number', 'percent', PERCENT),
    field('score', 'Score', 'number', 'value'),
  ],
}

export const CN_BOARD_INTRADAY_DATASETS = [CN_BOARD_INTRADAY, CN_BOARD_ROTATION, CN_BOARD_INTRADAY_RANK] as const
