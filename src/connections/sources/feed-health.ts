// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { CADENCE_MIN_SAMPLES } from '@katanaview/market/feed-cadence'
import { describeSourceCard, sourceShortName, type Tone } from '../connect/connection-view'
import type { FeedStreamTraffic, FeedTrafficEntry } from './feed-traffic'
import { freshnessOf, STALLED_PERIODS, type Freshness } from './freshness'
import type { LocalServiceState } from '../service/local-service'
import { SILENCE_MS, type ServiceLinkState } from '../service/service-link'
import { SERVICE_PREFIX } from './service-sources'
import type { DataSource } from './source-types'

// 行情源的健康（#1666）：每个已开启的数据源现在是什么状态、挂着几条订阅、最近一条数据什么时候到。纯函数，不碰 React 与时钟。
// 日志面板顶上的摘要（use-feed-health.ts）和写进日志的事件（workspace/feed-health-log.ts）用同一份结果，两处不会各说各的。
// 状态不另起一套：数据源照连接窗卡片的说法（describeSourceCard）；订阅数、最近数据与各路订阅的自适应节奏来自 feed-traffic.ts，
// 只数前端自己开的订阅通道。

/** 已连 / 连接中 / 重连中（链路或服务到交易所的行情断了、会自己重连）/ 断开（出错、没配置、服务没连上）。 */
export type FeedState = 'connected' | 'connecting' | 'reconnecting' | 'down'

/**
 * 订阅刚建立、样本还不足时的兜底静默上限（毫秒），与行情链路静默上限（SILENCE_MS，25 秒）一致。
 * 各路订阅攒够 CADENCE_MIN_SAMPLES（12）条去突发到达间隔后，改按该品种自己的 3 × p95（下限 5 秒、上限 2 小时）判定
 * （packages/market/src/feed-cadence.ts）。只是提示，不会据此断开或重连。
 */
export const FEED_STALE_MS = SILENCE_MS

/** 兜底新鲜度周期（25 秒 / 5 = 5 秒）；自适应流则按 staleMs / STALLED_PERIODS 算。 */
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
  /** 最近一帧数据到的时刻；这个数据源上没有订阅、或还没收到过是 null。停更时取停更那一路的时刻。 */
  lastDataAt: number | null
  /** 新鲜度（freshness.ts）：订阅在、已连接时才算，别的情况（断开、没有订阅）是 null。 */
  freshness: Freshness | null
  /** 订阅在、已连接，且至少一路订阅超过其断流阈值没收到数据：就是新鲜度是停更。 */
  stale: boolean
  /** 当前生效的断流阈值（毫秒）：自适应生效时取触发或最紧那一路的 staleMs，否则取 FEED_STALE_MS。 */
  staleMs: number
  /** 停更时具体的品种标识（单品种流停更时有值，多品种合并或未停更时为 null）。 */
  staleSymbol: string | null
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

const FRESHNESS_RANK: Readonly<Record<Freshness, number>> = { stalled: 4, delayed: 3, waiting: 2, live: 1, closed: 0 }

function evaluateFreshness(
  seen: FeedTrafficEntry | undefined,
  state: FeedState,
  now: number,
): { freshness: Freshness | null; lastDataAt: number | null; staleMs: number; staleSymbol: string | null } {
  const subscriptions = seen?.subscriptions ?? 0
  const sourceLastData = subscriptions > 0 ? (seen?.lastDataAt ?? null) : null
  const since = state === 'connected' && subscriptions > 0 ? (seen?.since ?? null) : null
  if (since === null) return { freshness: null, lastDataAt: sourceLastData, staleMs: FEED_STALE_MS, staleSymbol: null }

  // 逐路流按自己的到达节奏判新鲜度；强平等稀疏流样本未满时不单独拖累整源。
  const evaluable = seen?.streams?.filter((stream) => !stream.sparse || stream.samples >= CADENCE_MIN_SAMPLES) ?? []
  if (evaluable.length > 0) {
    let worst: { state: Freshness; stream: FeedStreamTraffic; ratio: number } | null = null
    let tightestMs = Infinity
    for (const stream of evaluable) {
      tightestMs = Math.min(tightestMs, stream.staleMs)
      const lastSuccessAt = stream.lastDataAt !== null && stream.lastDataAt >= stream.since ? stream.lastDataAt : null
      const freshness = freshnessOf({
        lastSuccessAt,
        since: stream.since,
        periodMs: stream.staleMs / STALLED_PERIODS,
        now,
        trading: true,
      })
      const age = Math.max(0, now - (lastSuccessAt ?? stream.since))
      const ratio = age / Math.max(1, stream.staleMs)
      if (
        worst === null ||
        FRESHNESS_RANK[freshness] > FRESHNESS_RANK[worst.state] ||
        (FRESHNESS_RANK[freshness] === FRESHNESS_RANK[worst.state] && ratio > worst.ratio)
      )
        worst = { state: freshness, stream, ratio }
    }
    const picked = worst!
    const stalled = picked.state === 'stalled'
    return {
      freshness: picked.state,
      // 停更时用停更那一路的最近到达时刻，避免界面同时出现「最近数据 1 秒前」与「没在更新」。
      lastDataAt: stalled ? picked.stream.lastDataAt : sourceLastData,
      staleMs: stalled || picked.state === 'delayed' ? picked.stream.staleMs : tightestMs,
      staleSymbol: stalled ? picked.stream.symbol : null,
    }
  }

  const freshness = freshnessOf({
    lastSuccessAt: sourceLastData !== null && sourceLastData >= since ? sourceLastData : null,
    since,
    periodMs: FEED_PERIOD_MS,
    now,
    trading: true,
  })
  return { freshness, lastDataAt: sourceLastData, staleMs: FEED_STALE_MS, staleSymbol: null }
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
      const { freshness, lastDataAt, staleMs, staleSymbol } = evaluateFreshness(seen, state, now)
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
        staleMs,
        staleSymbol,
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
        staleMs: FEED_STALE_MS,
        staleSymbol: null,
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

/* oxlint-disable katana-i18n/no-cjk-literal -- 日志的文字不翻（#382），下面两个函数写固定的中文 */
function thresholdText(ms: number): string {
  const totalSeconds = Math.max(1, seconds(ms))
  if (totalSeconds < 60) return `${totalSeconds} 秒`
  const minutes = Math.round(totalSeconds / 60)
  return `${minutes} 分钟`
}

/**
 * 上一次与这一次比，哪些要写进日志：状态变了（连上、断开、重连、出错）、数据开始没在更新、恢复更新、行情源不在了（关掉或清单里没了）。
 * 日志的文字不翻（#382），所以这里是固定的中文。prev 是上一次的各行（按数据源 id），首次观察到的行 prev 里没有。
 */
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
    if (row.stale && !before?.stale) {
      const subject = row.staleSymbol
        ? `${row.staleSymbol}（${row.subscriptions} 个订阅）`
        : `${row.subscriptions} 个订阅`
      events.push({
        level: 'warn',
        row: who,
        message: `没在更新：${subject}，${
          row.lastDataAt === null ? '订阅以来没收到过数据' : `最近一条数据在 ${seconds(now - row.lastDataAt)} 秒前`
        }（超过 ${thresholdText(row.staleMs)}没有新数据）`,
      })
    } else if (!row.stale && before?.stale && row.state === 'connected')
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
