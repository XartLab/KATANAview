// SPDX-License-Identifier: AGPL-3.0-only
import type { Problem } from '../i18n/problem'

// 「现在在取什么」的登记表（#1234）：query 开始取数时报一声（数据集名、来源连接名），取完就撤；
// 表格的 Loading 读它写 caption「加载 涨停池 · 本机服务」。一个 surface 一张，surface 重建时跟着丢；不改 query 返回值的契约。
// 取完时 query 顺手报一声结果（取到几行、出错的原因），登记表汇总成这一张 surface 的取数状况（summary）：
// 看板的格子据此判断「整格没数」是在取、超时、返回为空还是出错（#1801），不去读画出来的字。

export type Fetching = { readonly name: string; readonly source: string | null }

/** 一次取数的结果：取到几行（出错时留着的旧数也算）；出错时带原因；取到的表描述的是哪一刻（asOf，毫秒）。 */
/**
 * limited：这个错是预期的限制、不是出错（#2661）：上游与本机存档都没有这一天（source_unsupported）、不是交易日（non_trading_day）、
 * 数据还没出（not_ready）。看板把它画成中性的空态，不画红条与「报错」。
 */
export type FetchOutcome = {
  readonly rows: number
  readonly error?: Problem
  readonly limited?: boolean
  readonly asOf?: number
}

/** 一张 surface 的取数状况。 */
export type FetchSummary = {
  /** 有没有正在取的。 */
  readonly fetching: boolean
  /** 正在取的里最早开始的那一次的时刻（毫秒）；没有在取的是 null。 */
  readonly since: number | null
  /** 取完过几个查询（每个查询算最后一次）。 */
  readonly settled: number
  /** 各查询最后一次取到的行数之和。 */
  readonly rows: number
  /** 没取到行、出了错的那个查询的原因（多个取第一个）；没有是 null。 */
  readonly error: Problem | null
  /** error 那个查询的错是预期的限制（见 FetchOutcome.limited）。 */
  readonly limited: boolean
  /** 各数据集最后一次取到的表描述的是哪一刻（键是数据集编号，几个查询取同一个数据集的取最晚）：看板的文头按它写交易日。 */
  readonly asOf: Readonly<Record<string, number>>
}

/**
 * 一个查询：key 是它的身份（query 每次求值一个，定时重取沿用同一个），dataset 是数据集编号。
 * 同一个数据集可以有几个查询（参数不同，如两只品种的分时），各记各的结果，互不覆盖（#1804 审查）。
 */
export type FetchQuery = { readonly key: object; readonly dataset: string }

const IDLE: FetchSummary = { fetching: false, since: null, settled: 0, rows: 0, error: null, limited: false, asOf: {} }

export type FetchRegistry = {
  /**
   * 报一声开始取；返回的函数是「取完了」，可以带上结果（重复调用无害，只认第一次）。
   * 给了 query 的，结果按查询记，同一个查询只记最后一次（定时重取的不叠加）；不给就按名字记。
   */
  begin(entry: Fetching, query?: FetchQuery): (outcome?: FetchOutcome) => void
  /** 一个查询销毁了（参数换了、格子关了）：它的结果不再算进取数状况。 */
  forget(key: object): void
  /** 现在在取的，先报的在前。 */
  list(): readonly Fetching[]
  /** 取数状况（同一状况返回同一个对象，可以直接给 useSyncExternalStore）。 */
  summary(): FetchSummary
  subscribe(listener: () => void): () => void
}

export function createFetchRegistry(now: () => number = Date.now): FetchRegistry {
  let entries: readonly { entry: Fetching; at: number }[] = []
  let shown: readonly Fetching[] = []
  /** 每个查询最后一次的结果（键是查询的身份，没有查询的用名字）与它取的数据集。 */
  const outcomes = new Map<object | string, { dataset: string | null; outcome: FetchOutcome }>()
  let summary = IDLE
  const listeners = new Set<() => void>()
  const summarize = (): FetchSummary => {
    let rows = 0
    let error: Problem | null = null
    let limited = false
    const asOf: Record<string, number> = {}
    for (const { dataset, outcome } of outcomes.values()) {
      rows += outcome.rows
      if (outcome.rows === 0 && outcome.error && error === null) {
        error = outcome.error
        limited = outcome.limited === true
      }
      if (dataset !== null && outcome.asOf !== undefined) asOf[dataset] = Math.max(asOf[dataset] ?? 0, outcome.asOf)
    }
    const since = entries.length > 0 ? Math.min(...entries.map((item) => item.at)) : null
    return { fetching: entries.length > 0, since, settled: outcomes.size, rows, error, limited, asOf }
  }
  const change = () => {
    shown = entries.map((item) => item.entry)
    summary = summarize()
    for (const listener of listeners) listener()
  }
  return {
    begin(entry, query) {
      const item = { entry: { name: entry.name, source: entry.source }, at: now() }
      entries = [...entries, item]
      change()
      let finished = false
      return (outcome) => {
        if (finished) return
        finished = true
        entries = entries.filter((other) => other !== item)
        if (outcome) outcomes.set(query?.key ?? entry.name, { dataset: query?.dataset ?? null, outcome })
        change()
      }
    },
    forget(key) {
      if (outcomes.delete(key)) change()
    },
    list: () => shown,
    summary: () => summary,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
