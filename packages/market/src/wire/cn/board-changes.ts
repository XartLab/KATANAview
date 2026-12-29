// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod'
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股板块异动时间线的标准数据集（#2423，父规格里的「热点概览」）：哪一分钟、哪个板块里有几只票同时异动、偏多还是偏空。
// 字段与单位只在这里定义。名字与列名用英文（决策记录 0034）。
// 口径是我们自己的：东方财富的板块异动页（quote.eastmoney.com/changes/boards/…）有当日汇总，但没有逐分钟的时间线接口可查（沙箱连不上东方财富，
// 接口也没有公开文档，待核对）。所以由个股异动（cn.changes）按板块成分（cn.boardMembers 用的新浪概念板块）按分钟聚合：
// 同一分钟里同一个板块至少有 minStocks 只成分股出现异动，算这个板块在这一分钟异动。minStocks 与参与聚合的板块数写在提供它的连接里，不在这里定。

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

/** 方向：偏多（上涨类异动多）、偏空（下跌类多）、多空相当。个股异动 22 类里前 11 类偏多、后 11 类偏空（changes.ts 的顺序）。 */
export const CN_BOARD_CHANGE_DIRECTIONS = ['up', 'down', 'mixed'] as const
export type CnBoardChangeDirection = (typeof CN_BOARD_CHANGE_DIRECTIONS)[number]

/** 交易日；不写是最近一个有异动的交易日（今天盘中是今天）。往日的读本机存档，没存的日子写「这一天没有存档」。 */
export const cnBoardChangesParams = cnTradeDateParams
export type CnBoardChangesParams = z.infer<typeof cnBoardChangesParams>

/**
 * 板块异动：一个板块在一分钟里的一次异动一行，最新的在前。
 * time 是那一分钟的开始（毫秒）；board 是板块名（新浪概念板块，点它能联动到「板块成分」）；stocks 是这一分钟里这个板块有几只成分股异动；
 * changePercent 是这几只在异动那一刻涨跌幅的平均（%）；leaderSymbol、leaderName 是其中涨跌幅绝对值最大的一只；
 * type 是这一分钟里出现最多的个股异动类型（cn.changes 的编号，并列取先出现的）。
 */
export const CN_BOARD_CHANGES: DatasetDefinition<typeof cnBoardChangesParams> = {
  id: 'cn.boardChanges',
  name: 'Sector changes',
  shape: 'event',
  params: cnBoardChangesParams,
  fields: [
    field('time', 'Time', 'time', 'time'),
    field('clock', 'Clock', 'text', 'category'),
    field('board', 'Sector', 'text', 'label'),
    field('boardCode', 'Sector code', 'text', 'key'),
    field('direction', 'Direction', 'text', 'category'),
    field('stocks', 'Stocks moving', 'number', 'value'),
    field('changePercent', 'Average change', 'number', 'percent', '%'),
    field('leaderSymbol', 'Leader symbol', 'text', 'category'),
    field('leaderName', 'Leader', 'text', 'label'),
    field('type', 'Main type', 'text', 'category'),
  ],
}
