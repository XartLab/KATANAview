// SPDX-License-Identifier: AGPL-3.0-only
import { datasetTimeZone } from '@katanaview/market/wire/cn/datasets'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import type { FreshSource } from '../connections/sources/freshness'
import { msg } from '@lingui/core/macro'
import type { Problem } from '../i18n/problem'

// 「现在在取什么」的登记表（#1234）：query 开始取数时报一声（数据集名、来源连接名），取完就撤；
// 表格的 Loading 读它写 caption「加载 涨停池 · 本机服务」。一个 surface 一张，surface 重建时跟着丢；不改 query 返回值的契约。
// 取完时 query 顺手报一声结果（取到几行、出错的原因），登记表汇总成这一张 surface 的取数状况（summary）：
// 看板的格子据此判断「整格没数」是在取、超时、返回为空还是出错（#1801），不去读画出来的字。

export type Fetching = { readonly name: string; readonly source: string | null }

/** 一次取数的结果：取到几行（出错时留着的旧数也算）；出错时带原因；取到的表描述的是哪一刻（asOf，毫秒）。 */
export type FetchOutcome = {
  readonly rows: number
  readonly error?: Problem
  /** 出错时：不是取坏了，是本来就没有（那天没存过、非交易日）。 */
  readonly absent?: boolean
  /** 不是取坏了，是服务第一次取这份数据、还没取完（#3124）：隔几秒自己再问，取完就有。 */
  readonly preparing?: Preparing
  readonly asOf?: number
  readonly origin?: FetchOrigin
}

/** 首次准备的进度：取到第几个、一共几个；服务没说的是 null。 */
export type Preparing = { readonly done: number | null; readonly total: number | null }

/** 「首次准备中，已取 743/747」：格子的空态与组件里取不到时写的都是这一句。 */
export const preparingText = ({ done, total }: Preparing): Problem =>
  done === null
    ? msg`首次准备中`
    : total === null
      ? msg`首次准备中，已取 ${done} 个`
      : msg`首次准备中，已取 ${done}/${total}`

/** 取不到的原因里写的几秒后重试；不会再试的（本来就没有、只取一次）是 null。 */
export function retrySecondsOf(reason: string | Problem): number | null {
  const seconds = typeof reason === 'string' ? undefined : reason.values?.seconds
  return typeof seconds === 'number' ? seconds : null
}

/** 这一次的表实际是哪家给的：provider 是提供方编号；用了备用来源的带口径差，表不全的带原因（表的 source）。 */
export type FetchOrigin = {
  readonly provider: string
  readonly fallback: string | null
  readonly incomplete: string | null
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
  /** 还没有行、服务正在第一次准备的那个查询的进度（多个取第一个）；没有是 null。 */
  readonly preparing: Preparing | null
  /** 各数据集最后一次取到的表描述的是哪一刻（键是数据集编号，几个查询取同一个数据集的取最晚）：看板的文头按它写交易日。 */
  readonly asOf: Readonly<Record<string, number>>
  /** 各查询的新鲜度读数（#2720）：格头的徽标、原数视图都按它算新鲜度（connections/freshness.ts），不另记一份。 */
  readonly queries: readonly FetchFreshness[]
}

/**
 * 一个查询的新鲜度读数（connections/freshness.ts 的 FreshSource）：名字、来源连接、刷新周期（只取一次的是 null）、最近成功、
 * 最近出错（时刻与原因）、第一次开始取的时刻；A 股的数据集（cn.*）按 A 股时段判盘中。另带数据集编号（没给查询的是 null）。
 */
export type FetchFreshness = FreshSource & {
  readonly dataset: string | null
  readonly origin?: FetchOrigin
  readonly absent?: boolean
  /** 照同样的参数再问一次，不进登记表：看板隔一会儿问问「这天没有」的那张是不是有了（tile-skip.ts）。 */
  readonly ask?: () => Promise<DatasetTable>
}

/**
 * 一个查询：key 是它的身份（query 每次求值一个，定时重取沿用同一个），dataset 是数据集编号。
 * 同一个数据集可以有几个查询（参数不同，如两只品种的分时），各记各的结果，互不覆盖（#1804 审查）。
 */
export type FetchQuery = {
  readonly key: object
  readonly dataset: string
  /** 定时重取的周期（毫秒），只取一次的不给或 null：新鲜度按它分实时、延迟、停更。 */
  readonly periodMs?: number | null
  readonly ask?: () => Promise<DatasetTable>
}

const IDLE: FetchSummary = {
  fetching: false,
  since: null,
  settled: 0,
  rows: 0,
  error: null,
  preparing: null,
  asOf: {},
  queries: [],
}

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
  /** 每个查询的新鲜度读数（键同上）：第一次开始取时建，之后每次取完更新最近成功或最近出错。 */
  const fresh = new Map<object | string, FetchFreshness>()
  let summary = IDLE
  const listeners = new Set<() => void>()
  const summarize = (): FetchSummary => {
    let rows = 0
    let error: Problem | null = null
    let preparing: Preparing | null = null
    const asOf: Record<string, number> = {}
    for (const { dataset, outcome } of outcomes.values()) {
      rows += outcome.rows
      if (outcome.rows === 0 && outcome.error && error === null) error = outcome.error
      if (outcome.rows === 0 && outcome.preparing) preparing ??= outcome.preparing
      if (dataset !== null && outcome.asOf !== undefined) asOf[dataset] = Math.max(asOf[dataset] ?? 0, outcome.asOf)
    }
    const since = entries.length > 0 ? Math.min(...entries.map((item) => item.at)) : null
    return {
      fetching: entries.length > 0,
      since,
      settled: outcomes.size,
      rows,
      error,
      preparing,
      asOf,
      queries: [...fresh.values()],
    }
  }
  const change = () => {
    shown = entries.map((item) => item.entry)
    summary = summarize()
    for (const listener of listeners) listener()
  }
  return {
    begin(entry, query) {
      const item = { entry: { name: entry.name, source: entry.source }, at: now() }
      const id = query?.key ?? entry.name
      if (!fresh.has(id))
        fresh.set(id, {
          name: entry.name,
          dataset: query?.dataset ?? null,
          source: entry.source,
          periodMs: query?.periodMs ?? null,
          ...(query?.ask ? { ask: query.ask } : {}),
          lastSuccessAt: null,
          lastErrorAt: null,
          lastError: null,
          since: item.at,
          session: query && datasetTimeZone(query.dataset) !== null ? 'cn' : 'always',
        })
      entries = [...entries, item]
      change()
      let finished = false
      return (outcome) => {
        if (finished) return
        finished = true
        entries = entries.filter((other) => other !== item)
        if (outcome) {
          outcomes.set(id, { dataset: query?.dataset ?? null, outcome })
          const before = fresh.get(id)
          // 销毁之后才回来的不记（forget 已经撤掉了它）。
          if (before) {
            const at = now()
            fresh.set(
              id,
              // 首次准备中：既没取到也没取坏，等的时刻从这一次算起。
              outcome.preparing
                ? { ...before, since: at, lastErrorAt: null, lastError: null, absent: false }
                : outcome.error
                  ? { ...before, lastErrorAt: at, lastError: outcome.error, absent: outcome.absent === true }
                  : { ...before, lastSuccessAt: at, absent: false, origin: outcome.origin },
            )
          }
        }
        change()
      }
    },
    forget(key) {
      const known = fresh.delete(key)
      if (outcomes.delete(key) || known) change()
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
