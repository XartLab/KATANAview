// SPDX-License-Identifier: AGPL-3.0-only
import type { CnBoardType } from '../wire/cn/boards'
import type { CnChangeType } from '../wire/cn/changes'
import type { DatasetRow } from '../wire/dataset'

/**
 * 模拟 A 股的行从哪来：不给是这个包里写死的几只（单测、浏览器测试车道的夹具）；本机服务的模拟行情给的是 Rust 的模拟全市场
 * （data-engine 的 ashare/market.rs），这时涨停池、快照、板块、涨跌分布都出自同一个市场，数对得上。
 */
export type SimAshareRows = {
  /** cn.limitUp、cn.broken、cn.limitDown、cn.prevLimitUp、cn.limitUpReasons 某一天的行。 */
  poolRows(dataset: string, date: string): DatasetRow[]
  /** cn.snapshot 的行（只要那个交易所的就给 venue）。 */
  snapshotRows(now: number, venue?: string): DatasetRow[]
  /** cn.boards 的行（板块按涨跌幅从高到低；行上多带 leaderSymbol）。 */
  boardRows(type: CnBoardType, date: string): DatasetRow[]
  /** cn.breadth 一行。 */
  breadthRow(date: string): DatasetRow
  /** 某一天的盘中异动（封涨停、开板、封跌停、翘板），时刻从早到晚。 */
  changeEvents(date: string): SimChangeEvent[]
  /** 一只票某一天到 now 为止的 cn.intraday 行；不是这一套里的票返回 null。 */
  intradayRows(symbol: string, date: string, now: number): DatasetRow[] | null
  /** 几个时刻的全市场价（cn.speed 的缓冲）；次序同 times。 */
  pricesAt(times: readonly number[]): ReadonlyMap<string, number | null>[]
  /** 今天以前 count 个交易日的收盘，从早到晚（盘中异动的新高新低）；不够的是 null。 */
  priorCloses(now: number, count: number): (symbol: string) => readonly number[] | null
}

export type SimChangeEvent = {
  time: number
  symbol: string
  name: string
  type: CnChangeType
  price: number
  /** 涨跌幅，%。 */
  changePercent: number
}
