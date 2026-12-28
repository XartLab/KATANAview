// SPDX-License-Identifier: AGPL-3.0-only
import type { DatasetDefinition, DatasetField } from '../dataset.ts'
import { cnTradeDateParams } from './pools.ts'

// A 股封板盘口：涨跌停池里每只票用五档修正的封板状态，一张表。判定在 data-engine（ashare/seal.rs），由本机服务在连续竞价时段批量取五档、
// 记当天的走势。PIT：每行的 depthAt 是最后一次取到盘口的时刻；表的 asOf 是最后一轮取数的时刻。

export type SealSide = 'up' | 'down'
export const SEAL_STATUSES = ['real', 'fake', 'pending', 'none'] as const
export type SealStatus = (typeof SEAL_STATUSES)[number]
export const SEAL_PENDING_REASONS = ['no_depth', 'historical', 'not_fetched', 'suspended'] as const
export type SealPendingReason = (typeof SEAL_PENDING_REASONS)[number]
export const SEAL_EVENT_KINDS = ['seal', 'drop', 'open', 'reseal'] as const
export type SealEventKind = (typeof SEAL_EVENT_KINDS)[number]

/** 一档：价、量（股）。买盘价从高到低，卖盘价从低到高。 */
export type SealLevel = { price: number; qty: number }
/** 一只票一次五档快照：快照时刻、现价、前收盘价（涨跌停的基准）、是否停牌、两侧五档（股）。数据源的 depth5 批量取交这个形状。 */
export type SealQuote = {
  time: number
  last: number
  prevClose: number
  halted: boolean
  bids: readonly SealLevel[]
  asks: readonly SealLevel[]
}

const field = (
  name: string,
  label: string,
  type: DatasetField['type'],
  role: DatasetField['role'],
  unit?: string,
): DatasetField => ({ name, label, type, role, ...(unit ? { unit } : {}) })

const CNY = 'CNY'
const SHARES = 'shares'

/**
 * 一只票一行，涨停池的在前（side = up）、跌停池的在后（down），池子里的次序不变。
 * - status：real 真封、fake 假封（对面在板价或更优价位上还有挂单，或本方板价上无量）、pending 待定、none 已不在板价上；
 * - reason：pending 的原因，no_depth 没有五档能力（或生效的五档源不能批量取）、historical 历史日期（当时的盘口没存）、
 *   not_fetched 还没取到、suspended 停牌；
 * - qty / amount：本方在板价上的量（股）与额（量 × 板价，元）；against：对面在板价或更优价位上的挂单量（股）；
 * - lastEvent / lastEventAt：最近一件事（seal 首封、drop 封单骤减、open 开板（涨停叫炸板、跌停叫翘板）、reseal 回封）与时刻；
 *   opens、drops 是今天开板、骤减的次数，eventCount 是事的总数（events 只带最近 30 件）；
 * - events：JSON 文字，[[时刻, 种类, 封单额, 上一次的封单额], …]；trail：JSON 文字，封单额的分钟走势 [[分钟时刻, 封单额], …]（没封死是 0）；
 * - poolSealAmount：池子上游给的封单额（东方财富的快照值，不分真假、更新慢），对照用。
 */
export const CN_SEALS: DatasetDefinition<typeof cnTradeDateParams> = {
  id: 'cn.seals',
  name: 'Limit seal book',
  shape: 'table',
  params: cnTradeDateParams,
  fields: [
    field('symbol', 'Symbol', 'text', 'key'),
    field('name', 'Name', 'text', 'label'),
    field('side', 'Side', 'text', 'category'),
    field('streak', 'Streak', 'number', 'value'),
    field('firstSealedAt', 'First sealed', 'time', 'time'),
    field('industry', 'Industry', 'text', 'category'),
    field('status', 'Seal status', 'text', 'category'),
    field('reason', 'Pending reason', 'text', 'category'),
    field('limitPrice', 'Limit price', 'number', 'value', CNY),
    field('qty', 'Seal size', 'number', 'value', SHARES),
    field('amount', 'Seal value', 'number', 'value', CNY),
    field('against', 'Opposite size', 'number', 'value', SHARES),
    field('depthAt', 'Depth time', 'time', 'value'),
    field('lastEvent', 'Last event', 'text', 'category'),
    field('lastEventAt', 'Last event time', 'time', 'value'),
    field('opens', 'Opens today', 'number', 'value'),
    field('drops', 'Drops today', 'number', 'value'),
    field('eventCount', 'Events today', 'number', 'value'),
    field('events', 'Events', 'text', 'category'),
    field('trail', 'Seal value trail', 'text', 'category'),
    field('poolSealAmount', 'Pool seal value', 'number', 'value', CNY),
  ],
}
