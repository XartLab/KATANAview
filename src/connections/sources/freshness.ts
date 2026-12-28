// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { venueById } from '@katanaview/market/catalog'
import { isTradingDay, localClock } from '@katanaview/market/rules'
import type { Problem } from '../../i18n/problem'

// 行情新鲜度（#2720，对齐表 TSP D15）：一份数据现在算实时、延迟、停更，还是收盘数据。纯函数，不碰 React 与时钟。
// 看板格子与分析面板的徽标（KatanaUI FreshnessBadge）、日志面板的「行情源」摘要（feed-health.ts 的 stale）、原数视图都读这一份，不各算各的。
// 思路参照 TSP 仪表盘的行情时延徽标（tick-stock-panel，MIT，提交 51f0929，frontend/src/pages/Dashboard.tsx 约 284–300 行：
// 「quote_age」写成几秒前，旁边写「实时 / 非实时」，带一个「重载」钮；2026-12-06 读）。TSP 只分实时与否，我们按刷新周期分三档，代码按自己的架构重写。

/**
 * live 实时（绿灯）、delayed 延迟（黄灯）、stalled 停更（红灯）、closed 收盘数据（不定时刷新的存档、或不在盘中，不亮实时灯）、
 * waiting 还没取到过（刚开始取，没有读数可写）。
 */
export type Freshness = 'live' | 'delayed' | 'stalled' | 'closed' | 'waiting'

/**
 * 距最近一次成功超过几个刷新周期算延迟、几个算停更。
 * 依据：推导（#2720 实现决定给的起始值：超过 2 个周期说明至少漏了一次刷新，超过 5 个周期说明连着漏了几次、不是偶发的慢）。
 * 真实分布（各数据源的取数耗时、限频退避）没量过，待定：测量票 #2721。
 */
export const DELAYED_PERIODS = 2
export const STALLED_PERIODS = 5

export type FreshnessInput = {
  /** 最近一次成功取到（收到）数据的时刻（毫秒）；还没成功过是 null。 */
  lastSuccessAt: number | null
  /** 刷新周期（毫秒）：定时取的按它声明的秒数，推送的按静默线推导；只取一次、存档是 null（算收盘数据）。 */
  periodMs: number | null
  now: number
  /** 是不是在盘中（数据源此刻应当在更新）：不在盘中的定时数据也算收盘数据。7×24 的一直是 true。 */
  trading: boolean
  /** 最近一次出错的时刻；晚于最近成功就是「最近这次取失败了」。 */
  lastErrorAt?: number | null
  /** 从什么时候开始等数据（订阅开始、第一次发请求）：还没成功过时按它量静默。 */
  since?: number | null
}

/** 一份数据现在的新鲜度。 */
export function freshnessOf({ lastSuccessAt, periodMs, now, trading, lastErrorAt, since }: FreshnessInput): Freshness {
  const failing = lastErrorAt != null && (lastSuccessAt === null || lastErrorAt > lastSuccessAt)
  // 收盘数据：不定时刷新、或不在盘中。取到过才有收盘数据可言；没取到过、又出了错是停更（拿不到），否则还在等。
  if (periodMs === null || !trading) return lastSuccessAt !== null ? 'closed' : failing ? 'stalled' : 'waiting'
  const reference = lastSuccessAt ?? since ?? null
  if (reference === null) return failing ? 'stalled' : 'waiting'
  const age = now - reference
  if (age > STALLED_PERIODS * periodMs) return 'stalled'
  if (age > DELAYED_PERIODS * periodMs || failing) return 'delayed'
  return lastSuccessAt === null ? 'waiting' : 'live'
}

/** 徽标与摘要上的字。 */
export function freshnessLabel(state: Freshness): string {
  switch (state) {
    case 'live':
      return t`实时`
    case 'delayed':
      return t`延迟`
    case 'stalled':
      return t`停更`
    case 'closed':
      return t`收盘数据`
    case 'waiting':
      return t`等待数据`
  }
}

/** 几份数据里谁最该看（停更 > 延迟 > 等待 > 实时 > 收盘数据）：一格里取了几个数据集，徽标写最不新鲜的那一个。 */
const RANK: Readonly<Record<Freshness, number>> = { stalled: 4, delayed: 3, waiting: 2, live: 1, closed: 0 }

export function worstFreshness<T extends FreshnessInput>(inputs: readonly T[]): { state: Freshness; input: T } | null {
  let worst: { state: Freshness; input: T } | null = null
  for (const input of inputs) {
    const state = freshnessOf(input)
    if (worst === null || RANK[state] > RANK[worst.state]) worst = { state, input }
  }
  return worst
}

/**
 * A 股此刻在不在盘中（集合竞价与连续竞价算，午休、盘后、非交易日不算）：时段与休市日历问市场包里上交所的规则，不另写一套。
 * 拿不到规则时当在盘中（不凭空说它收盘了）。
 */
export function cnTrading(now: number): boolean {
  const rules = venueById('XSHG')?.rules
  if (!rules) return true
  const { date, clock } = localClock(now, rules.timeZone)
  if (!isTradingDay(date, rules.calendar)) return false
  const span = rules.sessions.find((item) => clock >= item.from && clock < item.to)
  return (
    span !== undefined &&
    (span.phase === 'continuous' || span.phase === 'open_auction' || span.phase === 'close_auction')
  )
}

/**
 * 一路数据的新鲜度读数（取数登记表的一个查询、一个行情源）：徽标与原数视图拿它每秒算一次新鲜度。
 * session 说按什么判盘中：cn 按 A 股的时段（cnTrading），always 是 7×24 或不分时段的（一直算盘中）。
 */
export type FreshSource = {
  readonly name: string
  /** 数据集编号（有的话，界面按它取当前语言的数据集名，没有就写 name）。 */
  readonly dataset?: string | null
  readonly source: string | null
  readonly periodMs: number | null
  readonly lastSuccessAt: number | null
  readonly lastErrorAt: number | null
  readonly lastError: Problem | null
  readonly since: number | null
  readonly session: 'cn' | 'always'
  /** 上游本来就没有（不支持、非交易日），不是取失败：不算停更（analysis/fetching.ts 的 absent）。 */
  readonly absent?: boolean
}

/** 几路数据此刻的新鲜度，挑最不新鲜的那一路（没有数据是 null）。 */
export function freshnessNow(
  sources: readonly FreshSource[],
  now: number,
): { state: Freshness; source: FreshSource } | null {
  const worst = worstFreshness(
    sources.map((source) => ({
      ...source,
      now,
      trading: source.session === 'cn' ? cnTrading(now) : true,
      origin: source,
    })),
  )
  return worst && { state: worst.state, source: worst.input.origin }
}

/**
 * 按数据集（没有编号的按名字）与来源分组，每组取最不新鲜的那一路：一格里几个组件取同一个数据集（同参或不同参）时，
 * 原数视图一个数据集写一行，徽标说「共几个数据集」也按组数，不按查询数。顺序按第一次出现。
 */
export function freshnessByDataset(
  sources: readonly FreshSource[],
  now: number,
): { state: Freshness; source: FreshSource; queries: number }[] {
  const groups = new Map<string, FreshSource[]>()
  for (const source of sources) {
    const key = `${source.dataset ?? source.name}\u0000${source.source ?? ''}`
    const group = groups.get(key)
    if (group) group.push(source)
    else groups.set(key, [source])
  }
  return [...groups.values()].map((group) => ({ ...freshnessNow(group, now)!, queries: group.length }))
}
