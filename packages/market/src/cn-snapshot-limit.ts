// SPDX-License-Identifier: AGPL-3.0-only
import { flagsOf, limitPrices, rulesFor, tickSizeOf, type Board, type PricedInstrument } from './rules'

// 全市场快照（cn.snapshot）一行的涨跌停与涨跌档（#3129 全市场星系）。纯函数，口径都取本包已有的：
// - 涨跌幅：rulesFor（规则表 rules-cn.ts，按板块、风险警示与日期分层；主板 ST 自 2026-07-06 起是 10%，见那张表）。
//   简称带 ST / *ST 用 flagsOf 认。快照没有上市日，新股前几天不设涨跌幅这条判不出来，见 snapshotLimit 的说明。
// - 哪一刻算封在涨停：照 cn-limit-window.ts 的 limitUpDays（TSP 的判定）：最新价 ≥ 涨停价 − 半个价位；跌停对称，最新价 ≤ 跌停价 + 半个价位。
//   涨跌停价用 limitPrices 由前收算（四舍五入到价位）。
// - 前收：行里带了 prevClose（模拟源带）就用它；没带（标准字段里没有）就由最新价与涨跌幅反推、取到价位：
//   prev = last ÷ (1 + 涨跌幅%)。涨跌幅是两位小数，反推的相对误差不超过 0.005% ÷ (1 + 涨跌幅)，前收 100 元以内误差小于半个价位（0.005 元），
//   取到价位后就是原值；更贵的票可能差一个价位，涨跌停价跟着差约一个价位，判定可能错。待核对：标准快照加上前收字段后去掉反推。
// - 大涨与小涨（大跌与小跌）的分界取这只票涨跌幅的一半：主板 5%、创业板与科创板 10%、北交所 15%。
//   推导：涨跌档要在各板块之间可比，同样「走了涨停的一半」在主板是 5%、在创业板是 10%，按绝对 5% 分会把创业板的普通波动都算成大涨。
//   「一半」是我们定的分点，没有交易所或数据商的出处，待用户定（#3129）。
// - 平盘：涨跌幅两位小数是 0.00（|涨跌幅| < 0.005）。

/** 涨跌档：涨停 / 大涨 / 小涨 / 平 / 小跌 / 大跌 / 跌停。 */
export type ChangeBand = 'limitUp' | 'bigUp' | 'smallUp' | 'flat' | 'smallDown' | 'bigDown' | 'limitDown'

export const CHANGE_BANDS: readonly ChangeBand[] = [
  'limitUp',
  'bigUp',
  'smallUp',
  'flat',
  'smallDown',
  'bigDown',
  'limitDown',
]

/** 快照一行里要用到的几列（标准字段，外加数据源可能多带的 prevClose）。 */
export type SnapshotLimitRow = {
  /** 「代码.场所」，如 600519.XSHG。 */
  symbol: string
  name: string
  board: Board | null
  last: number | null
  /** 涨跌幅，百分数（3.66 表示 3.66%）。 */
  changePercent: number | null
  prevClose?: number | null
}

/** 涨跌幅两位小数是 0.00 的算平。 */
const FLAT_BELOW = 0.005
/**
 * 超出涨跌幅多少（百分点）以上的，当天必然不设涨跌幅（新股窗口等），不判涨跌停。容差按价位相对前收算（#3137 评审）：
 * 涨跌停价四舍五入到价位，最多差半个价位；前收反推再差至多半个价位，合起来一个价位，换成百分点是 价位 ÷ 前收 × 100。
 * 低价股这一项很大：前收 0.85 元时涨停价 0.94 元，实际涨幅 10.59%，容差 1.18 个百分点；固定半个百分点会漏判。
 */
const beyondLimit = (tick: number, prev: number) => (tick / prev) * 100
/** A 股股票的默认最小价位（元）：交易所默认值（rules-cn.ts）；rulesFor 有分层时以 tickSizeOf 为准。 */
const STOCK_TICK = 0.01

function instrumentOf(row: SnapshotLimitRow): PricedInstrument | null {
  const dot = row.symbol.lastIndexOf('.')
  if (dot <= 0 || !row.board) return null
  return {
    symbol: row.symbol.slice(0, dot),
    venue: row.symbol.slice(dot + 1),
    board: row.board,
    flags: flagsOf(row.name),
    kind: 'stock',
    precision: 2,
    tickSize: STOCK_TICK,
  }
}

/** 这只票这一刻的涨跌幅（百分数）；规则表认不出（不是 A 股股票）或不设涨跌幅是 null。 */
export function snapshotLimitPercent(row: SnapshotLimitRow, at: number): number | null {
  const instrument = instrumentOf(row)
  return instrument ? (rulesFor(instrument, at)?.priceLimitPercent ?? null) : null
}

const roundTo = (value: number, tick: number) => Math.round(value / tick) * tick

/**
 * 封在涨停（up）、封在跌停（down）或都不是（null）。缺最新价或涨跌幅、规则表认不出、不设涨跌幅的是 null；
 * 涨跌幅超出涨跌停幅度一个价位（相对前收）以上的（新股前几天，快照没有上市日判不了窗口）也是 null。
 */
export function snapshotLimit(row: SnapshotLimitRow, at: number): 'up' | 'down' | null {
  const { last, changePercent } = row
  if (last === null || !(last > 0) || changePercent === null || !Number.isFinite(changePercent)) return null
  const instrument = instrumentOf(row)
  if (!instrument) return null
  const percent = rulesFor(instrument, at)?.priceLimitPercent ?? null
  if (percent === null) return null
  const tick = tickSizeOf(instrument, at)
  const given = row.prevClose ?? null
  const prev = given !== null && given > 0 ? given : roundTo(last / (1 + changePercent / 100), tick)
  if (!(prev > 0) || Math.abs(changePercent) > percent + beyondLimit(tick, prev)) return null
  const limits = limitPrices({ priceLimitPercent: percent }, prev, tick)
  if (!limits) return null
  if (last >= limits.up - tick / 2) return 'up'
  if (last <= limits.down + tick / 2) return 'down'
  return null
}

/** 涨跌档；没有涨跌幅、规则表认不出的是 null。分界见文件头。 */
export function changeBand(row: SnapshotLimitRow, at: number): ChangeBand | null {
  const change = row.changePercent
  if (change === null || !Number.isFinite(change)) return null
  const percent = snapshotLimitPercent(row, at)
  if (percent === null) return null
  const limit = snapshotLimit(row, at)
  if (limit === 'up') return 'limitUp'
  if (limit === 'down') return 'limitDown'
  if (Math.abs(change) < FLAT_BELOW) return 'flat'
  const big = Math.abs(change) >= percent / 2
  return change > 0 ? (big ? 'bigUp' : 'smallUp') : big ? 'bigDown' : 'smallDown'
}
