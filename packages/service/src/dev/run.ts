// SPDX-License-Identifier: AGPL-3.0-only
// 开发 / 测试入口的本体（standalone.ts 登记完解析钩子后载入它）：装配模拟市场作为数据源、可选的测试车道，其余同 standalone.ts 的说明。
// 独立起本机服务（开发用，`pnpm dev:service`）：Node 直接跑，不用外壳。开发服务器（pnpm dev）经交接文件拿到地址与 token
// （handoff.ts），页面再向同源的 /__katana/service 要。桌面外壳不走这里，走 child.ts。
//
// 允许的页面来源：默认开发服务器的 http://localhost:5173 与 http://127.0.0.1:5173；开发服务器换了端口，
// 用 KATANA_SERVICE_ORIGINS（逗号分隔）或 --origin <来源> 告诉服务，不然浏览器的请求会被拒。
// token 只写进交接文件，不打印。

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { generateToken } from '../access.ts'
import { handoffPath, removeHandoff, writeHandoff } from '../handoff.ts'
import { parseHostMessage } from '../protocol.ts'
import { createSeriesStore, withDaySeries, type SeriesStore } from '../exchanges/ashare/day-series.ts'
import { createIntradayStore, withIntradaySeries } from '../exchanges/ashare/intraday-series.ts'
import {
  createBoardIntradayStore,
  withBoardIntraday,
  type BoardIntradayStore,
} from '../exchanges/ashare/board-intraday.ts'
import { withSealBook } from '../exchanges/ashare/seal-book.ts'
import { ASHARE_SOURCE_ID, ashareAdapter, type AshareEndpoints } from '../exchanges/ashare/index.ts'
import { createAshareProbeAdmin } from '../exchanges/ashare/probe-admin.ts'
import { customFinancialProviders } from '../exchanges/custom/ashare-financials.ts'
import { createAshareHistoryAdmin } from '../exchanges/ashare/history-admin.ts'
import { katanaQmtProviders } from '../exchanges/ashare/katana-qmt.ts'
import { createAshareRoutingAdmin } from '../exchanges/ashare/routing-admin.ts'
import { ashareProviderSet, type AshareProvider, type AshareProviderSet } from '../exchanges/ashare/routing.ts'
import { createTdxLocalAdmin } from '../exchanges/tdx-local/admin.ts'
import { createDetector } from '../exchanges/tdx-local/detect.ts'
import { createTdxLocal } from '../exchanges/tdx-local/index.ts'
import { createSettings as createTdxSettings } from '../exchanges/tdx-local/settings.ts'
import { NASDAQ_SOURCE_ID, nasdaqAdapter } from '../exchanges/nasdaq/index.ts'
import {
  BINANCE_SOURCE_ID,
  binanceAdapter,
  type BinanceEndpoints,
  type BinanceTuning,
} from '../exchanges/binance/index.ts'
import { createBinanceAccounts, type BinanceAccounts } from '../exchanges/binance/account/index.ts'
import type { Quotes } from '../exchanges/binance/quotes.ts'
import type { AccountEndpoints } from '../exchanges/binance/account/endpoints.ts'
import { createServiceHistoryCache, type ServiceHistoryCache } from '../warehouse/service-cache.ts'
import { chatModelFromEnv } from '../chat/config.ts'
import { createChatService } from '../chat/route.ts'
import { createFileChatStore } from '../chat/session-store.ts'
import { backfillInbox } from '../inbox/backfill.ts'
import { withHealthSources } from '../data-status/health-coverage.ts'
import { createMainDataStatus } from '../data-status/route.ts'
import { createInboxService } from '../inbox/route.ts'
import { createTasksService, type TasksService } from '../tasks/route.ts'
import { createMcpService } from '../mcp/service.ts'
import { createPageCallsService } from '../page-calls/queue.ts'
import { MAIN_PRINCIPAL } from '../access.ts'
import { createNetwork, type Network } from '../network/network.ts'
import { createRefreshStore, pollingOf, type PollingSettings } from '../refresh/settings.ts'
import { createCredentialStore } from '../chat/credentials.ts'
import { fakeChatModel } from './fake-chat-model.ts'
import { createService } from '../server.ts'
import type { HistoryCache } from '@katanaview/market/history-cache'
import { channelOf, composeChannels, createConnectionList } from '../connection-list.ts'
import { firstAdmin, type ConnectionAdmin } from '../credential-admin.ts'
import type { OkxAccountManager } from '../exchanges/okx/account/manager.ts'
import { createLiveSources } from '../exchanges/okx/live.ts'
import { okxSecretsFrom } from '../engines/engine-creds.ts'
import { createConnectionStore } from '../exchanges/okx/account/credentials.ts'
import type { SecretVault } from '../secrets/vault.ts'
import { OKX_SOURCE_ID } from '../exchanges/okx/mapping.ts'
import {
  adapterSet,
  mergeAdapterSets,
  createMainHub,
  createScope,
  systemClock,
  type SourceAdapter,
  type SourceScope,
  type TradingFactory,
} from '../sources.ts'
import { createSourceTokens } from '../exchanges/custom/admin.ts'
import { createSourceManagement } from '../exchanges/custom/management.ts'
import { textOf } from '@katanaview/market/wire/message'
import { type EngineHost } from '@katanaview/market/wire/engine'
import { createCustomSources } from '../exchanges/custom/sources.ts'
import { createVenueRegistry } from '../exchanges/custom/venues.ts'
import type { VenueFactory } from '@katanaview/execution/venues'
import { composeConnectionAdmin } from '../connections-compose.ts'
import { createAlpacaConnectionAdmin } from '../exchanges/alpaca/admin.ts'
import { ALPACA_SOURCE_ID, alpacaAdapter, type AlpacaTuning } from '../exchanges/alpaca/index.ts'
import type { AlpacaEndpoints } from '../exchanges/alpaca/endpoints.ts'
import { createBitManager } from '../exchanges/bit/manager.ts'
import { referenceAdapters } from '../exchanges/reference/index.ts'
import { bitAdapter } from '../exchanges/bit/market.ts'
import { createAlpacaManager } from '../exchanges/alpaca/manager.ts'
import { createQmtConnectionAdmin } from '../exchanges/qmt/admin.ts'
import { createQmtManager, type QmtManager } from '../exchanges/qmt/manager.ts'
import { createPublicQuotes } from '../exchanges/qmt/public-quotes.ts'
import { qmtVenueFactories } from '../exchanges/qmt/venue.ts'
import { startFakeQmtBridge, type FakeQmtBridge } from './fake-qmt-bridge.ts'
import { accountsOf } from '../monitor/accounts.ts'
import { mainOnly } from '../monitor/route.ts'
import { createMonitorService } from '../monitor/service.ts'
import { createPackAdmin } from '../packs/admin.ts'
import { builtinPacksDir } from '../packs/builtin-dir.ts'
import { mainOnlyPacks } from '../packs/route.ts'
import { mainOnlyBackup } from '../backup/route.ts'
import { createSecretsBackup } from '../backup/service.ts'
import { createTrading } from '../trading/ops.ts'
import { BASES, startFakeBinanceAccounts } from './fake-binance-account.ts'
import { startFakeOkx, type FakeOkx } from './fake-okx.ts'
import { createEngineConnections } from '../engines/engine-process.ts'
import { createDefaultDetection } from '../detectors.ts'
import { engineFromEnv } from '../engines/nautilus-bridge.ts'
import { createLanes } from './lanes.ts'
import { createCnWatchHub } from '../watch/cn-watch-route.ts'
import { createDefaultPackRegistry } from '../packs/index.ts'
import { createRunnerHost } from '../runners/host.ts'
import { createWidgetsService } from '../widgets/route.ts'
import { createMemoryVault } from './memory-vault.ts'
import { mainAshareUniverse, simAdapter, simAshareProvider, SIM_SOURCE_ID } from './sim-source.ts'
import { venueSpyFromEnv } from './venue-spy.ts'

const DEFAULT_ORIGINS = ['http://localhost:5173', 'http://127.0.0.1:5173']

function originsFromArguments(argv: readonly string[], env: NodeJS.ProcessEnv): string[] {
  const given: string[] = []
  for (let index = 0; index < argv.length; index++)
    if (argv[index] === '--origin' && argv[index + 1]) given.push(argv[++index])
  if (given.length > 0) return given
  const fromEnv = env.KATANA_SERVICE_ORIGINS?.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
  return fromEnv && fromEnv.length > 0 ? fromEnv : DEFAULT_ORIGINS
}

/**
 * 开发 / 测试入口里的币安：默认和正式入口一样连真币安（pnpm dev:all 在自己电脑上就能看到真行情）。
 * KATANA_BINANCE=off 不装配（浏览器测试的共用服务用它，不碰外网）；设成 JSON {endpoints, tuning?} 则连这些地址（浏览器测试指向本机的假币安，
 * 假币安在 dev/fake-binance.ts，只在测试进程里起）。
 */
function binanceFromEnv(
  env: NodeJS.ProcessEnv,
  historyCache: HistoryCache,
  network: Network,
  onReconnect: () => void,
  account: BinanceAccounts['manager'],
): ReturnType<typeof binanceAdapter> | null {
  const value = env.KATANA_BINANCE?.trim()
  if (value === 'off') return null
  if (!value || value === 'real') {
    const until = Number(env.KATANA_BINANCE_PERP_BANNED_UNTIL)
    return binanceAdapter({
      historyCache,
      network,
      onReconnect,
      account,
      perpBannedUntil: Number.isSafeInteger(until) ? until : undefined,
    })
  }
  const given = JSON.parse(value) as { endpoints: BinanceEndpoints; tuning?: BinanceTuning }
  return binanceAdapter({ endpoints: given.endpoints, tuning: given.tuning, account })
}

/**
 * 开发 / 测试入口里的币安账户（#3579）：默认和正式入口一样能填密钥，存内存保险箱，服务一停就没了。
 * KATANA_BINANCE_ACCOUNT=fake 起一个本地假币安账户，两个环境都连它，认的密钥是 FAKE_BINANCE_KEYS，价格跟着公开行情走；
 * 设成 JSON {endpoints} 则连这些地址（测试或脚本自己起假币安，好拨它的价格与委托）。
 */
async function binanceAccountsFromEnv(env: NodeJS.ProcessEnv, network: Network, quotes: Quotes['subscribe']) {
  const value = env.KATANA_BINANCE_ACCOUNT?.trim()
  const fake = value === 'fake' ? await startFakeBinanceAccounts() : null
  const endpoints =
    fake?.endpoints ?? (value ? (JSON.parse(value) as { endpoints: AccountEndpoints }).endpoints : undefined)
  const accounts = createBinanceAccounts({
    vault: createMemoryVault(),
    network,
    quotes,
    ...(endpoints ? { endpoints } : {}),
    log: (message) => console.error(`[binance-account] ${message}`),
  })
  const follow = () =>
    fake &&
    quotes(
      BASES.map((base) => `${base}USDT-PERP.BINANCE`),
      (updates) => {
        for (const [ref, quote] of updates) fake.setPrice(ref.slice(0, ref.indexOf('-')), quote.last)
      },
    )
  return {
    accounts,
    follow,
    async close() {
      accounts.close()
      await fake?.close()
    },
  }
}

/**
 * 开发 / 测试入口里的 A 股公开数据（#462）：默认和正式入口一样连真上游；KATANA_ASHARE=off 不装配（共用的浏览器测试服务用它，不碰外网），
 * 设成 JSON {endpoints} 则连这些地址（本机的假上游，dev/fake-ashare.ts，只在测试进程里起）。
 * 能力路由（#1614）的候选里除了内置的，还有本地通达信（#1616，读本机文件，不碰外网）与模拟行情（simAshareProvider，只有这个入口有，正式入口里没有）。
 */
function ashareFromEnv(
  env: NodeJS.ProcessEnv,
  dataDir: string | undefined,
  { cache: historyCache, writeLock: writer }: ServiceHistoryCache,
  extra: readonly AshareProvider[],
  dynamic: AshareProviderSet,
  daySeries: SeriesStore,
  boardIntraday: BoardIntradayStore,
  polling: PollingSettings,
): ReturnType<typeof ashareAdapter> | null {
  const value = env.KATANA_ASHARE?.trim()
  if (value === 'off') return null
  const providers = ashareProviderSet([simAshareProvider(mainAshareUniverse(env)), ...extra], dynamic)
  if (!value || value === 'real')
    return ashareAdapter({
      dataDir,
      writer,
      historyCache,
      schedule: dataDir ? systemClock : undefined,
      providers,
      tdxcliUrl: env.KATANA_TDXCLI_URL,
      daySeries,
      boardIntraday,
      polling,
    })
  const given = JSON.parse(value) as { endpoints: AshareEndpoints }
  return ashareAdapter({ endpoints: given.endpoints, providers, daySeries, boardIntraday, polling })
}

/**
 * 开发 / 测试入口里的 Nasdaq 经济日历（#634）：默认和正式入口一样连真上游；KATANA_MACRO=off 不装配（共用的浏览器测试服务用它，不碰外网），
 * 设成 JSON {url} 则连这个地址（本机的假上游，dev/fake-nasdaq.ts，只在测试进程里起）。
 */
function macroFromEnv(env: NodeJS.ProcessEnv): SourceAdapter | null {
  const value = env.KATANA_MACRO?.trim()
  if (value === 'off') return null
  if (!value || value === 'real') return nasdaqAdapter()
  const given = JSON.parse(value) as { url: string }
  return nasdaqAdapter({ url: given.url, gapMs: 0 })
}

/**
 * 开发 / 测试入口里的美股 Alpaca（#1995）：默认和正式入口一样装配（没配密钥就显示「未配置」，不出数据，也不连外网）；
 * KATANA_ALPACA=off 不装配（共用的浏览器测试服务用它）；设成 JSON {endpoints, tuning?} 则连这些地址（本机的假 Alpaca，dev/fake-alpaca.ts）。
 * 密钥存在内存保险箱里，服务一停就没了。
 */
function alpacaFromEnv(
  env: NodeJS.ProcessEnv,
  vault: ReturnType<typeof createMemoryVault>,
  onReconnect: () => void,
): { adapter: SourceAdapter; admin: ConnectionAdmin; channel: ReturnType<typeof createAlpacaManager> } | null {
  const value = env.KATANA_ALPACA?.trim()
  if (value === 'off') return null
  const given =
    !value || value === 'real' ? {} : (JSON.parse(value) as { endpoints?: AlpacaEndpoints; tuning?: AlpacaTuning })
  const log = (message: string) => console.error(`[alpaca] ${message}`)
  const manager = createAlpacaManager({ vault, log, ...(given.endpoints ? { endpoints: given.endpoints } : {}) })
  const adapter = alpacaAdapter({
    credentials: manager.credentials,
    manager,
    onReconnect,
    log,
    ...(given.endpoints ? { endpoints: given.endpoints } : {}),
    ...(given.tuning ? { tuning: given.tuning } : {}),
  })
  return { adapter, admin: createAlpacaConnectionAdmin(manager, () => vault.status()), channel: manager }
}

async function packageVersion(): Promise<string> {
  const text = await readFile(new URL('../../package.json', import.meta.url), 'utf8')
  return (JSON.parse(text) as { version: string }).version
}

/** 固定端口（浏览器测试的 webServer 要事先知道地址）：--port 或 KATANA_SERVICE_PORT；不给由系统挑。正式入口没有这个口子。 */
function portFromArguments(argv: readonly string[], env: NodeJS.ProcessEnv): number {
  const index = argv.indexOf('--port')
  const given = index >= 0 ? argv[index + 1] : env.KATANA_SERVICE_PORT
  if (given === undefined || given === '') return 0
  const port = Number(given)
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error(`端口不对：${given}`)
  return port
}

async function main() {
  const token = generateToken()
  const allowedOrigins = originsFromArguments(process.argv.slice(2), process.env)
  // KATANA_DATA_DIR 给了：交易模块的库（trading.sqlite）和回放历史的块缓存（history/，#394 PR 5）都落在这里；不给，历史缓存只用内存。
  // 假交易所（KATANA_BINANCE 给地址、KATANA_OKX=fake）的数据是测试自己造的、各条用例会改，不能当不变的历史缓存，所以只有连真交易所的才接缓存。
  const dataDir = process.env.KATANA_DATA_DIR
  const inbox = createInboxService(dataDir ? { dataDir } : {})
  // 事件任务（回补跑完）要等对话服务造好，先占个位。
  let tasks: TasksService | null = null
  const history = createServiceHistoryCache(
    dataDir,
    (message, error) => console.error(`[history] ${message}`, error ?? ''),
    {
      onBackfill: (report) => {
        inbox.of(MAIN_PRINCIPAL).publish(backfillInbox(report, Date.now()))
        tasks?.emit(MAIN_PRINCIPAL, 'backfillDone')
      },
    },
  )
  const { cache: historyCache, control: historyControl } = history
  // 出网代理（#1609）：没有外壳，「跟随系统」就是读环境变量；凭据存内存保险箱，偏好在给了 KATANA_DATA_DIR 时落盘。
  const network = createNetwork({
    ...(dataDir ? { directory: join(dataDir, 'network') } : {}),
    vault: createMemoryVault(),
    log: (message, error) => console.error(`[network] ${message}`, error ?? ''),
    // 浏览器测试没有外网：设置页的「测试」连的 OKX 地址换成测试自己的（由它起的本机「代理」应答）。只有开发 / 测试入口认这个变量。
    ...(process.env.KATANA_NETWORK_PROBE_URL ? { probe: { url: process.env.KATANA_NETWORK_PROBE_URL } } : {}),
  })
  // 开发 / 测试入口才装配模拟市场；设了 KATANA_TEST_ADMIN_TOKEN 才开测试车道的控制接口。
  // 模拟 A 股用 Rust 的模拟全市场（原生模块编出来时；测试车道另起的模拟源仍是写死的几只）。
  const adapters: SourceAdapter[] = [simAdapter({ universe: mainAshareUniverse() })]
  // KATANA_OKX 装配 OKX 数据源（默认不装，免得浏览器测试的数据源清单多一项）：live = 连 OKX 官方的公开行情；fake = 连本地的假 OKX（离线看整条链路）。
  const okxMode = process.env.KATANA_OKX
  let fakeOkx: FakeOkx | null = null
  // 浏览器测试要在测试进程里拨假 OKX 的账户（放一张外部委托、改持仓模式）：它自己起假 OKX，把地址经这两个变量交给服务，服务不再起自己的。
  const outside = process.env.KATANA_OKX_FAKE_URL && process.env.KATANA_OKX_FAKE_WS
  let fakeUrls: { url: string; wsUrl: string } | null = null
  const admins: Record<string, ConnectionAdmin | undefined> = {}
  let okxAccount: OkxAccountManager | null = null
  // 起引擎进程前把连接里存的 OKX 密钥写进 k-atana 的约定文件（#3198 判据 2）；开发入口的保险箱在内存里，装了 OKX 才有。
  let okxVault: SecretVault | null = null
  let okxVenue: VenueFactory | undefined
  let qmtNow: (() => number) | undefined
  if (okxMode === 'live' || okxMode === 'fake') {
    if (okxMode === 'fake') {
      if (outside) fakeUrls = { url: process.env.KATANA_OKX_FAKE_URL!, wsUrl: process.env.KATANA_OKX_FAKE_WS! }
      else {
        fakeOkx = await startFakeOkx()
        // 手动看账户 / 持仓 / 订单面板（#1459）：KATANA_OKX_FAKE_SEED=1 让假 OKX 账户一开始就有一笔持仓和一张挂单
        if (process.env.KATANA_OKX_FAKE_SEED === '1') fakeOkx.account.seedHolding()
        // 手动试下单（#407）：假密钥带交易权限，不然连上以后 trading 能力是「没有交易权限」
        fakeOkx.account.setConfig({ perm: 'read_only,trade' })
        fakeUrls = fakeOkx
      }
    }
    // 账户（只读，#405）：没有系统钥匙串，开发入口的保险箱在内存里（服务一停就没了）；fake 时账户连假 OKX 的私有接口（FAKE_CREDENTIALS 是认的那一组）。
    const okx = createLiveSources({
      // 逐笔存档连假 OKX 要另外开（KATANA_OKX_TRADES=1，e2e/trade-archive.spec.ts）：假 OKX 的成交号和时间是测试自己造的。
      ...(fakeUrls && process.env.KATANA_OKX_TRADES === '1' ? { trades: history.trades } : {}),
      ...(fakeUrls ? {} : { historyCache, trades: history.trades, onReconnect: () => history.reconnected('okx') }),
      ...(fakeUrls
        ? {
            rest: { baseUrl: fakeUrls.url },
            stream: { wsUrl: fakeUrls.wsUrl },
            account: { baseUrl: fakeUrls.url, wsUrl: fakeUrls.wsUrl },
          }
        : {}),
      vault: (okxVault = createMemoryVault()),
      network,
    })
    adapters.push(okx.adapter)
    admins.okx = okx.connections
    okxAccount = okx.account
    okxVenue = okx.venue
  } else if (okxMode !== undefined && okxMode !== '') {
    throw new Error(`KATANA_OKX 只认 live 或 fake：${okxMode}`)
  }
  // A 股 QMT 通道（#1697）：KATANA_QMT=fake 起一个本地假桥（地址与 token 打印在启动日志里，到「连接」里贴进 QMT 卡片），
  // =on 只装配通道（桥由用户自己在 Windows 上起）。KATANA_QMT_FAKE_URL / _TOKEN 是浏览器测试自己起了假桥、把地址交给服务；
  // KATANA_QMT_FAKE_SEED=1 让假桥一开始就有几个持仓与价格；KATANA_QMT_FAKE_TIME（ISO 时间）把 QMT 通道的「现在」定在一个交易时段里，
  // 不然晚上与周末 A 股规则一律拒单、没法手动试（只有开发入口认它）。
  const qmtMode = process.env.KATANA_QMT
  let qmt: QmtManager | null = null
  let fakeQmt: FakeQmtBridge | null = null
  if (qmtMode === 'fake' || qmtMode === 'on') {
    const vault = createMemoryVault()
    const fixed = process.env.KATANA_QMT_FAKE_TIME ? Date.parse(process.env.KATANA_QMT_FAKE_TIME) : null
    if (fixed !== null && Number.isNaN(fixed)) throw new Error('KATANA_QMT_FAKE_TIME 要是 ISO 时间')
    const now = fixed === null ? undefined : () => fixed
    qmt = createQmtManager({ vault, ...(now ? { now } : {}), log: (message) => console.error(`[qmt] ${message}`) })
    if (qmtMode === 'fake') {
      if (!process.env.KATANA_QMT_FAKE_URL) {
        fakeQmt = await startFakeQmtBridge()
        if (process.env.KATANA_QMT_FAKE_SEED === '1') {
          fakeQmt.setPrice('600000.SH', '10')
          fakeQmt.setPrice('000001.SZ', '12', '12')
          fakeQmt.seedPosition({ code: '600000.SH', volume: 500, can_use: 300, avg_price: '9.8' })
        }
      }
      const url = process.env.KATANA_QMT_FAKE_URL ?? fakeQmt!.url
      const bridgeToken = process.env.KATANA_QMT_FAKE_TOKEN ?? fakeQmt!.token
      console.log(`假 QMT 桥：${url}，token ${bridgeToken}（只在开发入口打印）`)
    }
    const qmtAdmin = createQmtConnectionAdmin(qmt, () => vault.status())
    admins.qmt = qmtAdmin
    qmtNow = now
  }
  // 币安（#325）：默认和正式入口一样连真币安，KATANA_BINANCE 改（见 binanceFromEnv）。
  const binanceAccount = await binanceAccountsFromEnv(process.env, network, (...input) =>
    binance ? binance.open(systemClock).subscribeQuotes!(...input) : () => {},
  )
  const binanceAccounts = binanceAccount.accounts
  const binance = binanceFromEnv(
    process.env,
    historyCache,
    network,
    () => history.reconnected('binance'),
    binanceAccounts.manager,
  )
  if (binance) {
    adapters.push(binance)
    admins.binance = binanceAccounts.admin
    binanceAccount.follow()
  }
  // 按配置接的数据源（#450）：放在 A 股前面装配，接了 cn.financials 的连接是 A 股「财务报表」的候选（#3021）。只进主范围（测试车道各有自己的固定清单）；token 存在内存保险箱里，配置给了 KATANA_DATA_DIR 才落盘。
  // 主范围的配置源（#450）给了 KATANA_DATA_DIR 才落盘。车道的配置与密钥各自只存在内存里。

  // 数据源的 token、告警渠道的地址、导入与备份的密钥共用这一个内存保险箱：备份里的密钥一类要看到它们。

  const devVault = createMemoryVault()
  const tokens = createSourceTokens(devVault)
  const logSources = (message: string, error?: unknown) => console.error(`[data-sources] ${message}`, error ?? '')
  const venues = createVenueRegistry({
    dataDir,
    usedBy: (code) => custom.usingVenue(code),
    log: logSources,
  })
  // 关闭某个数据源不释放内置标识。主范围和测试车道的导入预览、保存共用这份名单。

  const reserved = [
    SIM_SOURCE_ID,
    OKX_SOURCE_ID,
    BINANCE_SOURCE_ID,
    ASHARE_SOURCE_ID,
    NASDAQ_SOURCE_ID,
    ALPACA_SOURCE_ID,
  ]
  const custom = createCustomSources({
    dataDir,
    reserved,
    tokenOf: tokens.tokenOf,
    venues: venues.codes,
    log: logSources,
  })
  await venues.load()
  await custom.load()
  // 本地通达信（#1616）：路径经 /tdx-local 填，给了 KATANA_DATA_DIR 才落盘；它是 A 股能力路由的候选，A 股没装配（KATANA_ASHARE=off）时没有。
  const tdxSettings = createTdxSettings({
    ...(dataDir ? { dataDir } : {}),
    log: (message, error) => console.error(`[tdx-local] ${message}`, error ?? ''),
  })
  const tdxLocal = createTdxLocal({
    stored: tdxSettings.path,
    log: (message, error) => console.error(`[tdx-local] ${message}`, error ?? ''),
    // 在后台找，下面的 refresh 不等它。
    detect: createDetector({ log: (message, error) => console.error(`[tdx-local] ${message}`, error ?? '') }),
  })
  await tdxSettings.load()
  await tdxLocal.refresh()
  const daySeries = createSeriesStore({ dataDir, writer: history.writeLock })
  const refresh = createRefreshStore({
    ...(dataDir ? { file: join(dataDir, 'refresh-settings.json') } : {}),
    log: (message, error) => console.error(`[refresh] ${message}`, error ?? ''),
  })
  // 板块盘中快照只开一份：外面的 withBoardIntraday 写，A 股连接器的板块异动读（board-ranks.ts）。
  const boardIntraday = createBoardIntradayStore({ dataDir, writer: history.writeLock })
  const ashare = ashareFromEnv(
    process.env,
    dataDir,
    history,
    [tdxLocal.provider, ...katanaQmtProviders(process.env.KATANA_PEER_ROOT, pollingOf(refresh))],
    customFinancialProviders(custom),
    daySeries,
    boardIntraday,
    pollingOf(refresh),
  )
  // 日序列存档（#2167）包在路由好的 A 股源外面：路由管理仍用 ashare.routing。
  // 板块盘中快照（board-intraday.ts）包在外面，封板盘口（seal-book.ts）在最外面；模拟源自己造这几个数据集，不走它们。
  if (ashare)
    adapters.push(
      withSealBook(
        withBoardIntraday(
          withIntradaySeries(withDaySeries(ashare, { store: daySeries }), {
            store: createIntradayStore({ dataDir, writer: history.writeLock }),
            live: systemClock,
          }),
          {
            store: boardIntraday,
          },
        ),
        { depth: ashare.sealDepth },
      ),
    )
  const macro = macroFromEnv(process.env)
  if (macro) adapters.push(macro)
  // 美股 Alpaca（#1995）：密钥经「连接」配，存内存保险箱；账户通道里它只管连上与断开。
  const bit = createBitManager({ vault: createMemoryVault() })
  const bitMarket = bitAdapter(bit)
  adapters.push(bitMarket, ...referenceAdapters())
  admins.bit = bit.admin
  const alpaca = alpacaFromEnv(process.env, createMemoryVault(), () => history.reconnected(ALPACA_SOURCE_ID))
  if (alpaca) {
    adapters.push(alpaca.adapter)
    admins.alpaca = alpaca.admin
  }
  const mainRunners = createRunnerHost()
  const mainAdapters = adapterSet(adapters, mergeAdapterSets(custom, mainRunners.adapters))
  const adminToken = process.env.KATANA_TEST_ADMIN_TOKEN
  // 交易模块（决策记录 0029）：开发入口允许回放交易的数据源是模拟行情、币安、OKX（#394，装配了才有）；KATANA_DATA_DIR 给了才给运行的 token 开一份落盘的库
  // （trading.sqlite），不给就没有；测试车道各有自己的内存库。KATANA_TEST_VENUE_LOG / _HANG 装场所间谍（dev/venue-spy.ts）。
  const decorateVenue = venueSpyFromEnv(process.env)
  const replayVenues = [SIM_SOURCE_ID, BINANCE_SOURCE_ID, OKX_SOURCE_ID]
  // 模拟盘（#1108）另加 A 股公开数据（腾讯行情）；同一个交易所代码先找到谁用谁，模拟行情在前
  const paperVenues = [...replayVenues, ASHARE_SOURCE_ID]
  const mainTrading: TradingFactory | undefined = dataDir
    ? (scope) => {
        const made = createTrading({
          scope,
          path: join(dataDir, 'trading.sqlite'),
          replayVenues,
          paperVenues,
          decorateVenue,
          ...(okxVenue || binance || qmt
            ? {
                venues: [
                  ...(okxVenue ? [okxVenue] : []),
                  ...(binance ? [binanceAccounts.venue] : []),
                  ...(qmt
                    ? qmtVenueFactories(qmt, {
                        ...(qmtNow ? { now: qmtNow } : {}),
                        quotes: createPublicQuotes(() => scope.resolve(ASHARE_SOURCE_ID, scope.clock), qmtNow),
                      })
                    : []),
                ],
              }
            : {}),
        })
        // 连上的交易所账户进台账（#1459）：账户管理器经交易模块的回报入口写
        okxAccount?.attachLedger(made.reports)
        binanceAccounts.attachLedger(made.reports)
        qmt?.attachLedger(made.reports)
        bit.attachLedger(made.reports)
        return made
      }
    : undefined
  // 外部引擎（#409）：连本机的引擎桥（KATANA_ENGINE_URL 改地址，off 不连）；测试车道共用这一个。
  // 「策略引擎」连接：服务替人起 k-atana 的引擎进程（engines/engine-process.ts）。
  const { engine, engineOff } = engineFromEnv(
    process.env,
    (message, error) => console.error(message, error ?? ''),
    dataDir,
  )
  const engineProcess = createEngineConnections({
    dataDir,
    bridge: engine,
    log: (message, error) => console.error(`[engine] ${message}`, error ?? ''),
    // 装了 OKX 数据源才有密钥可给（开发入口的保险箱在内存里）。
    ...(okxVault ? { okxSecrets: okxSecretsFrom(createConnectionStore(okxVault)) } : {}),
  })
  if (engine) Object.assign(engine, { backtest: engineProcess.backtest, backtestRead: engineProcess.backtestRead })
  // 有测试车道时主范围由这里建，交给车道；没有就由 createMainHub 建（它自己接上引擎的下单口）。两处不能各建一份：交易库一个进程只让一份占着。
  // 测试入口（有管理 token）用夹具模型，不连网络；开发入口照环境变量配（没配就报不可用）。
  const chat = createChatService(adminToken ? { ok: true, model: fakeChatModel() } : chatModelFromEnv(process.env), {
    credentials: createCredentialStore(createMemoryVault()),
    // 会话历史落盘（#3022）：给了 KATANA_DATA_DIR 才落盘。
    ...(dataDir ? { store: createFileChatStore(join(dataDir, 'chat', 'sessions')) } : {}),
  })
  const pageCalls = createPageCallsService()
  const mcpService = createMcpService({ ...(dataDir ? { dataDir } : {}), pageCalls })
  const tasksService = createTasksService({
    ...(dataDir ? { dataDir } : {}),
    chat,
    inbox,
    calls: pageCalls,
    // 报告推送走监控的通知渠道（#2774）：监控服务在下面才造，用到时才取；只有主范围有。
    channels: (principal) => (principal === MAIN_PRINCIPAL ? (monitorService?.reports ?? null) : null),
    // 四个只读数据集工具由服务直接执行（决策记录 0064）：取数用这个范围（主范围或测试车道）的数据源；数据源中心在下面才造，用到时才取。
    sources: (principal) => hub.scope(principal),
  })
  tasks = tasksService
  // 部件登记表服务于部件子域。测试行情运行器另按车道登记。
  const packRunners = createRunnerHost()
  const packRegistry = createDefaultPackRegistry({}, packRunners)
  const laneMain = (): SourceScope => {
    const scope = mainScopeWithOrders(createScope(mainAdapters, systemClock, mainTrading, engine), engine)
    if (engineOff) scope.engineOff = engineOff
    return scope
  }
  // A 股异动规则（#3038）：开发入口的主范围不跑异动源（同 #2236，主范围用墙钟拨不了时间），测试车道各起一份、登记在这里。
  const cnWatch = createCnWatchHub()
  const lanes = adminToken
    ? createLanes({
        packs: packRegistry,
        adapters,
        reserved,
        main: laneMain(),
        engineOff,
        adminToken,
        trading: { replayVenues, paperVenues, decorateVenue },
        engine,
        inbox,
        cnWatch,
        tasks: tasksService,
        pageCalls,
        mcp: mcpService,
      })
    : null
  const hub = lanes ?? createMainHub(mainAdapters, mainTrading, engine, engineOff)
  // 监控与告警（#1991 M1）：只有主范围有（测试车道各有手动时钟，用不着）；渠道地址存开发入口的内存保险箱。
  const mainScope = hub.scope(MAIN_PRINCIPAL)
  const monitorService = mainScope
    ? createMonitorService({
        scope: mainScope,
        inbox: inbox.of(MAIN_PRINCIPAL),
        vault: devVault,
        ...(dataDir ? { dataDir } : {}),
        accounts: accountsOf(okxAccount, binance ? binanceAccounts.manager : null, qmt),
        managedEngine: engineProcess,
        // 同上：合并窗口也可缩短（正式默认 GROUP_WAIT_MS 10 秒）。
        ...(Number(process.env.KATANA_GROUP_WAIT_MS) > 0
          ? { groupWaitMs: Number(process.env.KATANA_GROUP_WAIT_MS) }
          : {}),
        // 浏览器测试等不起 15 分钟：开发 / 测试入口可以缩短升级等待（正式默认 ESCALATE_AFTER_MS 不变）。
        ...(Number(process.env.KATANA_ESCALATE_AFTER_MS) > 0
          ? { escalateAfterMs: Number(process.env.KATANA_ESCALATE_AFTER_MS) }
          : {}),
        // 企业微信智能机器人（#3104）：开发入口可以把长连接指到本机假服务端（dev/fake-wecom-bot.ts）；正式入口（production.ts）不读它，只连官方地址。
        ...(process.env.KATANA_WECOM_BOT_URL ? { wecomBot: { url: process.env.KATANA_WECOM_BOT_URL } } : {}),
        log: (message, error) => console.error(`[monitor] ${message}`, error ?? ''),
      })
    : null
  // 扩展包（#2058）：开发 / 测试入口也装载内置包；给了 KATANA_DATA_DIR 才能装卸，开监听让改了包文件不重启就生效。
  const packAdmin = createPackAdmin({
    ...(dataDir ? { root: join(dataDir, 'packs') } : {}),
    builtinDir: builtinPacksDir(),
    runners: mainRunners,
    watch: true,
    log: (message, error) => console.error(`[packs] ${message}`, error ?? ''),
  })
  await packAdmin.start()
  const service = createService({
    // 浏览器测试的几十个页面共用这一个服务：正式的 16 个连接上限会把多出来的页面、刷新后的重连拒在门外，页面停在「行情通道已断开」。
    tuning: { maxConnections: 256 },
    token,
    allowedOrigins,
    version: await packageVersion(),
    hub,
    refresh,
    ...(monitorService ? { monitor: mainOnly(monitorService) } : {}),
    packs: mainOnlyPacks(packAdmin),
    backup: mainOnlyBackup(createSecretsBackup({ vault: devVault })),
    dataDir,
    ...createSourceManagement(custom, tokens, venues, systemClock, dataDir),
    connections: composeConnectionAdmin({ ...admins, engine: engineProcess.admin }),
    connectionList: createConnectionList({
      dataDir,
      channel: composeChannels(
        {
          connections: () => [
            ...(okxAccount?.connections() ?? []),
            ...(qmt?.connections() ?? []),
            ...(alpaca?.channel.connections() ?? []),
            ...bit.connections(),
          ],
          connect: (id: string) =>
            qmt?.connect(id) ?? alpaca?.channel.connect(id) ?? bit.connect(id) ?? okxAccount?.connect(id) ?? null,
          disconnect: (id: string) =>
            qmt?.disconnect(id) ??
            alpaca?.channel.disconnect(id) ??
            bit.disconnect(id) ??
            okxAccount?.disconnect(id) ??
            null,
        },
        channelOf(binanceAccounts),
        engineProcess.channel,
      ),
      // 探测在开发入口也开着（KATANA_DETECT=off 关，浏览器测试要确定的空态时用）。
      ...(process.env.KATANA_DETECT === 'off'
        ? {}
        : {
            detect: createDefaultDetection(
              (message, error) => console.error(`[detect] ${message}`, error ?? ''),
              [...Object.keys(admins).filter((id) => admins[id] !== undefined), 'engine', 'tdx-local'],
            ).list,
          }),
      log: (message, error) => console.error(`[connection-list] ${message}`, error ?? ''),
    }),
    network,
    chat,
    inbox,
    cnWatch, // 体检（#2859）问来源用主范围里已有的数据源（目录、cn.financials），每日存档读 ashare/archive（exchanges/ashare/archive.ts）
    dataStatus: withHealthSources(
      createMainDataStatus({
        warehouse: history.warehouse,
        sourceOf: history.sourceOf, // 「限速排队」（#3002）：同 production.ts
        rate: () => [...(ashare?.rate() ?? []), ...custom.rate()],
        ...(history.trades ? { trades: history.trades } : {}),
        ...(lanes ? { other: (principal) => lanes.dataStatusOf(principal) } : {}),
      }),
      {
        served: (id) => mainScope?.resolve(id, mainScope.clock),
        ...(dataDir ? { archiveDir: join(dataDir, 'ashare', 'archive') } : {}),
      },
    ),
    tasks: tasksService,
    pageCalls,
    mcp: mcpService,
    widgets: createWidgetsService(packRegistry),
    ...(ashare
      ? {
          ashareRouting: firstAdmin(
            createAshareRoutingAdmin(ashare.routing),
            createAshareHistoryAdmin(ashare.history),
            createTdxLocalAdmin(tdxLocal, tdxSettings),
            createAshareProbeAdmin(ashare.probe),
          ),
        }
      : {}),
    historyCache: historyControl,
    dev: lanes ?? undefined,
  })
  const port = await service.listen(portFromArguments(process.argv.slice(2), process.env))
  const path = handoffPath()
  await writeHandoff(path, { url: `http://127.0.0.1:${port}`, token, pid: process.pid })
  // 先登记收尾，再打印「已启动」：外面（测试、脚本）见到最后一行就可能马上发 SIGTERM。
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    await service.close()
    await history.close()
    await packRegistry.dispose()
    await packRunners.close()
    monitorService?.close()
    await packAdmin.close()
    await mainRunners.close()
    tasksService.close()
    await binanceAccount.close()
    await fakeOkx?.close()
    bitMarket.dispose()
    bit.close()
    qmt?.close()
    await fakeQmt?.close()
    network.close()
    engine?.close()
    await engineProcess.close()
    await removeHandoff(path, token)
    process.exit(0)
  }
  process.on('SIGINT', () => void stop())
  process.on('SIGTERM', () => void stop())
  // Windows 的父进程 kill 不会触发 JS 信号处理；私有 IPC 复用同一条收尾路径。
  process.on('message', (data: unknown) => {
    if (parseHostMessage(data)?.type === 'shutdown') void stop()
  })

  console.log(`KATANA 本机服务已启动：http://127.0.0.1:${port}`)
  console.log(`允许的页面来源：${allowedOrigins.join('、')}`)
  console.log(
    `数据源：${adapters.map((adapter) => textOf(adapter.info().name)).join('、')}${fakeUrls ? '（OKX 是本地假服务）' : ''}`,
  )
  if (lanes) console.log('测试车道的控制接口已开（/__test/，要管理 token）')
  if (dataDir) console.log(`交易模块的库：${join(dataDir, 'trading.sqlite')}`)
  console.log(`地址与 token 写在 ${path}（只有当前用户读得了，这里不打印 token）`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})

/** 引擎的下单意图只进主范围的网关（#1490）：测试车道共用同一个引擎桥，但不接单。 */
function mainScopeWithOrders(
  scope: SourceScope,
  engine: (EngineHost & { attachLedger?(target: NonNullable<SourceScope['trading']>): void }) | undefined,
): SourceScope {
  if (scope.trading) {
    engine?.attachOrders?.(scope.trading.engineOrders)
    engine?.attachLedger?.(scope.trading)
  }
  return scope
}
