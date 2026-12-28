// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { describeSourceCard, sourceShortName, type Tone } from '../connect/connection-view'
import type { FeedTrafficEntry } from './feed-traffic'
import { freshnessOf, STALLED_PERIODS, type Freshness } from './freshness'
import type { LocalServiceState } from '../service/local-service'
import { SILENCE_MS, type ServiceLinkState } from '../service/service-link'
import { SERVICE_PREFIX } from './service-sources'
import type { DataSource } from './source-types'

// 行情源的健康（#1666）：每个已开启的数据源现在是什么状态、挂着几条订阅、最近一条数据什么时候到。纯函数，不碰 React 与时钟。
// 日志面板顶上的摘要（use-feed-health.ts）和写进日志的事件（workspace/feed-health-log.ts）用同一份结果，两处不会各说各的。
// 状态不另起一套：数据源照连接窗卡片的说法（describeSourceCard）；订阅数与最近数据来自 feed-traffic.ts，只数前端自己开的订阅通道。

/** 已连 / 连接中 / 重连中（链路或服务到交易所的行情断了、会自己重连）/ 断开（出错、没配置、服务没连上）。 */
export type FeedState = 'connected' | 'connecting' | 'reconnecting' | 'down'

/**
 * 订阅在、却这么久没收到数据，标「没在更新」。取行情链路的静默上限（service-link.ts 的 SILENCE_MS，25 秒：那么久没收到任何帧，
 * 链路就当连接死了）：链路层的静默是「任何帧都没有」，这里借它的数当数据静默的提示线，不是另测的。行情静默的真实分布
 * （冷门品种、休市时段）没量过，阈值待测量：见 #1666 的评论。只是提示，不会据此断开或重连。
 */
export const FEED_STALE_MS = SILENCE_MS

/**
 * 推送行情没有刷新周期，按静默线推导一个给新鲜度（freshness.ts）用：停更的那条线正好落在 FEED_STALE_MS 上（25 秒 / 5 = 5 秒一个周期），
 * 「没在更新」跟以前同一条线；延迟（2 个周期，10 秒）跟着这个推导走，同样待测量（#2721）。
 */
export const FEED_PERIOD_MS = FEED_STALE_MS / STALLED_PERIODS

export type FeedRow = {
  /** 数据源 id（service:<服务里的 id>）。 */
  id: string
  /** 数据源在服务里的 id，日志的来源按它分。 */
  rawId: string
  name: string
  state: FeedState
  tone: Tone
  /** 连接窗卡片上的那一句状态（带原因）：「已连接」「已开启，行情通道断开了，正在重连」「出错：HTTP 451……」。 */
  detail: string
  subscriptions: number
  /** 最近一帧数据到的时刻；这个数据源上没有订阅、或还没收到过是 null。 */
  lastDataAt: number | null
  /** 新鲜度（freshness.ts）：订阅在、已连接时才算，别的情况（断开、没有订阅）是 null。 */
  freshness: Freshness | null
  /** 订阅在、已连接，却超过 FEED_STALE_MS 没收到数据（从订阅开始或最近一帧数据算起）：就是新鲜度是停更。 */
  stale: boolean
}

export const rawSourceId = (id: string): string =>
  id.startsWith(SERVICE_PREFIX) ? id.slice(SERVICE_PREFIX.length) : id

export type FeedHealthInput = {
  sources: readonly DataSource[]
  /** 用户开着的数据源 id（openSourceIds）。 */
  opened: readonly string[]
  service: LocalServiceState
  link: ServiceLinkState
  traffic: ReadonlyMap<string, FeedTrafficEntry>
  now: number
}

function stateOf(source: DataSource, tone: Tone, link: ServiceLinkState): FeedState {
  if (tone === 'ok') return 'connected'
  if (tone === 'on') return 'connecting'
  // 黄灯：行情通道在退避重连、服务到交易所的行情断了（服务自己重连）算重连中；其余（服务没连上、没配置、不可用、出错）算断开。
  if (tone === 'warn' && (link.status === 'retrying' || source.offline !== undefined)) return 'reconnecting'
  return 'down'
}

/** 已开启的数据源各一行，按数据源清单的顺序。 */
export function feedRows({ sources, opened, service, link, traffic, now }: FeedHealthInput): FeedRow[] {
  return sources
    .filter((source) => opened.includes(source.id))
    .map((source): FeedRow => {
      const card = describeSourceCard(source, true, service, link)
      const state = stateOf(source, card.tone, link)
      const rawId = rawSourceId(source.id)
      const seen = traffic.get(rawId)
      const subscriptions = seen?.subscriptions ?? 0
      const lastDataAt = subscriptions > 0 ? (seen?.lastDataAt ?? null) : null
      // 订阅以前到的数据不算：从订阅开始的时刻与最近一帧里取晚的那个量静默。
      const since = state === 'connected' && subscriptions > 0 ? (seen?.since ?? null) : null
      const freshness =
        since !== null
          ? freshnessOf({
              lastSuccessAt: lastDataAt !== null && lastDataAt >= since ? lastDataAt : null,
              since,
              periodMs: FEED_PERIOD_MS,
              now,
              trading: true,
            })
          : null
      return {
        id: source.id,
        rawId,
        name: sourceShortName(source),
        state,
        tone: card.tone,
        detail: card.status,
        subscriptions,
        lastDataAt,
        freshness,
        stale: freshness === 'stalled',
      }
    })
}

/**
 * 服务没连上时，连接列表（来自服务）和数据源清单是空的，已开启的数据源从 rows 里消失：把上一次有、这一次没有的补回来，标成断开，
 * 摘要上看得见「它们还开着、现在连不上」，日志里也写得出断开。服务连着时原样返回，消失的行由调用方按自己的规则处理。
 */
export function holdRows(previous: readonly FeedRow[], rows: readonly FeedRow[], serviceUp: boolean): FeedRow[] {
  if (serviceUp) return [...rows]
  const present = new Set(rows.map((row) => row.id))
  return [
    ...rows,
    ...previous
      .filter((row) => !present.has(row.id))
      .map((row): FeedRow => ({
        ...row,
        state: 'down',
        tone: 'warn',
        detail: t`已开启，本机服务没连上`,
        freshness: null,
        stale: false,
      })),
  ]
}

export const feedStateLabel = (state: FeedState): string => {
  switch (state) {
    case 'connected':
      return t`已连`
    case 'connecting':
      return t`连接中`
    case 'reconnecting':
      return t`重连中`
    case 'down':
      return t`断开`
  }
}

/** 「3 秒前」「2 分钟前」：摘要里最近一条数据距今多久。 */
export function ageLabel(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return t`${seconds} 秒前`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t`${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  return t`${hours} 小时前`
}

/** 一条要写进日志的事件。 */
export type FeedEvent = {
  level: 'error' | 'warn' | 'info' | 'debug'
  row: Pick<FeedRow, 'rawId' | 'name'>
  message: string
}

const seconds = (ms: number) => Math.round(ms / 1000)

/**
 * 上一次与这一次比，哪些要写进日志：状态变了（连上、断开、重连、出错）、数据开始没在更新、恢复更新、行情源不在了（关掉或清单里没了）。
 * 日志的文字不翻（#382），所以这里是固定的中文。prev 是上一次的各行（按数据源 id），首次观察到的行 prev 里没有。
 */
/* oxlint-disable katana-i18n/no-cjk-literal -- 日志的文字不翻（#382），下面整个函数写固定的中文 */
export function feedEvents(prev: ReadonlyMap<string, FeedRow>, next: readonly FeedRow[], now: number): FeedEvent[] {
  const events: FeedEvent[] = []
  const seen = new Set<string>()
  for (const row of next) {
    seen.add(row.id)
    const before = prev.get(row.id)
    const who = { rawId: row.rawId, name: row.name }
    if (before?.state !== row.state) {
      switch (row.state) {
        case 'connected':
          events.push({
            level: 'info',
            row: who,
            message: before && before.state !== 'connecting' ? '已恢复连接' : '已连接',
          })
          break
        case 'connecting':
          if (before) events.push({ level: 'debug', row: who, message: `正在连接：${row.detail}` })
          break
        case 'reconnecting':
          events.push({ level: 'warn', row: who, message: `重连中：${row.detail}` })
          break
        case 'down':
          events.push({
            level: row.tone === 'danger' ? 'error' : 'warn',
            row: who,
            // 卡片上的状态句出错时自带「出错：」开头，不重复加；其余加「断开：」。
            message: row.detail.startsWith('出错')
              ? row.detail
              : `${row.tone === 'danger' ? '出错' : '断开'}：${row.detail}`,
          })
          break
      }
    }
    if (row.stale && !before?.stale)
      events.push({
        level: 'warn',
        row: who,
        message: `没在更新：${row.subscriptions} 个订阅，${
          row.lastDataAt === null ? '订阅以来没收到过数据' : `最近一条数据在 ${seconds(now - row.lastDataAt)} 秒前`
        }（超过 ${seconds(FEED_STALE_MS)} 秒没有新数据）`,
      })
    else if (!row.stale && before?.stale && row.state === 'connected')
      events.push({ level: 'info', row: who, message: '数据恢复更新' })
  }
  for (const [id, before] of prev)
    if (!seen.has(id))
      events.push({
        level: 'info',
        row: { rawId: before.rawId, name: before.name },
        message: '不再监控：连接已关闭，或本机服务的数据源清单里没有它了',
      })
  return events
}
/* oxlint-enable katana-i18n/no-cjk-literal */
