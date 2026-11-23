// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from '@lingui/core/macro'
import type { MessageDescriptor } from '@lingui/core'
import type { BoardKey, CnFields } from './watchlist-model'

// 自选的 A 股列（#2168，TSP W06）的数据：换手、量比、总市值、流通市值来自全市场快照 cn.snapshot（腾讯行情，字段位置见
// packages/service/src/exchanges/ashare/tencent.ts 的头注释），连板数来自涨停池 cn.limitUp 的 streak。
// 板块、涨停价、跌停价不在这里：板块是品种目录里的字段，涨跌停价取行情里交易所口径的、没有才按昨收与规则表算（kit/watchlist-model.ts 的 limitOf）。
// 缺数据不补：快照里没有这只票（ETF、指数、北交所之外的、停牌没报）或这一列是空，就是 null，格里写「—」；
// 涨停池取到了、这只不在里面，连板数是 0（今天没封涨停），不是「不知道」。涨停池没取到时连板数是 null。

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 这几列要哪些数据集：连板数要涨停池，其余要快照。 */
export type CnNeeds = { snapshot: boolean; limitUp: boolean }

export function cnFieldsOf(
  snapshot: readonly Record<string, unknown>[] | null,
  limitUp: readonly Record<string, unknown>[] | null,
): Map<string, CnFields> {
  const out = new Map<string, CnFields>()
  const streaks = new Map<string, number>()
  for (const row of limitUp ?? []) {
    const ref = typeof row.symbol === 'string' ? row.symbol : ''
    const streak = num(row.streak)
    if (ref && streak !== null) streaks.set(ref, streak)
  }
  const blank = (): CnFields => ({
    turnoverRate: null,
    volumeRatio: null,
    marketCap: null,
    floatMarketCap: null,
    streak: null,
  })
  for (const row of snapshot ?? []) {
    const ref = typeof row.symbol === 'string' ? row.symbol : ''
    if (!ref) continue
    out.set(ref, {
      turnoverRate: num(row.turnoverRate),
      volumeRatio: num(row.volumeRatio),
      marketCap: num(row.marketCap),
      floatMarketCap: num(row.floatMarketCap),
      streak: limitUp === null ? null : (streaks.get(ref) ?? 0),
    })
  }
  // 只在涨停池里、快照里没有的票（快照只含股票）也要有连板数。
  if (limitUp !== null) for (const [ref, streak] of streaks) if (!out.has(ref)) out.set(ref, { ...blank(), streak })
  return out
}

/** 板块的名字（板块筛选与板块列）：主板、创业板、科创板、北交所照规则表的叫法（packages/market/src/rules.ts），ETF 是 kind 为基金的品种。 */
export const BOARD_KEYS: readonly BoardKey[] = ['main', 'chinext', 'star', 'bse', 'etf']
export const BOARD_NAME: Record<BoardKey, MessageDescriptor> = {
  main: msg`主板`,
  chinext: msg`创业板`,
  star: msg`科创板`,
  bse: msg`北交所`,
  etf: msg`ETF`,
}
