// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { CN_BOARD_TYPES } from './boards.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股板块盘中轮动的五个标准数据集（TSP L16、复盘吧 Z103、#3124）：板块 × 分钟的累计涨跌幅与净流入曲线、切换走势、带派生量的榜单、领涨接力。
// 原料是板块资金流向（cn.fundFlow，新浪的一套板块：涨跌幅是成分等权的平均涨跌幅，净流入是全部成交的「流入 − 流出」）在盘中每分钟的快照，
// 由本机服务在交易时段里存（上游只给此刻的一张表，不存就没有）。派生量的口径照 tick-stock-panel 的 sector_rotation.py 文件头（MIT，2026-12-05 读），
// 算法在 cn-board-intraday.ts，五个数据集共用。名字与列名用英文（决策记录 0034）。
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

/** 领涨接力看「近几分钟」：可选的几档。30 是 TSP 活跃度的窗口、60 是它切换走势的对照窗口（sector_rotation.py，MIT），10 给开盘那一段用（待定，#3124）。 */
export const CN_BOARD_RELAY_WINDOWS = [10, 30, 60] as const
/** 领涨接力最多给几行：当过第一的板块比它还多时，舍掉领得最少的。一行约 4 KB，40 行约 160 KB，推导。 */
export const CN_BOARD_RELAY_MAX_LIMIT = 40

export const cnBoardRelayParams = z
  .object({
    ...common,
    /** 近几个交易分钟涨得最多算领涨，默认 30。 */
    minutes: z.union(CN_BOARD_RELAY_WINDOWS.map((value) => z.literal(value))).optional(),
    /** 至少给几个板块，默认 16：当过第一的都给，不够的拿近几分钟涨幅冲得最高的补。 */
    limit: z.number().int().min(1).max(CN_BOARD_RELAY_MAX_LIMIT).optional(),
  })
  .strict()
export type CnBoardRelayParams = z.infer<typeof cnBoardRelayParams>

/**
 * 领涨接力：每一分钟，全部板块里「近 minutes 个交易分钟」涨得最多的那个在领（涨幅要大于 0，都不涨就没人领）。一个板块一行，当过第一的按第一次当上的先后排，后面是补的。
 * 跟 cn.boardRotation 的 leader 不同：那是从昨收算的累计涨幅第一，一个高开的板块能领一整天；这里问的是「此刻钱在往哪儿推」。
 * - minutes 不满时从当天最早一份快照算；往前那一份离得比 minutes 远 2 分钟以上（中间断了）时，那一分钟不算、也没人领。
 * - leads：连着当第一的每一段，JSON `[[从, 到], …]`（交易分钟，09:30 是 0、11:30 与 13:00 都是 120、15:00 是 240，两头都含），不到一分钟的抖动照实在里面，要不要滤由看的人定。
 * - trail：JSON `[[交易分钟, 涨跌幅, 近 minutes 分钟的涨幅], …]`（%），缺的分钟没有那一格，算不出的涨幅是 null。
 * - leadMinutes：当第一的快照份数（一分钟一份）。
 */
export const CN_BOARD_RELAY: DatasetDefinition<typeof cnBoardRelayParams> = {
  id: 'cn.boardRelay',
  name: 'Sector relay',
  shape: 'table',
  params: cnBoardRelayParams,
  fields: [
    field('code', 'Code', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('leadMinutes', 'Minutes in the lead', 'number', 'value', 'min'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('netInflow', 'Net inflow', 'number', 'value', CNY),
    field('leads', 'Leads', 'text', 'category'),
    field('trail', 'Trail', 'text', 'category'),
  ],
}

/**
 * 资金流水：每个板块一行，带全天每一分钟的累计净流入，看的人自己框一段时间去减（「钱往哪走」，#3124）。按最后一次的净流入从多到少。
 * - trail：JSON `[[交易分钟, 累计净流入, 涨跌幅], …]`（交易分钟同 cn.boardRelay；净流入的单位是万元、取整，涨跌幅是 %），缺的分钟没有那一格。
 * - 累计从开盘集合竞价算起，所以开盘那一分钟（0）就已经有数。
 * - 全部板块都给，不只给前几名：框的那一段谁最多，跟全天谁最多不是一回事。概念约 180 个板块时整张约 700 KB，推导。
 */
export const CN_BOARD_FLOW_TRAIL: DatasetDefinition<typeof cnBoardDayParams> = {
  id: 'cn.boardFlowTrail',
  name: 'Sector flow trail',
  shape: 'table',
  params: cnBoardDayParams,
  fields: [
    field('code', 'Code', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('changePercent', 'Change', 'number', 'percent', PERCENT),
    field('netInflow', 'Net inflow', 'number', 'value', CNY),
    field('trail', 'Trail', 'text', 'category'),
  ],
}

export const CN_BOARD_INTRADAY_DATASETS = [
  CN_BOARD_INTRADAY,
  CN_BOARD_ROTATION,
  CN_BOARD_INTRADAY_RANK,
  CN_BOARD_RELAY,
  CN_BOARD_FLOW_TRAIL,
] as const
