// SPDX-License-Identifier: AGPL-3.0-only
// 美股 L1 行情连接器（#1995，M5 第二块）：Alpaca Market Data API v2，一个数据源适配器（SourceAdapter），id alpaca，供 XNAS、XNYS、ARCX、XASE、BATS 五个上市场所的美股与 ETF。
// 要密钥（Alpaca 的 Key ID 与 Secret，免费账户就有，模拟盘密钥也行），由「连接」里添加、存保险箱（manager.ts）；没配密钥时数据源是 needs_setup：
// 连接列表里写「美股（Alpaca）」「还没配置」，所有取数方法报「还没有配置 Alpaca 的密钥」，没有假数据。
//
// 给什么、不给什么（能力声明，缺的写原因）：
//   给：品种目录（assets，只收美股、active、tradable）、历史与实时 K 线（周期不全的由 withResample 合成；实时只有 1 分钟与日线两路原生，见 bars.ts）、
//       逐笔成交（历史 + 实时，没有主动方）、买一卖一（实时，盘口只有一档）、自选用的行情（快照轮询）、交易时段数据集 us.sessions（盘前盘后，calendar 与 clock）。
//   不给：盘口深度（Alpaca 股票流没有 L2；股票 L2 另议，Databento 的 MBP-10 是候选）、回放（这一版没接）、下单与账户（Alpaca 交易接口另议，代码里没有下单的路径）、
//       复权开关（取舍见 bars.ts：固定拆股调整）、成交前后的买一卖一、强平（股票没有）。
// 数据线协议照 DBN（决策记录 0044）：成交、报价、K 线先换成标准记录（records.ts），再换成图表用的形状；records.ts 的文件头写了各处取舍。
// 行情源（feed）：iex（不要订阅，覆盖约 2.5% 的成交量）或 sip（全市场，要 Algo Trader Plus），由连接的密钥记录里选，默认 iex；
// 用 IEX 时成交量比全市场小得多，能力说明里写明。

import { withResample } from '@katanaview/market/resample-feed'
import { type Bar, type BarsRequest } from '@katanaview/market/datafeed'
import { type Instrument, type Quote24h } from '@katanaview/market/instruments'
import { CAPABILITY_IDS, WireError, type Capability, type SourceInfo } from '@katanaview/market/wire/protocol'
import { US_SESSIONS } from '@katanaview/market/wire/us'
import { describeDataset, type DatasetTable } from '@katanaview/market/wire/dataset'
import { type Message, type Text } from '@katanaview/market/wire/message'
import { type ServedStatusListener } from '@katanaview/market/wire/source'
import type { Network } from '../../network/network.ts'
import type { SourceAdapter } from '../../sources.ts'
import type { BackoffOptions } from '../backoff.ts'
import { createBars } from './bars.ts'
import { feedText } from './feed-text.ts'
import { createCatalog } from './catalog.ts'
import type { CredentialSource } from './credentials.ts'
import { createDepth } from './depth.ts'
import { ALPACA_ENDPOINTS, FIRST_TIME, nativeIntervals, type AlpacaEndpoints } from './endpoints.ts'
import type { AlpacaManager } from './manager.ts'
import { createQuotes } from './quotes.ts'
import { AlpacaError, createRestClient } from './rest.ts'
import { createSessions } from './sessions.ts'
import { createStreamHub, type StreamHub } from './stream.ts'
import { ALPACA_VENUES } from './symbols.ts'
import { createTrades } from './trades.ts'

export const ALPACA_SOURCE_ID = 'alpaca'

export type AlpacaTuning = {
  backoff: BackoffOptions
  idleMs: number
  stableMs: number
  syncMs?: number
  timeoutMs?: number
  defaultPauseMs?: number
  quotesIntervalMs?: number
}

/**
 * 默认取值与理由（都没有 Alpaca 自己的数字，标「待定」，测量票 #2012 会量）：
 * - 重连退避 1 秒起、每次翻倍、最长 30 秒：Alpaca 文档没写连接频率的限制，只写了同一端点只许一条连接（超了回 406），按币安的值取，没有 Alpaca 的依据。
 * - 10 分钟没有任何帧才断开重连：Alpaca 文档没写服务端心跳的间隔（待核对），休市时的流上只有极少的帧，短阈值会把健康连接反复误判成死连接。
 * - 连上撑过 30 秒才算稳定。
 */
export const ALPACA_TUNING: AlpacaTuning = {
  backoff: { baseMs: 1000, maxMs: 30_000 },
  idleMs: 600_000,
  stableMs: 30_000,
}

export type AlpacaOptions = {
  endpoints?: AlpacaEndpoints
  tuning?: AlpacaTuning
  /** 密钥的来源（连接管理器给）。 */
  credentials: CredentialSource
  /** 给了就把链路现状（连上、断开、被拒）报给它。 */
  manager?: Pick<AlpacaManager, 'setLink'>
  fetch?: typeof fetch
  network?: Network
  onReconnect?: () => void
  log?: (message: string, error?: unknown) => void
}

const NOT_CONFIGURED: Message = /*i18n*/ {
  id: 'service.alpaca.notConfigured',
  message: '还没有配置 Alpaca 的密钥：到「连接」里添加',
}
const DISCONNECTED: Message = /*i18n*/ { id: 'service.alpaca.disconnected', message: 'Alpaca 行情断开了' }
const NOTE: Message = /*i18n*/ {
  id: 'service.alpaca.note',
  message:
    '需要 Alpaca 的密钥（免费账户即可，模拟盘密钥也行）。默认 IEX 行情，只覆盖约 2.5% 的成交量，要全市场行情需订阅 SIP；盘口只有买一卖一，没有深度；成交不带主动方；历史按拆股调整；没有回放与下单',
}

const unsupported = (text: Message): Capability => ({ ok: false, reason: { code: 'source_unsupported', text } })

export function alpacaAdapter(options: AlpacaOptions): SourceAdapter {
  const endpoints = options.endpoints ?? ALPACA_ENDPOINTS
  const tuning = options.tuning ?? ALPACA_TUNING
  const log = options.log
  const { credentials } = options
  const rest = createRestClient({
    endpoints,
    credentials,
    ...((options.fetch ?? options.network?.fetch) ? { fetch: (options.fetch ?? options.network?.fetch)! } : {}),
    ...(tuning.timeoutMs === undefined ? {} : { timeoutMs: tuning.timeoutMs }),
    ...(tuning.defaultPauseMs === undefined ? {} : { defaultPauseMs: tuning.defaultPauseMs }),
  })
  let link: 'idle' | 'live' | 'down' | 'rejected' = 'idle'
  let linkText: Text | undefined
  const infoListeners = new Set<() => void>()
  const changed = () => {
    for (const listener of infoListeners) listener()
  }
  const hub: StreamHub = createStreamHub({
    endpoints,
    credentials,
    backoff: tuning.backoff,
    idleMs: tuning.idleMs,
    stableMs: tuning.stableMs,
    ...(tuning.syncMs === undefined ? {} : { syncMs: tuning.syncMs }),
    ...(options.network ? { network: options.network } : {}),
    ...(options.onReconnect ? { onReconnected: options.onReconnect } : {}),
    onLink(state, reason) {
      link = state
      linkText = reason
      options.manager?.setLink(state, reason)
      changed()
    },
    onRejected(reason) {
      link = 'rejected'
      linkText = reason
      options.manager?.setLink('rejected', reason)
      changed()
    },
    ...(log ? { log: (message: string) => log(`Alpaca：${message}`) } : {}),
  })
  const catalog = createCatalog(rest)
  // 密钥换了、连上了、断开了：流重连（用新密钥）、目录作废、能力声明重发。
  credentials.watch(() => {
    link = 'idle'
    linkText = undefined
    catalog.reset()
    hub.restart()
    changed()
  })
  const bars = createBars({ rest, hub, credentials })
  const trades = createTrades({ rest, hub, credentials })
  const depth = createDepth({ hub })
  const quotes = createQuotes({
    rest,
    feed: () => credentials.current()?.feed,
    ...(tuning.quotesIntervalMs === undefined ? {} : { intervalMs: tuning.quotesIntervalMs }),
    ...(log ? { log } : {}),
  })
  const sessions = createSessions(rest)
  const sessionsSpec = describeDataset(US_SESSIONS, {
    refresh: { kind: 'interval', seconds: 3600 },
    origin: {
      provider: ALPACA_SOURCE_ID,
      official: true,
      note: 'Alpaca Trading API: GET /v2/calendar (regular and extended sessions per trading day) and /v2/clock',
    },
  })

  function info(): SourceInfo {
    const configured = credentials.current() !== null
    const down = configured && (link === 'down' || link === 'rejected')
    const live = (): Capability =>
      !configured
        ? { ok: false, reason: { code: 'not_configured', text: NOT_CONFIGURED } }
        : down
          ? { ok: false, reason: { code: 'disconnected', text: linkText ?? DISCONNECTED } }
          : { ok: true }
    const all: SourceInfo['capabilities'] = {}
    for (const id of CAPABILITY_IDS)
      all[id] = unsupported(/*i18n*/ { id: 'service.alpaca.noData', message: 'Alpaca 连接器没有这项数据' })
    all.directory = configured ? { ok: true } : live()
    all.bars = { ...live(), intervals: { list: [...nativeIntervals()], synthesized: [] } }
    all.quotes = live()
    all.trades = live()
    all.depth = live()
    all.query = configured ? { ok: true } : live()
    all.depthHistory = unsupported(
      /*i18n*/ {
        id: 'service.alpaca.noDepthHistory',
        message: 'Alpaca 的股票行情没有深度，也没有盘口历史（股票 L2 另议）',
      },
    )
    all.volumeAtPrice = unsupported(
      /*i18n*/ { id: 'service.alpaca.noVolumeAtPrice', message: 'Alpaca 没有按价位汇总的成交接口，这一版不拿逐笔去凑' },
    )
    all.account = unsupported(/*i18n*/ { id: 'service.alpaca.noAccount', message: 'Alpaca 的账户与下单这一版没接' })
    all.trading = all.account
    return {
      id: ALPACA_SOURCE_ID,
      venues: [...ALPACA_VENUES],
      name: /*i18n*/ { id: 'service.alpaca.name', message: '美股（Alpaca）' },
      scope: /*i18n*/ { id: 'service.alpaca.scope', message: '美股与 ETF（NASDAQ、NYSE、Arca、American、BZX）' },
      note: configured ? NOTE : NOT_CONFIGURED,
      firstTime: FIRST_TIME,
      state: configured ? 'ready' : 'needs_setup',
      capabilities: all,
      datasets: [sessionsSpec],
    }
  }

  // 实时柱只有 1 分钟与日线两路原生，其余实时周期由它们合出来；历史走全部原生周期（bars.ts 的文件头）。
  const wide = { getBars: bars.getBars, subscribeBars: bars.subscribeBars }
  const history = withResample(wide as never, { native: () => nativeIntervals() })
  const live = withResample(wide as never, { native: () => ['M1', 'D'] })
  const feed = {
    ...history,
    // 2、4 小时线实时：withResample 按 UTC 日 0 点起桶，Alpaca 的原生 2Hour / 4Hour 对不对得上（美东与 UTC 差 4 或 5 小时）没有核对，
    // 对不上的话实时与历史会错位一小时，所以没核对前不出实时（历史照常），见决策 0051。
    subscribeBars: (request: Parameters<typeof live.subscribeBars>[0], ...rest: unknown[]) => {
      if (request.interval === 'H2' || request.interval === 'H4') {
        ;(rest[1] as ServedStatusListener | undefined)?.(false, feedText.liveUnaligned(request.interval))
        return () => {}
      }
      return (live.subscribeBars as (...args: unknown[]) => () => void)(request, ...rest)
    },
    getTrades: trades.getTrades,
    subscribeTrades: trades.subscribeTrades,
    subscribeDepth: depth.subscribeDepth,
  }

  const guard = <T>(run: () => Promise<T>): Promise<T> =>
    run().catch((error: unknown) => {
      throw error instanceof AlpacaError && error.kind === 'not_configured'
        ? new WireError('unavailable', error.message, { code: 'not_configured', text: NOT_CONFIGURED })
        : error
    })

  const source = {
    feed: {
      ...feed,
      getBars: (request: BarsRequest): Promise<Bar[]> => guard(() => feed.getBars(request)),
    },
    async directory(): Promise<{ instruments: Instrument[]; quotes: Map<string, Quote24h> }> {
      // 没有 24 小时行情：全市场的快照太大（一万只），行情由自选按需订阅（subscribeQuotes）取，目录里只给品种。
      return guard(async () => ({ instruments: [...(await catalog.all())], quotes: new Map<string, Quote24h>() }))
    },
    subscribeQuotes: quotes.subscribe,
    async query(dataset: string, params: Record<string, unknown>, signal: AbortSignal): Promise<DatasetTable> {
      if (dataset !== US_SESSIONS.id) throw new WireError('not_found', `Alpaca has no dataset ${dataset}`)
      const parsed = US_SESSIONS.params.safeParse(params)
      if (!parsed.success) throw new WireError('invalid_request', `参数不对：${parsed.error.issues[0]?.message ?? ''}`)
      try {
        return await sessions.table(parsed.data, signal)
      } catch (error) {
        if (error instanceof WireError) throw error
        if (error instanceof AlpacaError)
          throw new WireError('source_error', error.message, {
            code:
              error.kind === 'network' ? 'disconnected' : error.kind === 'not_configured' ? 'not_configured' : 'error',
            text: error.message,
          })
        throw error
      }
    },
  }

  return {
    info,
    watch(listener) {
      infoListeners.add(listener)
      return () => {
        infoListeners.delete(listener)
      }
    },
    open: () => source as never,
    // 回放这一版没接：不给 replay，scope 按 open 用墙钟（能力声明里 replay 是没有）。
  }
}
