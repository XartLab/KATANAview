// SPDX-License-Identifier: AGPL-3.0-only
// 健康登记（#1991 M1 第一步）：每个被盯的东西（连接、引擎、实例）一条记录：现在在不在、最后一次心跳、延迟样本、错误时刻。
// 纯函数加一个带时钟的登记表，不碰 Node 与 DOM；谁来报（连接管理器、引擎桥、行情到达）由 monitor.ts 接线。
// 读法照 Grafana 与 Hummingbot status：延迟看分位（p50、p95、p99）、最大值与「晚到」占比，错误看窗口内的次数与每分钟的率；没有样本就是没有数（null），不补 0。

/** 延迟与错误率的滚动窗口：起步值，待定，没有实测（测量票 #1996）。 */
export const WINDOW_MS = 5 * 60_000
/** 每个组件最多留多少条延迟样本：起步值，待定（#1996）；超了丢最旧的。 */
export const MAX_SAMPLES = 600
/**
 * 「晚到」的分界：一条行情超过这么久才到，就算整段晚到（#2415）。
 * 出处：@UST_mean 2026-10-28 帖（x.com/UST_mean/status/2115380561267380322）：同一份程序跑在腾讯云东京与 AWS 东京，
 * Binance 行情 p50 是 5.4 vs 1.8 ms，p99 是 5,659 vs 8 ms，超过 1 秒才到的消息占 15% vs 0；中位数看不出来，尾部才亏钱。
 * 写成常量，不做成界面设置。
 */
export const LATE_MS = 1000
/** 窗口内最多留多少条错误（防止一直报错撑大内存）；起步值，待定（#1996）。 */
export const MAX_ERRORS = 1000
/**
 * 多久没有心跳就算失联。出处：服务的 WebSocket 心跳超时（connection.ts 的 IDLE_TIMEOUT_MS = 30 秒：客户端每 10 秒一个 ping，三次没有才算）；
 * 引擎桥用自己的 ENGINE_STALE_MS（3 秒，桥每 0.5 秒推一帧），由调用方在 observe 时直接给结论，不走这个数。
 */
export const HEARTBEAT_STALE_MS = 30_000

export type ComponentKind = 'connection' | 'engine' | 'instance'

/** 连接的六维（产品稿「连接能力」）：行情、深度、交易、合约、保护单、恢复，分开显示。ok 正常、degraded 有缺口、down 断了、unknown 服务还没报这一维（不猜）。 */
export const DIMENSIONS = ['market', 'depth', 'trading', 'contract', 'protection', 'recovery'] as const
export type Dimension = (typeof DIMENSIONS)[number]
export type DimensionState = 'ok' | 'degraded' | 'down' | 'unknown'
export type Dimensions = Record<Dimension, { state: DimensionState; reason?: string }>

export const unknownDimensions = (): Dimensions =>
  Object.fromEntries(DIMENSIONS.map((dimension) => [dimension, { state: 'unknown' as const }])) as Dimensions

/** up 在线、down 断了、unknown 还没有任何报告。stale 是 up 的但心跳超过 HEARTBEAT_STALE_MS（只有报过心跳的才会 stale）。 */
export type LinkState = 'up' | 'down' | 'unknown'

export type Observation = {
  kind: ComponentKind
  name: string
  state: LinkState
  /** down 的原因（数据源给的原话或服务的英文消息，界面不翻）。 */
  reason?: string
  dimensions?: Dimensions
  /** 实例才有：哪个引擎实例、它的状态词。 */
  detail?: string
}

type Record_ = {
  id: string
  kind: ComponentKind
  name: string
  state: LinkState
  reason?: string
  dimensions: Dimensions
  detail?: string
  since: number
  lastBeatAt: number | null
  latencies: { at: number; ms: number }[]
  errors: { at: number; message: string }[]
  /** 累计，不随窗口滚动。 */
  totalErrors: number
}

/**
 * 延迟读数。全部只算窗口内留下的样本（WINDOW_MS 内、最多 MAX_SAMPLES 条）：样本被挤掉时，max 与 lateShare 偏小（count 已经显示了样本数）。
 * lateShare 是样本里 ≥ LATE_MS 的条数 ÷ count，0 到 1。
 */
export type Percentiles = { p50: number; p95: number; p99: number; max: number; lateShare: number; count: number }

export type ComponentHealth = {
  id: string
  kind: ComponentKind
  name: string
  state: LinkState
  /** 报过心跳却超时没有新的：界面按「失联」画，不当作在线。 */
  stale: boolean
  reason?: string
  detail?: string
  dimensions: Dimensions
  /** 进入当前状态的时刻。 */
  since: number
  lastBeatAt: number | null
  /** 窗口内的延迟分位；没有样本是 null（界面写「无数据」，不写 0）。 */
  latency: Percentiles | null
  /** 窗口内的错误次数、每分钟的率（次数 ÷ 窗口分钟数）；最近一条错误的话。 */
  errors: { count: number; perMinute: number; last: string | null; total: number }
}

export type Transition = {
  id: string
  kind: ComponentKind
  name: string
  from: LinkState
  to: LinkState
  reason?: string
}

/** 最近邻分位（nearest-rank）：n 个样本取第 ceil(p·n) 个；样本少时不插值，免得造出没发生过的值。 */
export function percentile(sorted: readonly number[], p: number): number {
  const rank = Math.max(1, Math.ceil(p * sorted.length))
  return sorted[Math.min(rank, sorted.length) - 1]!
}

export type HealthRegistry = {
  /** 更新一个组件的现状；返回状态变了的那一下（没变是 null）。第一次见到它也算一次变化（from 是 unknown）。 */
  observe(id: string, observation: Observation): Transition | null
  /** 收到一次心跳（可带延迟，毫秒）。没登记过的 id 忽略。 */
  beat(id: string, latencyMs?: number): void
  /** 记一次延迟样本，不算心跳。 */
  latency(id: string, ms: number): void
  /** 记一次错误。 */
  fail(id: string, message: string): void
  /** 这个组件不再有了（连接删了、实例没了）。 */
  forget(id: string): void
  snapshot(): ComponentHealth[]
  get(id: string): ComponentHealth | null
}

export function createHealthRegistry(now: () => number = Date.now): HealthRegistry {
  const records = new Map<string, Record_>()

  const prune = (record: Record_, at: number) => {
    const floor = at - WINDOW_MS
    while (record.latencies.length > 0 && record.latencies[0]!.at < floor) record.latencies.shift()
    while (record.errors.length > 0 && record.errors[0]!.at < floor) record.errors.shift()
  }

  const view = (record: Record_): ComponentHealth => {
    const at = now()
    prune(record, at)
    const sorted = record.latencies.map((item) => item.ms).sort((a, b) => a - b)
    const stale = record.state === 'up' && record.lastBeatAt !== null && at - record.lastBeatAt > HEARTBEAT_STALE_MS
    return {
      id: record.id,
      kind: record.kind,
      name: record.name,
      state: record.state,
      stale,
      ...(record.reason ? { reason: record.reason } : {}),
      ...(record.detail ? { detail: record.detail } : {}),
      dimensions: record.dimensions,
      since: record.since,
      lastBeatAt: record.lastBeatAt,
      latency:
        sorted.length === 0
          ? null
          : {
              p50: percentile(sorted, 0.5),
              p95: percentile(sorted, 0.95),
              p99: percentile(sorted, 0.99),
              max: sorted[sorted.length - 1]!,
              lateShare: sorted.filter((ms) => ms >= LATE_MS).length / sorted.length,
              count: sorted.length,
            },
      errors: {
        count: record.errors.length,
        perMinute: record.errors.length / (WINDOW_MS / 60_000),
        last: record.errors.at(-1)?.message ?? null,
        total: record.totalErrors,
      },
    }
  }

  return {
    observe(id, observation) {
      const at = now()
      const known = records.get(id)
      const next: Record_ = known ?? {
        id,
        kind: observation.kind,
        name: observation.name,
        state: 'unknown',
        dimensions: unknownDimensions(),
        since: at,
        lastBeatAt: null,
        latencies: [],
        errors: [],
        totalErrors: 0,
      }
      const from = next.state
      next.name = observation.name
      next.reason = observation.reason
      next.detail = observation.detail
      next.dimensions = observation.dimensions ?? next.dimensions
      if (observation.state !== from || !known) {
        next.state = observation.state
        next.since = at
      }
      records.set(id, next)
      if (known && from === observation.state) return null
      return {
        id,
        kind: next.kind,
        name: next.name,
        from,
        to: observation.state,
        ...(observation.reason ? { reason: observation.reason } : {}),
      }
    },
    beat(id, latencyMs) {
      const record = records.get(id)
      if (!record) return
      const at = now()
      record.lastBeatAt = at
      if (latencyMs !== undefined && Number.isFinite(latencyMs) && latencyMs >= 0) {
        record.latencies.push({ at, ms: latencyMs })
        if (record.latencies.length > MAX_SAMPLES) record.latencies.shift()
      }
    },
    latency(id, ms) {
      const record = records.get(id)
      if (!record || !Number.isFinite(ms) || ms < 0) return
      record.latencies.push({ at: now(), ms })
      if (record.latencies.length > MAX_SAMPLES) record.latencies.shift()
    },
    fail(id, message) {
      const record = records.get(id)
      if (!record) return
      record.errors.push({ at: now(), message: message.slice(0, 500) })
      if (record.errors.length > MAX_ERRORS) record.errors.shift()
      record.totalErrors += 1
    },
    forget: (id) => void records.delete(id),
    snapshot: () => [...records.values()].map(view),
    get: (id) => {
      const record = records.get(id)
      return record ? view(record) : null
    },
  }
}
