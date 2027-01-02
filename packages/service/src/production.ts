// SPDX-License-Identifier: AGPL-3.0-only
// 正式运行的数据源装配，桌面外壳的服务进程（child.ts）与网页版入口（web.ts）共用：
// OKX 公开行情（#404）和账户（只读，#405），加内置的免 Key 币安公开行情（#325，连接用到才建，没人订阅就不连）
// 和 A 股公开数据（#462，盘后包与每日存档存在数据目录下），再加只提供表格的 Nasdaq 经济日历（#634，免 Key）。没有模拟市场。
// 交易模块：给了数据目录才启用（库文件 trading.sqlite）。回放交易用币安、OKX 回放到的真实逐笔撮合（#394）。
// 历史行情的块缓存（#394 PR 5）：数据目录下的 history/，没有数据目录就只用内存；币安与 OKX 回放共用。

import { join } from 'node:path'
import type { HistoryCacheControl } from '@katanaview/market/wire/serve'
import { channelOf, composeChannels, createConnectionList, type ConnectionListAdmin } from './connection-list.ts'
import { firstAdmin, type ConnectionAdmin, type CredentialAdmin } from './credential-admin.ts'
import { createSeriesStore, withDaySeries } from './exchanges/ashare/day-series.ts'
import { createIntradayStore, withIntradaySeries } from './exchanges/ashare/intraday-series.ts'
import { createBoardIntradayStore, withBoardIntraday } from './exchanges/ashare/board-intraday.ts'
import { withSealBook } from './exchanges/ashare/seal-book.ts'
import { ASHARE_SOURCE_ID, ashareAdapter } from './exchanges/ashare/index.ts'
import { createAshareProbeAdmin } from './exchanges/ashare/probe-admin.ts'
import { customFinancialProviders } from './exchanges/custom/ashare-financials.ts'
import { createAshareHistoryAdmin } from './exchanges/ashare/history-admin.ts'
import { katanaQmtProviders } from './exchanges/ashare/katana-qmt.ts'
import { createAshareRoutingAdmin, type AshareRoutingAdmin } from './exchanges/ashare/routing-admin.ts'
import { ashareProviderSet } from './exchanges/ashare/routing.ts'
import { createTdxLocalAdmin } from './exchanges/tdx-local/admin.ts'
import { createDetector } from './exchanges/tdx-local/detect.ts'
import { createTdxLocal } from './exchanges/tdx-local/index.ts'
import { createSettings as createTdxSettings } from './exchanges/tdx-local/settings.ts'
import { BINANCE_SOURCE_ID, binanceAdapter } from './exchanges/binance/index.ts'
import { createBinanceAccounts } from './exchanges/binance/account/index.ts'
import { createEngineConnections } from './engines/engine-process.ts'
import { okxSecretsFrom } from './engines/engine-creds.ts'
import { createConnectionStore } from './exchanges/okx/account/credentials.ts'
import { createDefaultDetection } from './detectors.ts'
import { engineFromEnv } from './engines/nautilus-bridge.ts'
import { NASDAQ_SOURCE_ID, nasdaqAdapter } from './exchanges/nasdaq/index.ts'
import { createSourceTokens, type DataSourceAdmin } from './exchanges/custom/admin.ts'
import { createSourceManagement } from './exchanges/custom/management.ts'
import { createCustomSources } from './exchanges/custom/sources.ts'
import { createVenueRegistry } from './exchanges/custom/venues.ts'
import { createLiveSources, type LiveSources } from './exchanges/okx/live.ts'
import { createAlpacaConnectionAdmin } from './exchanges/alpaca/admin.ts'
import { ALPACA_SOURCE_ID, alpacaAdapter } from './exchanges/alpaca/index.ts'
import { createBitManager } from './exchanges/bit/manager.ts'
import { referenceAdapters } from './exchanges/reference/index.ts'
import { bitAdapter } from './exchanges/bit/market.ts'
import { createAlpacaManager } from './exchanges/alpaca/manager.ts'
import { createQmtConnectionAdmin } from './exchanges/qmt/admin.ts'
import { createQmtManager } from './exchanges/qmt/manager.ts'
import { createPublicQuotes, type PublicQuotes } from './exchanges/qmt/public-quotes.ts'
import { qmtVenueFactories } from './exchanges/qmt/venue.ts'
import { composeConnectionAdmin } from './connections-compose.ts'
import { OKX_SOURCE_ID } from './exchanges/okx/mapping.ts'
import { createDerivativesStore, type DerivativesStore } from './exchanges/derivatives-store.ts'
import { createServiceHistoryCache } from './warehouse/service-cache.ts'
import { createClosePipelineService, type ClosePipelineService } from './close-pipeline/service.ts'
import { chatModelFromEnv } from './chat/config.ts'
import { createCredentialStore } from './chat/credentials.ts'
import { createFileChatStore } from './chat/session-store.ts'
import { createChatService, type ChatService } from './chat/route.ts'
import { backfillInbox } from './inbox/backfill.ts'
import { createMainDataStatus, type DataStatusService } from './data-status/route.ts'
import { withHealthSources } from './data-status/health-coverage.ts'
import { createInboxService, type InboxService } from './inbox/route.ts'
import { createTasksService, type TasksService } from './tasks/route.ts'
import { createMcpService, type McpService } from './mcp/service.ts'
import { createPageCallsService, type PageCallsService } from './page-calls/queue.ts'
import { MAIN_PRINCIPAL } from './access.ts'
import { createNetwork, type Network } from './network/network.ts'
import { createRefreshStore, pollingOf, type RefreshStore } from './refresh/settings.ts'
import { createWidgetsService, type WidgetsService } from './widgets/route.ts'
import type { SecretVault } from './secrets/vault.ts'
import { createRunnerHost, type RunnerHost } from './runners/host.ts'
import { mergeAdapterSets, systemClock } from './sources.ts'
import { createTrading } from './trading/ops.ts'
import { accountsOf } from './monitor/accounts.ts'
import { mainOnly, type MonitorAdmin } from './monitor/route.ts'
import { createMonitorService, type MonitorService } from './monitor/service.ts'
import { createCnWatchService, type CnWatchService } from './watch/cn-watch.ts'
import { createCnWatchHub, type CnWatchHub } from './watch/cn-watch-route.ts'
import { createCnWatchStore } from './watch/cn-watch-store.ts'
import { createPackAdmin } from './packs/admin.ts'
import { builtinPacksDir } from './packs/builtin-dir.ts'
import { mainOnlyPacks, type PacksAdmin } from './packs/route.ts'
import { mainOnlyBackup, type BackupAdmin } from './backup/route.ts'
import { createSecretsBackup } from './backup/service.ts'

export type ProductionOptions = {
  vault: SecretVault
  dataDir: string | undefined
  log: (text: string, error?: unknown) => void
  /** 桌面外壳起服务时就读到的系统代理（#1609）；没有外壳是 undefined。 */
  systemProxy?: string | null
  /**
   * A 股异动事件源（#2236）。默认开、用真时钟；false 不装配；{ now } 把它判时段用的钟点固定住。
   * 用途：服务进程入口的单测（child.test.ts）要结果跟钟点与网络无关：盘中异动源会把 A 股数据源建起来并向外取数，
   * 日序列存档的补报还会混进错误报告；测试用 false 关掉它，用 { now } 钉在盘中验证关掉确实管用。
   */
  cnWatch?: false | { now?: () => number }
  /**
   * 盘后管道（#2998）开机就起主范围的调度：补跑时同样会把 A 股数据源建起来、向外取数。默认开；false 只在页面第一次读它时才起
   * （同 cnWatch：给 child.test.ts 一个跟钟点与网络无关的结果）。
   */
  closePipelineAtStart?: false
}

/**
 * 关服务时最多等存档写多久：4 秒。桌面外壳发出 shutdown 5 秒后强杀（packages/desktop 的 KILL_AFTER_MS），给后面几步留 1 秒；
 * 一次存档改名失败最多重试 0.75 秒（replace-file.ts 的 WAITS），正常远用不到。网页版没有外壳强杀，靠它不会一直挂着。
 */
const CLOSE_LIMIT_MS = 4_000

/** 数据源，加上交给 createService 的几个管理口：历史缓存、密钥（交易所的和按配置接的数据源的 token）、按配置接的数据源（#450）。 */
export type ProductionSources = {
  sources: LiveSources
  historyControl: HistoryCacheControl
  /**
   * 把还没落盘的写完、放掉数据目录的写入锁：衍生品存档，再是历史缓存（逐笔、K 线仓库、A 股几份存档在途的写）。关服务时 sources.close
   * 停了数据源之后等它，最近两秒的强平、最近几分钟的逐笔、正在写的那一分钟才不丢。最多等 CLOSE_LIMIT_MS。
   */
  flushDerivatives: () => Promise<void>
  credentials: () => readonly CredentialAdmin[]
  connections: ConnectionAdmin | undefined
  connectionList: ConnectionListAdmin
  dataSources: DataSourceAdmin
  /** 出网代理（#1609）：交易所连接器的出口，也是 /network/proxy 的实现；桌面外壳在系统代理变了时调它的 setSystemProxy。 */
  network: Network
  /** 行情刷新的设置（#2926）：A 股轮询的间隔与开关、面板自动刷新、分时与日 K 的压缩；挂在 /refresh/settings。 */
  refresh: RefreshStore
  /** 自带对话（#1915）：模型只看服务进程的环境变量，没配就报不可用。 */
  chat: ChatService
  /** 收件箱（#1915 第四刀）：存在数据目录的 inbox/ 下（没有数据目录只在内存里）；仓库回补的结果自动进来。 */
  inbox: InboxService
  /** A 股异动规则（#3038）：规则存在数据目录的 cn-watch-rules.json，只有主范围有；挂在 /watch/cn/rules。 */
  cnWatch: CnWatchHub
  /** 数据状态（#2377）：本地仓库的覆盖、缺口、最近取数与「重新取」。 */
  dataStatus: DataStatusService
  /** 无人值守任务（#1915 第五刀）：任务与运行记录存在数据目录的 tasks/ 下；服务关了就不跑。 */
  tasks: TasksService
  /** 页面待执行队列（#451）：任务与 MCP 的工具调用停在这里等页面执行；挂在 /page-calls。 */
  pageCalls: PageCallsService
  /** 本机服务的 MCP（#451，决策记录 0060）：令牌与工具说明存在数据目录的 mcp-tokens.json、mcp-tools.json。 */
  mcp: McpService
  /** 监控与告警（#1991 M1）：存档在数据目录的 alerts.json（没有数据目录只在内存）；渠道地址存保险箱，保险箱用不了就不能存渠道。 */
  monitor: MonitorAdmin
  /** 扩展的进程外运行器（#2059）：它们登记的数据集已经进了 sources；同一个宿主交给扩展包管理（createPackAdmin 的 runners），登记 contributes.runners 类别。关服务时跟着 sources.close 一起关。 */
  runners: RunnerHost
  /** 扩展的代码部件（#2061）：登记表就是扩展包管理的那一个；装不上的包只记日志。 */
  widgets: WidgetsService
  /** 扩展包（#2058）：内置包随应用发，装进来的在数据目录的 packs/ 下；服务起来时装载。 */
  packs: PacksAdmin
  /** 备份里的密钥（#2925）：口令信封导出导入，撤回用的旧值存在保险箱里。 */
  backup: BackupAdmin
  /** 盘后管道（#2998）：记录与增强表存在数据目录的 ashare/close/ 下；主范围开机就起调度（补跑错过的日子）。服务关的时候由 createService 关。 */
  closePipeline: ClosePipelineService
  /** 收尾（关掉判定与定时器）。 */
  closeMonitor(): Promise<void>
  /** 面板起的引擎跑起来、停下时告诉订阅者。 */
  watchEngine(listener: (running: boolean) => void): void
  closePacks(): Promise<void>
  /** A 股数据源的管理接口：能力路由（#1614）与本地通达信的路径（#1616）。 */
  ashareRouting: AshareRoutingAdmin
}

export function createProductionSources({
  vault,
  dataDir,
  log,
  systemProxy,
  cnWatch: cnWatchOption,
  closePipelineAtStart,
}: ProductionOptions): ProductionSources {
  const network = createNetwork({
    ...(dataDir ? { directory: join(dataDir, 'network') } : {}),
    vault,
    hostProxy: systemProxy ?? null,
    log,
  })
  const refresh = createRefreshStore({ ...(dataDir ? { file: join(dataDir, 'refresh-settings.json') } : {}), log })
  const inbox = createInboxService(dataDir ? { dataDir } : {})
  // 回补跑完（下面的回调）要触发事件任务；任务服务要等对话服务造好，所以先占个位。
  let tasks: TasksService | null = null
  // 永续的资金费率、持仓量历史与强平的本机存档（#1995）：<数据目录>/derivatives/，不在仓库里（原因见 derivatives-store.ts）；共用 history.writeLock。
  let derivatives!: DerivativesStore
  const history = createServiceHistoryCache(dataDir, log, {
    // 设置里的「清空本地历史」连衍生品存档一起清（#1995）。
    onClear: () => derivatives.clear(),
    onBackfill: (report) => {
      try {
        inbox.of(MAIN_PRINCIPAL).publish(backfillInbox(report, Date.now()))
        tasks?.emit(MAIN_PRINCIPAL, 'backfillDone')
      } catch (error) {
        log('回补的结果没能放进收件箱', error)
      }
    },
  })
  derivatives = createDerivativesStore(
    dataDir ? join(dataDir, 'derivatives') : undefined,
    log,
    undefined,
    history.writeLock,
  )
  const { cache: historyCache, control: historyControl } = history
  // 按配置接的数据源（#450）：配置在数据目录的 data-sources/ 下，读完再进清单（sources.watch 推一次新的）。
  // token 存在保险箱里（名字 source-<id>）。
  const tokens = createSourceTokens(vault)
  // 用户登记的场所（#2258）先读，配置里的 venue 才认得。
  const venues = createVenueRegistry({ dataDir, usedBy: (code) => custom.usingVenue(code), log })
  const custom = createCustomSources({
    dataDir,
    reserved: [OKX_SOURCE_ID, BINANCE_SOURCE_ID, ASHARE_SOURCE_ID, NASDAQ_SOURCE_ID, ALPACA_SOURCE_ID],
    tokenOf: tokens.tokenOf,
    venues: venues.codes,
    log,
  })
  venues
    .load()
    .then(() => custom.load())
    .catch((error: unknown) => log('data-sources could not be read', error))
  // A 股 QMT 通道（#1697）：连接（桥地址与 token）存保险箱，用户点连接才连；场所给交易模块，回报入台账
  const qmt = createQmtManager({ vault, log: (message) => log(message) })
  const qmtQuotes: PublicQuotes[] = []
  // 美股 Alpaca 行情（#1995）：密钥存保险箱（名字 alpaca-<id>），没配置时数据源显示「未配置」，不出数据
  const bit = createBitManager({ vault })
  const bitMarket = bitAdapter(bit)
  const alpaca = createAlpacaManager({ vault, log: (message) => log(message) })
  const runners = createRunnerHost()
  // A 股：内置的公开数据加能力路由（#1614）；路由存在数据目录的 ashare/routing.json。
  // 本地通达信（#1616）是路由里的一个候选：路径存在数据目录的 tdx-local.json，读完检查一次（路径还在不在、能不能读），再进能力声明。
  const tdxSettings = createTdxSettings({ dataDir, log })
  const tdxLocal = createTdxLocal({ stored: tdxSettings.path, log, detect: createDetector({ log }) })
  tdxSettings
    .load()
    .then(() => tdxLocal.refresh())
    .catch((error: unknown) => log('tdx-local could not be read', error))
  // 日序列存档只开一份：A 股连接器读它（情绪走势里的涨跌分布），外面的 withDaySeries 写它。
  const daySeries = createSeriesStore({ dataDir, writer: history.writeLock, log })
  // 板块盘中快照也只开一份：外面的 withBoardIntraday 每分钟写，A 股连接器的板块异动读它排每分钟的涨跌榜（board-ranks.ts）。
  const boardIntraday = createBoardIntradayStore({ dataDir, writer: history.writeLock, log })
  const ashare = ashareAdapter({
    dataDir,
    writer: history.writeLock,
    daySeries,
    boardIntraday,
    historyCache,
    log,
    schedule: dataDir ? systemClock : undefined,
    // 按配置接的数据源里接了 cn.financials 的，进「财务报表」的候选（#3021）。
    providers: ashareProviderSet(
      [tdxLocal.provider, ...katanaQmtProviders(process.env.KATANA_PEER_ROOT, pollingOf(refresh))],
      customFinancialProviders(custom),
    ),
    tdxcliUrl: process.env.KATANA_TDXCLI_URL,
    polling: pollingOf(refresh),
  })
  // 币安账户（#3579）：密钥存保险箱（名字 binance-<id>），场所交给网关；价格用公开行情那边的
  const binanceAccounts = createBinanceAccounts({
    vault,
    network,
    quotes: (...input) => binance.open(systemClock).subscribeQuotes!(...input),
    log,
  })
  const binance = binanceAdapter({
    historyCache,
    network,
    derivatives,
    account: binanceAccounts.manager,
    onReconnect: () => history.reconnected(BINANCE_SOURCE_ID),
  })
  const external = engineFromEnv(process.env, log, dataDir)
  const sources = createLiveSources({
    custom: mergeAdapterSets(custom, runners.adapters),
    derivatives,
    vault,
    network,
    historyCache,
    trades: history.trades,
    onReconnect: () => history.reconnected(OKX_SOURCE_ID),
    // A 股按交易日取的数据集每天存档（#447）：有数据目录才定时存，没有就只在内存里。
    adapters: [
      binance,
      // 盘中分钟序列（#2367）包在日序列存档外面：交易时段每分钟存一行，cn.intradaySeries 从它读。
      // 板块盘中轮动的分钟快照（board-intraday.ts）包在外面：它只读 cn.fundFlow，不碰日序列存档。
      // 封板盘口（seal-book.ts）在最外面：只读涨跌停池与目录，五档跟着 ashare 的 depth5 路由。
      withSealBook(
        withBoardIntraday(
          withIntradaySeries(withDaySeries(ashare, { store: daySeries, log }), {
            store: createIntradayStore({ dataDir, writer: history.writeLock }),
            live: systemClock,
            log,
          }),
          {
            store: boardIntraday,
            log,
          },
        ),
        { depth: ashare.sealDepth, log },
      ),
      nasdaqAdapter(),
      bitMarket,
      ...referenceAdapters(),
      alpacaAdapter({
        credentials: alpaca.credentials,
        manager: alpaca,
        network,
        log,
        onReconnect: () => history.reconnected(ALPACA_SOURCE_ID),
      }),
    ],
    // 外部引擎（#409）：连本机的引擎桥（KATANA_ENGINE_URL 改地址，off 不连）；引擎没跑就一直按退避重连，不报错。
    ...external,
    trading: dataDir
      ? (scope, venues) => {
          const quotes = createPublicQuotes(() => scope.resolve(ASHARE_SOURCE_ID, scope.clock), undefined, log)
          qmtQuotes.push(quotes)
          const made = createTrading({
            scope,
            venues: [...venues, binanceAccounts.venue, ...qmtVenueFactories(qmt, { quotes })],
            path: join(dataDir, 'trading.sqlite'),
            replayVenues: [BINANCE_SOURCE_ID, OKX_SOURCE_ID],
            // 模拟盘（#1108）：币安、OKX 的逐笔与 A 股腾讯行情
            paperVenues: [BINANCE_SOURCE_ID, OKX_SOURCE_ID, ASHARE_SOURCE_ID],
            log,
          })
          binanceAccounts.attachLedger(made.reports)
          qmt.attachLedger(made.reports)
          bit.attachLedger(made.reports)
          return made
        }
      : undefined,
  })
  // 「策略引擎」连接（docs/user/engine.md）：服务替人起 k-atana 的引擎进程并看着，桥照旧由上面的 engineFromEnv 去连。
  // 起进程前把连接里存的 OKX 密钥写进 k-atana 的约定文件（#3198 判据 2，engine-creds.ts），引擎不用环境变量。
  const okxConnections = createConnectionStore(vault)
  const engineProcess = createEngineConnections({
    dataDir,
    bridge: external.engine,
    log,
    okxSecrets: okxSecretsFrom(okxConnections),
  })
  if (external.engine) {
    external.engine.backtest = engineProcess.backtest
    external.engine.backtestRead = engineProcess.backtestRead
  }
  const closeSources = sources.close
  let farewell: Promise<void> | undefined
  sources.close = () => {
    const notify = engineProcess.running()
    bitMarket.dispose()
    bit.close()
    binanceAccounts.close()
    for (const quotes of qmtQuotes) quotes.close()
    qmt.close()
    const closing = engineProcess.close().catch((error: unknown) => {
      log('engine process could not be stopped', error)
      return 'unknown' as const
    })
    if (notify) farewell = monitor?.engineClosing(closing)
    runners.close().catch((error: unknown) => log('runners could not be closed', error))
    closeSources()
  }
  const account = sources.account
  // 会话历史落盘（#3022）：给了数据目录就存在 <数据目录>/chat/sessions/，服务重启后照样列出、接着聊。
  const chat = createChatService(chatModelFromEnv(process.env), {
    credentials: createCredentialStore(vault),
    ...(dataDir ? { store: createFileChatStore(join(dataDir, 'chat', 'sessions')) } : {}),
  })
  const pageCalls = createPageCallsService()
  tasks = createTasksService({
    ...(dataDir ? { dataDir } : {}),
    chat,
    inbox,
    calls: pageCalls,
    // 报告推送走监控的通知渠道（#2774）：监控服务在下面才造，用到时才取；只有主范围有。
    channels: (principal) => (principal === MAIN_PRINCIPAL ? (monitor?.reports ?? null) : null),
    // 四个只读数据集工具由服务直接执行（决策记录 0064）：取数用这个范围的数据源。
    sources: (principal) => sources.hub.scope(principal),
  })
  const mcp = createMcpService({ ...(dataDir ? { dataDir } : {}), pageCalls })
  const closePipeline = createClosePipelineService({ hub: sources.hub, ...(dataDir ? { dataDir } : {}), log })
  // 主范围开机就起调度：页面没开也按时跑、补跑错过的日子（别的范围第一次有人看时才起）。
  if (closePipelineAtStart !== false) closePipeline.of(MAIN_PRINCIPAL)
  const mainScope = sources.hub.scope(MAIN_PRINCIPAL)
  const monitor: MonitorService | null = mainScope
    ? createMonitorService({
        scope: mainScope,
        inbox: inbox.of(MAIN_PRINCIPAL),
        vault,
        ...(dataDir ? { dataDir } : {}),
        accounts: accountsOf(account, binanceAccounts.manager, qmt),
        managedEngine: engineProcess,
        log,
      })
    : null
  // A 股异动事件源（#2236）与规则（#3038）：只有主范围有（车道在 dev/lanes.ts 里各自起一份）；没连 A 股数据源就一直空转。
  // 需要处理的规则推到监控的通知渠道（同任务报告推送，#2774）。
  const cnWatchHub = createCnWatchHub()
  const cnWatch: CnWatchService | null =
    mainScope && cnWatchOption !== false
      ? createCnWatchService({
          scope: mainScope,
          inbox: inbox.of(MAIN_PRINCIPAL),
          store: createCnWatchStore({
            ...(dataDir ? { file: join(dataDir, 'cn-watch-rules.json') } : {}),
            now: Date.now,
            log,
          }),
          channels: () => monitor?.reports ?? null,
          log,
          ...(cnWatchOption?.now ? { now: cnWatchOption.now } : {}),
        })
      : null
  if (cnWatch) cnWatchHub.set(MAIN_PRINCIPAL, cnWatch)
  const packAdmin = createPackAdmin({
    ...(dataDir ? { root: join(dataDir, 'packs') } : {}),
    builtinDir: builtinPacksDir(),
    runners,
    // 扩展作者开发时开：KATANA_PACKS_WATCH=1，装着的包存盘就重载（katana-pack dev，docs/contributing/packs.md）。
    watch: process.env.KATANA_PACKS_WATCH === '1',
    log,
  })
  packAdmin.start().catch((error: unknown) => log('扩展包没能装载', error))
  return {
    sources,
    historyControl,
    flushDerivatives: async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          log(`关服务时存档 ${CLOSE_LIMIT_MS / 1000} 秒还没写完，不再等`)
          resolve()
        }, CLOSE_LIMIT_MS)
      })
      // 两边各收各的：一边关不下来，不耽误另一边落盘。
      const closed = Promise.allSettled([derivatives.close(), history.close()]).then((results) => {
        for (const result of results) if (result.status === 'rejected') log('关服务时有存档没收好', result.reason)
      })
      await Promise.race([closed, late]).finally(() => clearTimeout(timer))
    },
    ...createSourceManagement(custom, tokens, venues, systemClock, dataDir),
    connections: composeConnectionAdmin({
      okx: sources.connections,
      binance: binanceAccounts.admin,
      qmt: createQmtConnectionAdmin(qmt, () => vault.status()),
      bit: bit.admin,
      alpaca: createAlpacaConnectionAdmin(alpaca, () => vault.status()),
      engine: engineProcess.admin,
    }),
    connectionList: createConnectionList({
      dataDir,
      channel: composeChannels(
        {
          connections: () => [
            ...(account?.connections() ?? []),
            ...qmt.connections(),
            ...alpaca.connections(),
            ...bit.connections(),
          ],
          connect: (id) => qmt.connect(id) ?? alpaca.connect(id) ?? bit.connect(id) ?? account?.connect(id) ?? null,
          disconnect: (id) =>
            qmt.disconnect(id) ?? alpaca.disconnect(id) ?? bit.disconnect(id) ?? account?.disconnect(id) ?? null,
        },
        channelOf(binanceAccounts),
        engineProcess.channel,
      ),
      detect: createDefaultDetection(log, ['qmt', 'engine', 'tdx-local']).list,
      log,
    }),
    network,
    refresh,
    chat,
    inbox,
    cnWatch: cnWatchHub,
    // 体检（#2859）问来源用主范围里已有的数据源（目录、cn.financials），每日存档读 ashare/archive（exchanges/ashare/archive.ts）
    dataStatus: withHealthSources(
      createMainDataStatus({
        warehouse: history.warehouse,
        sourceOf: history.sourceOf,
        ...(history.trades ? { trades: history.trades } : {}),
        // 「限速排队」（#3002）：A 股公开数据各上游的请求口、按配置接的源各数据集的请求口
        rate: () => [...ashare.rate(), ...custom.rate()],
      }),
      {
        served: (id) => mainScope?.resolve(id, mainScope.clock),
        ...(dataDir ? { archiveDir: join(dataDir, 'ashare', 'archive') } : {}),
      },
    ),
    tasks,
    pageCalls,
    mcp,
    closePipeline,
    monitor: { of: (principal) => (monitor ? mainOnly(monitor).of(principal) : null) },
    runners,
    widgets: createWidgetsService(packAdmin.registry),
    watchEngine: (listener) => {
      engineProcess.watch(() => listener(engineProcess.live()))
    },
    closeMonitor: async () => {
      await farewell
      cnWatch?.close()
      monitor?.close()
    },
    packs: mainOnlyPacks(packAdmin),
    backup: mainOnlyBackup(createSecretsBackup({ vault })),
    closePacks: () => packAdmin.close(),
    ashareRouting: firstAdmin(
      createAshareRoutingAdmin(ashare.routing),
      createAshareHistoryAdmin(ashare.history),
      createTdxLocalAdmin(tdxLocal, tdxSettings),
      createAshareProbeAdmin(ashare.probe),
    ),
  }
}
