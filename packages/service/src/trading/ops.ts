// SPDX-License-Identifier: AGPL-3.0-only
// 本机服务里的交易模块（决策记录 0029 第 2、3、7 节）：把存储（store.ts）、台账、网关（@katanaview/execution）装起来，
// 并实现线路协议里交易这一族 op 的处理（TradingHost，op 表在 @katanaview/market/wire 的 trading.ts）。
// 这是服务里唯一引入网关的文件（依赖规则 service-trading-only-via-ops）：别处最多拿网关的类型。线上没有任何可调用的场所对象，
// 命令都走网关的公开方法，下单、改单、撤单只有这一条路；agent 角色的 op 只有 order.check 和 pending.submit，由 op 表定、serve.ts 先查，这里再查一遍。
//
// 一个写命令的过程（订单先落盘，再发出）：
//   事务 1：cid 去重表登记「开始」、台账里的委托、在途记录、风控状态……网关在发给场所之前调 inflight.before，这里提交事务；
//   发给场所；
//   事务 2：场所的回话写进台账、清掉在途记录、cid 登记「完成」并存下结果。
// 事务 1 之后崩溃：重启时在途记录标「待核实」，cid 记录还是「开始」；都不自动重发，重试同一个 cid 得到「结果未知」。
// 没有发往场所的命令（拒绝、撤单、改锁……）从头到尾在一个事务里，要么全有要么全无。
//
// 读不出来的处理（第 7 节）：整个库读不出来、被别的进程占着、台账格式对不上——写命令一律回 ledger 拒绝（没有台账就没法判断仓位，减仓也不放行）；
// 锁或风控的内容读不出来——库还在，网关按「锁着」处理：减仓放行、增加敞口的拒。两种情况 trading.watch 的 storage 都写明原因。

import {
  createEngineFeed,
  createGateway,
  type ExchangeIdentity,
  clientOrderIdOf,
  isUnread,
  pendingReplacementOrderIds,
  type ExecutionGateway,
  type MarginChange,
  type PendingExecution,
  type RiskAction,
  type MatchingBatch,
  type SeenPosition,
  closedEach,
  flattened,
  type VenueIncrement,
} from '@katanaview/execution'
import type { Venue, VenueFactory } from '@katanaview/execution/venues'
import {
  ENGINE_ORDER_CHECKS,
  type EngineOrderCheck,
  type EngineOrderGateway,
  type EngineOrderIntent,
  type EngineOrderReply,
} from '@katanaview/market/wire/engine-orders'
import {
  roleAllows,
  type LedgerWatchItem,
  type MarginEstimateResult,
  type MarginSettingResult,
  type RiskProbeResult,
  type RiskResult,
  type RiskView,
  type MarginWatchItem,
  type RiskWatchItem,
  type CloseBook,
  type EstopOrder,
  type EstopPosition,
  type CloseAsk,
  type CloseOrder,
  type ClosePreview,
  type HeldBook,
  type SpotSale,
  type ExchangeUnreadPart,
  type EstopResult,
  type TradingCall,
  type TradingEventName,
  type TradingHost,
  type TradingOpParams,
  type TradingRequestOp,
  type TradingStreamCall,
  type TradingResult,
  type TradingState,
  type TradingWatchItem,
} from '@katanaview/market/wire/trading'
import { textOf, type Message, type Text } from '@katanaview/market/wire/message'
import { WireError } from '@katanaview/market/wire/protocol'
import {
  bracketEntryOf,
  canon,
  sellReservation,
  createLedger,
  dec,
  messageText,
  reverseQty,
  type Account,
  type InstrumentInput,
  type Ledger,
  type Order,
  type ReconcileRun,
  isDirectExchange,
  type DirectExchange,
} from '@katanaview/ledger'
import type { ExchangeLedgerSink, ReportSource } from '../exchanges/account-sink.ts'
import type {
  DirectClear,
  DirectLook,
  DirectOrder,
  DirectPending,
  DirectPosition,
  ExchangeDirect,
  TradeOutcome,
} from '../exchanges/direct.ts'
import { INTENT_TTL_MS, openTradingStore, type StoreStatus, type TradingStore } from './store.ts'
import { ashareSpecFor } from '../exchanges/qmt/spec.ts'
import { createLimitUp, type LimitUp, type LimitUpFresh } from './limit-up.ts'
import { createPaperStrategies, preparePine, type PaperStrategies } from './paper-strategies.ts'
import { createPaper } from './paper.ts'
import { createReplayPort, loadSpecs, watchPrices, type ReplayScope } from './venues.ts'
import { parseJsonUnknown } from '../safe-json.ts'

export type TradingOptions = {
  scope: ReplayScope
  /** SQLite 文件的路径；':memory:' 是内存库（测试车道、一个范围一个实例）。 */
  path: string
  /** 允许做回放交易的数据源号（开发入口是 sim，正式入口现在是空）。 */
  replayVenues: readonly string[]
  /** 模拟盘取实时行情的数据源（#1108），顺序有用：同一个交易所代码先找到谁用谁（开发入口模拟行情在前）；不给用 replayVenues。 */
  paperVenues?: readonly string[]
  /** 包一层场所（测试里换成间谍）；产品入口不传。 */
  decorateVenue?: (venue: Venue) => Venue
  /** 交易所场所的装配口（OKX，#407）：交给网关，由网关造、只有网关调。 */
  venues?: readonly VenueFactory[]
  /** 只给测试车道：开一个把库里某个键直接写坏的口子（Trading.corruptKey），模拟「库里的内容坏了」；产品入口不传。 */
  testing?: boolean
  log?: (message: string, error?: unknown) => void
}

export type Trading = {
  host: TradingHost
  /** 引擎的下单意图经这里进网关（#1490）：桥收到 order.submit / amend / cancel 帧时调它。 */
  engineOrders: EngineOrderGateway
  /** 交易所账户的回报入口（#1459）：账户管理器把账户、委托、成交、持仓对齐交到这里，由网关写台账；启动完成前的回报排队，按到达次序写。 */
  reports: ExchangeLedgerSink
  /** 外部引擎的品种规格（engines/engine-ledger.ts）：品种目录里没有的，引擎的回报靠它认品种。 */
  addSpecs(specs: readonly InstrumentInput[]): void
  /** 急停执行了（#1991 M1）：监控订它，往事件流记一条。返回取消订阅。 */
  onEstop(listener: (result: Extract<EstopResult, { ok: true }>) => void): () => void
  /** 启动完成（品种目录读进来、台账加载好、崩溃恢复做完）。 */
  ready: Promise<void>
  status(): StoreStatus
  close(): void
  /** 测试车道才有（TradingOptions.testing）：把库里的一个键直接改成这段文本，下一次读到的就是它。 */
  corruptKey?(key: string, text: string): void
}

/** 交易锁是谁在什么时候设的：网关的锁只存开关，这两样存在旁边的键里（trading.watch 推给界面）。 */
export const LOCK_META_KEY = 'katana.console.trade-lock.meta'
/** 台账分块推的大小。 */
const LEDGER_CHUNK = 500
/** 交易所回报连着写台账，一次最多占主线程多久；到点让出一轮，别的请求（下单、心跳）先走。 */
const REPORT_SLICE_MS = 30
/** 挨着的增量回报最多几条并进一个事务：每条都落盘一次的话，光等硬盘就要好几秒。 */
const REPORT_BATCH = 50
/** 交易所回报写进台账以后通知一次要重算风控、重推状态：做一次花了多久，就至少歇它的几倍再做下一次，中间的变化合成一次。 */
const REPORT_NOTIFY_REST = 4
/** 清队时通知界面又引来新回报，最多接着写几轮：再多就是停不下来了。 */
const FLUSH_ROUNDS = 50
/** 急停等还在路上的下单有结果，最多等多久：它们落到交易所的时候可能已经读过挂单了。 */
const IN_FLIGHT_MS = 2_000
/** 一次平仓、反手最多占着那个品种这么久等结果：比反手两步自己的等待（各 10 秒）略长。 */
const WORK_MS = 25_000
const WORK_POLL_MS = 20
/** 平仓单发出去以后，等交易所说这一份没了再撤它的止盈止损：最多等这么久，隔一下问一次（读仓位 2 秒 10 次）。 */
const TIDY_MS = 3_000
const TIDY_POLL_MS = 200

const reject = (code: Extract<TradingResult, { ok: false }>['code'], message: Message): TradingResult => ({
  ok: false,
  code,
  message,
})

/** 键排序的 JSON：同样的参数得到同样的字符串（cid 去重按它比，对象的键序不同不算不同）。 */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (typeof value === 'object' && value !== null)
    return `{${Object.keys(value)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`)
      .join(',')}}`
  return JSON.stringify(value) ?? 'null'
}

type Params = Record<string, unknown>

export function createTrading(options: TradingOptions): Trading {
  const { scope } = options
  const clock = scope.clock
  const now = () => clock.now()
  const log = options.log ?? (() => {})
  const store: TradingStore = openTradingStore({ path: options.path })
  const epoch = crypto.randomUUID()
  const listeners = new Set<() => void>()
  const eventListeners = new Set<(event: Extract<TradingWatchItem, { kind: 'event' }>) => void>()
  let seq = 0
  let closed = false
  let specs = new Map<string, InstrumentInput>()
  const engineSpecs = new Map<string, InstrumentInput>()
  const unverifiedIds = new Set<string>()
  let unverified: { orderId: string; accountId: string; venue: string; since: number }[] = []

  const notify = () => {
    for (const listener of listeners) listener()
    scanFeed()
  }

  // 交易所回报写台账时，每写一条记录都通知一遍的话，风控、状态、引擎订单每次都要整个重算：500 笔成交就是上千次，
  // 台账越长每次越慢。所以写的时候只记「有变化」，写完（事务已提交）再通知一次；一阵回报连着来时按 REPORT_NOTIFY_REST 歇着合并。
  const ledgerWatchers = new Set<() => void>()
  let reporting = false
  let reportsUnseen = false
  let reportTimer: ReturnType<typeof setTimeout> | undefined
  let reportNotifyFrom = 0
  const publish = () => {
    clearTimeout(reportTimer)
    reportTimer = undefined
    reportsUnseen = false
    settleEnded()
    for (const watcher of ledgerWatchers) watcher()
    notify()
  }
  const publishReports = () => {
    if (closed || flushing || !reportsUnseen) return
    const from = performance.now()
    const next = reportNotifyFrom
    if (from < next) {
      reportTimer ??= setTimeout(() => {
        reportTimer = undefined
        publishReports()
      }, next - from)
      return
    }
    try {
      publish()
    } catch (error) {
      log('交易所回报写完后通知界面出错', error)
    }
    const done = performance.now()
    reportNotifyFrom = done + (done - from) * REPORT_NOTIFY_REST
  }
  // 撮合会逐张入账。只在整批提交后公布一次台账变化和这批成交，回滚时两者都不发。
  type Notifications = { changed: boolean; fills: Record<string, unknown>[]; scope: MatchingBatch }
  let batch: Notifications | null = null
  // runWrite 的事务还要保存命令回执。嵌套在里面的本地撮合等真正提交后再通知。
  type PendingBatch = { publish: () => void; rollback: MatchingBatch['rollback'] }
  let writing: PendingBatch[] | undefined
  const changed = () => {
    if (batch) batch.changed = true
    else if (reporting) reportsUnseen = true
    else publish()
  }
  const paper = createPaper(
    scope,
    options.paperVenues ?? options.replayVenues,
    (instrument) => specs.has(instrument),
    notify,
    undefined,
    (instrument, price) => strategies?.print(instrument, String(price)),
  )
  // 引擎下的单有变化就推给引擎（#1493）：网关准备好之前、库不可用时不读台账
  const feed = createEngineFeed({ book: () => (gateway ? gateway.engineBook() : []), now })
  function scanFeed() {
    if (gateway === null || closed || store.status().state !== 'ok') return
    try {
      feed.scan()
    } catch (error) {
      log('给引擎推订单更新出错', error)
    }
  }
  const emit = (event: TradingEventName, data: Record<string, unknown>) => {
    seq += 1
    const item = { kind: 'event' as const, seq, at: now(), event, data }
    for (const listener of eventListeners) listener(item)
  }

  const ledger: Ledger = createLedger({
    now,
    // 服务里的台账只有网关的账户，剧本在前端：成交备注上的剧本 id 当不透明字段存
    externalPlaybooks: true,
    open: async () => {
      if (store.status().state !== 'ok') throw new Error('交易库不可用')
      try {
        await store.ledgerPort.load()
      } catch (error) {
        store.fault(
          /*i18n*/ {
            id: 'service.trading.ledgerUnreadable',
            message: '台账读不出来：{detail}',
            values: { detail: String(error) },
          },
        )
        throw error
      }
      return store.ledgerPort
    },
    log: {
      info: (area, message) => log(`${area}：${message}`),
      warn: (area, message) => log(`${area}：${message}`),
      error: (area, message) => log(`${area}：${message}`),
    },
  })

  const ledgerSubscription = ledger.store.subscribe(changed)

  // 场所的成交也推给界面当事件（提示音、气泡）：网关把包出来的场所收为唯一入口，这里在 onUpdate 外面再包一层
  const decorate = (venue: Venue): Venue => {
    const inner = options.decorateVenue ? options.decorateVenue(venue) : venue
    return {
      ...inner,
      onUpdate: (listener) =>
        inner.onUpdate((update) => {
          listener(update)
          for (const fill of update.fills) {
            const data = {
              account: fill.accountId,
              order: fill.orderId,
              instrument: fill.instrument,
              side: fill.side,
              price: fill.price,
              qty: fill.qty,
              time: fill.time,
            }
            if (batch) batch.fills.push(data)
            else emit('fill', data)
          }
        }),
    }
  }

  let gateway: ExecutionGateway | null = null
  let limitUp: LimitUp | null = null
  let strategies: PaperStrategies | undefined
  let stopTick: (() => void) | null = null
  let stopGateway: (() => void) | null = null

  const ready = (async () => {
    specs = await loadSpecs(scope, options.replayVenues, (source, error) =>
      log(`${source} 的品种目录读不出来，它的品种暂时开不了回放账户`, error),
    )
    await ledger.ready
    if (closed) return
    // 崩溃恢复（第 7 节）：上次发出去还没回话的订单标「待核实」，不自动重发
    let initialPending: PendingExecution[] = []
    if (store.status().state === 'ok') {
      try {
        // 已经确认受理的算法单和换止损途中的新旧保护单都要重新查，断电期间可能已经结束或被手动撤掉。
        const pendingReplace = new Set(pendingReplacementOrderIds(store.kv))
        for (const account of ledger.queryAll({ kind: 'accounts' }) as Account[]) {
          const provider = account.external?.provider
          if (!provider) continue
          const verify = (ledger.queryAll({ kind: 'orders', account: account.id }) as Order[]).filter(
            (o) =>
              ((provider === 'okx' && o.slice) || pendingReplace.has(o.id)) &&
              (o.state === 'working' || o.state === 'partial'),
          )
          if (verify.length)
            store.inflight.begin(
              verify.map((o) => ({ orderId: o.id, accountId: account.id, venue: provider })),
              now(),
            )
        }
        for (const row of store.inflight.markUnverified()) unverifiedIds.add(row.orderId)
        initialPending = store.pending.load() as PendingExecution[]
      } catch (error) {
        store.fault(
          /*i18n*/ {
            id: 'service.trading.recoveryUnreadable',
            message: '崩溃恢复读不出来：{detail}',
            values: { detail: String(error) },
          },
        )
      }
    }
    const built = createGateway({
      ledger,
      storage: store.kv,
      replay: createReplayPort(scope, options.replayVenues, (instrument) => specs.get(instrument) ?? null),
      paper,
      // A 股（QMT 账户）的品种不在回放的品种目录里：按代码段认股票与 ETF（#1697）
      specFor: (instrument) => specs.get(instrument) ?? engineSpecs.get(instrument) ?? ashareSpecFor(instrument),
      wallNow: now,
      riskPollMs: 0,
      decorateVenue: decorate,
      onMatchingError: (reason, error) => {
        if (gateway?.venues().some((venue) => venue.source === 'paper' && venue.state === 'stopped'))
          strategies?.matchingStopped()
        // 命令事务还没有回滚，不能让停机通知提前发布未提交的台账。
        if (writing) throw error
        log(reason.message, error)
      },
      ...(options.venues ? { venues: options.venues } : {}),
      transaction: <T>(run: () => T, scope?: MatchingBatch) => {
        if (!scope || batch) return store.transaction(run)
        const current: Notifications = { changed: false, fills: [], scope }
        batch = current
        let result: T
        try {
          result = store.transaction(run)
        } finally {
          batch = null
        }
        const publish = () => {
          try {
            if (current.changed) changed()
            for (const data of current.fills) emit('fill', data)
          } catch (error) {
            log('撮合已提交，通知界面出错', error)
          }
        }
        if (writing) writing.push({ publish, rollback: scope.rollback })
        else publish()
        return result
      },
      inflight: {
        before: (orders) => {
          store.inflight.begin(
            orders.map((order) => ({ orderId: order.id, accountId: order.accountId, venue: order.venue })),
            now(),
          )
          // 订单先落盘：到这里台账里的委托、在途记录、风控状态已经在库里，再发给场所
          if (!batch?.scope.atomic) {
            store.commitPoint()
            for (const done of writing?.splice(0) ?? []) done.publish()
          }
        },
        after: (ids) => {
          store.inflight.end(ids)
          let changed = false
          for (const id of ids) changed = unverifiedIds.delete(id) || changed
          if (changed) refreshUnverified()
        },
        // 异步场所发出后没回话：标待核实（界面「待核实」），不自动重发
        unverified: (ids) => {
          const accounts = new Map((ledger.queryAll({ kind: 'accounts' }) as Account[]).map((a) => [a.id, a]))
          const missing = ids.flatMap((id) => {
            const order = ledger.orderById(id)
            if (!order) return []
            const venue = order.slice ? 'okx' : accounts.get(order.accountId)?.external?.provider
            return venue ? [{ orderId: id, accountId: order.accountId, venue }] : []
          })
          if (missing.length) store.inflight.begin(missing, now())
          store.inflight.markUnverifiedIds(ids)
          for (const id of ids) unverifiedIds.add(id)
          refreshUnverified()
          notify()
        },
      },
      initialPending,
      isUnverified: (orderId) => unverifiedIds.has(orderId),
      log: {
        info: (area, message) => log(`${area}：${message}`),
        warn: (area, message) => log(`${area}：${message}`),
        error: (area, message) => log(`${area}：${message}`),
      },
    })
    gateway = built
    // 服务（重新）启动时还没有人连上账户通道：上次留下的交易所账户先全部标断开（#1459 决策 9）
    if (store.status().state === 'ok') built.reports.startup()
    refreshUnverified()

    // 待确认队列落盘（同一个事务里，跟触发它的命令一起提交）；事件也从这里出
    let lastPending = built.store.state.pending
    let lastEnded = built.store.state.ended
    let lastLocks = Object.keys(built.risk.data().locks).sort().join(',')
    const subscription = built.store.subscribe(() => {
      const state = built.store.state
      if (state.pending !== lastPending) {
        const known = new Set(lastPending.map((item) => item.id))
        lastPending = state.pending
        if (store.status().state === 'ok') {
          try {
            store.pending.save(state.pending)
          } catch (error) {
            store.fault(
              /*i18n*/ {
                id: 'service.trading.pendingWrite',
                message: '待确认队列写不进去：{detail}',
                values: { detail: String(error) },
              },
            )
          }
        }
        for (const item of state.pending)
          if (!known.has(item.id) && item.state === 'pending')
            emit('pending.added', { id: item.id, agent: item.agent, note: item.note })
      }
      if (state.ended !== lastEnded) {
        lastEnded = state.ended
        if (state.ended) emit('replay.ended', { account: state.ended.accountId, resumable: state.ended.resumable })
      }
      const locks = Object.keys(built.risk.data().locks).sort().join(',')
      if (locks !== lastLocks) {
        const before = new Set(lastLocks.split(',').filter(Boolean))
        lastLocks = locks
        for (const key of locks.split(',').filter(Boolean)) if (!before.has(key)) emit('risk.locked', { key })
      }
      changed()
    })
    stopGateway = () => {
      subscription.unsubscribe()
      built.dispose()
    }

    if (store.status().state === 'ok')
      limitUp = createLimitUp({
        scope,
        venues: options.paperVenues ?? options.replayVenues,
        epoch,
        kv: store.kv,
        transaction: (run) => store.transaction(run),
        account: (id) => (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.id === id),
        orders: (account) => ledger.queryAll({ kind: 'orders', account }) as Order[],
        check: (request) => built.check(request),
        place: (request, approval) => built.placeLimitUp(request, approval),
        cancel: (order) => built.cancel(order, 'ui'),
        unverified: (order) => unverifiedIds.has(order),
        feedDown: paper.feedDown,
        changed: notify,
        log,
      })

    if (store.status().state === 'ok') {
      strategies = createPaperStrategies({
        scope,
        venues: options.paperVenues ?? options.replayVenues,
        store,
        gateway: built,
        account: (id) => ledger.accountById(id),
        spec: (ref) => specs.get(ref) ?? ashareSpecFor(ref),
        write: (cid, run) => runWrite('strategy.paper.order', { cid }, run) as TradingResult,
        changed: notify,
        log,
      })
    }
    const tick = () => {
      if (!gateway || store.status().state !== 'ok') return
      try {
        gateway.tick()
        limitUp?.tick()
        strategies?.tick()
        store.intents.prune(now() - INTENT_TTL_MS)
      } catch (error) {
        store.fault(
          /*i18n*/ {
            id: 'service.trading.tickFailed',
            message: '定时任务出错：{detail}',
            values: { detail: String(error) },
          },
        )
      }
      notify()
    }
    stopTick = clock.every(1000, tick)
    tick()
  })().catch((error: unknown) => {
    store.fault(
      /*i18n*/ {
        id: 'service.trading.startFailed',
        message: '交易模块启动失败：{detail}',
        values: { detail: String(error) },
      },
    )
    log('交易模块启动失败', error)
  })

  type ReportUpdate = { identity: ExchangeIdentity; data: VenueIncrement }
  type ReportJob = { run: () => void } | { update: ReportUpdate }
  const reportQueue: ReportJob[] = []
  let draining = false
  /** 下一批最多并几条：按上一批的快慢调，台账大、写得慢时一批也不超过 REPORT_SLICE_MS 太多。 */
  let batchLimit = 10
  /** 这一轮事件循环里从什么时候开始写回报的；让出过一轮就清掉。 */
  let sliceFrom: number | null = null
  const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve))
  /** 写队头的一件：挨着的、同一个账户的增量并成一批，最多 limit 条。 */
  function writeNext(limit: number) {
    const job = reportQueue.shift()
    if (!job) return
    if ('run' in job) return job.run()
    const { identity } = job.update
    const batch = [job.update.data]
    while (batch.length < limit) {
      const next = reportQueue[0]
      if (!next || !('update' in next)) break
      if (next.update.identity.provider !== identity.provider || next.update.identity.ref !== identity.ref) break
      batch.push(next.update.data)
      reportQueue.shift()
    }
    const from = performance.now()
    if (!writeReport((built) => built.reports.updateAll(identity, batch))) {
      lose(identity)
    }
    const each = (performance.now() - from) / batch.length
    batchLimit = Math.max(1, Math.min(REPORT_BATCH, limit * 2, Math.floor(REPORT_SLICE_MS / Math.max(each, 0.01))))
  }
  async function drainReports() {
    await ready
    while (reportQueue.length > 0) {
      if (sliceFrom === null) {
        sliceFrom = performance.now()
        setImmediate(() => (sliceFrom = null))
      } else if (performance.now() - sliceFrom > REPORT_SLICE_MS) {
        // 让出的工夫里 flushReports 可能已经把队列写完，回来重新看队头
        await nextTurn()
        continue
      }
      writeNext(batchLimit)
    }
    draining = false
  }
  /** 交易所账户的回报排在启动完成之后、按到达次序做；做久了让出主线程。 */
  function enqueue(job: ReportJob) {
    reportQueue.push(job)
    if (draining) return
    draining = true
    void drainReports()
  }
  /** 启动完成了（ready 已经过了）：之前到的回报还没有网关可写，不能提前写。 */
  let started = false
  void ready.then(() => (started = true))
  let flushing = false
  /** 账户管理器手里还没交过来的回报，叫它马上交。 */
  const sources = new Set<ReportSource>()
  /**
   * 把已经到了的回报全部写完，不让出主线程。看台账、改单子之前都先走这里：急停、平仓、撤单要照最新的仓位和挂单做，
   * 不能越过还排着的成交（OKX 账户的急停、平仓直接问交易所，不靠它）。入口只有四个：request（所有请求）、runWrite（中途等过的请求真正动手前）、引擎下单、关服务。
   */
  function flushReports() {
    if (!started || closed || reporting || flushing) return
    // 通知界面时可能又推来新的：写到一轮下来什么都没有为止
    for (let round = 0; round < FLUSH_ROUNDS; round += 1) {
      let wrote = reportQueue.length > 0
      flushing = true
      try {
        for (const source of sources) wrote = source.handOver() || wrote
        writeQueued()
      } finally {
        flushing = false
      }
      publishReports()
      if (!wrote && reportQueue.length === 0) return
    }
    log(`回报写了 ${FLUSH_ROUNDS} 轮还在来新的，先往下办`)
  }
  /** 有增量或快照没写进台账的账户，下一份快照写进去才算补上。 */
  const lost = new Set<string>()
  function lose(identity: ExchangeIdentity) {
    lost.add(refOf(identity))
    for (const source of sourcesOf(identity.ref)) source.reread()
  }
  const refOf = (identity: ExchangeIdentity) => `${identity.provider}:${identity.ref}`
  function writeQueued() {
    // 只写进来时排着的：写的途中又来的归下一轮
    for (let left = reportQueue.length; started && left > 0 && reportQueue.length > 0;) {
      const before = reportQueue.length
      writeNext(REPORT_BATCH)
      left -= Math.max(1, before - reportQueue.length)
    }
  }
  /** 库不可用时丢弃（没有台账就没地方写，状态由 trading.watch 的 storage 说明）。 */
  function writeReport(run: (built: ExecutionGateway) => void): boolean {
    if (!gateway || closed || store.status().state !== 'ok') return true
    let done = true
    reporting = true
    try {
      run(gateway)
    } catch (error) {
      done = false
      log('交易所回报写进台账出错', error)
    } finally {
      reporting = false
    }
    publishReports()
    return done
  }
  /** 整份快照、连接状态：没写进去再写一次（增量由 updateAll 自己重写）。 */
  const later = (run: (built: ExecutionGateway) => void) =>
    enqueue({
      run: () => {
        if (!writeReport(run)) writeReport(run)
      },
    })
  const unresolvedNow: ExchangeLedgerSink['unresolvedNow'] = (identity, data) => {
    if (!gateway || closed || store.status().state !== 'ok') return []
    try {
      return gateway.reports.unresolvedSides(identity, data)
    } catch (error) {
      log('查括号单还缺哪几个触发边时出错', error)
      return []
    }
  }
  const reports: ExchangeLedgerSink = {
    link: (identity, state, hedge) => later((built) => built.reports.link(identity, state, hedge)),
    snapshot: (identity, data) =>
      enqueue({
        run: () => {
          const ref = refOf(identity)
          const write = () => writeReport((built) => built.reports.snapshot(identity, data))
          if (write() || write()) lost.delete(ref)
          else lose(identity)
        },
      }),
    update: (identity, data) => enqueue({ update: { identity, data } }),
    // 排在前面的回报写完再答：回报会让出主线程，直接答可能答在它们前面
    fillsState: (identity, keys) =>
      new Promise((resolve) =>
        enqueue({
          run: () => {
            const ok = gateway && !closed && store.status().state === 'ok'
            const state = ok ? gateway!.reports.fillsState(identity, keys) : null
            const ref = refOf(identity)
            if (!state) return resolve(null)
            const { open } = state.instruments
            resolve({
              ...state,
              instruments: {
                ...state.instruments,
                // 还没发给交易所的（等入场单成交的止盈止损、反手的后一半）、正在核实的，不能拿去问「还在不在」
                open: open.filter(({ order }) => !gateway!.isStaged(order.id) && !unverifiedIds.has(order.id)),
              },
              unread: state.unread || lost.has(ref),
            })
          },
        }),
      ),
    begin: (identity, hedge, at) =>
      new Promise((resolve) =>
        enqueue({ run: () => resolve(writeReport((built) => built.reports.begin(identity, hedge, at))) }),
      ),
    unresolvedSides: (identity, data) =>
      new Promise((resolve) => enqueue({ run: () => resolve(unresolvedNow(identity, data)) })),
    unresolvedNow: (identity, data) => {
      writeQueued()
      return unresolvedNow(identity, data)
    },
    addSource: (source) => void sources.add(source),
  }

  /** 撮合行情断着的模拟盘挂单。 */
  const stalledOrders = (): string[] =>
    (ledger.queryAll({ kind: 'accounts' }) as Account[])
      .filter((account) => account.source === 'paper')
      .flatMap((account) => ledger.ordersView(account.id))
      .filter((order) => (order.state === 'working' || order.state === 'partial') && paper.feedDown(order.instrument))
      .map((order) => order.id)

  /** 没回话的单被推送或快照报成已结束了：不用再核实，在途记录一起清掉。 */
  function settleEnded() {
    if (unverifiedIds.size === 0 || store.status().state !== 'ok') return
    const ended = [...unverifiedIds].filter((id) => {
      const order = ledger.orderById(id)
      return order !== undefined && order.state !== 'working' && order.state !== 'partial'
    })
    if (ended.length === 0) return
    try {
      store.inflight.end(ended)
    } catch (error) {
      // 下一次再清：不能连累这一次通知界面
      return log('已结束的待核实记录没清掉', error)
    }
    for (const id of ended) unverifiedIds.delete(id)
    refreshUnverified()
  }

  /** 待核实的订单：还在台账里挂着的（成交了、撤了的不用再核实）。 */
  function refreshUnverified() {
    if (store.status().state !== 'ok') {
      unverified = []
      return
    }
    try {
      unverified = store.inflight
        .list()
        .filter((row) => row.status === 'unverified')
        .filter((row) => {
          const order = (
            ledger.queryAll({ kind: 'orders', account: row.accountId }) as { id: string; state: string }[]
          ).find((item) => item.id === row.orderId)
          return order !== undefined && (order.state === 'working' || order.state === 'partial')
        })
        .map((row) => ({ orderId: row.orderId, accountId: row.accountId, venue: row.venue, since: row.sentAt }))
    } catch (error) {
      store.fault(
        /*i18n*/ {
          id: 'service.trading.inflightUnreadable',
          message: '在途记录读不出来：{detail}',
          values: { detail: String(error) },
        },
      )
    }
  }

  // ---- 状态 ----

  /** 写命令之前看一眼：库整个不能用就拒（没有台账判断不了仓位）。能用返回 null。 */
  function unavailable(): TradingResult | null {
    const status = store.status()
    if (status.state === 'disabled')
      return reject(
        'ledger',
        status.reasons[0] ?? /*i18n*/ { id: 'service.trading.disabled', message: '交易模块没有启用' },
      )
    if (status.state === 'unreadable')
      return reject(
        'ledger',
        /*i18n*/ {
          id: 'service.trading.storeUnreadable',
          message: '交易库读不出来，不能下单：{reasons}',
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 拼接分隔符，已在描述符的 values 里
          values: { reasons: status.reasons.map(textOf).join('；') },
        },
      )
    const ledgerStatus = ledger.store.state.status
    if (ledgerStatus === 'locked')
      return reject('ledger', /*i18n*/ { id: 'service.trading.ledgerLocked', message: '台账是旧格式，只读；不能下单' })
    if (ledgerStatus === 'unavailable')
      return reject('ledger', /*i18n*/ { id: 'service.trading.ledgerUnavailable', message: '台账存储打不开，不能下单' })
    if (ledgerStatus === 'loading' || !gateway)
      return reject('ledger', /*i18n*/ { id: 'service.trading.starting', message: '交易模块还在启动，稍后再试' })
    return null
  }

  function storageState(): TradingState['storage'] {
    const status = store.status()
    const reasons: Message[] = [...status.reasons]
    let state: TradingState['storage']['state'] = status.state
    const ledgerStatus = ledger.store.state.status
    if (state === 'ok' && (ledgerStatus === 'locked' || ledgerStatus === 'unavailable')) {
      state = 'unreadable'
      reasons.push(
        ledgerStatus === 'locked'
          ? /*i18n*/ { id: 'service.trading.ledgerLockedShort', message: '台账是旧格式，只读' }
          : /*i18n*/ { id: 'service.trading.ledgerUnavailableShort', message: '台账存储打不开' },
      )
    }
    const gateReason = gateway?.unreadable() ?? null
    if (state === 'ok' && gateReason !== null) {
      state = 'unreadable'
      reasons.push(gateReason)
    }
    return { state, reasons }
  }

  function lockMeta(): { at: number | null; by: 'ui' | 'agent' | null } {
    try {
      const raw = store.kv.getItem(LOCK_META_KEY)
      if (raw === null) return { at: null, by: null }
      const parsed = parseJsonUnknown(raw) as { at?: unknown; by?: unknown }
      return {
        at: typeof parsed.at === 'number' ? parsed.at : null,
        by: parsed.by === 'ui' || parsed.by === 'agent' ? parsed.by : null,
      }
    } catch {
      return { at: null, by: null }
    }
  }

  function buildState(): TradingState {
    const built = gateway
    const storage = storageState()
    if (!built)
      return {
        epoch,
        locked: { locked: true, at: null, by: null },
        pending: [],
        ended: null,
        replay: { account: null, paused: [], feed: null },
        risk: 'ok',
        unverified: [],
        unsentStops: [],
        stalled: [],
        venues: [],
        storage,
        version: 0,
      }
    const locked = built.isLocked()
    return {
      epoch,
      paperInstances: strategies?.list() ?? [],
      locked: { locked, ...lockMeta() },
      pending: structuredClone(built.store.state.pending),
      ended: built.store.state.ended,
      replay: {
        account: built.replayAccount()?.id ?? null,
        paused: built.pausedReplayAccounts().map((item) => item.id),
        feed: built.replayFeed(),
      },
      risk: built.risk.status(),
      unverified,
      unsentStops: built.unsentStops(),
      stalled: stalledOrders(),
      venues: built.venues(),
      storage,
      version: built.store.state.version,
    }
  }

  // ---- 命令 ----

  /**
   * 写命令的外壳：cid 去重、事务、结果入库。同一个 cid 重发：参数一样返回第一次的结果，参数不一样拒；
   * 上次只走到「开始」（崩溃了）：不重跑，回「结果未知」。
   */
  function runWrite(op: string, params: Params, run: () => unknown): unknown {
    flushReports()
    const down = unavailable()
    if (down) return down
    const { cid, ...rest } = params as { cid: string } & Params
    const canonical = stable(rest)
    const known = store.intents.get(cid)
    if (known) {
      if (known.op !== op || known.params !== canonical)
        return reject('invalid', /*i18n*/ { id: 'service.trading.cidReused', message: '这个 cid 已经用于另一个请求' })
      if (known.state === 'done' && known.result !== null) return parseJsonUnknown(known.result)
      return reject(
        'unknown',
        /*i18n*/ {
          id: 'service.trading.cidUnknown',
          message:
            '这个请求上一次发出后没有收到结果（服务可能中途退出过），结果未知：先到订单和仓位里核实，不会自动重发',
        },
      )
    }
    const pending: PendingBatch[] = []
    try {
      writing = pending
      const result = store.transaction(() => {
        store.intents.start(cid, op, canonical, now())
        const value = run()
        store.intents.finish(cid, JSON.stringify(value))
        return value
      })
      writing = undefined
      for (const done of pending.splice(0)) done.publish()
      const gated = result as { ok?: boolean; code?: string }
      if (gated.ok === false && (gated.code === 'risk' || gated.code === 'locked' || gated.code === 'margin'))
        emit('reject', {
          op,
          code: gated.code,
          message: (result as { message?: Message }).message ?? /*i18n*/ {
            id: 'service.trading.rejected',
            message: '操作被拒绝',
          },
        })
      return result
    } catch (error) {
      writing = undefined
      for (const done of pending.reverse()) done.rollback(error)
      log(`${op} 出错`, error)
      return reject(
        'ledger',
        op === 'order.place'
          ? /*i18n*/ { id: 'service.trading.writeFailedPlace', message: '这次操作没有完成，订单状态未知，先核实再重试' }
          : /*i18n*/ { id: 'service.trading.writeFailed', message: '这次操作没有完成，请重试' },
      )
    } finally {
      refreshUnverified()
      notify()
    }
  }

  const gate = () => gateway as ExecutionGateway
  const plans = () => limitUp as LimitUp

  /**
   * 出口把网关的消息描述符展开成中文源文：服务到界面的线上仍是字符串。服务自己的文案翻译归 #1541，这里只保证包里的描述符不漏到线上。
   */

  const asRisk = (result: ReturnType<ExecutionGateway['risk']['action']>): RiskResult =>
    result.ok
      ? {
          ok: true,
          effect: result.effect,
          message: result.message,
          ...(result.pending ? { pending: result.pending } : {}),
        }
      : { ok: false, code: result.code, message: result.message }

  function setLock(locked: boolean, estopId?: string): TradingResult {
    const built = gate()
    const wasLocked = built.isLocked()
    built.setLocked(locked)
    if (locked) strategies?.lock(estopId !== undefined)
    // 外部引擎不经我们的网关：锁上时它的实例也要暂停、整台也停（#1479，ADR 0042 第 4 条）。解锁不恢复。
    // 只在从没锁到锁上这一下发：已经锁着时重复点锁不再发（每次锁恰好一次 stop）。
    if (locked && !wasLocked)
      void scope.engine
        ?.tradeLocked(estopId)
        .catch((error: unknown) => log('trade lock could not reach the engine', error))
    try {
      store.kv.setItem(LOCK_META_KEY, JSON.stringify({ at: now(), by: 'ui' }))
    } catch {
      /* 只是谁在什么时候设的，写不进去不影响锁本身 */
    }
    return { ok: true }
  }

  const estopListeners = new Set<(result: Extract<EstopResult, { ok: true }>) => void>()

  const ordersOf = (account: string) => ledger.ordersView(account)
  const heldOf = (account: string) =>
    (ledger.queryAll({ kind: 'positions', account }) as (EstopPosition & { accountId: string })[]).filter((row) =>
      /[1-9]/.test(row.qty),
    )
  const attempt = <T>(what: string, run: () => T): T | null => {
    try {
      return run()
    } catch (error) {
      log(what, error)
      return null
    }
  }
  const NOT_CONFIRMED: Message = /*i18n*/ {
    id: 'service.trading.okxNotConfirmed',
    message: '没能从交易所确认，请到交易所看',
  }
  const LIVE_CLOSED: Message = /*i18n*/ {
    id: 'service.trading.liveClosed',
    message: '实盘账户的下单还没接，没有发出去',
  }
  /** 直接问 OKX 的口子：这个账户的密钥正接着就有，不管推送连没连着。模拟盘、回放、A 股账户没有，照台账办。 */
  const directOf = (account: Account | undefined): ExchangeDirect | null => {
    return isDirectExchange(account?.external?.provider) ? directByRef(account!.external!.ref) : null
  }
  /** 管这个账户的来源：只认同一家交易所的，uid 碰巧一样的别家账户也不会串。 */
  const sourcesOf = (ref: string) => [...sources].filter((source) => ref.startsWith(`${source.provider}:`))
  const directByRef = (ref: string): ExchangeDirect | null => {
    for (const source of sourcesOf(ref)) {
      const found = source.direct(ref)
      if (found) return found
    }
    return null
  }
  /** 正常下单的路通着：账户通道连着、品种目录读到了。 */
  /** 只看这个账户自己那条路：别的账户、别家交易所断着不挡它。 */
  const exchangeReady = (account: Account | undefined) => {
    const ref = isDirectExchange(account?.external?.provider) ? account!.external!.ref : undefined
    const owners = ref === undefined ? [] : sourcesOf(ref)
    return owners.length > 0 && owners.every((source) => source.ready(ref))
  }
  /** 发给交易所、还没回话的单，等它们有结果：一次急停总共最多等 IN_FLIGHT_MS。返回这一次等没等过。 */
  function inFlight(account: string) {
    let left = IN_FLIGHT_MS
    const sending = (seen?: ReadonlySet<string>) =>
      attempt('cannot read in-flight orders', () => {
        const rows = store.inflight.list().filter((row) => row.accountId === account && row.status === 'sending')
        if (rows.length === 0) return false
        // 交易所已经报过的有委托号了（带冒号的是我们自己记的占位），读挂单就看得到
        return rows.some(({ orderId }) => {
          if (seen?.has(clientOrderIdOf(orderId))) return false
          const order = ledger.orderById(orderId)
          const reported = order?.exchangeOrderId && !order.exchangeOrderId.includes(':')
          return !(order && (reported || !isLive(order))) && !gate().isStaged(orderId)
        })
      }) === true
    return async (seen?: ReadonlySet<string>) => {
      let waited = false
      while (!closed && left > 0 && sending(seen)) {
        waited = true
        const from = performance.now()
        await new Promise((resolve) => setTimeout(resolve, 20))
        left -= performance.now() - from
      }
      return waited
    }
  }

  /** 急停里每张单的判断：kind 是网关说的护不护仓位（null 是确定开仓、加仓，撤）；refused 是没撤成的原因。 */
  type EstopAsked = Map<string, { kind: ReturnType<ExecutionGateway['protection']>; refused?: Text }>
  const isLive = (order: Order) => order.state === 'working' || order.state === 'partial'
  const estopAccounts = () =>
    (ledger.queryAll({ kind: 'accounts' }) as Account[]).filter((account) => account.archivedAt === null)
  /** 按台账撤确定会开仓、加仓的单。交易所直接问得到的账户不走这里。 */
  function cancelOpening(account: Account, asked: EstopAsked) {
    const built = gate()
    // 先全部判完再撤：撤一张不改别的张的结论。随单的止盈止损不另外撤，入场单一手没成交就撤掉的话它们跟着作废
    const kinds = ordersOf(account.id)
      .filter(isLive)
      .map(({ id, slice }) => ({ id, kind: slice ? null : built.protection(id) }))
    for (const { id, kind } of kinds) asked.set(id, { kind })
    for (const { id, kind } of kinds) {
      if (kind) continue
      const outcome = built.cancel(id, 'ui')
      if (!outcome.ok) asked.set(id, { kind: null, refused: outcome.message })
    }
  }

  type EstopDirect = { account: Account; report: DirectClear | null; fallback: Map<string, Text | null> }
  /** 台账里的单对得上交易所的哪一行；随单的止盈止损共用一个号，一行对一组。 */
  const matches = (row: DirectOrder, orders: readonly Order[]): Order[] => {
    const found = orders.find(
      (order) =>
        order.exchangeOrderId === row.id || (row.clientId !== '' && clientOrderIdOf(order.id) === row.clientId),
    )
    if (!found?.exchangeOrderId?.startsWith('bracket:')) return found ? [found] : []
    return orders.filter((order) => order.exchangeOrderId === found.exchangeOrderId && isLive(order))
  }
  /** 条件单撤掉只有推送会说，对账读不到：推送断着时台账会一直以为它还挂着，这里直接记上。 */
  function bookAlgos(accountId: string, rows: readonly DirectOrder[]) {
    const account = attempt('cannot read accounts', () => estopAccounts())?.find((item) => item.id === accountId)
    const algos = rows.flatMap((row) =>
      row.algo && row.clientId ? [{ clientId: row.clientId, state: 'canceled' as const, at: now() }] : [],
    )
    if (!account?.external || algos.length === 0 || store.status().state !== 'ok') return
    attempt('canceled algo orders not booked', () =>
      gate().reports.update(
        {
          ...account.external!,
          provider: account.external!.provider as DirectExchange,
          env: account.source === 'sim' ? 'demo' : 'live',
          name: account.name,
          currency: account.currency,
        },
        { algos, orders: [], fills: [], hedge: account.positionMode === 'hedge', balances: null },
      ),
    )
  }
  /** 直接在交易所那边清：读挂单和仓位、撤、再读。读不到就退回台账，只撤明确是开仓的普通单，止损一张不动。 */
  async function clearAtExchange(account: Account, direct: ExchangeDirect): Promise<EstopDirect> {
    const parents = ordersOf(account.id).filter((order) => order.slice && isLive(order))
    const localAlgos = new Set<string>()
    const refused = new Map<string, Text | null>()
    for (const order of parents) {
      const result = gate().cancel(order.id, 'ui')
      refused.set(order.id, result.ok ? null : result.message)
      // 网关没发出去的（推送断着）不算接管，留给下面直接问交易所的那一步撤
      if (!result.ok) continue
      localAlgos.add(clientOrderIdOf(order.id))
      if (order.exchangeOrderId) localAlgos.add(order.exchangeOrderId)
    }
    const report = await direct.clear(inFlight(account.id), localAlgos).catch((error: unknown) => {
      log('急停直接问交易所出错', error)
      return null
    })
    bookAlgos(account.id, report?.canceled ?? [])
    // 只等网关真的发出去的；没发出去的不会有回报
    const sent = [...refused].flatMap(([id, message]) => (message === null ? [id] : []))
    if (sent.length) await waitFor(over(account.id, sent))
    const fallback = refused
    if (report && !report.missed.includes('orders')) return { account, report, fallback }
    const orders = attempt('estop: cannot read orders', () => ordersOf(account.id)) ?? []
    const asked = new Set(
      [...(report?.canceled ?? []), ...(report?.requested ?? []), ...(report?.closed ?? [])].flatMap((row) =>
        matches(row, orders).map((order) => order.id),
      ),
    )
    const opening = orders.filter(
      (order) =>
        isLive(order) &&
        !order.slice &&
        order.type === 'limit' &&
        !asked.has(order.id) &&
        !gate().isStaged(order.id) &&
        attempt('estop: cannot judge an order', () => gate().protection(order.id) === null) === true,
    )
    await Promise.all(
      opening.map(async (order) => {
        const reason = await direct
          .cancel({
            instrument: order.instrument,
            clientId: clientOrderIdOf(order.id),
            exchangeId: order.exchangeOrderId ?? null,
          })
          .catch((error: unknown) => String(error))
        fallback.set(order.id, reason)
      }),
    )
    return { account, report, fallback }
  }

  const ALL_UNREAD: readonly ExchangeUnreadPart[] = ['orders', 'positions']
  const estops = new Map<string, Promise<unknown>>()
  const estopping = new Map<string, Promise<unknown>>()
  /**
   * 急停：马上落锁、停策略，再撤会开仓、加仓的单，护着仓位的留。OKX 账户当场问交易所，照它报的挂单和仓位办
   * （exchanges/okx/trade/direct.ts）；别的账户按台账。锁单独落盘：后面哪一步出错都不会把锁退回去。
   */
  function startEstop(params: Params): Promise<unknown> {
    const cid = params.cid as string
    const running = estops.get(cid)
    if (running) return running
    // 这个 cid 已经做过：runWrite 给第一次的结果
    if (attempt('cannot read the estop record', () => store.intents.get(cid)))
      return Promise.resolve(runWrite('risk.estop', params, () => null))
    if (gateway === null)
      return Promise.resolve(
        unavailable() ??
          reject('ledger', /*i18n*/ { id: 'service.trading.starting', message: '交易模块还在启动，稍后再试' }),
      )
    const alreadyLocked = gate().isLocked()
    setLock(true, cid)
    if (alreadyLocked && scope.engine)
      void scope.engine.tradeLocked(cid).catch((error: unknown) => log('estop could not reach the engine', error))
    const accounts = attempt('estop: cannot read accounts', estopAccounts) ?? []
    // 急停那一刻挂着的：随入场单一起撤掉的止盈止损没单独判断过，清单里也要有
    const seen = new Set(
      accounts.flatMap(
        (account) =>
          attempt('estop: cannot read open orders', () =>
            ordersOf(account.id)
              .filter(isLive)
              .map((order) => order.id),
          ) ?? [],
      ),
    )
    const atExchange = accounts.flatMap((account) => {
      const direct = directOf(account)
      return direct ? [{ account, done: clearAtExchange(account, direct) }] : []
    })
    const asked: EstopAsked = new Map()
    const viaLedger = accounts.filter((account) => !atExchange.some((item) => item.account === account))
    for (const { account } of atExchange)
      attempt('estop: cannot drop unsent orders', () => gate().dropStaged(account.id))
    const local = (account: Account) => account.source === 'paper' || account.source === 'replay'
    for (const account of viaLedger.sort((a, b) => Number(local(a)) - Number(local(b))))
      attempt('estop: cannot cancel from the ledger', () => cancelOpening(account, asked))
    const done = Promise.all(atExchange.map((item) => item.done))
      .then((cleared) => {
        const build = () => estop(cid, asked, alreadyLocked, seen, viaLedger, cleared)
        const saved = runWrite('risk.estop', params, build) as EstopResult
        // 结果没存下来（库坏了）：撤单已经发出去，照样把办成的告诉人
        const result = saved.ok ? saved : (attempt('estop: cannot build the result', build) ?? saved)
        if (result.ok) for (const listener of estopListeners) listener(result)
        return result
      })
      .finally(() => estops.delete(cid))
    estops.set(cid, done)
    // 急停办完以前，这些账户的平仓等着
    for (const { account } of atExchange) {
      const before = estopping.get(account.id)
      const all = Promise.allSettled([before, done]).then(() => {
        if (estopping.get(account.id) === all) estopping.delete(account.id)
      })
      estopping.set(account.id, all)
    }
    return done
  }

  /**
   * 急停办完以后的清单。按台账办的账户以这时的台账为准；OKX 账户以交易所报的为准，台账里有的单用台账的编号和数量。
   * 可能护着仓位的一张都不撤、不改数量：行情和成交还在动，这时候改保护单永远有时间差。留下的单里没确认只减仓、触发后可能超过
   * 仓位的，清单里写最多会反向多少，由人决定。不等引擎：停没停下在 engine.watch 的 lockStop 里，按这次的 id 对。
   */
  function estop(
    id: string,
    asked: EstopAsked,
    alreadyLocked: boolean,
    seen: ReadonlySet<string>,
    viaLedger: readonly Account[],
    atExchange: readonly EstopDirect[],
  ): EstopResult {
    const live = isLive
    const view = (order: Order): EstopOrder => ({
      account: order.accountId,
      id: order.id,
      instrument: order.instrument,
      side: order.side,
      type: order.type,
      qty: order.qty,
      filledQty: order.filledQty,
      price: order.price ?? order.stopPrice,
      state: order.state,
    })
    const canceled: EstopOrder[] = []
    const closed: EstopOrder[] = []
    const requested: EstopOrder[] = []
    const kept: Extract<EstopResult, { ok: true }>['kept'] = []
    const failed: (EstopOrder & { reason: Text })[] = []
    const positions: EstopPosition[] = []
    const addHeld = (rows: ReturnType<typeof heldOf>) => {
      for (const row of rows)
        positions.push({
          account: row.accountId,
          instrument: row.instrument,
          leg: row.leg,
          qty: row.qty,
          avgPrice: row.avgPrice,
        })
    }
    for (const account of viaLedger) {
      const held = () => heldOf(account.id)
      // 全部撤完再查一遍：一张单的下场以这时的台账为准，不按撤的那一刻猜（撤一张可能带走另一张）
      const all = ordersOf(account.id)
      const hanging = all.filter(live)
      const after = new Map(all.map((order) => [order.id, order]))
      const idle = (order: Order) => {
        const entry = after.get(bracketEntryOf(order) ?? '')
        return entry !== undefined && live(entry) && !dec(entry.filledQty).gt(0)
      }
      const active = hanging.filter((order) => !idle(order))
      for (const order of all) {
        const known = asked.get(order.id) ?? (seen.has(order.id) ? { kind: null, refused: undefined } : undefined)
        if (!known) continue
        const row = view(order)
        const { kind, refused: reason } = known
        if (order.state === 'canceled' || order.state === 'expired') canceled.push(row)
        else if (!live(order)) closed.push(row)
        else if (kind) {
          const reverse = kind.reduceOnly || idle(order) ? '0' : reverseQty(order, active, held())
          kept.push({
            ...row,
            reduceOnly: kind.reduceOnly,
            ...(dec(reverse).gt(0) ? { reverse } : {}),
            ...(idle(order) ? { idle: true as const } : {}),
          })
        } else if (reason !== undefined) failed.push({ ...row, reason })
        else requested.push(row)
      }
      addHeld(held())
    }
    for (const { account, report, fallback } of atExchange) {
      const all = ordersOf(account.id)
      const told = new Set<string>()
      /** 交易所的一行写成清单里的行：台账里有就用台账的，没有就照交易所报的。 */
      const rows = (row: DirectOrder, state?: string): EstopOrder[] => {
        const found = matches(row, all)
        for (const order of found) told.add(order.id)
        const { marginMode } = row
        const extra = { ...(state ? { state } : {}), ...(marginMode ? { marginMode } : {}) }
        if (found.length > 0) return found.map((order) => ({ ...view(order), ...extra }))
        const { id: exchangeId, clientId: _, algo: __, ...rest } = row
        return [{ ...rest, account: account.id, id: exchangeId, state: state ?? 'working' }]
      }
      for (const row of report?.canceled ?? []) canceled.push(...rows(row, 'canceled'))
      for (const row of report?.closed ?? []) closed.push(...rows(row, row.state))
      for (const row of report?.requested ?? []) requested.push(...rows(row))
      for (const { reason, ...row } of report?.failed ?? [])
        failed.push(...rows(row).map((item) => ({ ...item, reason })))
      for (const { reduceOnly, reverse, ...row } of report?.kept ?? [])
        for (const item of rows(row)) {
          const sure = reduceOnly || gate().protection(item.id)?.reduceOnly === true
          kept.push({ ...item, reduceOnly: sure, ...(!sure && dec(reverse).gt(0) ? { reverse } : {}) })
        }
      const gone = new Set(canceled.map((order) => order.id))
      for (const order of all) {
        if (told.has(order.id) || !seen.has(order.id)) continue
        const entry = bracketEntryOf(order)
        if (entry !== null && gone.has(entry) && live(order)) canceled.push({ ...view(order), state: 'canceled' })
        else if (order.state === 'canceled' || order.state === 'expired') canceled.push(view(order))
        else if (!live(order)) closed.push(view(order))
        else if (
          !fallback.has(order.id) &&
          report &&
          !report.missed.includes(order.type === 'limit' ? 'orders' : 'trigger')
        )
          continue
        // 交易所没读到：明确开仓的普通单按台账撤过，别的留着
        else if (fallback.has(order.id)) {
          const reason = fallback.get(order.id)
          if (reason) failed.push({ ...view(order), reason })
          else requested.push(view(order))
        } else kept.push({ ...view(order), reduceOnly: gate().protection(order.id)?.reduceOnly === true })
      }
      const held = heldOf(account.id)
      if (!report || (report.missed.includes('positions') && report.positions.length === 0)) addHeld(held)
      else {
        // 现货没有仓位可报，还是台账的
        addHeld(held.filter((row) => isSpot(row.instrument)))
        for (const row of report.positions)
          positions.push({
            account: account.id,
            instrument: row.instrument,
            leg: row.leg,
            qty: row.qty ?? row.size,
            avgPrice: row.avgPrice,
            marginMode: row.marginMode,
            ...(row.qty === null ? { contracts: true as const } : {}),
          })
      }
    }
    // 撤掉的普通单里跟仓位方向相反的：多半是没勾只减仓的止盈，撤了要点出来
    for (const list of [canceled, requested])
      for (const [index, order] of list.entries()) {
        const against = positions.some(
          (row) =>
            row.account === order.account &&
            row.instrument === order.instrument &&
            row.leg === 'net' &&
            (row.marginMode ?? order.marginMode) === (order.marginMode ?? row.marginMode) &&
            dec(row.qty).gt(0) === (order.side === 'sell'),
        )
        if (against && order.type === 'limit') list[index] = { ...order, closing: true }
      }
    const unread = [...new Set(atExchange.flatMap(({ report }) => report?.missed ?? ALL_UNREAD))]
    const unconfirmed =
      unread.length > 0 ||
      viaLedger.some((account) => isDirectExchange(account.external?.provider) && account.venue?.link !== 'connected')
    return {
      ok: true,
      id,
      at: now(),
      alreadyLocked,
      engineRequested: scope.engine !== undefined,
      canceled,
      closed,
      requested,
      kept,
      failed,
      positions,
      ...(unconfirmed ? { exchangeUnconfirmed: true as const } : {}),
      ...(unread.length > 0 ? { exchangeUnread: unread } : {}),
    }
  }

  // ---- 平仓 ----

  const isSpot = (instrument: string) => !instrument.includes('-PERP.')
  const closes = new Map<string, Promise<unknown>>()
  type CloseOp = 'position.close' | 'position.reverse' | 'position.flatten'
  const closesPosition = (op: TradingRequestOp): op is CloseOp =>
    op === 'position.close' || op === 'position.reverse' || op === 'position.flatten'
  const sentDirect = (outcome: TradeOutcome<unknown>): TradingResult => {
    if (outcome.kind === 'ok') return { ok: true }
    if (outcome.kind === 'unknown') return reject('unknown', NOT_CONFIRMED)
    return reject(
      'venue',
      /*i18n*/ {
        id: 'service.trading.okxRefusedClose',
        message: '交易所拒了平仓单：{code} {detail}',
        values: { code: outcome.code, detail: outcome.message },
      },
    )
  }
  const CLOSING: Message = /*i18n*/ {
    id: 'service.trading.closing',
    message: '正在平，等这一次有结果再操作',
  }
  const SPOT_CHANGED: Message = /*i18n*/ {
    id: 'service.trading.spotChanged',
    message: '数量或挂单刚变了，没有卖；照新的重新确认',
  }
  const REVERSING: Message = /*i18n*/ {
    id: 'service.trading.reversing',
    message: '上一次反手还没有结果，等它办完再操作',
  }
  /** 正在办的平仓、反手，键是账户和品种：从收到请求到发出去的单有结果为止，同一个品种一次只办一个。 */
  type Working = { reverse: boolean; done: Promise<void>; over?: () => boolean }
  const working = new Map<string, Working>()
  /** 单都有结果了再返回，最多等 WORK_MS：通道断了等不到回报，后面的平仓照样要能读交易所的仓位去平。 */
  async function waitFor(ended: () => boolean | Promise<boolean>) {
    const until = performance.now() + WORK_MS
    while (!closed && performance.now() < until && !(await ended())) await pauseFor(WORK_POLL_MS)
  }
  const pauseFor = (ms: number) =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, ms) as { unref?: () => void }
      timer.unref?.()
    })
  /** 台账里这几张单都有结果了吗。 */
  const over = (account: string, ids: readonly string[]) => () =>
    attempt('cannot read a closing order', () => {
      const orders = ordersOf(account)
      return ids.every((id) => {
        const order = orders.find((item) => item.id === id)
        return !order || !isLive(order)
      })
    }) ?? true
  /** 做这一步的时候存储坏了：单已经发到 OKX，本机没有记录。 */
  const UNRECORDED: Message = /*i18n*/ {
    id: 'service.trading.sentUnrecorded',
    message: '已发到交易所，本机没记下来',
  }
  const SENT: Message = /*i18n*/ { id: 'service.trading.closeSent', message: '平仓单已发' }
  const joined = (notes: readonly Message[]): Message =>
    notes.reduce((one, two): Message => {
      return /*i18n*/ { id: 'execution.position.bookJoin', message: '{one}；{two}', values: { one, two } }
    })
  const orderText = (order: DirectOrder) => `${canon(dec(order.qty).minus(order.filledQty))} @ ${order.price ?? '-'}`
  /** 平仓没成：前面已经撤掉的挂单写出来，它们没有挂回。 */
  const withCleared = (result: TradingResult, cleared: readonly DirectOrder[]): TradingResult =>
    result.ok || cleared.length === 0
      ? result
      : {
          ...result,
          message: /*i18n*/ {
            id: 'execution.position.closeRefusedCleared',
            message: '{why}（平仓前先撤了挂单，没有挂回：{orders}）',
            values: { why: result.message, orders: cleared.map(orderText).join(', ') },
          },
        }
  /** 两边各自从张数换算过来的，末位会差一点。 */
  const near = (a: string, b: string) => dec(a).minus(b).abs().lte(dec(b).abs().times(1e-9))
  const storeFailed = (result: unknown) => {
    const { ok, code } = result as { ok?: boolean; code?: string }
    return ok === false && code === 'ledger'
  }
  /** 存储坏着时办成的，按 cid 记在内存里：同一个请求重发不再发单。 */
  const unrecorded = new Map<string, Promise<unknown>>()
  /** 交易所那边挂着的一张，写给人看、也写给确认的请求对。 */
  const closeOrderOf = (accountId: string, row: DirectPending): CloseOrder => {
    const ours = matches(row, attempt('cannot read orders', () => ordersOf(accountId)) ?? [])
    return {
      id: row.id,
      instrument: row.instrument,
      side: row.side,
      type: row.type,
      qty: canon(dec(row.qty).minus(row.filledQty)),
      price: row.price,
      ...(row.takeProfit ? { takeProfit: row.takeProfit } : {}),
      ...(ours.some((order) => order.by !== 'external') ? {} : { outside: true as const }),
      ...(row.contracts ? { contracts: true as const } : {}),
    }
  }
  const sameIds = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && b.every((id) => a.includes(id))
  /**
   * 这一份仓位的挂单：品种、全仓还是逐仓、方向腿都一样；单向持仓两个方向都算。
   * 币安的挂单不标全仓还是逐仓（一个品种只有一种），按仓位的算，不然一张都认不出来。
   */
  const inBook = (order: DirectPending, row: DirectPosition) =>
    order.instId === row.instId && (order.marginMode ?? row.marginMode) === row.marginMode && order.leg === row.leg
  const ordersOfBook = (look: DirectLook, row: DirectPosition) => look.orders.filter((order) => inBook(order, row))
  const heldBook = (accountId: string, look: DirectLook, row: DirectPosition): HeldBook => ({
    mode: row.marginMode,
    leg: row.leg,
    qty: row.qty ?? row.size,
    ...(row.qty === null ? { contracts: true as const } : {}),
    orders: ordersOfBook(look, row).map((order) => closeOrderOf(accountId, order)),
    ...(look.missed.length > 0 ? { unread: true as const } : {}),
  })
  /** 现货平仓要问人的：本机记着买了多少、OKX 上能卖多少、这个币种挂着哪些卖单。读不到 OKX 是 null。 */
  async function spotAsk(direct: ExchangeDirect, accountId: string, instrument: string) {
    const [spot, look] = await Promise.all([direct.spot(instrument), direct.look()])
    if (!spot) return null
    const ours = heldOf(accountId).find((row) => row.instrument === instrument)
    const sells = look.orders.filter(
      ({ instId, side }) => side === 'sell' && instId.split('-').length === 2 && instId.split('-')[0] === spot.ccy,
    )
    // 同一基础币可跨交易对冻结。OKX 会把互撤的限价止盈和算法止损分两行返回。
    const pending = sells.map((row) => ({
      ...row,
      accountId,
      instrument,
      state: 'working' as const,
      exchangeOrderId: row.ocoId ? `oco:${row.ocoId}` : null,
    }))
    const hanging = sellReservation(pending, accountId, instrument).qty
    const locked = dec(spot.total).minus(spot.available)
    const tied = locked.lt(hanging) ? locked : hanging
    const linked = estopAccounts().find((item) => item.id === accountId)?.venue?.link === 'connected'
    const ask = {
      kind: 'spot' as const,
      ccy: spot.ccy,
      booked: ours && dec(ours.qty).gt(0) ? canon(dec(ours.qty)) : '0',
      available: canon(dec(spot.available).plus(tied.gt(0) ? tied : 0)),
      tied: canon(tied.gt(0) ? tied : dec('0')),
      orders: sells.map((order) => closeOrderOf(accountId, order)),
      ...(look.missed.length > 0 ? { unread: true as const } : {}),
      sure: linked && exchangeReady(estopAccounts().find((item) => item.id === accountId)) && !fillsUnread(accountId),
    }
    return { ask, sells }
  }
  const spotChanged = (spot: SpotSale, ask: Extract<CloseAsk, { kind: 'spot' }>) =>
    !dec(spot.booked).eq(ask.booked) ||
    !dec(spot.available).eq(ask.available) ||
    !sameIds(
      spot.orders,
      ask.orders.map(({ id }) => id),
    )
  /** 确认框要的：平几份、各多少、会撤哪几张，都是交易所这一刻的。 */
  async function previewClose(targets: readonly CloseTarget[]): Promise<{ ok: true; legs: ClosePreview[] }> {
    const accounts = attempt('cannot read accounts', () => estopAccounts()) ?? []
    const legs = targets.map(async ({ accountId, instrument, ref, books }): Promise<ClosePreview> => {
      const direct =
        directOf(accounts.find((item) => item.id === accountId)) ??
        (accounts.length === 0 && ref ? directByRef(ref) : null)
      if (!direct) {
        const orders = unavailable()
          ? undefined
          : gate()
              .clearedByClose(accountId, instrument)
              .map((order): CloseOrder => ({
                id: order.id,
                instrument,
                side: order.side,
                type: order.type === 'stop_limit' ? 'stop' : order.type,
                qty: canon(dec(order.qty).minus(order.filledQty)),
                price: order.stopPrice ?? order.price,
              }))
        return { accountId, instrument, ...(orders ? { orders } : {}) }
      }
      if (isSpot(instrument)) return { accountId, instrument }
      const look = await direct.look()
      const rows = look.positions?.filter(
        (row) =>
          row.instrument === instrument &&
          (!books || books.some((book) => book.mode === row.marginMode && book.leg === row.leg)),
      )
      return { accountId, instrument, ...(rows ? { books: rows.map((row) => heldBook(accountId, look, row)) } : {}) }
    })
    return { ok: true, legs: await Promise.all(legs) }
  }

  type CloseTarget = {
    accountId: string
    instrument: string
    ref?: string
    books?: CloseBook[]
    spot?: SpotSale
    autoCancel?: boolean
  }
  type ClosePlan = {
    /** 经网关办（在存储的事务里），或已经直接办完、只交结果。 */
    run: () => TradingResult
    /** 直接发给交易所的，已经发出去了。 */
    sent?: TradingResult
    /** 网关那条路因为存储坏了没办成时，直接发。 */
    direct?: () => Promise<TradingResult>
    /** 发出去以后的收尾：撤这一份的止盈止损；返回要给人看的话。 */
    tidy?: () => Promise<Message[]>
    skipped?: true
  }
  /**
   * 平仓、反手、全平。OKX 账户先问交易所现在有哪几份仓位（品种 + 全仓还是逐仓 + 方向腿，各是一份），每份各平各的，台账说没有仓位也不拦。
   * 人看到的数量带在 books 里：跟这一刻的不一样就不发，照新的再问一次。同一个品种一次只办一个：反手没办完就等它，平仓没办完就不再发。
   *
   * 永续平仓不靠本机存储：台账、交易库写不进、读不出，都直接发给交易所，结果写明没记下来。部分平仓一律直接发，
   * 那是唯一发两遍会平多的（全平的单只减仓，重了也过不了零）。
   *
   * 现货从不自动卖：交易所只有余额，分不出哪些是买来的。单个品种问人要卖多少，几个一起平的跳过。
   */
  function closeOut(op: CloseOp, params: Params, refused: TradingResult | null): Promise<unknown> {
    const cid = params.cid as string
    const before = unrecorded.get(cid)
    if (before) return before
    const done = closeNow(op, params, refused)
    // 办完以前也占着这个 cid：存储坏着时查不到它做过
    unrecorded.set(cid, done)
    void done.then(
      () => {
        const kept = attempt('cannot read the close record', () => store.intents.get(cid))
        if (kept || unrecorded.size > 1000) unrecorded.delete(cid)
      },
      () => unrecorded.delete(cid),
    )
    return done
  }
  async function closeNow(op: CloseOp, params: Params, refused: TradingResult | null): Promise<unknown> {
    if (refused) return runWrite(op, params, () => refused)
    // 这个 cid 已经做过：给第一次的结果，不再发
    if (attempt('cannot read the close record', () => store.intents.get(params.cid as string)))
      return runWrite(op, params, () => null)
    const flattening = op === 'position.flatten'
    const targets: CloseTarget[] = flattening
      ? (params.targets as CloseTarget[])
      : [{ ...(params as unknown as Omit<CloseTarget, 'accountId'>), accountId: params.account as string }]
    const reverse = op === 'position.reverse'
    const keyOf = (account: string, instrument: string) => `${account}|${instrument}`
    /** 同一个品种的几份合成一条；有一条没点名是哪份，就是全部。 */
    const merged = new Map<string, CloseTarget>()
    for (const target of targets) {
      const key = keyOf(target.accountId, target.instrument)
      const known = merged.get(key)
      const books = known && known.books && target.books ? [...known.books, ...target.books] : undefined
      if (!known) merged.set(key, target)
      else
        merged.set(key, {
          accountId: known.accountId,
          instrument: known.instrument,
          ...(books ? { books } : {}),
          ...(known.autoCancel === false || target.autoCancel === false ? { autoCancel: false } : {}),
        })
    }
    const plans = new Map<string, ClosePlan>()
    /** 占着的品种：办完要等的（单有了结果）都记在 waits 里，一起等完才放开。 */
    const claims = new Map<string, { waits: Promise<void>[]; free: () => void; mine: Working }>()
    /** 占住这个品种；占不到是原因。 */
    async function claim(accountId: string, key: string): Promise<TradingResult | null> {
      for (;;) {
        let before = working.get(key)
        // 台账里已经都有结果了，不等下一次去看
        if (before?.over?.()) before = undefined
        const halt = estopping.get(accountId)
        if (!before && !halt) break
        if (before && !before.reverse) return reject('position', CLOSING)
        if (before && reverse) return reject('position', REVERSING)
        await (halt ?? before!.done)
      }
      let free = () => {}
      const mine: Working = { reverse, done: new Promise<void>((resolve) => (free = resolve)) }
      working.set(key, mine)
      claims.set(key, {
        mine,
        waits: [],
        free: () => {
          if (working.get(key) === mine) working.delete(key)
          free()
        },
      })
      return null
    }
    async function plan(direct: ExchangeDirect, target: CloseTarget): Promise<ClosePlan> {
      const { accountId, instrument, books } = target
      const claimed = claims.get(keyOf(accountId, instrument))!
      const refuse = (result: TradingResult): ClosePlan => ({ run: () => result, sent: result })
      /** 经网关发出去的单，等台账里有了结果。 */
      const hold = (result: TradingResult): TradingResult => {
        const ids = 'ids' in result && result.ids ? result.ids : result.ok && result.id ? [result.id] : []
        if (ids.length === 0) return result
        const ended = over(accountId, ids)
        claimed.mine.over = ended
        claimed.waits.push(waitFor(ended))
        return result
      }
      if (isSpot(instrument)) {
        if (reverse) return { run: () => gate().reverse(accountId, instrument, 'ui') }
        if (flattening)
          return {
            skipped: true,
            run: () =>
              reject(
                'position',
                /*i18n*/ { id: 'service.trading.spotSkipped', message: '现货不自动卖，没动；要卖请单独平它' },
              ),
          }
        const now = await spotAsk(direct, accountId, instrument)
        if (!now) return refuse(reject('unknown', NOT_CONFIRMED))
        const { ask, sells } = now
        if (dec(ask.available).isZero() && dec(ask.booked).isZero())
          return { run: () => gate().close(accountId, instrument, 'ui') }
        const { spot } = target
        if (!spot || spotChanged(spot, ask)) {
          const message: Message = spot
            ? SPOT_CHANGED
            : /*i18n*/ { id: 'service.trading.spotAsk', message: '现货要先定卖多少，没有卖' }
          return refuse({ ok: false, code: 'position', message, ask })
        }
        const most = spot.cancel ? ask.available : canon(dec(ask.available).minus(ask.tied))
        if (!dec(spot.qty).gt(0) || dec(spot.qty).gt(most))
          return refuse(
            reject(
              'invalid',
              /*i18n*/ {
                id: 'service.trading.spotTooMuch',
                message: '要卖的数量要大于 0、不超过 {qty}',
                values: { qty: most },
              },
            ),
          )
        if (!spot.cancel) return { run: () => hold(gate().sellSpot(accountId, instrument, 'ui', spot.qty, [])) }
        // 台账里有的由网关撤（没卖成会挂回），别的先直接撤；有一张撤不掉就不卖，免得两边都卖
        const booked = new Map(sells.map((row) => [row, matches(row, ordersOf(accountId)).filter(isLive)]))
        const own = (row: DirectPending) =>
          row.instrument === instrument && (booked.get(row) ?? []).some((order) => order.instrument === instrument)
        const blocked = gate().checkRebuild(sells.filter(own).flatMap((row) => booked.get(row)!))
        if (blocked) return refuse(blocked)
        const others = sells.filter((row) => !own(row))
        if (others.length > 0) {
          await direct.drop(others)
          const after = await spotAsk(direct, accountId, instrument)
          if (!after) return refuse(reject('unknown', NOT_CONFIRMED))
          const stuck = after.sells.filter((row) => !sells.some((old) => old.key === row.key && own(old)))
          if (stuck.length > 0)
            return refuse({
              ok: false,
              code: 'position',
              message: /*i18n*/ {
                id: 'service.trading.spotStuck',
                message: '还有 {n} 张卖单没撤掉，没有卖；照现在的数重新确认',
                values: { n: stuck.length },
              },
              ask: after.ask,
            })
          if (!dec(after.ask.available).eq(ask.available) || !dec(after.ask.booked).eq(ask.booked))
            return refuse({ ok: false, code: 'position', message: SPOT_CHANGED, ask: after.ask })
        }
        const ids = sells.filter(own).flatMap((row) => booked.get(row)!.map((order) => order.id))
        return { run: () => hold(gate().sellSpot(accountId, instrument, 'ui', spot.qty, ids)) }
      }
      const wanted = new Map(books?.map((book) => [`${book.mode}|${book.leg}`, book]))
      const wantedOf = (row: DirectPosition) => wanted.get(`${row.marginMode}|${row.leg}`)
      const pick = (look: DirectLook) => {
        const all = look.positions?.filter((row) => row.instrument === instrument) ?? null
        return { all, rows: books && books.length > 0 ? all?.filter(wantedOf) : all }
      }
      let look = await direct.look()
      let { all, rows } = pick(look)
      if (!all || !rows) return refuse(reject('unknown', NOT_CONFIRMED))
      /** 跟人看到的不一样：份数、数量，第一遍还要看挂单是不是那几张。 */
      const changed = (list: readonly DirectPosition[], checkOrders: boolean) =>
        list.length !== wanted.size ||
        list.some((row) => {
          const book = wantedOf(row)!
          const held = heldBook(accountId, look, row)
          return (
            !near(book.seen, held.qty) ||
            book.contracts !== held.contracts ||
            (checkOrders &&
              book.qty === undefined &&
              book.orders !== undefined &&
              !sameIds(
                book.orders,
                held.orders.map(({ id }) => id),
              ))
          )
        })
      const askAgain = (list: readonly DirectPosition[], message: Message) =>
        refuse({
          ok: false,
          code: 'position',
          message,
          ask: { kind: 'books', books: list.map((row) => heldBook(accountId, look, row)) },
        })
      if (books && books.length > 0 && rows.length > 0 && changed(rows, true))
        return askAgain(
          rows,
          /*i18n*/ { id: 'service.trading.booksChanged', message: '仓位或挂单刚变了，没有发单；照新的重新确认' },
        )
      const none = reject(
        'position',
        /*i18n*/ { id: 'execution.position.none', message: '{instrument} 没有仓位', values: { instrument } },
      )
      if (rows.length === 0 && books && books.length > 0) return refuse(none)
      const partly = rows.some((row) => wantedOf(row)?.qty !== undefined)
      if (
        partly &&
        (reverse ||
          rows.some((row) => {
            const qty = wantedOf(row)?.qty
            return qty !== undefined && (row.qty === null || !dec(qty).gt(0) || dec(qty).gt(dec(row.qty).abs()))
          }))
      )
        return refuse(
          reject('invalid', /*i18n*/ { id: 'service.trading.badPartial', message: '要平的数量要大于 0、不超过仓位' }),
        )
      const down = unavailable()
      if (reverse && down) return refuse(down)
      if (reverse) {
        const blocked = gate().checkReverse(accountId, instrument)
        if (blocked) return refuse(blocked)
      }
      const openings = (list: readonly DirectPosition[]) =>
        list.flatMap((row) => ordersOfBook(look, row)).filter((order) => !order.guards)
      /** 已经撤掉的：平仓没成时要写出来。 */
      const cleared: DirectPending[] = []
      const listed = new Set(look.orders.map((order) => order.key))
      const tried = new Set<string>()
      // 反方向的挂单撤掉以后，原来算护仓的条件单可能变成会开仓的：再撤一轮。撤的时候新挂的不撤，写进没撤掉的
      while (!partly) {
        const before = openings(rows).filter((order) => listed.has(order.key) && !tried.has(order.key))
        if (before.length === 0) break
        for (const order of before) tried.add(order.key)
        await direct.drop(before)
        // 撤单的工夫可能成交了：仓位、挂单都再读一遍
        look = await direct.look()
        ;({ all, rows } = pick(look))
        const gone = before.filter(
          (order) => !look.missed.includes(order.part) && !look.orders.some((item) => item.key === order.key),
        )
        cleared.push(...gone)
        bookAlgos(accountId, gone)
        if (!all || !rows) return refuse(withCleared(reject('unknown', NOT_CONFIRMED), cleared))
        if (books && books.length > 0 && rows.length === 0) return refuse(withCleared(none, cleared))
        if (books && books.length > 0 && changed(rows, false))
          return askAgain(
            rows,
            /*i18n*/ {
              id: 'service.trading.booksChangedCleared',
              message: '挂单先撤了，撤的工夫仓位变了，没有发平仓单；照新的重新确认',
            },
          )
      }
      const idsOf = (list: readonly DirectPending[]) => {
        const known = attempt('cannot read orders', () => ordersOf(accountId)) ?? []
        return list.flatMap((order) => matches(order, known).map(({ id }) => id))
      }
      const seen = rows.map((row): SeenPosition => ({
        leg: row.leg,
        qty: row.qty ?? row.size,
        marginMode: row.marginMode,
        ...(all!.length > 1 && row.leg === 'net' ? { shared: true } : {}),
        hanging: idsOf(ordersOfBook(look, row)),
        cleared: cleared.filter((order) => inBook(order, row)).map((order) => [order.id, orderText(order)]),
      }))
      const stuck = partly ? 0 : openings(rows).length
      const unread = !partly && look.missed.length > 0
      /** 这一份平掉以后撤它的止盈止损；返回没撤掉的张数。没确认平掉的留着护仓。 */
      const tidyBook = async (row: DirectPosition): Promise<number> => {
        const guards = ordersOfBook(look, row).filter((order) => order.guards)
        if (guards.length === 0) return 0
        const until = performance.now() + TIDY_MS
        for (;;) {
          const now = (await direct.positions())?.find(
            (item) => item.instId === row.instId && item.marginMode === row.marginMode && item.leg === row.leg,
          )
          if (now === undefined || dec(now.size).gt(0) !== dec(row.size).gt(0)) break
          if (closed || performance.now() >= until) return guards.length
          await pauseFor(TIDY_POLL_MS)
        }
        const left = await direct.hanging(guards)
        if (left.length === 0) return 0
        await direct.drop(left)
        const still = await direct.hanging(guards)
        bookAlgos(
          accountId,
          left.filter((order) => !still.includes(order)),
        )
        return still.length
      }
      /** 平仓单发出去以后的收尾；要给人看的话是空的就没有。 */
      const tidy = async (list: readonly DirectPosition[]): Promise<Message[]> => {
        const guards = partly ? 0 : (await Promise.all(list.map(tidyBook))).reduce((sum, count) => sum + count, 0)
        return [
          ...(stuck > 0
            ? [
                /*i18n*/ {
                  id: 'service.trading.openingLeft',
                  message: '还有 {n} 张挂单没撤掉，成交后会重新开仓',
                  values: { n: stuck },
                },
              ]
            : []),
          ...(guards > 0
            ? [
                /*i18n*/ {
                  id: 'service.trading.guardsLeft',
                  message: '还有 {n} 张止盈止损没撤掉',
                  values: { n: guards },
                },
              ]
            : []),
          ...(unread
            ? [
                /*i18n*/ {
                  id: 'service.trading.ordersUnread',
                  message: '交易所的挂单没读全，可能还有没撤掉的，成交后会重新开仓',
                },
              ]
            : []),
        ]
      }
      const current = rows
      const sendAll = async (list: readonly DirectPosition[]): Promise<TradingResult> => {
        const outcomes = await Promise.all(list.map((row) => direct.close(row, wantedOf(row)?.qty)))
        const sent = outcomes.flatMap((outcome, index) =>
          outcome.kind === 'ok' ? [{ instId: list[index]!.instId, id: outcome.data.ordId }] : [],
        )
        if (sent.length > 0)
          claimed.waits.push(
            waitFor(async () =>
              (await Promise.all(sent.map(({ instId, id }) => direct.ended(instId, id)))).every((item) => item),
            ),
          )
        return closedEach(
          list.map((row) => ({ leg: row.leg, qty: row.size, marginMode: row.marginMode })),
          outcomes.map(sentDirect),
        )
      }
      if (reverse) {
        const built = gate()
        const closeOpts = target.autoCancel === undefined ? undefined : { autoCancel: target.autoCancel }
        if (rows.length <= 1 || rows.some((row) => row.leg !== 'net'))
          return {
            run: () => hold(built.reverse(accountId, instrument, 'ui', seen, closeOpts)),
            tidy: () => tidy(current),
          }
        // 一份反完再反下一份：两份的单挤在一起，分不清谁的成交
        const results: TradingResult[] = []
        const notes: Message[] = []
        for (const [index, row] of seen.entries()) {
          const result = attempt('cannot reverse', () => built.reverse(accountId, instrument, 'ui', [row], closeOpts))
          results.push(result ?? reject('unknown', NOT_CONFIRMED))
          // 止盈止损撤掉了才反向开，不能等到最后一起收
          if (result?.ok && index < seen.length) notes.push(...(await tidy([rows[index]!])))
          if (result?.ok && result.ids) await waitFor(over(accountId, result.ids))
        }
        const result = closedEach(seen, results)
        const once = notes.filter((note, index) => notes.findIndex((item) => item.id === note.id) === index)
        return { run: () => result, sent: result, tidy: async () => once }
      }
      const holder = estopAccounts().find((item) => item.id === accountId)
      if (partly || down || !exchangeReady(holder) || rows.some((row) => row.qty === null)) {
        const result = withCleared(rows.length === 0 ? none : await sendAll(rows), cleared)
        return { run: () => result, sent: result, tidy: () => tidy(current) }
      }
      const closeOpts = target.autoCancel === undefined ? undefined : { autoCancel: target.autoCancel }
      return {
        run: () => hold(gate().close(accountId, instrument, 'ui', seen, closeOpts)),
        tidy: () => tidy(current),
        // 网关那条路可能已经发出去了几份：再读一次，数量没变的才发
        direct: async () => {
          const now = (await direct.positions())?.filter((row) => row.instrument === instrument)
          if (!now) return reject('unknown', NOT_CONFIRMED)
          const left = now.filter((row) =>
            current.some((old) => old.marginMode === row.marginMode && old.leg === row.leg && old.size === row.size),
          )
          return left.length > 0 ? withCleared(await sendAll(left), cleared) : { ok: true }
        },
      }
    }
    try {
      const accounts = attempt('cannot read accounts', () => estopAccounts()) ?? []
      await Promise.all(
        [...merged].map(async ([key, target]) => {
          const holder = accounts.find((item) => item.id === target.accountId)
          const direct =
            directOf(holder) ??
            // 台账读不出来：照请求里交易所那边的编号找
            (accounts.length === 0 && target.ref ? directByRef(target.ref) : null)
          if (!direct) return
          // 实盘账户没有场所，下不了单；部分平仓、断线平仓是直接发的，不经网关那道检查，在这里一样拦住
          if (holder ? holder.source === 'live' : target.ref?.endsWith(':live')) {
            const blocked = reject('venue', LIVE_CLOSED)
            return void plans.set(key, { run: () => blocked, sent: blocked })
          }
          const taken = await claim(target.accountId, key)
          plans.set(key, taken ? { run: () => taken, sent: taken } : await plan(direct, target))
        }),
      )
      const viaGate = ({ accountId, instrument, autoCancel }: CloseTarget): TradingResult => {
        const blocked = unavailable()
        if (blocked) return blocked
        const closeOpts = autoCancel === undefined ? undefined : { autoCancel }
        return reverse
          ? gate().reverse(accountId, instrument, 'ui', undefined, closeOpts)
          : gate().close(accountId, instrument, 'ui', undefined, closeOpts)
      }
      const compose = (results: ReadonlyMap<string, TradingResult>): unknown => {
        const legs = [...merged].map(([key, { accountId, instrument }]) => {
          const result = results.get(key)!
          return {
            result,
            leg: {
              accountId,
              instrument,
              ok: result.ok,
              message: result.ok
                ? (result.message ?? /*i18n*/ { id: 'execution.position.closed', message: '已平仓' })
                : result.message,
              ...(plans.get(key)?.skipped ? { skipped: true as const } : {}),
              // 要重新确认的，带上现在的数
              ...(!result.ok && result.ask ? { ask: result.ask } : {}),
            },
          }
        })
        if (!flattening) return legs[0]!.result
        const whole = flattened(legs.map(({ leg }) => leg))
        if (!whole.ok) return whole
        const unrecorded = legs.some(({ result }) => result.ok && result.unrecorded)
        const left = legs.flatMap(({ result }) => (result.ok && result.leftover ? [result.message!] : []))
        const notes = left.length > 0 ? left : unrecorded ? [UNRECORDED] : []
        return {
          ...whole,
          ...(notes.length > 0 ? { message: joined(notes) } : {}),
          ...(unrecorded ? { unrecorded } : {}),
          ...(left.length > 0 ? { leftover: true } : {}),
        }
      }
      const results = new Map<string, TradingResult>()
      let composed: unknown
      const answer = attempt('cannot record the close', () =>
        runWrite(op, params, () => {
          for (const [key, target] of merged) results.set(key, plans.get(key)?.run() ?? viaGate(target))
          return (composed = compose(results))
        }),
      ) ?? { ok: false, code: 'ledger' }
      // 整件没记下来，或哪一条因为存储没办成：永续平仓直接发，已经发出去的照实说
      const lostAll = storeFailed(answer) && answer !== composed
      const again = [...merged.keys()].filter(
        (key) =>
          (plans.get(key)?.sent && lostAll) || (plans.get(key)?.direct && (lostAll || storeFailed(results.get(key)))),
      )
      /** 收尾要等平仓单成交，所以在记录以后做；有没撤掉的，写进这一次的回答。 */
      const tidied = async (reply: unknown): Promise<unknown> => {
        let noted = false
        await Promise.all(
          [...merged.keys()].map(async (key) => {
            const result = results.get(key)
            const tidy = plans.get(key)?.tidy
            if (!result || !tidy || !(result.ok || 'ids' in result)) return
            const notes = await tidy()
            if (notes.length === 0) return
            noted = true
            const message = joined([...(result.message ? [result.message] : [SENT]), ...notes])
            results.set(key, result.ok ? { ...result, message, leftover: true } : { ...result, message })
          }),
        )
        return noted ? compose(results) : reply
      }
      if (again.length === 0) return answer === composed ? await tidied(answer) : answer
      await Promise.all(
        [...merged.keys()].map(async (key) => {
          const planned = plans.get(key)
          if (!again.includes(key)) {
            if (lostAll || !results.has(key)) results.set(key, answer as TradingResult)
            return
          }
          const result = planned!.sent ?? (await planned!.direct!())
          results.set(key, result.ok ? { ...result, message: UNRECORDED, unrecorded: true } : result)
        }),
      )
      return await tidied(compose(results))
    } finally {
      for (const { waits, free } of claims.values()) void Promise.all(waits).then(free, free)
    }
  }
  const fillsUnread = (account: string) =>
    isUnread(
      (ledger.queryAll({ kind: 'reconcileRuns', account, order: 'desc' }) as ReconcileRun[]).find(
        (run) => run.layer === 'trades',
      ),
    )

  type WriteOp = Exclude<
    TradingRequestOp,
    | 'order.check'
    | 'position.preview'
    | 'risk.estop'
    | CloseOp
    | 'risk.probe'
    | 'margin.setting'
    | 'margin.estimate'
    | 'margin.account'
    | 'limitup.scan'
    | 'limitup.review'
    | 'limitup.confirm'
  >
  /** 写命令：参数的形状是 op 表里 zod 校验过的那个，查表执行（不在这里按角色分支）。 */
  const writes: { [Op in WriteOp]: (p: TradingOpParams<Op>) => unknown } = {
    'order.place': (p) => gate().place(p.request, 'ui'),
    'order.amend': (p) => gate().amend(p.order, p.patch, 'ui'),
    'order.cancel': (p) => gate().cancel(p.order, 'ui', undefined, p.replacing),
    'order.cancelAll': (p) =>
      gate().cancelAll(p.account, p.instrument, 'ui', {
        ...(p.side ? { side: p.side } : {}),
        ...(p.kind ? { kind: p.kind } : {}),
        ...(p.orders ? { orders: p.orders } : {}),
      }),
    'protection.set': ({ account, instrument, cid: _cid, ...protection }) =>
      gate().setProtection(account, instrument, protection, 'ui'),
    'order.brackets': (p) =>
      gate().setBrackets(
        p.order,
        {
          ...(p.takeProfit !== undefined ? { takeProfit: p.takeProfit } : {}),
          ...(p.stopLoss !== undefined ? { stopLoss: p.stopLoss } : {}),
          ...(p.autoStop !== undefined ? { autoStop: p.autoStop } : {}),
          ...(p.takeProfitTrigger !== undefined ? { takeProfitTrigger: p.takeProfitTrigger } : {}),
          ...(p.stopLossTrigger !== undefined ? { stopLossTrigger: p.stopLossTrigger } : {}),
          ...(p.nativeAttach !== undefined ? { nativeAttach: p.nativeAttach } : {}),
        },
        'ui',
      ),
    'margin.set': (p) =>
      p.change.kind === 'leverage'
        ? gate().setLeverage(p.change.account, p.change.instrument, p.change.leverage, 'ui')
        : gate().setMarginMode(p.change.account, p.change.instrument, p.change.mode, 'ui'),
    'strategy.paper.start': (p) =>
      strategies?.start(p.input) ??
      reject('ledger', /*i18n*/ { id: 'service.trading.starting', message: '交易模块还在启动，稍后再试' }),
    'strategy.paper.stop': (p) =>
      strategies?.stop(p.instance) ??
      reject('ledger', /*i18n*/ { id: 'service.trading.starting', message: '交易模块还在启动，稍后再试' }),
    'account.paper.open': (p) => gate().openPaperAccount(p.input),
    'account.paper.reset': (p) => gate().resetPaperAccount(p.account),
    'account.paper.settings': (p) => gate().updatePaperSettings(p.account, p.input),
    'account.replay.open': (p) => gate().openReplayAccount(p.input),
    'account.replay.resume': (p) => gate().resumeReplayAccount(p.account),
    'account.replay.finish': (p) => gate().finishReplayAccount(p.account),
    'account.replay.delete': (p) => gate().deleteReplayRecord(p.account),
    'account.replay.dismiss': () => {
      gate().dismissEnded()
      return { ok: true } satisfies TradingResult
    },
    'pending.submit': (p) =>
      p.request
        ? gate().submitPending(p.request, p.note, p.agent)
        : gate().submitPendingMargin(p.margin as MarginChange, p.note, p.agent),
    'pending.accept': (p) => gate().acceptPending(p.id),
    'pending.reject': (p) => gate().rejectPending(p.id, p.reason),
    'lock.set': (p) => setLock(p.locked),
    'risk.action': (p) => asRisk(gate().risk.action(p.action as RiskAction)),
    'risk.reset': () => {
      gate().risk.reset()
      return { ok: true } satisfies TradingResult
    },
    'ledger.annotate': (p): TradingResult => {
      const written = ledger.action(
        {
          type: 'trade.annotate',
          id: p.trade,
          ...(p.note !== undefined ? { note: p.note } : {}),
          ...(p.playbookId !== undefined ? { playbookId: p.playbookId } : {}),
        },
        'ui',
      )
      return written.ok ? { ok: true } : { ok: false, code: 'ledger', message: written.message }
    },
    'limitup.settings': (p) => plans().saveSettings(p.settings),
    'limitup.rule.save': (p) => plans().saveRule(p.rule),
    'limitup.rule.remove': (p) => plans().removeRule(p.rule),
    'limitup.discard': (p) => plans().discard(p.drafts),
  }

  /** 正在取价的确认，按 cid 记：同一个 cid 又到一次就等它写完，由去重给同一个结果。 */
  const confirming = new Map<string, Promise<unknown>>()

  /** 打板唯一的下单路：先取最新的行情与表（可以等），再在一个写命令里核对、下单。 */
  async function confirmLimitUp(params: TradingOpParams<'limitup.confirm'>, call: TradingCall): Promise<unknown> {
    const { items, pass } = params
    // 号在取价以前就用掉：同时到的第二次确认拿不到；号里没有的草稿、对不上的版本不去取价
    const seen = unavailable() ? null : plans().redeem(pass, call.connection)
    const known = items.filter((item) => seen?.get(item.draft) === item.version).map((item) => item.draft)
    const fresh: LimitUpFresh = known.length > 0 ? await plans().prepare(known, call.signal) : new Map()
    // 取价的工夫里连接断了：人已经看不到结果，不下。这一行到进网关之间没有等待
    if (call.signal.aborted)
      return reject('invalid', /*i18n*/ { id: 'service.limitUp.disconnected', message: '确认途中连接断了，没有下单' })
    const result = runWrite('limitup.confirm', params, () => plans().confirm(items, fresh, seen))
    if ((result as { ok: boolean }).ok === false) limitUp?.reload()
    return result
  }

  function commandAccount(op: TradingRequestOp, rawParams: unknown) {
    const p = rawParams as {
      account?: string
      order?: string
      id?: string
      request?: { account?: string } | null
      change?: { account?: string }
      margin?: { account?: string } | null
    }
    const item = op === 'pending.accept' ? gateway?.store.state.pending.find((entry) => entry.id === p.id) : undefined
    const pending = item?.kind === 'margin' ? item.change.account : item?.request.account
    const order =
      p.order === undefined
        ? undefined
        : (ledger.queryAll({ kind: 'orders' }) as Order[]).find((item) => item.id === p.order)
    return p.account ?? p.request?.account ?? p.change?.account ?? p.margin?.account ?? order?.accountId ?? pending
  }

  /** 回放写命令先撮合到页面确认的那一刻。急停、锁、别的账户不等。 */
  function touchesReplay(op: TradingRequestOp, rawParams: unknown): boolean {
    if (!gateway || unavailable() || (op.startsWith('account.replay.') && op !== 'account.replay.finish'))
      return op === 'account.replay.open' || op === 'account.replay.resume'
    const id = commandAccount(op, rawParams)
    return (ledger.queryAll({ kind: 'accounts' }) as Account[]).some(
      (account) => account.source === 'replay' && account.id === id,
    )
  }

  /** 没撮合到页面播到的那一刻（行情取不到）：这时改单、撤单会改到过去，不执行。结束回放交易照常。 */
  const lagging = (op: TradingRequestOp) =>
    op === 'account.replay.finish'
      ? null
      : reject(
          'venue',
          /*i18n*/ {
            id: 'service.trading.replayBehind',
            message: '回放的成交数据还没取到现在这一刻，这次操作没有执行：检查网络，稍后再试',
          },
        )

  function request(op: TradingRequestOp, rawParams: unknown, call: TradingCall): Promise<unknown> {
    // 排队要在这里马上排上，不能先等别的：后到的「已播到」不能抢到这个命令前面
    if (roleAllows(call.role, op) && op in writes && touchesReplay(op, rawParams))
      return scope.replays.matching.turn((caughtUp) => execute(op, rawParams, call, caughtUp ? null : lagging(op)))
    return execute(op, rawParams, call, null)
  }

  async function execute(
    op: TradingRequestOp,
    rawParams: unknown,
    call: TradingCall,
    refused: TradingResult | null,
  ): Promise<unknown> {
    if (!roleAllows(call.role, op)) throw new WireError('forbidden', `${call.role} 角色不能调 ${op}`)
    await ready
    if (op === 'strategy.paper.start') {
      // 引擎第一次加载要等一会儿：等之前先把排着的成交记完，等的时候新来的由下面再清一次。
      flushReports()
      await preparePine()
    }
    // 急停不清队：排着的再多也不能让落锁、撤单等（startEstop）
    if (op === 'risk.estop') return startEstop(rawParams as Params)
    if (op.startsWith('order.') || op === 'protection.set' || op === 'pending.accept' || closesPosition(op)) {
      const halted = gateway?.stoppedFor(commandAccount(op, rawParams))
      if (halted) return halted
    }
    // 所有别的请求的入口：新加的操作不用自己记得。平仓不能被存储拦下，写不进去的照样留着重写
    if (closesPosition(op)) attempt('cannot book reports before closing', flushReports)
    else flushReports()
    if (op === 'position.preview') return previewClose((rawParams as TradingOpParams<'position.preview'>).targets)
    if (op === 'order.check') {
      const down = unavailable()
      return down ?? gate().check((rawParams as TradingOpParams<'order.check'>).request)
    }
    if (op === 'risk.probe') {
      const { account, limit } = rawParams as TradingOpParams<'risk.probe'>
      const down = unavailable()
      if (down) return down
      const status = gate().risk.probe(account, { ...limit, lossThreshold: limit.lossThreshold ?? null })
      const answer: RiskProbeResult | TradingResult =
        status === null
          ? reject('account', /*i18n*/ { id: 'service.trading.noAccount', message: '没有这个账户' })
          : { ok: true, status }
      return answer
    }
    if (op === 'margin.setting') {
      const { account, instrument } = rawParams as TradingOpParams<'margin.setting'>
      const answer: MarginSettingResult | TradingResult = unavailable() ?? {
        ok: true,
        setting: gate().margin.setting(account, instrument),
      }
      return answer
    }
    if (op === 'margin.estimate') {
      const down = unavailable()
      if (down) return down
      const { request, margin } = rawParams as TradingOpParams<'margin.estimate'>
      const estimate = await gate().margin.estimate(request, margin)
      const answer: MarginEstimateResult | TradingResult = 'ok' in estimate ? estimate : { ok: true, estimate }
      return answer
    }
    if (op.startsWith('limitup.') && !unavailable() && !limitUp)
      return reject('ledger', /*i18n*/ { id: 'service.trading.starting', message: '交易模块还在启动，稍后再试' })
    if (op === 'limitup.scan') {
      const down = unavailable()
      if (down) return down
      await plans().scan((rawParams as TradingOpParams<'limitup.scan'>).rule)
      return { ok: true } satisfies TradingResult
    }
    if (op === 'limitup.review')
      return unavailable() ?? plans().review((rawParams as TradingOpParams<'limitup.review'>).drafts, call.connection)
    if (op === 'limitup.confirm') {
      const params = rawParams as TradingOpParams<'limitup.confirm'>
      while (confirming.has(params.cid)) await confirming.get(params.cid)?.catch(() => {})
      const running = confirmLimitUp(params, call).finally(() => confirming.delete(params.cid))
      confirming.set(params.cid, running)
      return running
    }
    if (closesPosition(op)) {
      const { cid } = rawParams as { cid: string }
      const known = closes.get(cid)
      if (known) await known.catch(() => {})
      const running = closeOut(op, rawParams as Params, refused).finally(() => closes.delete(cid))
      closes.set(cid, running)
      return running
    }
    const handler = writes[op as WriteOp] as (p: unknown) => unknown
    const result = runWrite(op, rawParams as Params, () => refused ?? handler(rawParams))
    if (op === 'protection.set' && gateway && result && typeof result === 'object') {
      const completed = gateway.protectionCompletion(result as ReturnType<ExecutionGateway['setProtection']>)
      if (completed) {
        const final = await completed
        store.intents.finish((rawParams as { cid: string }).cid, JSON.stringify(final))
        return final
      }
    }
    if (op === 'order.cancel' && (result as TradingResult).ok) {
      const id = (rawParams as TradingOpParams<'order.cancel'>).order
      const parent = ledger.orderById(id)
      if (parent?.slice && isLive(parent)) {
        const ended = over(parent.accountId, [id])
        await waitFor(ended)
        if (!ended())
          return reject(
            'unknown',
            /*i18n*/ { id: 'service.trading.algoPending', message: '停止请求已发送，父单状态待核实' },
          )
      }
    }
    if (op.startsWith('limitup.') && (result as { ok: boolean }).ok === false) limitUp?.reload()
    return result
  }

  // ---- 流 ----

  function stream(op: Parameters<TradingHost['stream']>[0], rawParams: unknown, call: TradingStreamCall): () => void {
    if (!roleAllows(call.role, op)) throw new WireError('forbidden', `${call.role} 角色不能调 ${op}`)
    const params = rawParams as Params
    let stop: () => void = () => {}
    let stopped = false
    ready
      .then(() => {
        if (stopped) return
        try {
          stop = start(op, params, call)
        } catch (error) {
          call.fail(error)
        }
      })
      .catch((error: unknown) => call.fail(error))
    return () => {
      stopped = true
      stop()
    }
  }

  function start(op: Parameters<TradingHost['stream']>[0], params: Params, call: TradingStreamCall) {
    switch (op) {
      case 'ledger.watch':
        return watchLedger(params.since as number | undefined, call)
      case 'trading.watch':
        return watchTrading(call)
      case 'risk.watch':
        return watchRisk(call)
      case 'margin.watch':
        return watchMargin(params.account as string, call)
      case 'account.quote.watch':
        return watchQuotes(params.account as string, params.instruments as string[], call)
      case 'limitup.watch':
        return watchLimitUp(call)
    }
  }

  function watchLedger(since: number | undefined, call: TradingStreamCall): () => void {
    let rev = since ?? 0
    // 没带 since 的首订阅：先 reset 清掉客户端的旧镜像，再推全量（不含墓碑）
    const fresh = since === undefined
    // 首次推送（含带 since 的重订）一定以 synced 收尾，哪怕没有增量；之后无变化的通知不推
    let sent = false
    const push = () => {
      const initial = !sent
      if (store.status().state !== 'ok') {
        // 库读不出来、没有数据可推：首订阅契约照旧（reset 后 synced），带旧镜像重连的客户端也据此清空
        if (initial) {
          sent = true
          call.data([{ type: 'reset' }, { type: 'synced', rev: 0 }] satisfies LedgerWatchItem[])
        }
        return
      }
      const full = fresh && initial
      const found = store.since(rev)
      const records = found.records.filter(
        (item) => !full || item.record.deletedAt === null || item.record.deletedAt === undefined,
      )
      if (!initial && records.length === 0) return
      const items: LedgerWatchItem[] = []
      if (full) items.push({ type: 'reset' })
      for (const { kind, record } of records) items.push({ type: 'record', kind, record })
      rev = found.rev
      items.push({ type: 'synced', rev })
      sent = true
      for (let index = 0; index < items.length; index += LEDGER_CHUNK)
        call.data(items.slice(index, index + LEDGER_CHUNK))
    }
    push()
    ledgerWatchers.add(push)
    return () => void ledgerWatchers.delete(push)
  }

  function watchTrading(call: TradingStreamCall): () => void {
    let last = ''
    const push = () => {
      const state = buildState()
      const text = JSON.stringify(state)
      if (text === last) return
      last = text
      call.data([{ kind: 'state', state } satisfies TradingWatchItem])
    }
    const onEvent = (event: Extract<TradingWatchItem, { kind: 'event' }>) => call.data([event])
    push()
    listeners.add(push)
    eventListeners.add(onEvent)
    return () => {
      listeners.delete(push)
      eventListeners.delete(onEvent)
    }
  }

  function watchLimitUp(call: TradingStreamCall): () => void {
    let last = ''
    const push = () => {
      if (!limitUp || store.status().state !== 'ok') return
      const state = limitUp.state()
      const body = JSON.stringify(state)
      if (body === last) return
      last = body
      call.data([state])
    }
    push()
    listeners.add(push)
    return () => void listeners.delete(push)
  }

  function watchRisk(call: TradingStreamCall): () => void {
    const sent = new Map<string, string>()
    const push = () => {
      const built = gateway
      if (!built || store.status().state !== 'ok') return
      const items: RiskWatchItem[] = []
      for (const account of ledger.queryAll({ kind: 'accounts' }) as { id: string; archivedAt: number | null }[]) {
        if (account.archivedAt !== null) continue
        const full = built.risk.view(account.id)
        if (full === null) continue
        const view: RiskView = {
          accountId: full.accountId,
          enforced: full.enforced,
          limits: full.limits,
          evaluation: {
            statuses: full.evaluation.statuses,
            incomplete: full.evaluation.incomplete,
            today: {
              pnl: full.evaluation.pnl.total.toFixed(),
              currency: full.evaluation.pnl.currency,
              basis: full.evaluation.pnl.basis,
              baselineTime: full.evaluation.pnl.baselineTime,
              baselineFromMidnight: full.evaluation.pnl.baselineFromMidnight,
              realized: full.evaluation.pnl.realized.toFixed(),
              floating: full.evaluation.pnl.floating.toFixed(),
              fees: full.evaluation.pnl.fees.toFixed(),
              funding: full.evaluation.pnl.funding.toFixed(),
              fundingReceived: full.evaluation.pnl.fundingReceived.toFixed(),
              fundingPaid: full.evaluation.pnl.fundingPaid.toFixed(),
              other: full.evaluation.pnl.other.toFixed(),
              missing: [...full.evaluation.pnl.missing],
              tradeCount: full.evaluation.tradeCount,
              missingPrices: full.evaluation.pnl.missingPrices,
              otherCurrency: full.evaluation.pnl.otherCurrency,
            },
          },
          lock: full.lock,
          pending: full.pending,
          history: full.history,
          status: full.status,
        }
        const text = JSON.stringify(view)
        if (sent.get(account.id) === text) continue
        sent.set(account.id, text)
        items.push({ account: account.id, view })
      }
      if (items.length > 0) call.data(items)
    }
    push()
    listeners.add(push)
    return () => void listeners.delete(push)
  }

  /** 快照由网关算、由网关定什么时候推；网关还在启动时等它好了再接上。 */
  function watchMargin(account: string, call: TradingStreamCall): () => void {
    let stop: (() => void) | null = null
    const attach = () => {
      if (stop || !gateway || store.status().state !== 'ok') return
      stop = gateway.margin.watch(account, (view) => call.data([{ account, view } satisfies MarginWatchItem]))
    }
    attach()
    listeners.add(attach)
    return () => {
      listeners.delete(attach)
      stop?.()
    }
  }

  function watchQuotes(account: string, instruments: string[], call: TradingStreamCall): () => void {
    const sent = new Map<string, string | null>()
    const push = () => {
      const built = gateway
      if (!built) return
      const items: [string, string | null][] = []
      for (const instrument of instruments) {
        const price = built.ownQuote(account, instrument) ?? null
        if (sent.has(instrument) && sent.get(instrument) === price) continue
        sent.set(instrument, price)
        items.push([instrument, price])
      }
      if (items.length > 0) call.data(items)
    }
    push()
    const stopPrices = watchPrices(
      createReplayPort(scope, options.replayVenues, (instrument) => specs.get(instrument) ?? null),
      instruments,
      push,
    )
    listeners.add(push)
    return () => {
      stopPrices()
      listeners.delete(push)
    }
  }

  // ---- 引擎的下单意图（#1490，ADR 0042 第 1 条） ----

  function accountFor(label: string, action?: { instance: string; intent: EngineOrderIntent }) {
    const accounts = ledger.queryAll({ kind: 'accounts' }) as Account[]
    const active = (account: Account) =>
      account.archivedAt === null && (account.source !== 'replay' || gateway?.replayAccount()?.id === account.id)
    // 失效的编号也不能回落到同名账户。
    const exact = accounts.find((item) => item.id === label)
    if (exact) return active(exact) ? exact : null
    const matches = accounts.filter((item) => item.name === label && active(item))
    if (matches.length <= 1) return matches[0]
    if (!action) return null
    const { instance, intent } = action
    // 只在同名时查归属。开仓不能从历史委托推断目标账户。
    let owned: Account[]
    if (intent.type === 'order.submit') {
      if (!intent.reduce_only) return null
      const owners = new Set<string>()
      for (const row of gate().engineBook(instance)) owners.add(row.order.accountId)
      owned = matches.filter((account) => owners.has(account.id))
    } else {
      owned = matches.filter((account) => gate().engineOrderId(account.id, instance, intent.client_order_id) !== null)
    }
    return owned.length === 1 ? owned[0] : null
  }

  const CODE_CHECK: Record<string, EngineOrderCheck> = {
    locked: 'lock',
    risk: 'account_limit',
    venue: 'venue',
    margin: 'margin',
    invalid: 'invalid',
    instance: 'instance',
    account: 'venue',
  }
  const checkOf = (failure: { code: string; rule?: string }): EngineOrderCheck =>
    (ENGINE_ORDER_CHECKS as readonly string[]).includes(failure.rule ?? '')
      ? (failure.rule as EngineOrderCheck)
      : (CODE_CHECK[failure.code] ?? 'unknown')

  const engineOrders: EngineOrderGateway = {
    // 桥转发 instance.resume 之前问（#1494）：网关还没准备好时算锁着，同 buildState 里的 locked。
    locked: () => gateway === null || gateway.isLocked(),
    gated: (label) => {
      const account = accountFor(label)
      return gateway !== null && account != null && gateway.venues().some((item) => item.source === account.source)
    },
    watch: (listener) => feed.watch(listener),
    backlog: (since) => feed.backlog(since),
    // 引擎回执的 reason 只给外部引擎（Nautilus 桥）看，不进界面：保持中文源文，不走消息描述符。
    handle(intent: EngineOrderIntent, instance): EngineOrderReply {
      const refuse = (check: EngineOrderCheck, reason: string): EngineOrderReply => ({
        v: intent.v,
        type: 'order.reject',
        client_order_id: intent.client_order_id,
        reason,
        check,
      })
      flushReports()
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 回给外部引擎或存进台账备注的文字，不进界面
      if (!instance) return refuse('instance', '服务的最近一帧里没有这个实例')
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 回给外部引擎或存进台账备注的文字，不进界面
      if (gateway === null || unavailable()) return refuse('unknown', '服务的下单网关还没准备好')
      const account = accountFor(instance.account, { instance: instance.id, intent })
      if (account === null)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 回给外部引擎的原因，不进界面
        return refuse('venue', '账户已失效或有多个同名账户，请指定有效的账户编号')
      // 账户在台账里没有，或它的来源没有场所（OKX 实盘等，场所归 #407）：一律拒，不假装能下
      if (!account || !gateway.venues().some((item) => item.source === account.source))
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 回给外部引擎或存进台账备注的文字，不进界面
        return refuse('venue', `这个账户的场所还没接（#407）：账户 ${instance.account} 的引擎单暂时不能下`)
      const halted = gateway.stoppedFor(account.id)
      if (halted) return refuse('venue', halted.message.message)
      // 引擎的回执是当场给的，不能排队等撮合跟上：没跟上就拒，免得改到、撤到已经放过去的行情
      if (account.source === 'replay' && !scope.replays.matching.settled())
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 回给外部引擎的原因，不进界面
        return refuse('venue', '回放的成交数据还没取到现在这一刻，稍后再试')
      const call = {
        instance: instance.id,
        state: instance.state,
        limits: instance.limits,
        clientOrderId: intent.client_order_id,
        ...(intent.type === 'order.submit' ? { reduceOnly: intent.reduce_only } : {}),
      }
      const cid = `engine|${intent.type}|${stable([account.id, instance.id, intent])}`
      let outcome: unknown
      if (intent.type === 'order.submit') {
        const request = {
          account: account.id,
          instrument: intent.instrument,
          side: intent.side,
          type: intent.order_type,
          qty: intent.qty,
          ...(intent.price === undefined ? {} : { price: intent.price }),
          ...(intent.stop_price === undefined ? {} : { stopPrice: intent.stop_price }),
          // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 回给外部引擎或存进台账备注的文字，不进界面
          comment: `引擎 ${instance.id}`,
        }
        outcome = runWrite('engine.order', { cid }, () => gate().place(request, 'engine', call))
      } else {
        const orderId = gate().engineOrderId(account.id, instance.id, intent.client_order_id)
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 回给外部引擎或存进台账备注的文字，不进界面
        if (orderId === null) return refuse('unknown', '这个实例名下没有这个委托号的单')
        if (intent.type === 'order.amend') {
          const patch = {
            ...(intent.qty === undefined ? {} : { qty: intent.qty }),
            ...(intent.price === undefined ? {} : { price: intent.price }),
            ...(intent.stop_price === undefined ? {} : { stopPrice: intent.stop_price }),
          }
          const amend = () => gate().amend(orderId, patch, 'engine', call)
          if (intent.request_id !== undefined) {
            const action = stable([orderId, intent.request_id])
            outcome = runWrite('engine.order', { cid: `engine|amend|${action}`, patch }, amend)
          } else {
            // 旧帧没有动作号，只有委托仍停在这次改单后的版本时，重发才算同一次。
            const key = () => `${cid}|${orderId}|${ledger.orderById(orderId)?.rev}`
            const before = key()
            outcome = runWrite('engine.order', { cid: before }, () => {
              const result = amend()
              const after = key()
              if (result.ok && after !== before) {
                store.intents.start(after, 'engine.order', '{}', now())
                store.intents.finish(after, JSON.stringify(result))
              }
              return result
            })
          }
        } else outcome = runWrite('engine.order', { cid }, () => gate().cancel(orderId, 'engine', call))
        if ((outcome as { ok?: boolean }).ok === true)
          return { v: intent.v, type: 'order.ack', client_order_id: intent.client_order_id, venue_order_id: orderId }
      }
      const result = outcome as { ok?: boolean; id?: string; code?: string; message?: Message; rule?: string }
      if (result.ok === true && result.id)
        return { v: intent.v, type: 'order.ack', client_order_id: intent.client_order_id, venue_order_id: result.id }
      return refuse(
        checkOf({ code: result.code ?? 'unknown', rule: result.rule }),
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 回给外部引擎的原因，不进界面
        result.message === undefined ? '网关没有说原因' : messageText(result.message),
      )
    },
  }

  return {
    host: { request: request as TradingHost['request'], stream },
    engineOrders,
    reports,
    addSpecs(list) {
      for (const spec of list) if (!specs.has(spec.ref)) engineSpecs.set(spec.ref, spec)
    },
    onEstop(listener) {
      estopListeners.add(listener)
      return () => estopListeners.delete(listener)
    },
    ready,
    status: () => storageStatus(),
    ...(options.testing ? { corruptKey: (key: string, text: string) => store.kv.setItem(key, text) } : {}),
    close() {
      if (closed) return
      // 排着的成交先写完再关：交易所只补得回最近 500 笔，丢了就对不上
      flushReports()
      closed = true
      strategies?.close()
      limitUp?.close()
      stopTick?.()
      stopGateway?.()
      ledgerSubscription.unsubscribe()
      clearTimeout(reportTimer)
      listeners.clear()
      ledgerWatchers.clear()
      eventListeners.clear()
      ledger.close()
      store.close()
    },
  }

  function storageStatus(): StoreStatus {
    return store.status()
  }
}
