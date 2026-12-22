// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源 v2（#2258）的 0044 DataSource：把 YAML 里 records 声明的每个 schema 变成能力，
// request（历史）走 history.ts 的翻页请求；subscribe（实时）是声明式轮询：每 poll.interval 秒再取一遍最近 poll.lookback 秒的历史，只推新的与变了的。
// 轮询不是推送：能力里照 0044 的 live 声明，界面与文档标「轮询，间隔 N 秒」（sources.ts 的 note），不冒充。
// 推什么：
// - K 线：这根还没走完时（ts_event + 周期 > 订阅那一刻）就推，同一根变了再推一次（0044 允许实时 K 线重复同一个 ts_event，后到的替换先前的）；
//   比已经推过的最新一根更老的一根变了不推（实时 K 线不许倒退）。
// - 别的 schema：订阅那一刻之后的（ts_event ≥ 订阅时刻）、没推过的；有 x_trade_id 的按成交号去重，没有的按整条记录去重。
// 一次轮询没取到（上游错、响应对不上）：状态报断开并带原因，下一次轮询再试；取到了就恢复。

import {
  DataSourceError,
  type CapabilityDeclaration,
  type DataSource,
  type RecordRequest,
  type Subscription,
  type SubscriptionStatusListener,
} from '@katanaview/market/wire/standard/source'
import {
  OHLCV_INTERVAL_NS,
  isOhlcvSchema,
  type RecordOf,
  type SchemaName,
} from '@katanaview/market/wire/standard/records'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import type { Provider } from '../http.ts'
import type { CustomSourceConfig } from './config.ts'
import { requestFile } from './files.ts'
import { contextOf, requestHistory } from './history.ts'
import { providerWith } from './query.ts'
import { isConfigurableSchema, type ConfigurableSchema } from './records.ts'

const NS_PER_MS = 1_000_000n

export type RecordSourceOptions = {
  clock: ServiceClock
  fetch?: typeof fetch
  /** 鉴权要的 token；配置是 none 时不会调。 */
  tokenOf?: () => Promise<string | undefined>
  /** 本地文件源不许当 dir 的目录（本服务的数据目录，file-access.ts）。 */
  protectedDirs?: readonly string[]
  /** 本地文件整读的上限（字节），不给是 files.ts 的 MAX_FILE_BYTES。 */
  maxFileBytes?: number
  /**
   * 每个记录型 schema 的历史请求口：给了就用它们（同一个连接打开几次共用一套口，限频与冷却记在同一处，#3003 评审）；
   * 不给按配置新建（准入、测试）。
   */
  providers?: ReadonlyMap<string, Provider>
}

export type RecordSource = DataSource & {
  /** 等进行中的轮询都落地（测试与准入用：假时钟拨一下，等这一次取完）。 */
  settle(): Promise<void>
}

const signatureOf = (record: unknown): string =>
  JSON.stringify(record, (_key, value: unknown) => (typeof value === 'bigint' ? `${value}n` : value))

/** 这个配置声明了哪些记录型 schema 的历史、实时。 */
export const declaredSchemas = (config: CustomSourceConfig, mode: 'history' | 'live'): ConfigurableSchema[] =>
  Object.entries(config.records).flatMap(([schema, record]) =>
    isConfigurableSchema(schema) && (record.history || record.file) && (mode === 'history' || record.poll)
      ? [schema]
      : [],
  )

/** 按配置给每个声明了 history 的记录型 schema 建一个请求口（按它的 rpm、timeout）。 */
export const historyProviders = (
  config: CustomSourceConfig,
  options: { fetch?: typeof fetch; now?: () => number },
): Map<string, Provider> =>
  new Map(
    Object.entries(config.records).flatMap(([schema, record]) =>
      record.history ? [[schema, providerWith(config, record.history, options)]] : [],
    ),
  )

export function createRecordSource(config: CustomSourceConfig, options: RecordSourceOptions): RecordSource {
  const { clock } = options
  const venue = config.venue!
  const providers = options.providers ?? historyProviders(config, { fetch: options.fetch, now: clock.now })
  const pending = new Set<Promise<unknown>>()

  const tokenOf = async () => {
    if (config.auth.type === 'none') return undefined
    const token = await options.tokenOf?.()
    if (!token) throw new DataSourceError('unavailable', `${config.name} 要 token，还没填`)
    return token
  }

  const capabilities: CapabilityDeclaration[] = [
    ...declaredSchemas(config, 'history').map((schema): CapabilityDeclaration => ({
      schema,
      mode: 'history',
      venues: [venue],
    })),
    ...declaredSchemas(config, 'live').map((schema): CapabilityDeclaration => ({
      schema,
      mode: 'live',
      venues: [venue],
    })),
  ]
  const declares = (schema: SchemaName, mode: 'history' | 'live') =>
    capabilities.some((capability) => capability.schema === schema && capability.mode === mode)

  const source: RecordSource = {
    id: config.id,
    capabilities: () => capabilities,
    settle: async () => {
      while (pending.size > 0) await Promise.allSettled(pending)
    },
    async request<S extends SchemaName>(request: RecordRequest<S>): Promise<RecordOf<S>[]> {
      if (!declares(request.schema, 'history'))
        throw new DataSourceError('unsupported', `${config.name} 没有 ${request.schema} 的历史`)
      const { history, file } = config.records[request.schema]!
      contextOf(config, request.instrument)
      if (request.end <= request.start) throw new DataSourceError('bad_request', '终点不晚于起点')
      if (file)
        return requestFile(config, request.schema as ConfigurableSchema, file, request, {
          protectedDirs: options.protectedDirs,
          maxBytes: options.maxFileBytes,
        })
      return requestHistory(config, request.schema as ConfigurableSchema, history!, request, {
        provider: providers.get(request.schema)!,
        token: await tokenOf(),
        signal: request.signal,
      })
    },
    subscribe<S extends SchemaName>(
      subscription: Subscription<S>,
      onRecords: (records: RecordOf<S>[]) => void,
      onStatus?: SubscriptionStatusListener,
    ): () => void {
      const { schema, instrument } = subscription
      if (!declares(schema, 'live')) throw new DataSourceError('unsupported', `${config.name} 没有 ${schema} 的实时`)
      contextOf(config, instrument)
      const { poll, history } = config.records[schema]!
      const lookback = BigInt(Math.round(poll!.lookback * 1000)) * NS_PER_MS
      const subscribedAt = BigInt(clock.now()) * NS_PER_MS
      const interval = isOhlcvSchema(schema) ? OHLCV_INTERVAL_NS[schema] : null
      /** 推过的：键 → { 时间, 整条记录的指纹 }。 */
      const seen = new Map<string, { at: bigint; signature: string }>()
      let newest: bigint | null = null
      let connected: boolean | undefined
      let stopped = false
      let running = false

      /**
       * 去重键。没有成交号的按整条记录，再带上它在这一次结果里是第几次出现：同一时刻两笔一模一样的成交是两笔，
       * 不能当成一笔（同 history.ts 时间翻页按次数去重）；下一次轮询取回同样的几笔，键也一样，不会重复推。
       */
      const keyOf = (record: RecordOf<S>, occurrences: Map<string, number>) => {
        if (interval !== null) return `${record.hd.ts_event}`
        const id = (record as { x_trade_id?: string }).x_trade_id
        if (id !== undefined) return `id:${id}`
        const signature = signatureOf(record)
        const nth = occurrences.get(signature) ?? 0
        occurrences.set(signature, nth + 1)
        return `${signature}#${nth}`
      }

      const tick = async () => {
        if (stopped || running) return
        running = true
        try {
          const nowNs = BigInt(clock.now()) * NS_PER_MS
          const start = nowNs > lookback ? nowNs - lookback : 0n
          const records = await requestHistory(
            config,
            schema as ConfigurableSchema,
            history!,
            {
              schema,
              instrument,
              start,
              end: nowNs + 1n,
            } as RecordRequest<S>,
            { provider: providers.get(schema)!, token: await tokenOf() },
          )
          const fresh: RecordOf<S>[] = []
          const occurrences = new Map<string, number>()
          for (const record of records) {
            const at = record.hd.ts_event
            const key = keyOf(record, occurrences)
            const signature = signatureOf(record)
            const known = seen.get(key)
            if (interval !== null) {
              if (at + interval <= subscribedAt) continue
              if (newest !== null && at < newest) continue
              if (known?.signature === signature) continue
            } else if (known || at < subscribedAt) continue
            seen.set(key, { at, signature })
            if (newest === null || at > newest) newest = at
            fresh.push(record)
          }
          for (const [key, entry] of seen) if (entry.at < start) seen.delete(key)
          if (stopped) return
          if (fresh.length > 0) onRecords(fresh)
          if (connected !== true) {
            connected = true
            onStatus?.(true)
          }
        } catch (error) {
          if (!stopped && connected !== false) {
            connected = false
            onStatus?.(false, error instanceof Error ? error.message : String(error))
          }
        } finally {
          running = false
        }
      }
      const run = () => {
        const task = tick()
        pending.add(task)
        void task.finally(() => pending.delete(task))
      }
      run()
      const stopTimer = clock.every(Math.round(poll!.interval * 1000), run)
      return () => {
        stopped = true
        stopTimer()
      }
    },
  }
  return source
}
