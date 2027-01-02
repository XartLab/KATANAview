// SPDX-License-Identifier: AGPL-3.0-only
import type { RetryClock } from '../retry-clock.ts'
import { pacedAgent } from '../paced-agent.ts'
import { OKX_RULES } from './rules.ts'
import type { HistoryCache } from '@katanaview/market/history-cache'
import { textOf } from '@katanaview/market/wire/message'
import type { ConnectionAdmin } from '../../credential-admin.ts'
import type { DerivativesStore } from '../derivatives-store.ts'
import type { BookArchive } from '../../warehouse/book-archive.ts'
import type { TradeArchive } from '../../warehouse/trade-archive.ts'
import type { Network } from '../../network/network.ts'
import type { SecretVault } from '../../secrets/vault.ts'
import type { EngineBridge } from '../../engines/nautilus-bridge.ts'
import {
  adapterSet,
  createMainHub,
  type AdapterSet,
  type SourceAdapter,
  type SourceHub,
  type TradingFactory,
} from '../../sources.ts'
import { createOkxConnectionAdmin } from './account/admin.ts'
import type { MetaByRef } from './account/ledger-sink.ts'
import { createMultiAccount } from '../multi-account.ts'
import { createLimiter } from '../limiter.ts'
import { createConnectionStore, vaultNameOf } from './account/credentials.ts'
import {
  ConfigureError,
  createOkxAccountManager,
  MAX_WANTED,
  WANTED_ID,
  type OkxAccountManager,
} from './account/manager.ts'
import { createOkxPrivateRest } from './account/rest.ts'
import { createOkxPrivateStream } from './account/stream.ts'
import { createOkxTradeRest } from './trade/rest.ts'
import { createMarkPrices } from './trade/mark-price.ts'
import { createTickerQuotes } from './trade/ticker-quotes.ts'
import { createOkxVenue } from './trade/venue.ts'
import type { VenueFactory } from '@katanaview/execution/venues'
import type { Trading } from '../../trading/ops.ts'
import type { ReplayScope } from '../../trading/venues.ts'
import { createOkxAdapter, type OkxAdapter } from './adapter.ts'
import { toInstrument, type OkxMeta } from './mapping.ts'
import type { ConnectionEnv } from './account/credentials.ts'
import { createOkxRest, type OkxRest, type OkxRestOptions } from './rest.ts'
import { createOkxStream, type OkxStream, type OkxStreamOptions } from './stream.ts'
import { createUtaMarket } from './uta-market.ts'

// 正式运行用的 OKX 数据源：真的 okx-api 实现的 OkxRest / OkxStream 连 OKX 官方（不给地址就是 www.okx.com），公开行情，不需要密钥。
// 适配器是惰性的：造出来不联网，第一次有人用才连；给了逐笔存档（有数据目录）就一直连着录（#1786）。外壳里的服务进程（child.ts）装配它；开发入口 dev/run.ts 按环境变量选真的还是假 OKX。
// 账户（只读，#405）：给了保险箱才有这一路——保险箱里有密钥就连（模拟盘），没有就是「还没配置」，行情不受影响；密钥的存、删、验走 /connections 的 HTTP 接口。

export type LiveSources = {
  adapter: OkxAdapter
  hub: SourceHub
  /** 账户管理器；没给保险箱是 null。 */
  account: OkxAccountManager | null
  /** OKX 场所的装配口（#407）：交给交易模块，由网关造场所；没有账户这一路是 undefined。 */
  venue: VenueFactory | undefined
  /** 给 createService 的交易所连接管理接口；没有账户这一路（没给保险箱）是 undefined。 */
  connections: ConnectionAdmin | undefined
  close(): void
}

export type LiveSourcesOptions = {
  rest?: OkxRestOptions
  stream?: OkxStreamOptions
  /** 保险箱（桌面外壳经 init 交来的主密钥造的；开发入口是内存保险箱）。给了才有账户这一路，造出来就按已存的密钥连。 */
  vault?: SecretVault
  /** 账户的私有 REST / WebSocket 连哪里：开发入口连假 OKX；不给就是 OKX 官方的模拟盘。sideLookupTimeoutMs 只管括号单认腿前查 order-algo 的那一次请求（见 account/manager.ts），测试里缩短用。 */
  account?: {
    baseUrl?: string
    wsUrl?: string
    sideLookupTimeoutMs?: number
    now?: () => number
    retryClock?: RetryClock
  }
  /** 历史行情的块缓存（#394 PR 5），回放用。 */
  historyCache?: HistoryCache
  /** 行情连接断了又重连上：断开期间的历史要回补（仓库的回补，决策记录 0045）。 */
  onReconnect?: () => void
  /** 逐笔存档（#1786）：给了就一直开着连接录，不等有人看。 */
  trades?: TradeArchive
  /** 盘口存档（#4040）：给了就持续录盘口快照与增量。 */
  books?: BookArchive
  /** 永续的资金费率、持仓量历史与收到的强平存在这里（#1995）；不给就只在内存里。 */
  derivatives?: DerivativesStore
  /** 交易模块（决策记录 0029 PR2）：外壳给了数据目录才有。 */
  /** 交易模块的工厂；第二个参数是 OKX 场所的装配口（有账户这一路才有），工厂交给 createTrading 的 venues。 */
  trading?: (scope: ReplayScope, venues: readonly VenueFactory[]) => Trading
  /** 跟 OKX 挂在同一个主 hub 上的别的数据源（正式入口的免 Key 币安公开行情，#325）。 */
  adapters?: readonly SourceAdapter[]
  /** 按配置接的数据源（#450）：会加会减的那一组。 */
  custom?: AdapterSet
  /** 外部引擎的桥（#409）；不给就没有。 */
  engine?: EngineBridge
  engineOff?: string
  /** 出网代理（#1609）：行情与账户的 REST、WebSocket 连官方时都经它；连假 OKX（给了地址）时不用。 */
  network?: Network
}

export function createLiveSources(options: LiveSourcesOptions = {}): LiveSources {
  const retryClock = options.account?.baseUrl ? options.account.retryClock : undefined
  const rest = createOkxRest({ network: options.network, ...options.rest })
  // 建连按 IP 限：行情（实盘、模拟盘）、各账户的私有流，第一次连和断线重连都从这一个口过
  const { limit, windowMs } = OKX_RULES.live.pools.connects!
  // 建连本来就慢、又少，只把窗口放长，不少给次数
  const paced = createLimiter({ capacity: limit, windowMs: windowMs * 1.1 })
  const agentFor = (local: boolean) => pacedAgent(paced, local ? undefined : options.network?.agent)
  const marketAgent = agentFor(Boolean(options.stream?.wsUrl))
  const accountAgent = agentFor(Boolean(options.account?.wsUrl))
  const stream = createOkxStream({ network: options.network, agent: marketAgent, ...options.stream })
  // 账户盯价用的行情：模拟账户订模拟盘的，实盘账户订实盘的；连假 OKX 时两边是同一个端点
  const demoStream = options.stream?.wsUrl
    ? stream
    : createOkxStream({ network: options.network, agent: marketAgent, ...options.stream, demo: true })
  const pricesOf = (source: OkxStream) => ({ mark: createMarkPrices(source), quotes: createTickerQuotes(source) })
  const livePrices = pricesOf(stream)
  const prices = {
    live: livePrices,
    demo: demoStream === stream ? livePrices : pricesOf(demoStream),
  }
  // 换算张数要的品种目录（面值、步长、是否反向），模拟盘与实盘的规格不同（#3546），各读各的、各缓存各的。
  // 读成功的缓存着，失败不留（下次再读），也不拿另一边的顶。
  const demoRest = createOkxRest({ network: options.network, ...options.rest, demo: true })
  const metasOf = (source: OkxRest) => {
    let reading: Promise<MetaByRef> | null = null
    const cache = {
      now: null as MetaByRef | null,
      load(): Promise<MetaByRef> {
        if (reading) return reading
        const loading = Promise.all([source.instruments('SPOT'), source.instruments('SWAP')]).then((lists) => {
          const byRef = new Map<string, OkxMeta>()
          for (const raw of lists.flat()) {
            const mapped = toInstrument(raw)
            if (mapped && !byRef.has(mapped.meta.ref)) byRef.set(mapped.meta.ref, mapped.meta)
          }
          cache.now = byRef
          return byRef
        })
        reading = loading
        loading.catch(() => {
          if (reading === loading) reading = null
        })
        return loading
      },
    }
    return cache
  }
  const directories: Record<ConnectionEnv, ReturnType<typeof metasOf>> = {
    live: metasOf(rest),
    demo: metasOf(demoRest),
  }
  // 同时连几个账户：一个连接一份管理器（multi-account.ts）。品种目录和行情的限频器全体共用一份。
  // 限频（https://www.okx.com/docs-v5/en/ 「Rate Limits」与「WebSocket · Connect」，2026-12-30 读）：私有 REST 按 User ID 算
  // （各账户各有各的额度，同一个账户绑两次已经拦下）；公开 REST 按 IP；WebSocket 建连每秒 3 次、按 IP。数字在 rules.ts。
  const makeManager = (vault: SecretVault, claim: (uid: string, env: string) => boolean) =>
    createOkxAccountManager({
      vault,
      claim,
      metas: (env) => directories[env].load(),
      sideLookupTimeoutMs: options.account?.sideLookupTimeoutMs,
      now: options.account?.now,
      retryClock,
      makeRest: (credentials, env, onRateMismatch) =>
        createOkxPrivateRest({
          onRateMismatch,
          credentials,
          env,
          baseUrl: options.account?.baseUrl,
          network: options.network,
        }),
      makeTrade: (credentials, env, onRateMismatch) =>
        createOkxTradeRest({
          onRateMismatch,
          credentials,
          env,
          baseUrl: options.account?.baseUrl,
          network: options.network,
        }),
      makeStream: (credentials, env) =>
        createOkxPrivateStream({
          credentials,
          env,
          wsUrl: options.account?.wsUrl,
          agent: accountAgent,
          network: options.network,
        }),
    })
  const { vault } = options
  const account: OkxAccountManager | null = vault
    ? createMultiAccount({
        provider: 'okx',
        vault,
        vaultName: vaultNameOf,
        storedIds: () =>
          createConnectionStore(vault)
            .list()
            .map((item) => item.id),
        make: makeManager,
        acceptsPending: (id, pending) => WANTED_ID.test(id) && pending < MAX_WANTED,
        uidOf: (verdict) => (verdict.ok ? verdict.uid : undefined),
        envOf: (record) => record.env,
        duplicate: (other) => {
          const reason = /*i18n*/ {
            id: 'service.okx.duplicateAccount',
            message: '这个 OKX 账户（同一个 uid、同一个环境）已经用连接「{other}」绑过了，不能再绑一次',
            values: { other },
          }
          return { error: new ConfigureError('other', reason), reason }
        },
        unconfirmed: (other, why) => {
          const warning = /*i18n*/ {
            id: 'service.okx.uidUnconfirmed',
            message: '已保存。连接「{other}」绑的是哪个账户没能确认（{detail}），排除不了和这次是同一个账户',
            values: { other, detail: textOf(why) },
          }
          return warning
        },
      })
    : null
  const venue: VenueFactory | undefined = account
    ? (lookup) => {
        const ready = new Set<() => void>()
        // 下单要同步查换算（张数 ↔ 基础币）：没读到时先开始读，读到了叫醒等着的
        const metas = (env: ConnectionEnv) => {
          const found = directories[env].now
          if (!found)
            void directories[env].load().then(
              () => {
                for (const listener of ready) listener()
              },
              () => {},
            )
          return found
        }
        return createOkxVenue({
          retryClock,
          lookup,
          session: (identity) => account.tradeSession(identity),
          watch: (listener) => {
            ready.add(listener)
            const stop = account.watch(listener)
            return () => {
              ready.delete(listener)
              stop()
            }
          },
          metas,
          prices,
          log: (message) => console.error(`[okx-venue] ${message}`),
        })
      }
    : undefined
  // 只给真实 OKX 公开行情补快照，开发和测试用的假端点保持隔离。
  const customEndpoint = options.rest?.baseUrl || options.stream?.wsUrl
  const adapter = createOkxAdapter({
    rest,
    stream,
    uta: customEndpoint ? undefined : createUtaMarket(process.env.KATANA_UTA_MARKET_PORT),
    ...(options.historyCache ? { historyCache: options.historyCache } : {}),
    ...(options.onReconnect ? { onReconnect: options.onReconnect } : {}),
    ...(options.trades ? { trades: options.trades } : {}),
    ...(options.books ? { books: options.books } : {}),
    ...(options.derivatives ? { derivatives: options.derivatives } : {}),
    ...(account ? { account } : {}),
  })
  account?.start()
  // 交易模块造好就把账户管理器接上它的回报入口（#1459）：连上的交易所账户进台账
  const trading: TradingFactory | undefined =
    options.trading && account
      ? (scope) => {
          const made = options.trading!(scope, venue ? [venue] : [])
          account.attachLedger(made.reports)
          return made
        }
      : options.trading
        ? (scope) => options.trading!(scope, [])
        : undefined
  return {
    adapter,
    hub: createMainHub(
      adapterSet([adapter, ...(options.adapters ?? [])], options.custom),
      trading,
      options.engine,
      options.engineOff,
    ),
    account,
    venue,
    connections: account ? createOkxConnectionAdmin(account) : undefined,
    close: () => {
      for (const source of new Set([prices.live, prices.demo])) {
        source.mark.close()
        source.quotes.close()
      }
      if (demoStream !== stream) demoStream.close()
      adapter.close()
    },
  }
}
