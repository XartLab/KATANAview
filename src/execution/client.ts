// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 命令被拒、没连上时的回执文字，和服务回的拒绝说明同一类（服务那边的原文也是中文、不随界面语言变），由调用处原样显示 */
import { isDirectExchange } from '@katanaview/ledger'
import { createStore } from '@tanstack/react-store'
import { request } from '@katanaview/market/wire/remote'
import { WireError } from '@katanaview/market/wire/protocol'
import { type Channel, type ChannelHandlers, type Link } from '@katanaview/market/wire/link'
import type {
  LimitUpConfirmResult as WireLimitUpConfirmResult,
  LimitUpReviewResult as WireLimitUpReviewResult,
  LimitUpRule,
  LimitUpSettings,
  LimitUpState as WireLimitUpState,
} from '@katanaview/market/wire/limit-up'
import {
  type CloseAsk,
  type CloseBook,
  type ClosePreview,
  type SpotSale,
  type LedgerWatchItem,
  type MarginChangeInput,
  type AccountMarginView,
  type MarginWatchItem,
  type MarginEstimateResult as WireMarginEstimateResult,
  type MarginSettingResult as WireMarginSettingResult,
  type OrderRequestInput,
  type PendingExecution,
  type RejectCode,
  type PaperAccountInput,
  type PaperStrategy,
  type PaperSettingsInput,
  type ReplayAccountInput,
  type RiskActionInput,
  type RiskProbeResult as WireRiskProbeResult,
  type RiskResult as WireRiskResult,
  type RiskView as WireRiskView,
  type RiskWatchItem,
  type TradingOpInput,
  type EstopResult,
  type TradingRequestOp,
  type TradingResult,
  type TradingState as WireTradingState,
  type TradingWatchItem,
  type QuoteWatchItem,
} from '@katanaview/market/wire/trading'
import {
  MIRROR_KINDS,
  type Account,
  exitLegOf,
  type Changes,
  type InstrumentInput,
  type InstrumentKind,
  type Ledger,
  type Leg,
  type MirrorWriter,
  type Money,
  type Order,
  type TriggerPxType,
  dec,
  isPerpRef,
  rowsByBook,
} from '@katanaview/ledger'
import { confirmPlayed } from '../connections/sources/replay-confirm'
import { isServiceId, SERVICE_PREFIX } from '../connections/sources/service-sources'
import { translateDeep, type Translated } from '../i18n/translate-message'
import { log } from '../logging/log'
import type { GuardIntent, OrderGuard } from './order-guard'

// 前端的执行客户端（决策记录 0029 第 5 节）：前端只剩两件事，显示，和发意图。
// - 发：下单、改单、撤单、平仓、交易锁、风控设置、回放交易的开续结束、待确认的接受与拒绝……全是线路上的命令（TRADING_OPS），
//   每条带一个 cid，服务按它去重，所以断线重发不会下两张单；回答是服务算好的 { ok, code, message }。没有任何前端里的网关或场所，
//   服务没连上就回「未连接本机服务」，不兜底。
// - 显示：台账里服务拥有的记录（回放、模拟、实盘账户的委托与成交）经 ledger.watch 进台账的只读镜像（面板读台账的方式不变）；
//   交易锁、待确认队列、回放账户、风控读数、账户自己的行情经 trading.watch / risk.watch / account.quote.watch 填进 store。
// 不碰 React 与 DOM。面板读的入口名沿用原来的网关（place、close、positions……），只是命令返回 Promise。

/** 服务回的结果里的消息描述符在 send 里翻成了字符串（translateDeep）：下游收到的文字是界面语言的字符串。 */
export type ExecutionResult = Translated<TradingResult>
export type TradingState = Translated<WireTradingState>
export type RiskResult = Translated<WireRiskResult>
export type RiskView = Translated<WireRiskView>
export type RiskProbeResult = Translated<WireRiskProbeResult>
export type MarginSettingResult = Translated<WireMarginSettingResult>
export type MarginEstimateResult = Translated<WireMarginEstimateResult>
export type LimitUpState = Translated<WireLimitUpState>
export type LimitUpReviewResult = Translated<WireLimitUpReviewResult>
export type LimitUpConfirmResult = Translated<WireLimitUpConfirmResult>
export type OrderRequest = OrderRequestInput
/** 有效期（网关校验账户的场所支不支持）。 */
export type Tif = NonNullable<OrderRequestInput['tif']>
export type { PaperAccountInput, PaperSettingsInput, PendingExecution, ReplayAccountInput }

/** 全平里每一条（账户，品种）的结果。 */
export type FlattenLeg = {
  accountId: string
  instrument: string
  ok: boolean
  message: string
  /** OKX 现货：不替人卖，跳过。 */
  skipped?: true
  ask?: CloseAsk
}
/** 平仓、反手指明的那几份，和现货要卖多少；不给就是现在看到的全部。 */
export type CloseWhat = { books?: CloseBook[]; spot?: SpotSale; autoCancel?: boolean }
export type FlattenResult = ExecutionResult & { legs?: FlattenLeg[] }

/** 一个账户在一个品种上的持仓，连最新价和浮动盈亏；从台账（本机与镜像）和账户自己的行情算出来，保证金读数不在这里（见 margin.setting）。 */
/** 一份快照停在 at：已经停着的照它原来停的那一刻。 */
const stoppedView = (view: AccountMarginView, at: number): AccountMarginView => ({
  ...view,
  priceStoppedAt: view.priceStoppedAt ?? at,
  positions: view.positions.map((row) => ({ ...row, priceStoppedAt: row.priceStoppedAt ?? at })),
  holdings: view.holdings.map((row) => ({ ...row, priceStoppedAt: row.priceStoppedAt ?? at })),
})

export type PositionView = {
  accountId: string
  instrument: string
  /** OKX 的永续：全仓、逐仓各一行。 */
  leg: Leg
  mode?: 'cross' | 'isolated'
  /** 有符号：多头正、空头负。 */
  qty: string
  avgPrice: string | null
  realizedPnl: Money[]
  fees: Money[]
  /** 回放到的最新价；没有就是 null，浮动盈亏也是 null（不猜）。 */
  last: string | null
  unrealized: Money | null
  /** 浮动盈亏按的价停在哪一刻；还在走是 null。 */
  stoppedAt: number | null
}

export type ExecutionState = {
  /** 每次变化加一，面板订阅它（行情价的变化另算，见 quoteVersion）。 */
  version: number
  /** 账户自己的行情每变一次加一：只有显示最新价的地方订阅。 */
  quoteVersion: number
  /** 跟本机服务的链路连着、并且这条连接上已经收到过交易状态。 */
  connected: boolean
  /** 台账镜像首推（以 synced 收尾）已经收到：没收到之前账户表是空的不代表没有账户（#1459 决策 10）。服务换了一份库（epoch 变了）重新等。 */
  ledgerSynced: boolean
  /** 全局交易锁；没收到过状态时是 false（看 connected 判断「不知道」）。 */
  locked: boolean
  lockedAt: number | null
  lockedBy: 'ui' | 'agent' | null
  pending: PendingExecution[]
  paperInstances?: TradingState['paperInstances']
  /** 刚停下来的那次回放交易，用户关掉结果弹窗后清掉。 */
  ended: TradingState['ended']
  /** 现在这一段回放对应的回放账户号（没结束的）与暂停着可以继续的。 */
  replayAccount: string | null
  paused: string[]
  /** 回放账户撮合用的行情现在怎么样（跟得上是 null）。 */
  replayFeed: TradingState['replay']['feed']
  /** 风控设置读不读得出来；storage 是整个交易库的状态（别的进程占着、库损坏……），原因写在 reasons。 */
  riskStatus: 'ok' | 'unreadable'
  storage: TradingState['storage']
  unverified: TradingState['unverified']
  stalled: TradingState['stalled']
  unsentStops: TradingState['unsentStops']
  /** 服务里装配的场所（trading.watch）：哪种来源的账户能下单（#407）。 */
  venues: TradingState['venues']
  /** 每个账户的风控读数（risk.watch）。 */
  risks: Record<string, RiskView>
  /** 有人在看的账户的保证金快照（margin.watch）；null 是服务没有这个账户，没有这一键是还没收到、或断线了。 */
  margins: Readonly<Record<string, AccountMarginView | null>>
}

const initial = (): ExecutionState => ({
  version: 0,
  quoteVersion: 0,
  connected: false,
  ledgerSynced: false,
  locked: false,
  lockedAt: null,
  lockedBy: null,
  pending: [],
  ended: null,
  replayAccount: null,
  paused: [],
  replayFeed: null,
  riskStatus: 'ok',
  storage: { state: 'ok', reasons: [] },
  unverified: [],
  stalled: [],
  unsentStops: [],
  venues: [],
  risks: {},
  margins: {},
})

export type ExecutionHints = {
  /** 品种规格（品种目录来的）：下单前只读，认不得是 null。 */
  specFor: (instrument: string) => InstrumentInput | null
  /** 这一段回放里这个品种开回放账户会按什么撮合（有逐笔是 tick，没有是 bar）；没在回放是 null。只是开账户表单的提示，实际由服务定。 */
  fidelity: (instrument: string) => 'tick' | 'bar' | null
}

export type ExecutionClientDeps = {
  link: Link
  /** 前端的台账：镜像并进它。一本台账只能有一个执行客户端。 */
  ledger: Ledger
  hints?: ExecutionHints
  /** 会按实时价成交的单发出去以前先问（图在回放时拦下，order-guard.ts）；不给就不问。回放账户的单不问。 */
  guard?: OrderGuard
  newCid?: () => string
  /** 命令发出后连接断了：等链路回来多久，再用同一个 cid 重发一次（服务按 cid 去重，不会下两张）。默认 8 秒。 */
  resendWaitMs?: number
}

/** 给止盈止损设价与触发价类型：价 null 撤，不给不动；类型不给不动。 */
export type LegsInput = {
  takeProfit?: string | null
  stopLoss?: string | null
  autoStop?: import('@katanaview/ledger').AutoStop | null
  takeProfitTrigger?: TriggerPxType
  stopLossTrigger?: TriggerPxType
}

const NOT_CONNECTED = '未连接本机服务，不能下单'
const reject = (code: RejectCode, message: string): ExecutionResult => ({ ok: false, code, message })
const INVERSE_UNSUPPORTED = '币本位合约的盈亏还算不准，回放和模拟盘暂不能开这类合约的单（线性合约和现货不受影响）'

const CODE_OF_ERROR: Record<string, RejectCode> = {
  invalid_request: 'invalid',
  forbidden: 'actor',
  unavailable: 'venue',
  rate_limited: 'venue',
}

/** 线路上的错误帧（校验没过、没权限、服务出错）说成一个被拒的结果；确知没执行的才说被拒，其余是「结果未知」。 */
function faultResult(error: unknown): ExecutionResult {
  if (error instanceof WireError) {
    if (error.code === 'disconnected')
      return reject('unknown', '没有收到本机服务的回答（连接断了），结果未知：先到订单和仓位里核实')
    return reject(CODE_OF_ERROR[error.code] ?? 'unknown', error.message)
  }
  return reject('unknown', error instanceof Error ? error.message : String(error))
}

type Written = Exclude<
  TradingRequestOp,
  | 'order.check'
  | 'position.preview'
  | 'risk.probe'
  | 'margin.setting'
  | 'margin.estimate'
  | 'limitup.scan'
  | 'limitup.review'
>
export type OrderSent = { account: string; instrument: string; result: Promise<ExecutionResult> }
type WithoutCid<Op extends Written> = Omit<TradingOpInput<Op>, 'cid'>
type SendOptions = { resendOnDisconnect?: boolean }

export function createExecutionClient(deps: ExecutionClientDeps) {
  const { link, ledger } = deps
  const hints: ExecutionHints = deps.hints ?? { specFor: () => null, fidelity: () => null }
  const newCid = deps.newCid ?? (() => crypto.randomUUID())
  const resendWaitMs = deps.resendWaitMs ?? 8000
  const store = createStore<ExecutionState>(initial())
  const mirror: MirrorWriter = ledger.claimMirror()
  let disposed = false

  // 账户自己的行情不进 store 的状态对象（每笔逐笔都变），单独放着，变了只加 quoteVersion。
  let quotes: { account: string; prices: Map<string, string | null> } | null = null

  const patch = (change: Partial<ExecutionState>) =>
    store.setState((state) => ({ ...state, ...change, version: state.version + 1 }))

  // ---- 订阅 ----

  type Stream = { stop(): void }

  /** 一条一直开着的订阅：链路在就开，断了等回来再开；服务把它关了（拒绝、出错）就停在那里，等下次链路回来。 */
  function keepOpen(
    op: 'trading.watch' | 'risk.watch' | 'margin.watch' | 'ledger.watch' | 'account.quote.watch' | 'limitup.watch',
    params: () => unknown,
    onData: (items: unknown[]) => void,
    onDown: () => void,
  ): Stream {
    let channel: Channel | null = null
    let stopped = false
    let retry: ReturnType<typeof setTimeout> | undefined
    const start = () => {
      if (stopped || channel || link.state() !== 'up') return
      const mine: ChannelHandlers = {
        data: (body) => {
          if (channel === handle) onData(Array.isArray(body) ? body : [body])
        },
        status: () => {},
        done: () => {
          if (channel === handle) channel = null
        },
        error: (error) => {
          if (channel !== handle) return
          channel = null
          onDown()
          if (stopped) return
          if (error.code === 'slow_consumer') retry = setTimeout(start, 200)
          else if (error.code !== 'disconnected') log.warn('execution', `${op} 被服务结束：${error.message}`)
        },
      }
      const handle: Channel = link.open(op, params() as never, mine)
      channel = handle
    }
    const stopState = link.onState((state) => {
      if (state === 'up') start()
    })
    link.wake?.()
    start()
    return {
      stop() {
        stopped = true
        clearTimeout(retry)
        stopState()
        const current = channel
        channel = null
        current?.close()
      },
    }
  }

  // 台账镜像：reset 清空，record 攒着，synced 到了一起并进去（首推是分块的，攒到 synced 才让面板看到，免得看到半本账）。
  // 成交和平仓时会连着推来多批增量：把同一帧内的多个 synced 合成一次 mirror.apply，避免逐批触发重绘（#3570）。
  let epoch: string | null = null
  let mirrorRev: number | null = null
  let held: Changes = {}
  let ready: Changes | null = null
  let readySynced = false
  let flushTimer: ReturnType<typeof setTimeout> | undefined
  let flushScheduled = false
  let flushToken = 0
  let ledgerStream: Stream | null = null

  const cancelLedgerFlush = () => {
    flushToken += 1
    flushScheduled = false
    if (flushTimer !== undefined) {
      clearTimeout(flushTimer)
      flushTimer = undefined
    }
  }

  const mergeChanges = (target: Changes, source: Changes) => {
    for (const kind of MIRROR_KINDS) {
      const incoming = source[kind]
      if (!incoming?.length) continue
      const bucket = ((target as Record<string, unknown[]>)[kind] ??= [])
      // 首次同步可能一次十几万条，展开成参数会爆栈
      for (const record of incoming) bucket.push(record)
    }
  }

  const hasLiveToTerminalOrder = (queued: Changes, incoming: Changes): boolean => {
    const prevOrders = queued.orders
    const nextOrders = incoming.orders
    if (!prevOrders?.length || !nextOrders?.length) return false
    const liveIds = new Set<string>()
    for (const order of prevOrders) {
      if (order.state === 'working' || order.state === 'partial') liveIds.add(order.id)
    }
    if (liveIds.size === 0) return false
    return nextOrders.some(
      (order) => liveIds.has(order.id) && (order.state === 'rejected' || order.state === 'canceled'),
    )
  }

  const flushLedger = () => {
    cancelLedgerFlush()
    if (disposed || !readySynced) return
    const batch = ready ?? {}
    ready = null
    readySynced = false
    mirror.apply(batch)
    if (!store.state.ledgerSynced) patch({ ledgerSynced: true })
    syncQuotes()
  }

  const scheduleLedgerFlush = () => {
    if (flushScheduled) return
    flushScheduled = true
    const token = flushToken
    if (typeof globalThis.requestAnimationFrame === 'function') {
      flushTimer = setTimeout(flushLedger, 16)
    } else {
      queueMicrotask(() => {
        if (token === flushToken) flushLedger()
      })
    }
  }

  const onLedger = (items: unknown[]) => {
    for (const item of items as LedgerWatchItem[]) {
      if (item.type === 'reset') {
        cancelLedgerFlush()
        held = {}
        ready = null
        readySynced = false
        // 先说「还没同步完」再清空：读台账的人（持仓提醒跟着台账停，#3078）看到空的镜像时，已经知道这不是账户真没了。
        if (store.state.ledgerSynced) patch({ ledgerSynced: false })
        mirror.reset()
      } else if (item.type === 'record') {
        if (!(MIRROR_KINDS as readonly string[]).includes(item.kind)) continue
        const bucket = ((held as Record<string, unknown[]>)[item.kind] ??= [])
        bucket.push(item.record)
      } else if (item.type === 'synced') {
        mirrorRev = item.rev
        const batch = held
        held = {}
        if (ready && hasLiveToTerminalOrder(ready, batch)) flushLedger()
        ready ??= {}
        mergeChanges(ready, batch)
        readySynced = true
        if (!store.state.ledgerSynced) flushLedger()
        else scheduleLedgerFlush()
      }
    }
  }

  const openLedger = () => {
    ledgerStream?.stop()
    ledgerStream = keepOpen(
      'ledger.watch',
      // 重订带上次的 rev，只补错过的；服务换了一份库（epoch 变了）就清掉从头来
      () => (mirrorRev === null ? {} : { since: mirrorRev }),
      onLedger,
      () => {
        held = {}
      },
    )
  }

  const applyState = (wire: WireTradingState) => {
    const state = translateDeep(wire)
    if (epoch !== null && state.epoch !== epoch) {
      // 同上：先把 ledgerSynced 置 false，再清空镜像。
      cancelLedgerFlush()
      patch({ risks: {}, ledgerSynced: false })
      mirror.reset()
      mirrorRev = null
      held = {}
      ready = null
      readySynced = false
      epoch = state.epoch
      openLedger()
    } else if (epoch === null) {
      epoch = state.epoch
      openLedger()
    }
    patch({
      connected: true,
      locked: state.locked.locked,
      lockedAt: state.locked.at,
      lockedBy: state.locked.by,
      pending: state.pending,
      paperInstances: state.paperInstances,
      ended: state.ended,
      replayAccount: state.replay.account,
      paused: state.replay.paused,
      replayFeed: state.replay.feed,
      riskStatus: state.risk,
      storage: state.storage,
      unverified: state.unverified,
      stalled: state.stalled,
      unsentStops: state.unsentStops,
      venues: state.venues,
    })
    syncQuotes()
  }

  const tradingStream = keepOpen(
    'trading.watch',
    () => ({}),
    (items) => {
      for (const item of items as TradingWatchItem[]) if (item.kind === 'state') applyState(item.state)
    },
    () => patch({ connected: false }),
  )
  const riskStream = keepOpen(
    'risk.watch',
    () => ({}),
    (items) => {
      const risks = { ...store.state.risks }
      for (const item of items as RiskWatchItem[]) risks[item.account] = translateDeep(item.view)
      patch({ risks })
    },
    () => {},
  )

  // 账户自己的行情：只订现在这一段回放的账户，品种是它开的那个加它持仓里的。账户或品种变了才换订阅。
  let quoteKey = ''
  let quoteStream: Stream | null = null
  function syncQuotes() {
    if (disposed) return
    const id = store.state.replayAccount
    const account = id === null ? undefined : accountOf(id)
    const instruments = new Set<string>()
    if (account) {
      if (account.replay?.instrument) instruments.add(account.replay.instrument)
      for (const row of ledger.derive().positions(account.id)) instruments.add(row.instrument)
    }
    const list = [...instruments].sort()
    const key = account === undefined || list.length === 0 ? '' : `${account.id}|${list.join(',')}`
    if (key === quoteKey) return
    quoteKey = key
    quoteStream?.stop()
    quoteStream = null
    if (account === undefined || key === '') {
      if (quotes !== null) {
        quotes = null
        store.setState((state) => ({ ...state, quoteVersion: state.quoteVersion + 1 }))
      }
      return
    }
    const target = account.id
    if (quotes?.account !== target) quotes = { account: target, prices: new Map() }
    quoteStream = keepOpen(
      'account.quote.watch',
      () => ({ account: target, instruments: list }),
      (items) => {
        if (quotes?.account !== target) return
        for (const [instrument, price] of items as QuoteWatchItem[]) quotes.prices.set(instrument, price)
        store.setState((state) => ({ ...state, quoteVersion: state.quoteVersion + 1 }))
      },
      () => {},
    )
  }

  const accountOf = (id: string): Account | undefined =>
    (ledger.queryAll({ kind: 'accounts' }) as Account[]).find((item) => item.id === id)

  /**
   * 回放和模拟盘的撮合按线性合约算盈亏与手续费，币本位（inverse）合约的数会错（审查 2a56e3b99 复现：面值 100 USD、费率 0.05%
   * 的合约，一买一卖扣了 5,050 USD，应是 0.1 USD）。网关修好之前不让开单，别给错数；平仓、撤单不拦。
   */
  const inverseRefusal = (account: string, instrument: string): ExecutionResult | null => {
    const source = accountOf(account)?.source
    if (source !== 'replay' && source !== 'paper') return null
    const known = (ledger.queryAll({ kind: 'instruments' }) as { ref: string; kind: InstrumentKind }[]).find(
      (item) => item.ref === instrument,
    )
    const kind = known?.kind ?? hints.specFor(instrument)?.kind
    return kind === 'inverse' ? reject('venue', INVERSE_UNSUPPORTED) : null
  }

  const stopLedgerWatch = ledger.store.subscribe(() => syncQuotes())
  const stopLink = link.onState((state) => {
    if (state === 'down') patch({ connected: false })
  })

  // ---- 命令 ----

  /** 发出后断线默认用同一个 cid 重发一次；人的一次确认断线即失效，交回结果未知，不替人补点。一次确认的模拟计划断线即失效，交回结果未知。 */
  async function send(op: TradingRequestOp, params: object, options?: SendOptions): Promise<unknown> {
    if (link.state() !== 'up') {
      link.wake?.()
      return reject('venue', NOT_CONNECTED)
    }
    const ask = async () => {
      // 回放中：命令（带 cid 的）带着自己的那一刻（同一条链路先进先出），服务先撮合到这里再执行
      if ('cid' in params) confirmPlayed(link)
      return translateDeep(((await request(link, op, params as never)) as unknown[])[0])
    }
    try {
      return await ask()
    } catch (error) {
      if (options?.resendOnDisconnect === false || !(error instanceof WireError) || error.code !== 'disconnected')
        return faultResult(error)
    }
    // 断线时命令可能已经到了服务：同一个 cid 再发，服务回第一次的结果（没收到过就当新的执行）
    const back = await new Promise<boolean>((resolve) => {
      if (link.state() === 'up') return resolve(true)
      const timer = setTimeout(() => {
        off()
        resolve(false)
      }, resendWaitMs)
      const off = link.onState((state) => {
        if (state !== 'up') return
        clearTimeout(timer)
        off()
        resolve(true)
      })
    })
    if (!back) return faultResult(new WireError('disconnected', '连接断了'))
    try {
      return await ask()
    } catch (error) {
      return faultResult(error)
    }
  }

  const command = <Op extends Written>(
    op: Op,
    params: WithoutCid<Op>,
    options?: SendOptions,
  ): Promise<ExecutionResult> => send(op, { cid: newCid(), ...params }, options) as Promise<ExecutionResult>

  /**
   * 所有会按实时价成交的命令都从这里过：图在回放就由 guard 拦下，用户选了回放账户才改下到那里（onReplay），确认过的减仓照发。
   * 撤单不经过这里，随时能撤。
   */
  async function guarded<R extends ExecutionResult>(
    intent: Omit<GuardIntent, 'toReplay'>,
    live: () => Promise<R>,
    onReplay?: (account: string) => Promise<R>,
  ): Promise<R | ExecutionResult> {
    const legs = intent.legs.filter((leg) => accountOf(leg.account)?.source !== 'replay')
    if (!deps.guard || legs.length === 0) return live()
    const verdict = await deps.guard({ kind: intent.kind, legs, toReplay: onReplay !== undefined })
    if (verdict.go === 'stop') return reject('venue', verdict.message)
    return verdict.go === 'replay' && onReplay ? onReplay(verdict.account) : live()
  }
  const orderOf = (id: string): Order | undefined =>
    (ledger.queryAll({ kind: 'orders' }) as Order[]).find((item) => item.id === id)
  const orderLegs = (order: Order | undefined) =>
    order ? [{ account: order.accountId, instrument: order.instrument }] : []
  const setsPrice = (legs: LegsInput & { levels?: readonly unknown[] }) =>
    typeof legs.takeProfit === 'string' || typeof legs.stopLoss === 'string' || (legs.levels?.length ?? 0) > 0

  const sentListeners = new Set<(sent: OrderSent) => void>()
  /** 下单、挂止盈止损的回答给旁听的看一眼（提示音）。原样返回原来那个 Promise；旁听出错不影响下单。 */
  const overheard = (account: string, instrument: string, result: Promise<ExecutionResult>) => {
    for (const listener of sentListeners) {
      try {
        listener({ account, instrument, result })
      } catch (error) {
        console.error('下单回答的旁听出错', error)
      }
    }
    return result
  }
  const sendPlace = (request: OrderRequest, options?: SendOptions) =>
    overheard(request.account, request.instrument, command('order.place', { request }, options))
  const refusedOpen = (request: OrderRequest): Promise<ExecutionResult> | null => {
    const refused = request.reduceOnly === true ? null : inverseRefusal(request.account, request.instrument)
    return refused ? Promise.resolve(refused) : null
  }
  const place = (request: OrderRequest, options?: SendOptions): Promise<ExecutionResult> =>
    refusedOpen(request) ??
    guarded(
      {
        kind: request.reduceOnly === true ? 'close' : 'order',
        legs: [{ account: request.account, instrument: request.instrument }],
      },
      () => sendPlace(request, options),
      // 一次确认的计划只认确认时那个账户，图在回放就停下，不改下到回放账户
      options ? undefined : (account) => sendPlace({ ...request, account }),
    )
  const check = (request: OrderRequest) =>
    refusedOpen(request) ?? (send('order.check', { request }) as Promise<ExecutionResult>)
  const cancel = (order: string, options?: SendOptions) => command('order.cancel', { order }, options)

  const risk = {
    /** 一个账户的风控读数（risk.watch 推来的）；服务没有这个账户是 undefined。 */
    view: (accountId: string): RiskView | undefined => store.state.risks[accountId],
    status: (): 'ok' | 'unreadable' => store.state.riskStatus,
    action: (action: RiskActionInput): Promise<RiskResult> =>
      send('risk.action', { cid: newCid(), action }) as Promise<RiskResult>,
    reset: (): Promise<ExecutionResult> => command('risk.reset', {}),
    /** 急停（#1991 M1）：服务先锁交易、叫引擎停，再撤挂单（保护性止损留着）；回答是清单：撤了哪些单、留着哪些单、剩下哪些仓位。编号由按的人给，清单和引擎回执都带着它。 */
    estop: (id: string): Promise<EstopResult | ExecutionResult> =>
      send('risk.estop', { cid: id }) as Promise<EstopResult | ExecutionResult>,
    /** 如果设了这条限额，现在的使用度（确认对话框做「马上就会越限」的提醒用）。 */
    probe: (accountId: string, limit: Extract<RiskActionInput, { type: 'limit.set' }>['limit']) =>
      send('risk.probe', { account: accountId, limit }) as Promise<RiskProbeResult | ExecutionResult>,
  }

  // 一个账户只订一条，谁都不看了才退。快照跟着价跳，只写 margins、不加 version，免得每一跳整个面板都重算
  const marginStreams = new Map<string, { users: number; stream: Stream }>()
  const setMargin = (accountId: string, view?: AccountMarginView | null) =>
    store.setState((state) => {
      const { [accountId]: _old, ...rest } = state.margins
      return { ...state, margins: view === undefined ? rest : { ...rest, [accountId]: view } }
    })
  /** 服务断开、没人看了以后留着的最后一份：写明停在哪一刻。从来没收到过的没有。 */
  const lastMargins = new Map<string, AccountMarginView | null>()
  const keepLast = (accountId: string) => {
    const view = store.state.margins[accountId]
    if (view !== undefined) lastMargins.set(accountId, view && stoppedView(view, Date.now()))
  }
  function watchMargin(accountId: string): () => void {
    const entry = marginStreams.get(accountId) ?? {
      users: 0,
      stream: keepOpen(
        'margin.watch',
        () => ({ account: accountId }),
        (items) => {
          const latest = (items as MarginWatchItem[]).at(-1)
          if (latest) setMargin(accountId, latest.view)
        },
        // 断了：最后的数留着，写明停在哪一刻
        () => {
          keepLast(accountId)
          setMargin(accountId, lastMargins.get(accountId))
        },
      ),
    }
    entry.users += 1
    // 断着的时候又打开一处：先给留着的那一份
    if (entry.users === 1 && link.state() !== 'up') setMargin(accountId, lastMargins.get(accountId))
    marginStreams.set(accountId, entry)
    let left = false
    return () => {
      if (left) return
      left = true
      entry.users -= 1
      if (entry.users > 0) return
      entry.stream.stop()
      marginStreams.delete(accountId)
      keepLast(accountId)
      setMargin(accountId)
    }
  }

  const margin = {
    setting: (accountId: string, instrument: string) =>
      send('margin.setting', { account: accountId, instrument }) as Promise<MarginSettingResult | ExecutionResult>,
    /** draft：票据里选了、还没存进账户的模式与杠杆。 */
    estimate: (orderRequest: OrderRequest, draft?: { mode: 'cross' | 'isolated'; leverage: number }) =>
      send('margin.estimate', { request: orderRequest, ...(draft ? { margin: draft } : {}) }) as Promise<
        MarginEstimateResult | ExecutionResult
      >,
    /** 开始看一个账户的快照：推来的在 store 的 margins 里。 */
    watch: watchMargin,
  }

  /** 打板（#2453）：规则选票、写草稿、人确认才下，只进本机 A 股模拟账户。confirm 只由面板确认框里的按钮调。 */
  const limitUp = {
    /** 开着面板时才订；没连上或断了推 null。 */
    watch(onState: (state: LimitUpState | null) => void): () => void {
      const stream = keepOpen(
        'limitup.watch',
        () => ({}),
        (items) => {
          const latest = (items as WireLimitUpState[]).at(-1)
          onState(latest ? translateDeep(latest) : null)
        },
        () => onState(null),
      )
      return () => stream.stop()
    },
    saveSettings: (settings: LimitUpSettings) => command('limitup.settings', { settings }),
    saveRule: (rule: LimitUpRule) => command('limitup.rule.save', { rule }),
    removeRule: (rule: string) => command('limitup.rule.remove', { rule }),
    scan: (rule: string) => send('limitup.scan', { rule }) as Promise<ExecutionResult>,
    review: (drafts: string[]) =>
      send('limitup.review', { drafts }) as Promise<LimitUpReviewResult | Extract<ExecutionResult, { ok: false }>>,
    /** pass 是上一次核对给的一次性号。 */
    confirm: (pass: string, items: { draft: string; version: number }[]) =>
      send('limitup.confirm', { cid: newCid(), pass, items }, { resendOnDisconnect: false }) as Promise<
        LimitUpConfirmResult | Extract<ExecutionResult, { ok: false }>
      >,
    discard: (drafts: string[]) => command('limitup.discard', { drafts }),
  }

  // ---- 读（同步，读的都是已经推到这里的）----

  const ownQuote = (accountId: string, instrument: string): string | null | undefined => {
    const account = accountOf(accountId)
    if (!account || account.source !== 'replay') return undefined
    return quotes?.account === accountId ? (quotes.prices.get(instrument) ?? null) : null
  }

  const positions = (accountId?: string): PositionView[] =>
    rowsByBook(
      accountId === undefined
        ? (ledger.queryAll({ kind: 'accounts' }) as Account[])
        : [accountOf(accountId)].flatMap((account) => account ?? []),
      ledger.derive().positions(accountId),
    ).map((row) => {
      const last = ownQuote(row.accountId, row.instrument) ?? null
      // 正在看快照的账户照快照写，跟账户条、仓位表同一个数；没在看的才按自己的行情算
      const view = store.state.margins[row.accountId]
      const held = view?.holdings.find((item) => item.ref === row.instrument)
      return {
        accountId: row.accountId,
        instrument: row.instrument,
        leg: row.leg,
        ...(row.mode ? { mode: row.mode } : {}),
        qty: row.qty,
        avgPrice: row.avgPrice,
        realizedPnl: row.realizedPnl,
        fees: row.fees,
        last,
        stoppedAt: held?.priceStoppedAt ?? null,
        unrealized: view
          ? held && held.qty === row.qty && held.avgPrice === row.avgPrice
            ? held.unrealized
            : ledger.derive().unrealized(row.accountId, row.instrument, held?.mark ?? null)
          : ledger.derive().unrealized(row.accountId, row.instrument, last),
      }
    })

  /**
   * 交易所账户的平仓带上人看到的那几份（全仓 / 逐仓、方向、数量），服务照这些发，对不上就不发；
   * 交易所那边的编号也带上，服务的存储读不出来时还找得到账户。
   */
  const closeWhat = (accountId: string, instrument: string, what: CloseWhat = {}) => {
    const account = accountOf(accountId)
    if (!account?.external || !isDirectExchange(account.external.provider)) return {}
    const seen = positions(accountId)
      .filter((row) => row.instrument === instrument && !dec(row.qty).isZero())
      .map((row) => ({ mode: row.mode ?? 'cross', leg: row.leg, seen: row.qty }))
    const books = isPerpRef(instrument) ? (what.books ?? seen) : []
    return { ref: account.external.ref, ...(books.length > 0 ? { books } : {}) }
  }

  /** 账户在服务里对应的场所；找场所的规则同网关：QMT 账户只认 provider 为 qmt 的场所。 */
  const venueOf = (account: Account) => {
    // BIT 只读同步，不借用同为 live 的交易场所。
    if (account.external?.provider === 'bit') return undefined
    const qmt = account.external?.provider === 'qmt'
    return store.state.venues.find(
      (item) => item.source === account.source && (qmt ? item.provider === 'qmt' : item.provider === undefined),
    )
  }

  return {
    store,
    // 命令（都是意图：服务按锁、风控、账户、场所重新判，回答是服务算好的）
    place,
    amend: (
      order: string,
      patch: { qty?: string; price?: string; stopPrice?: string; triggerPxType?: TriggerPxType },
    ) => {
      const found = orderOf(order)
      const exit = found !== undefined && exitLegOf(found) !== null
      return guarded({ kind: exit ? 'protect' : 'order', legs: orderLegs(found) }, () =>
        command('order.amend', { order, patch }),
      )
    },
    cancel,
    /** 不能原地改单的场所：用新单换掉旧单。先问回放、再预检，都过了才撤旧的，旧单不会白撤。 */
    replace: (order: string, request: OrderRequest) =>
      guarded(
        {
          kind: request.reduceOnly === true ? 'close' : 'order',
          legs: [{ account: request.account, instrument: request.instrument }],
        },
        async () => {
          const checked = await check(request)
          if (!checked.ok) return checked
          const canceled = await command('order.cancel', { order, replacing: true })
          return canceled.ok ? sendPlace(request) : canceled
        },
      ),
    /** 撤挂单：filter 只撤买单 / 卖单（side）或限价 / 止损单（kind，#1732 F7）；不给是这个账户（这个品种）全撤。 */
    cancelAll: (
      account: string,
      instrument?: string,
      filter: { side?: 'buy' | 'sell'; kind?: 'limit' | 'stop'; orders?: readonly string[] } = {},
    ) =>
      command('order.cancelAll', {
        account,
        ...(instrument !== undefined ? { instrument } : {}),
        ...(filter.side ? { side: filter.side } : {}),
        ...(filter.kind ? { kind: filter.kind } : {}),
        ...(filter.orders ? { orders: [...filter.orders] } : {}),
      }),
    /** 平仓、反手以前看一眼：平几份、各多少、会撤哪几张。读不到是 null。 */
    previewClose: async (
      targets: ({ accountId: string; instrument: string } & Pick<CloseWhat, 'books'>)[],
    ): Promise<ClosePreview[] | null> => {
      const reply = (await send('position.preview', {
        targets: targets.map(({ accountId, instrument, books }) => ({
          accountId,
          instrument,
          ...closeWhat(accountId, instrument, books ? { books } : {}),
        })),
      }).catch(() => null)) as { ok?: boolean; legs?: ClosePreview[] } | null
      return reply?.legs ?? null
    },
    close: (account: string, instrument: string, what: CloseWhat = {}) =>
      guarded(
        { kind: 'close', legs: [{ account, instrument }] },
        () =>
          command('position.close', {
            account,
            instrument,
            ...closeWhat(account, instrument, what),
            ...(what.spot ? { spot: what.spot } : {}),
            ...(what.autoCancel === false ? { autoCancel: false } : {}),
          }),
        (replay) =>
          command('position.close', {
            account: replay,
            instrument,
            ...(what.autoCancel === false ? { autoCancel: false } : {}),
          }),
      ),
    reverse: (account: string, instrument: string, what: Pick<CloseWhat, 'books' | 'autoCancel'> = {}) =>
      guarded(
        { kind: 'reverse', legs: [{ account, instrument }] },
        () =>
          command('position.reverse', {
            account,
            instrument,
            ...closeWhat(account, instrument, what),
            ...(what.autoCancel === false ? { autoCancel: false } : {}),
          }),
        (replay) =>
          command('position.reverse', {
            account: replay,
            instrument,
            ...(what.autoCancel === false ? { autoCancel: false } : {}),
          }),
      ),
    flatten: (
      targets: ({ accountId: string; instrument: string } & Pick<CloseWhat, 'books'>)[],
    ): Promise<FlattenResult> => {
      const [only] = targets
      return guarded<FlattenResult>(
        { kind: 'close', legs: targets.map((item) => ({ account: item.accountId, instrument: item.instrument })) },
        () =>
          command('position.flatten', {
            targets: targets.map(({ accountId, instrument, books }) => ({
              accountId,
              instrument,
              ...closeWhat(accountId, instrument, books ? { books } : {}),
            })),
          }),
        targets.length === 1
          ? (replay) => command('position.flatten', { targets: [{ accountId: replay, instrument: only.instrument }] })
          : undefined,
      )
    },
    setProtection: (
      account: string,
      instrument: string,
      protection: Omit<WithoutCid<'protection.set'>, 'account' | 'instrument'>,
    ) =>
      guarded({ kind: 'protect', legs: setsPrice(protection) ? [{ account, instrument }] : [] }, () =>
        command('protection.set', { account, instrument, ...protection }),
      ),
    /** 挂着的入场单上挂、改（给价）、撤（null）止盈止损；不给的那一边不动。 */
    setBrackets: (order: string, legs: LegsInput & { nativeAttach?: boolean }) =>
      guarded({ kind: 'protect', legs: setsPrice(legs) ? orderLegs(orderOf(order)) : [] }, () => {
        const found = orderOf(order)
        return overheard(found?.accountId ?? '', found?.instrument ?? '', command('order.brackets', { order, ...legs }))
      }),
    /** 旁听下单与挂止盈止损的回答；返回取消。 */
    onOrderSent: (listener: (sent: OrderSent) => void) => {
      sentListeners.add(listener)
      return () => void sentListeners.delete(listener)
    },
    setLeverage: (account: string, instrument: string, leverage: number) =>
      command('margin.set', { change: { kind: 'leverage', account, instrument, leverage } }),
    setMarginMode: (account: string, instrument: string, mode: 'cross' | 'isolated') =>
      command('margin.set', { change: { kind: 'mode', account, instrument, mode } }),
    openReplayAccount: (input: ReplayAccountInput) => command('account.replay.open', { input }),
    /** 开本机模拟账户（#1108）。 */
    openPaperAccount: (input: PaperAccountInput) => command('account.paper.open', { input }),
    startPaperStrategy: (input: PaperStrategy) =>
      command('strategy.paper.start', {
        input: {
          ...input,
          feed: input.feed && isServiceId(input.feed) ? input.feed.slice(SERVICE_PREFIX.length) : input.feed,
        },
      }),
    stopPaperStrategy: (instance: string) => command('strategy.paper.stop', { instance }),
    /** 重置模拟盘账户：挂单撤掉，持仓与成交清空，资金回初始。 */
    resetPaperAccount: (account: string) => command('account.paper.reset', { account }),
    /** 改模拟盘的费率与滑点（#3044）：只影响之后的成交。 */
    updatePaperSettings: (account: string, input: PaperSettingsInput) =>
      command('account.paper.settings', { account, input }),
    resumeReplayAccount: (account: string) => command('account.replay.resume', { account }),
    finishReplayAccount: (account: string) => command('account.replay.finish', { account }),
    deleteReplayRecord: (account: string) => command('account.replay.delete', { account }),
    dismissEnded: () => command('account.replay.dismiss', {}),
    setLocked: (locked: boolean) => command('lock.set', { locked }),
    submitPending: (orderRequest: OrderRequest, note: string, agent: string) =>
      command('pending.submit', { request: orderRequest, note, agent }),
    submitPendingMargin: (change: MarginChangeInput, note: string, agent: string) =>
      command('pending.submit', { margin: change, note, agent }),
    acceptPending: (id: string) => {
      const item = store.state.pending.find((pending) => pending.id === id)
      const wanted = item && 'request' in item ? item.request : null
      return guarded(
        {
          kind: wanted?.reduceOnly === true ? 'close' : 'order',
          legs: wanted ? [{ account: wanted.account, instrument: wanted.instrument }] : [],
        },
        () => command('pending.accept', { id }),
      )
    },
    rejectPending: (id: string, reason?: string) =>
      command('pending.reject', { id, ...(reason !== undefined ? { reason } : {}) }),
    /** 成交上的备注与剧本：镜像里的成交归服务，改它经服务（本机账户的成交走台账自己的 trade.annotate）。 */
    annotate: (trade: string, change: { note?: string; playbookId?: string | null }) =>
      command('ledger.annotate', { trade, ...change }),
    /** 预检：不下单，只问现在这张单会不会被拒。 */
    check,
    risk,
    margin,
    limitUp,
    // 读
    /** 现在这一段回放对应的回放账户（没结束的）。 */
    replayAccount: (): Account | undefined => {
      const id = store.state.replayAccount
      return id === null ? undefined : accountOf(id)
    },
    /**
     * 这个账户现在能不能经网关下单（决策记录 0016）：回放账户要是这一段回放的、没结束的那个；
     * 交易所账户要服务里装了这种来源的场所、账户通道连着（#407）；手工、导入账户没有场所。实盘账户没有场所，下单一律拒。
     */
    tradable: (account: Account): boolean => {
      if (account.archivedAt !== null || account.external?.provider === 'bit') return false
      if (account.source === 'replay') return store.state.replayAccount === account.id
      // 模拟盘（#1108）：网关装了模拟盘场所就能下单，不依赖账户通道（没有通道，行情用本机服务的实时行情）
      if (account.source === 'paper') return store.state.venues.some((venue) => venue.source === 'paper')
      if (account.external === null || account.external.provider === 'replay' || account.external.provider === 'engine')
        return false
      return account.venue?.link === 'connected' && store.state.venues.some((venue) => venue.source === account.source)
    },
    /** 这个账户的场所能不能原地改单（网关报的能力，#1702）；没有场所是 false。找场所的规则同网关：QMT 账户只认 provider 为 qmt 的场所。 */
    canAmend: (account: Account): boolean => venueOf(account)?.amend ?? false,
    /** 这个账户下单能选的有效期（网关报的场所能力，#1046，面板不写死列表）；没有场所只有 GTC。 */
    tifsOf: (account: Account): readonly Tif[] => venueOf(account)?.tifs ?? ['GTC'],
    /** 这个账户的止盈止损触发价能选哪几种价（网关报的场所能力）：模拟盘最新价与标记价，OKX 再加指数价；没有场所只有最新价。 */
    triggerTypesOf: (account: Account): readonly TriggerPxType[] => venueOf(account)?.triggerPxTypes ?? ['last'],
    /** 挂单上能不能后挂止盈止损（图上委托药丸的 TP / SL 把手）：有场所、场所没说不能。 */
    canAttachBrackets: (account: Account): boolean => {
      const venue = venueOf(account)
      return venue !== undefined && venue.brackets !== false
    },
    /** 发出后没收到场所回话、还没核实的委托号（#407）。 */
    isUnverified: (orderId: string): boolean => store.state.unverified.some((item) => item.orderId === orderId),
    /** 暂停着、可以接着继续的回放交易。 */
    pausedReplayAccounts: (): Account[] => store.state.paused.flatMap((id) => accountOf(id) ?? []),
    positions,
    /** 回放到的最新价；还没有逐笔是 null，不猜。 */
    quote: (accountId: string, instrument: string): string | null =>
      quotes?.account === accountId ? (quotes.prices.get(instrument) ?? null) : null,
    /**
     * 账户自己的行情，仓位簿、账户表这类按账户估值的地方用：回放账户只能用回放到的那一刻的价（没有逐笔、回放已结束是 null，不猜）；
     * 没有自己行情的账户（手工、导入）是 undefined，调用方走实时行情。
     */
    ownQuote,
    /** 品种的计价币；认不得是 null。只读，不往台账里写。 */
    specOf: (instrument: string): { ref: string; quote: string; kind: InstrumentKind } | null => {
      const known = (
        ledger.queryAll({ kind: 'instruments' }) as { ref: string; quote: string; kind: InstrumentKind }[]
      ).find((item) => item.ref === instrument)
      if (known) return known
      const spec = hints.specFor(instrument)
      return spec ? { ref: spec.ref, quote: spec.quote, kind: spec.kind } : null
    },
    replayFidelity: hints.fidelity,
    dispose() {
      if (disposed) return
      disposed = true
      cancelLedgerFlush()
      held = {}
      ready = null
      readySynced = false
      tradingStream.stop()
      riskStream.stop()
      ledgerStream?.stop()
      quoteStream?.stop()
      stopLedgerWatch.unsubscribe()
      stopLink()
    },
  }
}

export type ExecutionClient = ReturnType<typeof createExecutionClient>
