// SPDX-License-Identifier: AGPL-3.0-only
// 一个交易所账户的会话，各家共用（#3579）。交易所自己的事（签名、接口、字段换算）全在 AccountDriver 里，加一家只写它，
// 见 docs/architecture/adding-an-exchange.md。流程跟 okx/account/manager.ts 一样（那份先写的、带 OKX 自己的格式，还没并过来）：
//   1. 私有推送连上以后才读全量（先订后读，中间不漏）；读的时候到的推送先排着，读完再折；
//   2. 推送断了标「断开」，恢复后从第 1 步重来；成交一直读到上次核全的那一刻；
//   3. 密钥被拒就停；别的失败退避着重试。
// 一份管理器只管一个连接，几个账户同时连由 multi-account.ts 一个连接造一份。密钥只进保险箱，日志和回答里没有它的任何片段。
import { rateMismatch } from './rate-rules.ts'
import type { ExchangeIdentity, ReportedAlgo, ReportedCashflow, VenueSnapshot } from '@katanaview/execution'
import type { DirectExchange } from '@katanaview/ledger'
import {
  applyAccountEvent,
  emptyAccountState,
  isLiveOrder,
  type AccountAlert,
  type AccountConfig,
  type AccountEvent,
  type AccountOrder,
  type AccountState,
} from '@katanaview/market/wire/account'
import { textOf, type Message, type Text } from '@katanaview/market/wire/message'
import type { Capability } from '@katanaview/market/wire/protocol'
import type { SecretVault, VaultStatus } from '../secrets/vault.ts'
import type { ExchangeLedgerSink, FillsState } from './account-sink.ts'
import type { ExchangeDirect } from './direct.ts'
import { asExchangeError, describeFailure, type ExchangeError, type FailureCategory } from './exchange-error.ts'
import type { AccountIdentity, ManagedAccount } from './multi-account.ts'
import {
  incrementOf,
  isHedge,
  reportedBalances,
  reportedPositions,
  snapshotOf,
  type FillRound,
  type MetaByRef,
} from './okx/account/ledger-sink.ts'

export type ExchangeEnv = 'demo' | 'live'

/** 存进保险箱的一条：secrets 的字段名由各家定。 */
export type AccountRecord = {
  provider: DirectExchange
  env: ExchangeEnv
  secrets: Readonly<Record<string, string>>
  uid?: string
}

/** 一轮成交：读到的，加上这次从哪一刻读起、这一家接口最早给到哪一刻、调的哪个接口。 */
export type FillsRead = FillRound & { from: number; edge: number; endpoint: string }

export type AccountRead = Pick<AccountState, 'equityUsd' | 'balances' | 'positions' | 'orders'> & {
  /** 断开期间自己结束了的条件单（触发了的走 orders）。 */
  algos?: ReportedAlgo[]
}
export type KnownInstruments = FillsState['instruments']

/** 转入转出子通道：按事件方向或未终态项按需查询，避免无关接口耗尽额度。 */
export type TransferChannel = 'deposit' | 'withdraw' | 'transfer'

/** 一轮转入转出同步结果：已终态流水 + 仍在途的最早提交时间与通道（用于钉住水位并跟踪至终态）。 */
export type TransferSyncResult = {
  cashflows: ReportedCashflow[]
  earliestPendingAt: number | null
  pendingChannels: readonly TransferChannel[]
}

export type StreamPush<Push> =
  | { kind: 'data'; data: Push }
  /** 条件单自己结束了。 */
  | { kind: 'algos'; algos: ReportedAlgo[] }
  /** 结算了新的资金费等资金流水（#2030）。 */
  | { kind: 'cashflows'; cashflows: ReportedCashflow[] }
  /** 收到充提或划转相关的实时余额变动推送：触发对应子通道补读并在延迟可见时退避重试。 */
  | { kind: 'transferHint'; at: number; channels: readonly TransferChannel[] }
  /** 推送说不清现在怎样了（换了杠杆、持仓模式，漏了一段……）：重新读一遍全量。 */
  | { kind: 'stale' }
  | { kind: 'failed'; error: ExchangeError }

export type AccountStream<Push> = {
  onLink(listener: (state: 'up' | 'down') => void): void
  start(handler: (push: StreamPush<Push>) => void): void
  close(): void
}

/**
 * 交易所要实现的全部。读到的一律换成共用的样子再交出来：数量是基础币，委托状态用 wire/account.ts 的写法，
 * 认不出的品种 ref 是 null（不猜）。失败一律抛 ExchangeError。
 */
export type AccountDriver<Push, Trade> = {
  /** 现在的 uid、权限、持仓模式。验密钥也用它，只发只读请求。 */
  config(): Promise<AccountConfig>
  /**
   * 余额、持仓、委托。委托除了现在挂着的，还要有 known.live 这些品种上断开期间结束了的：台账不会因为快照里少了一张就把它收掉。
   * known.open 是台账里还挂着的每一张：挂单和历史里都没有的（交易所的历史只留几天），要按单号问清楚再报结果。
   */
  read(config: AccountConfig, known: KnownInstruments): Promise<AccountRead>
  /** since 是上次核全的那一刻，第一次是 null，连过但没核全过是 0（能读多早读多早）；heard 是推送里见过、还没入账的（<品种>:<成交号>）。 */
  fills(input: {
    since: number | null
    state: AccountState
    heard: readonly string[]
    known: KnownInstruments
  }): Promise<FillsRead>
  /** 独立补读资金费等资金流水，与账户连接及成交对账解耦（#2030）。 */
  funding?(since: number | null): Promise<ReportedCashflow[]>
  /** 独立补读转入转出流水（如币安实盘充提与跨边界万向划转），与账户连接及成交对账解耦。 */
  transfers?(input: { since: number | null; channels: readonly TransferChannel[] }): Promise<TransferSyncResult>
  /** 一条推送换成事件；比现有的旧的不要。 */
  apply(state: AccountState, push: Push): AccountEvent[]
  stream: AccountStream<Push>
  trade: Trade
  /** 急停、平仓直接问交易所的口子，不看推送连没连着。 */
  direct(uid: string): ExchangeDirect
}

export type TradeSession<Trade> = AccountIdentity & {
  env: ExchangeEnv
  permissions: readonly string[]
  trade: Trade
}

export type AccountLink = 'not_configured' | 'connecting' | 'live' | 'down' | 'rejected' | 'failed'
export type SaveFailure = FailureCategory | 'vault_unavailable'

export class ConfigureError extends Error {
  readonly code: SaveFailure
  readonly text: Text
  readonly extra: { code?: string; field?: string | null; detail?: string }
  constructor(code: SaveFailure, text: Text, extra: ConfigureError['extra'] = {}) {
    super(textOf(text))
    this.name = 'ConfigureError'
    this.code = code
    this.text = text
    this.extra = extra
  }
}

export type Verdict =
  | { ok: true; uid: string; permissions: string[]; warnings: Message[] }
  | { ok: false; error: SaveFailure; message: Message; code?: string; field?: string | null; detail?: string }

export type ConnectionRow = {
  id: string
  provider?: DirectExchange
  env?: ExchangeEnv
  stored: 'ok' | 'unreadable'
  active: boolean
  link: AccountLink | 'idle'
  reason?: Text
  connected: boolean
  uid?: string
  config: AccountState['config']
  warnings: Message[]
  capabilities?: { account: Capability; trading: Capability }
}

export type ManagerStatus = {
  vault: VaultStatus
  connection: string | null
  configured: boolean
  link: AccountLink
  reason?: Text
  config: AccountState['config']
}

export type AccountManager<Trade> = ManagedAccount<
  TradeSession<Trade>,
  ConnectionRow,
  AccountRecord,
  Verdict,
  ManagerStatus,
  { connection: ConnectionRow; warnings: Message[] }
>

export type AccountManagerOptions<Push, Trade> = {
  provider: DirectExchange
  /** 交易所给人看的名字。 */
  label: Text
  /** 台账里账户名的开头（语言中立）。 */
  ledgerName: string
  vault: SecretVault
  /** onRateMismatch：交易所说超限、按规则表却还没到（rate-rules.ts）。 */
  makeDriver(record: AccountRecord, onRateMismatch: (route: string) => void): AccountDriver<Push, Trade>
  /** 读到 uid 时问一次，在写台账之前；false 是这个账户归别的连接了。 */
  claim?(uid: string, env: string): boolean
  now?: () => number
  retryMs?: (failures: number) => number
  log?: (message: string) => void
}

/** 保险箱里的名字：<交易所>-<连接 id>，各家各一段，互不读对方的。 */
export const vaultNameOf = (provider: DirectExchange, id: string) => `${provider}-${id}`
export const storedIds = (vault: SecretVault, provider: DirectExchange): string[] =>
  vault.list().flatMap((name) => (name.startsWith(`${provider}-`) ? [name.slice(provider.length + 1)] : []))

/** 读全量时排着的推送最多几条（同 okx/account/manager.ts 的 BUFFER_LIMIT）；超了整份作废重读。 */
const BUFFER_LIMIT = 2000
/** 没补齐的成交先按 retryMs 退避着读几次，再往后隔这么久读一次（同 okx/account/manager.ts）。 */
const REREADS = 10
const REREAD_SLOW_MS = 600_000
/**
 * 资金费同步水位往回多读 60 秒（#2030）：
 * 覆盖币安 REST recvWindow 上限（60 秒）、本机与交易所时钟偏差以及结算落库时间边界；
 * 重叠区间内的记录由台账按交易所流水编号（dedupeKey）去重。
 */
const FUNDING_SLACK_MS = 60_000
const ALL_TRANSFER_CHANNELS: readonly TransferChannel[] = ['deposit', 'withdraw', 'transfer']
/** 转账推送后 REST 延迟可见时的最大空拉退避重试次数（与资金费一致）。 */
const TRANSFER_EMPTY_RETRIES = 6
/** 判定新拉到的转账流水对应本次推送的容差（毫秒）。 */
const TRANSFER_MATCH_SLACK_MS = 5_000

/** 数量本来就是基础币，不用换算；借用共用换算函数时给它的规格。 */
export const BASE_UNITS: MetaByRef = {
  get: (ref: string) => ({
    instId: ref,
    ref,
    product: 'spot',
    base: '',
    quote: '',
    ctVal: 1,
    inverse: false,
  }),
} as unknown as MetaByRef

const NONE: KnownInstruments = { live: [], all: [], open: [] }

const parseRecord = (value: unknown, provider: DirectExchange): AccountRecord | null => {
  if (typeof value !== 'object' || value === null) return null
  const { env, secrets, uid } = value as Partial<AccountRecord>
  if ((value as { provider?: unknown }).provider !== provider || (env !== 'demo' && env !== 'live')) return null
  if (typeof secrets !== 'object' || secrets === null) return null
  if (Object.values(secrets).some((item) => typeof item !== 'string')) return null
  return { provider, env, secrets, ...(typeof uid === 'string' ? { uid } : {}) }
}

const NOT_CONFIGURED: Message = /*i18n*/ { id: 'service.exchange.notConfigured', message: '还没填{exchange}的 Key' }
const NOT_OPENED: Message = /*i18n*/ {
  id: 'service.exchange.notOpened',
  message: '账户通道还没打开：在连接列表里点「连接」',
}
const CONNECTING: Message = /*i18n*/ { id: 'service.exchange.connecting', message: '正在连接{exchange}账户' }
const DOWN: Message = /*i18n*/ {
  id: 'service.exchange.down',
  message: '{exchange}账户连接断开，正在重连；恢复后会重新对账',
}
const RETRYING: Message = /*i18n*/ { id: 'service.exchange.retrying', message: '{exchange}：{detail}，正在重试' }
const TRADING_OFFLINE: Message = /*i18n*/ {
  id: 'service.exchange.tradingOffline',
  message: '账户没连上，不能下单',
}
const NO_PERMISSION: Message = /*i18n*/ {
  id: 'service.exchange.noTradePermission',
  message: '这把密钥没有交易权限，不能下单：到{exchange}的 API 管理里给它交易权限',
}
const WITHDRAW: Message = /*i18n*/ {
  id: 'service.exchange.withdrawWarning',
  message: '这把密钥带提现权限，泄露后能把钱转走：到{exchange}把提现关掉',
}
const READ_ONLY: Message = /*i18n*/ {
  id: 'service.exchange.readOnlyNote',
  message: '只能看，不能下单：要下单请给这把密钥加交易权限',
}
const BAD_STORED: Message = /*i18n*/ {
  id: 'service.credentials.badStored',
  message: '已保存的密钥格式不对，需要重新填写',
}
const UNREADABLE: Message = /*i18n*/ { id: 'service.exchange.uidUnreadable', message: '存的密钥读不出来' }
const VAULT_WRITE: Message = /*i18n*/ { id: 'service.exchange.vaultWriteFailed', message: '保险箱写入失败' }

/** 把交易所的名字填进上面的话里。 */
const say = (template: Message, exchange: Text, detail?: Text): Message => ({
  ...template,
  values: { exchange, ...(detail === undefined ? {} : { detail }) },
})

export function createAccountManager<Push, Trade>(options: AccountManagerOptions<Push, Trade>): AccountManager<Trade> {
  const { vault, provider, label } = options
  const now = options.now ?? (() => Date.now())
  const retryMs = options.retryMs ?? ((failures) => Math.min(1000 * 2 ** failures, 30_000))
  const log = options.log ?? ((message) => console.error(`[${provider}-account] ${message}`))

  const texts = {
    notConfigured: say(NOT_CONFIGURED, label),
    notOpened: say(NOT_OPENED, label),
    connecting: say(CONNECTING, label),
    down: say(DOWN, label),
    offline: say(TRADING_OFFLINE, label),
    noPermission: say(NO_PERMISSION, label),
    withdraw: say(WITHDRAW, label),
    readOnly: say(READ_ONLY, label),
  }

  type Loaded = { state: 'none' } | { state: 'ok'; record: AccountRecord } | { state: 'unreadable'; message: Text }
  const load = (id: string): Loaded => {
    const read = vault.read(vaultNameOf(provider, id))
    if (!read.ok) return read.reason === 'missing' ? { state: 'none' } : { state: 'unreadable', message: read.message }
    const record = parseRecord(read.value, provider)
    return record ? { state: 'ok', record } : { state: 'unreadable', message: BAD_STORED }
  }
  const stored = () => storedIds(vault, provider)

  let link: AccountLink = 'not_configured'
  let reason: Text | undefined = texts.notConfigured
  /** 用户点了「连接」的那个（一份管理器只有一个）；密钥还没存的也先记着。 */
  let wanted: string | null = null
  let state: AccountState = emptyAccountState()
  let started = false
  let closed = false
  let sink: ExchangeLedgerSink | null = null
  let reported: { identity: ExchangeIdentity; hedge: boolean } | null = null
  let session: Session | null = null
  let queue: Promise<unknown> = Promise.resolve()

  const listeners = new Set<() => void>()
  const watchers = new Set<{
    onEvent: (event: AccountEvent) => void
    onStatus: (live: boolean, message?: Text) => void
  }>()

  const identityOf = (uid: string, env: ExchangeEnv): ExchangeIdentity => ({
    provider,
    ref: `${provider}:${uid}:${env}`,
    env,
    name: `${options.ledgerName} ${uid}`,
    currency: 'USDT',
  })

  const emit = (event: AccountEvent) => {
    for (const watcher of watchers) watcher.onEvent(event)
  }
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const broadcast = () => {
    for (const watcher of watchers) watcher.onStatus(link === 'live', link === 'live' ? undefined : reason)
  }
  function setLink(next: AccountLink, why?: Text) {
    const text = next === 'live' ? undefined : why
    if (link === next && reason === text) return
    const wasLive = link === 'live'
    link = next
    reason = text
    if (wasLive && next !== 'live' && reported) sink?.link(reported.identity, 'disconnected', reported.hedge)
    broadcast()
    notify()
  }

  // ---- 一次会话 = 一把密钥 + 一条私有推送 ----

  type Session = {
    record: AccountRecord
    driver: AccountDriver<Push, Trade>
    stop(): void
    reconcile(): void
    reread(): void
  }

  let rateNote: Message | null = null
  function noteRate(route: string) {
    rateNote = rateMismatch(route)
    log(`rate limited on ${route}, but the rule table still had room`)
  }

  function open(id: string, record: AccountRecord): Session {
    rateNote = null
    const driver = options.makeDriver(record, noteRate)
    let ended = false
    let streamUp = false
    /** 推送连上过几次：读的途中断过又连回来的，那一份不能用。 */
    let connections = 0
    let loading = false
    let again = false
    let failures = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    let buffered: Push[] = []
    let overflowed = false
    let filling = false
    let refill = false
    let wake: () => void = () => {}
    let fundingSyncing = false
    let fundingAgain = false
    let wakeFunding: () => void = () => {}
    let transferSyncing = false
    let transferAgain = false
    let transferFullNeeded = false
    const transferHintChannels = new Set<TransferChannel>()
    let transferExpectedAt: number | null = null
    let transferEmptyTries = 0
    let transferPendingChannels: TransferChannel[] = []
    let transferPendingPolls = 0
    let transferHeldFullTo: number | null = null
    const transferSeen = new Set<string>()
    let wakeTransfer: () => void = () => {}
    let baselined = false
    /** 推送里见过、还没确认入账的成交。 */
    const heard = new Set<string>()
    const alive = () => !ended && !closed

    function stop() {
      if (ended) return
      ended = true
      clearTimeout(retry)
      wake()
      wakeFunding()
      wakeTransfer()
      driver.stream.close()
    }

    function fail(error: unknown) {
      if (!alive()) return
      const failure = asExchangeError(error)
      if (failure.category === 'other' && !(failure === error)) log(`读取失败：${String(error)}`)
      if (failure.final) {
        stop()
        state = emptyAccountState()
        return setLink('rejected', describeFailure(failure, label))
      }
      log(`${failure.code} ${failure.raw ?? failure.message}`)
      setLink('failed', say(RETRYING, label, failure.raw ?? failure.message))
      clearTimeout(retry)
      if (streamUp) retry = setTimeout(() => void reconcile(), retryMs(failures++))
    }

    const alertOf = (order: AccountOrder, identity: ExchangeIdentity): AccountAlert => ({
      account: identity.ref,
      id: `external:${order.id}`,
      kind: 'external_order',
      message: /*i18n*/ {
        id: 'service.exchange.externalOrder',
        message: '外部下单：{instId} {size}（不是 KATANA 下的）',
        values: { instId: order.instId, size: order.size },
      },
      instId: order.instId,
      orderId: order.id,
      time: now(),
    })

    /** 一条推送折进状态；在途的外部委托第一次出现时告警。 */
    function fold(push: Push): AccountEvent[] {
      const known = new Set(state.orders.map((order) => order.id))
      const events = driver.apply(state, push)
      const { config } = state
      if (config)
        for (const event of events) {
          if (event.type === 'fills' && !isHedge(config))
            for (const fill of event.fills) if (fill.ref) heard.add(`${fill.ref}:${fill.tradeId}`)
          if (event.type !== 'orders') continue
          for (const order of event.orders)
            if (order.external && !known.has(order.id) && !state.alerts.some((item) => item.orderId === order.id))
              events.push({ type: 'alert', alert: alertOf(order, identityOf(config.uid, record.env)) })
        }
      for (const event of events) state = applyAccountEvent(state, event)
      return events
    }

    function reportIncrement(events: readonly AccountEvent[]) {
      if (!sink || !reported) return
      const orders = events.flatMap((event) => (event.type === 'orders' ? event.orders : []))
      const fills = events.flatMap((event) => (event.type === 'fills' ? event.fills : []))
      const balances = events.some((event) => event.type === 'balances') ? reportedBalances(state) : null
      const moved = events.some((event) => event.type === 'positions')
      if (orders.length === 0 && fills.length === 0 && !balances && !moved) return
      sink.update(reported.identity, {
        ...incrementOf(orders, fills, reported.hedge, BASE_UNITS, balances),
        ...(moved ? reportedPositions(state, BASE_UNITS) : {}),
      })
    }

    /** 自己结束了的条件单不进账户状态（它还不是普通委托），直接报给台账。 */
    function reportAlgos(algos: ReportedAlgo[]) {
      if (reported)
        sink?.update(reported.identity, { algos, orders: [], fills: [], hedge: reported.hedge, balances: null })
    }

    /** 实时结算的资金费流水直接经网关写进台账，按交易所流水号去重（#2030）。 */
    function reportCashflows(cashflows: ReportedCashflow[]) {
      if (reported && cashflows.length > 0)
        sink?.update(reported.identity, { orders: [], fills: [], cashflows, hedge: reported.hedge, balances: null })
    }

    function reportSnapshot(identity: ExchangeIdentity, round: FillsRead | 'unread') {
      if (!sink || !state.config) return
      reported = { identity, hedge: isHedge(state.config) }
      const data: VenueSnapshot = snapshotOf(state, BASE_UNITS, now(), round, [...heard])
      if (round !== 'unread' && data.audit) {
        const { from, edge, endpoint, stop: how } = round
        data.audit = { ...data.audit, edge, endpoint, ...(how === 'end' ? { from } : {}) }
      }
      sink.snapshot(identity, data)
    }

    const begin = async (identity: ExchangeIdentity, hedge: boolean) => {
      if (sink && !(await sink.begin(identity, hedge, now()))) throw new Error('「没核全」的标记写不进台账')
    }

    async function reconcile() {
      if (!alive()) return
      if (loading) {
        again = true
        return
      }
      loading = true
      try {
        do {
          again = false
          const connection = connections
          const first = state.syncedAt === null
          const config = await driver.config()
          if (!alive()) return
          remember(id, record, config.uid)
          if (options.claim && !options.claim(config.uid, record.env)) return
          const identity = identityOf(config.uid, record.env)
          const hedge = isHedge(config)
          // 别的都还没写、还没说连上，先存「从已核全那一刻起没核全」
          await begin(identity, hedge)
          const booked = sink ? await sink.fillsState(identity) : null
          const known = booked?.instruments ?? NONE
          baselined ||= booked?.baselined === true
          const { algos, ...read } = await driver.read(config, known)
          if (!alive()) return
          const base: AccountState = {
            ...emptyAccountState(),
            config,
            ...read,
            fills: state.fills,
            alerts: state.alerts,
          }
          // 第一次同步要拿成交定期初仓位，只有它等一轮；别的先连上，成交在后面读
          const round =
            hedge || baselined || !sink
              ? 'unread'
              : await driver.fills({ since: booked?.checkedTo ?? null, state: base, heard: [...heard], known })
          if (!alive()) return
          // 读的时候推送断过：这一份不能用。还断着就等重新连上，已经连回来的马上重读
          if (!streamUp) return
          if (connection !== connections || overflowed) {
            overflowed = false
            again = true
            continue
          }
          const before = new Set(state.orders.map((order) => order.id))
          state = base
          if (round !== 'unread') state = applyAccountEvent(state, { type: 'fills', fills: round.fills })
          for (const order of state.orders)
            if (order.external && (first ? isLiveOrder(order) : !before.has(order.id)))
              state = applyAccountEvent(state, { type: 'alert', alert: alertOf(order, identity) })
          for (const push of buffered) fold(push)
          buffered = []
          state = { ...state, syncedAt: now() }
          failures = 0
          setLink('live')
          emit({ type: 'snapshot', state })
          reportSnapshot(identity, round)
          if (algos && algos.length > 0) reportAlgos(algos)
          broadcast()
          notify()
          void readFills({ onlyIfUnread: round !== 'unread' })
          if (driver.funding) void syncFunding()
          if (driver.transfers) {
            transferFullNeeded = true
            void syncTransfers()
          }
        } while (again && alive())
      } catch (error) {
        fail(error)
      } finally {
        loading = false
      }
    }

    const pause = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms)
        wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })

    const pauseFunding = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms)
        wakeFunding = () => {
          clearTimeout(timer)
          resolve()
        }
      })

    /** 独立同步资金费流水（单向、双向持仓通用，#2030）：失败只退避重试自身，不阻塞账户连接与成交 / 仓位同步。 */
    async function syncFunding() {
      const { config } = state
      const loadFunding = driver.funding
      if (!sink || !config || !loadFunding) return
      if (fundingSyncing) {
        fundingAgain = true
        return wakeFunding()
      }
      fundingSyncing = true
      const identity = identityOf(config.uid, record.env)
      const hedge = isHedge(config)
      let failed = 0
      try {
        while (alive() && link === 'live') {
          fundingAgain = false
          const connection = connections
          try {
            const known = await sink.fillsState(identity)
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            if (!known) return
            const watermark = known.fundingCheckedTo ?? known.checkedTo
            const targetTo = Math.max(1, now() - FUNDING_SLACK_MS)
            const since = watermark && watermark > 0 ? Math.max(0, watermark - FUNDING_SLACK_MS) : null
            const cashflows = await loadFunding(since)
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            failed = 0
            sink.update(identity, {
              orders: [],
              fills: [],
              cashflows,
              funding: { checkedTo: targetTo, cursor: null },
              hedge,
              balances: null,
            })
            const committed = await sink.fillsState(identity)
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            if (!committed) return
            if ((committed.fundingCheckedTo ?? 0) < targetTo) {
              await pauseFunding(retryMs(failed++))
              continue
            }
            if (fundingAgain) continue
            return
          } catch (error) {
            if (!alive()) return
            const failure = asExchangeError(error)
            if (failure.final) return fail(failure)
            log(`读资金流水失败，稍后再读：${failure.raw ?? (error instanceof Error ? error.message : String(error))}`)
            await pauseFunding(retryMs(failed++))
          }
        }
      } finally {
        fundingSyncing = false
      }
    }

    const pauseTransfer = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms)
        wakeTransfer = () => {
          clearTimeout(timer)
          resolve()
        }
      })

    /**
     * 独立同步转入转出流水（单向、双向持仓通用）：
     * - 失败（含钱包接口权限不足如 -2015）绝不让整个账户断开，只标 transferUnread 并拉长间隔重试；
     * - 仍在途（未到终态）的充提 / 划转钉住 transferCheckedTo 不越过最早未完成项提交时间，并按退避续查直至终态；
     * - 实时余额变动推送按方向只查对应子通道，延迟可见时退避重试。
     */
    async function syncTransfers() {
      const { config } = state
      const loadTransfers = driver.transfers
      if (!sink || !config || !loadTransfers) return
      if (transferSyncing) {
        transferAgain = true
        return wakeTransfer()
      }
      transferSyncing = true
      const identity = identityOf(config.uid, record.env)
      const hedge = isHedge(config)
      let failed = 0
      try {
        while (alive() && link === 'live') {
          const full = transferFullNeeded
          transferFullNeeded = false
          transferAgain = false
          const channels: readonly TransferChannel[] = full
            ? ALL_TRANSFER_CHANNELS
            : transferHintChannels.size > 0
              ? [...new Set([...transferHintChannels, ...transferPendingChannels])]
              : transferPendingChannels.length > 0
                ? [...transferPendingChannels]
                : ALL_TRANSFER_CHANNELS
          transferHintChannels.clear()
          const connection = connections
          try {
            const known = await sink.fillsState(identity)
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            if (!known) return
            // 不回退到 checkedTo：升级前从未同步过转账的账户必须执行首次回补，避免把旧水位误标为已同步。
            const watermark = known.transferCheckedTo
            const readTo = Math.max(1, now() - FUNDING_SLACK_MS)
            if (full) transferHeldFullTo = Math.max(transferHeldFullTo ?? 0, readTo)
            let since = watermark && watermark > 0 ? Math.max(0, watermark - FUNDING_SLACK_MS) : null
            if (transferExpectedAt !== null && since !== null)
              since = Math.min(since, Math.max(0, transferExpectedAt - FUNDING_SLACK_MS))
            const result = await loadTransfers({ since, channels })
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            failed = 0
            transferPendingChannels = [...result.pendingChannels]
            const fresh = result.cashflows.filter((item) => !transferSeen.has(item.dedupeKey))
            for (const item of fresh) transferSeen.add(item.dedupeKey)

            const expectedAt = transferExpectedAt
            const matched =
              expectedAt === null ||
              fresh.some((item) => !full || item.time >= expectedAt - TRANSFER_MATCH_SLACK_MS) ||
              result.earliestPendingAt !== null
            const retryEmpty = expectedAt !== null && !matched && transferEmptyTries < TRANSFER_EMPTY_RETRIES
            const transferUnread =
              result.earliestPendingAt !== null ||
              retryEmpty ||
              transferAgain ||
              transferFullNeeded ||
              transferHintChannels.size > 0
            let targetTo: number | undefined
            if (transferHeldFullTo !== null) {
              if (result.earliestPendingAt !== null) {
                targetTo = Math.min(transferHeldFullTo, Math.max(0, result.earliestPendingAt - 1))
              } else {
                targetTo = transferHeldFullTo
                transferHeldFullTo = null
              }
            }
            const transfer: { checkedTo?: number; cursor?: null; unread: boolean } = {
              ...(targetTo !== undefined && targetTo > 0 ? { checkedTo: targetTo, cursor: null } : {}),
              unread: transferUnread,
            }
            sink.update(identity, {
              orders: [],
              fills: [],
              cashflows: result.cashflows,
              transfer,
              hedge,
              balances: null,
            })
            const committed = await sink.fillsState(identity)
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            if (!committed) return
            if (targetTo !== undefined && targetTo > 0 && (committed.transferCheckedTo ?? 0) < targetTo) {
              if (result.earliestPendingAt === null && transferHeldFullTo === null) transferHeldFullTo = targetTo
              await pauseTransfer(retryMs(failed++))
              continue
            }

            if (expectedAt !== null) {
              if (matched) {
                if (transferExpectedAt === expectedAt) {
                  transferExpectedAt = null
                  transferEmptyTries = 0
                }
              } else if (retryEmpty) {
                if (!full) for (const channel of channels) transferHintChannels.add(channel)
                await pauseTransfer(retryMs(transferEmptyTries++))
                continue
              } else if (transferExpectedAt === expectedAt) {
                transferExpectedAt = null
                transferEmptyTries = 0
              }
            }

            if (transferAgain || transferFullNeeded || transferHintChannels.size > 0) continue
            if (result.earliestPendingAt !== null) {
              const pendingDelay = Math.min(60_000, Math.max(80, retryMs(transferPendingPolls++) * 5))
              await pauseTransfer(pendingDelay)
              continue
            }
            transferPendingPolls = 0
            return
          } catch (error) {
            if (!alive()) return
            const failure = asExchangeError(error)
            if (full) transferFullNeeded = true
            else for (const channel of channels) transferHintChannels.add(channel)
            sink.update(identity, {
              orders: [],
              fills: [],
              transfer: { unread: true },
              hedge,
              balances: null,
            })
            if (failure.final) {
              // 钱包接口权限不足（如币安 -2015）只标「转账没读到」并隔久再试，绝不让整个账户断开。
              log(`读转账流水权限受限，已标未读并延后重试：${failure.code} ${failure.raw ?? failure.message}`)
              const slowDelay = options.retryMs ? Math.max(100, retryMs(failed++) * 5) : REREAD_SLOW_MS
              await pauseTransfer(slowDelay)
              continue
            }
            log(`读转账流水失败，稍后再读：${failure.raw ?? (error instanceof Error ? error.message : String(error))}`)
            await pauseTransfer(retryMs(failed++))
          }
        }
      } finally {
        transferSyncing = false
      }
    }

    /** 成交在后面接着读，读回上次核全的那一刻、丢掉过的都补齐为止；读的时候照常交易。 */
    async function readFills({ wait = 0, onlyIfUnread = false } = {}) {
      const { config } = state
      if (!sink || !config || isHedge(config)) return
      if (filling) {
        refill = true
        return wake()
      }
      filling = true
      const identity = identityOf(config.uid, record.env)
      let tries = 0
      let failed = 0
      try {
        if (wait > 0) await pause(wait)
        if (onlyIfUnread && !refill && !(await sink.fillsState(identity))?.unread) return
        while (alive() && link === 'live') {
          refill = false
          const connection = connections
          try {
            await begin(identity, false)
            const booked = await sink.fillsState(identity)
            const known = booked?.instruments ?? NONE
            const round = await driver.fills({
              since: booked?.checkedTo ?? (booked?.baselined ? 0 : null),
              state,
              heard: [...heard],
              known,
            })
            // 仓位要跟成交是同一刻的：先前那份来比会说对不上
            const shown = state
            const read = await driver.read(config, known)
            if (connection !== connections) continue
            if (!alive() || link !== 'live') return
            failed = 0
            // 问的时候又来过推送的，推送更新，留着它
            if (state === shown) state = { ...state, positions: read.positions }
            const seen = new Set(state.fills.map((fill) => fill.id))
            const fresh = round.fills.filter((fill) => !seen.has(fill.id))
            if (fresh.length > 0) {
              const event: AccountEvent = { type: 'fills', fills: fresh }
              state = applyAccountEvent(state, event)
              emit(event)
            }
            reportSnapshot(identity, round)
            if (round.stop === 'capped') continue
            const after = await sink.fillsState(identity, [...heard])
            for (const key of after?.booked ?? []) heard.delete(key)
            for (const fill of round.fills) heard.delete(`${fill.ref}:${fill.tradeId}`)
            if (refill) continue
            if (!after?.unread) return
            await pause(tries < REREADS ? retryMs(tries++) : REREAD_SLOW_MS)
          } catch (error) {
            if (!alive()) return
            const failure = asExchangeError(error)
            if (failure.final) return fail(failure)
            log(`读成交失败，稍后再读：${failure.raw ?? (error instanceof Error ? error.message : String(error))}`)
            await pause(retryMs(failed++))
          }
        }
      } finally {
        filling = false
      }
    }

    setLink('connecting', texts.connecting)
    driver.stream.onLink((next) => {
      if (!alive()) return
      if (next === 'up') {
        streamUp = true
        connections += 1
        void reconcile()
        return
      }
      streamUp = false
      clearTimeout(retry)
      transferExpectedAt = null
      transferEmptyTries = 0
      transferPendingPolls = 0
      transferHeldFullTo = null
      transferHintChannels.clear()
      transferPendingChannels = []
      wakeFunding()
      wakeTransfer()
      setLink('down', texts.down)
    })
    driver.stream.start((push) => {
      if (!alive()) return
      if (push.kind === 'failed') return fail(push.error)
      if (push.kind === 'stale') return void reconcile()
      if (push.kind === 'algos') return reportAlgos(push.algos)
      if (push.kind === 'cashflows') return reportCashflows(push.cashflows)
      if (push.kind === 'transferHint') {
        for (const channel of push.channels) transferHintChannels.add(channel)
        transferExpectedAt = transferExpectedAt === null ? push.at : Math.max(transferExpectedAt, push.at)
        transferEmptyTries = 0
        if (sink && state.config && reported) {
          sink.update(identityOf(state.config.uid, record.env), {
            orders: [],
            fills: [],
            transfer: { unread: true },
            hedge: isHedge(state.config),
            balances: null,
          })
        }
        if (link === 'live' && !loading) void syncTransfers()
        else transferAgain = true
        return
      }
      if (link !== 'live' || loading) {
        buffered.push(push.data)
        if (buffered.length > BUFFER_LIMIT) {
          buffered = []
          overflowed = true
        }
        return
      }
      const events = fold(push.data)
      for (const event of events) emit(event)
      reportIncrement(events)
    })
    return {
      record,
      driver,
      stop,
      reconcile: () => void reconcile(),
      reread: () => void readFills({ wait: retryMs(0) }),
    }
  }

  /** 读到的 uid 补进同一条记录，重启后查重仍认得；写不进不影响连接。 */
  function remember(id: string, record: AccountRecord, uid: string) {
    if (record.uid === uid) return
    record.uid = uid
    try {
      vault.write(vaultNameOf(provider, id), record)
    } catch {
      log('账户 uid 没写回保险箱')
    }
  }

  function endSession() {
    if (reported && link === 'live') sink?.link(reported.identity, 'disconnected', reported.hedge)
    reported = null
    session?.stop()
    session = null
    state = emptyAccountState()
  }

  /** 按现在「要不要连」和存着的密钥重开会话。 */
  function reopen() {
    endSession()
    // 已经报过断开了：换状态时别再报一次
    link = 'not_configured'
    reason = undefined
    const health = vault.status()
    if (health.state !== 'ready') return setLink('not_configured', health.reason)
    const id = wanted ?? stored()[0]
    const loaded = id === undefined ? { state: 'none' as const } : load(id)
    if (loaded.state === 'none') return setLink('not_configured', texts.notConfigured)
    if (loaded.state === 'unreadable') return setLink('not_configured', loaded.message)
    if (wanted === null || !started) return setLink('not_configured', texts.notOpened)
    session = open(wanted, loaded.record)
  }

  const off = (code: 'not_configured' | 'disconnected' | 'error' | 'source_unsupported', text: Text): Capability => ({
    ok: false,
    reason: { code, text },
  })
  function capabilities(): { account: Capability; trading: Capability } {
    const why = reason ?? texts.notConfigured
    if (link === 'live')
      return {
        account: { ok: true },
        trading: state.config?.permissions.includes('trade')
          ? { ok: true }
          : off('source_unsupported', texts.noPermission),
      }
    const code =
      link === 'failed' ? 'error' : link === 'connecting' || link === 'down' ? 'disconnected' : 'not_configured'
    return { account: off(code, why), trading: off(code, texts.offline) }
  }

  function rowOf(id: string): ConnectionRow {
    const loaded = load(id)
    if (loaded.state !== 'ok')
      return {
        id,
        stored: 'unreadable',
        active: false,
        connected: false,
        link: 'idle',
        reason: loaded.state === 'unreadable' ? loaded.message : texts.notConfigured,
        config: null,
        warnings: [],
      }
    const connected = wanted === id
    const { env, uid } = loaded.record
    return {
      id,
      provider,
      env,
      ...(uid === undefined ? {} : { uid }),
      stored: 'ok',
      active: connected,
      connected,
      link: connected ? link : 'idle',
      ...(connected ? (link === 'live' ? {} : { reason: reason ?? texts.notConfigured }) : { reason: texts.notOpened }),
      config: connected ? state.config : null,
      warnings: connected
        ? [...(state.config?.permissions.includes('withdraw') ? [texts.withdraw] : []), ...(rateNote ? [rateNote] : [])]
        : [],
    }
  }

  async function validate(record: AccountRecord): Promise<Verdict> {
    const driver = options.makeDriver(record, noteRate)
    try {
      const { uid, permissions } = await driver.config()
      return {
        ok: true,
        uid,
        permissions,
        warnings: [
          ...(permissions.includes('withdraw') ? [texts.withdraw] : []),
          ...(permissions.includes('trade') ? [] : [texts.readOnly]),
        ],
      }
    } catch (error) {
      const failure = asExchangeError(error)
      return {
        ok: false,
        error: failure.category,
        message: describeFailure(failure, label),
        code: failure.code,
        field: failure.field,
        ...(failure.raw === undefined ? {} : { detail: failure.raw }),
      }
    } finally {
      driver.stream.close()
    }
  }

  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task)
    queue = run.catch(() => {})
    return run
  }

  return {
    capabilities,
    watch(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    feed: {
      subscribe(onEvent, onStatus) {
        const watcher = { onEvent, onStatus }
        watchers.add(watcher)
        if (link === 'live') {
          onEvent({ type: 'snapshot', state })
          onStatus(true)
        } else onStatus(false, reason)
        return () => void watchers.delete(watcher)
      },
    },
    tradeSession(identity) {
      const { config } = state
      if (link !== 'live' || !config || !session) return null
      const { env } = session.record
      if (identity && (identity.uid !== config.uid || identity.env !== env)) return null
      return { uid: config.uid, env, permissions: config.permissions, trade: session.driver.trade }
    },
    attachLedger(next) {
      if (sink || closed) return
      sink = next
      next.addSource({
        provider,
        // 收到就直接交，手里没有排着的
        handOver: () => false,
        reread: () => session?.reread(),
        ready: () => link === 'live',
        direct(ref) {
          const [head, uid, env] = ref.split(':')
          if (!session || !uid || head !== provider || env !== session.record.env || session.record.uid !== uid)
            return null
          return session.driver.direct(uid)
        },
      })
      session?.reconcile()
    },
    status: () => ({
      vault: vault.status(),
      connection: session ? wanted : null,
      configured: stored().length > 0,
      link,
      ...(link === 'live' ? {} : { reason: reason ?? texts.notConfigured }),
      config: state.config,
    }),
    start() {
      if (started || closed) return
      started = true
      reopen()
    },
    connections: () => stored().map(rowOf),
    validate,
    async confirmUid(id) {
      const loaded = load(id)
      if (loaded.state === 'none') return null
      if (loaded.state !== 'ok') return UNREADABLE
      if (loaded.record.uid !== undefined) return null
      const verdict = await validate(loaded.record)
      if (!verdict.ok) return verdict.message
      remember(id, loaded.record, verdict.uid)
      return null
    },
    configure: (id, record) =>
      serial(async () => {
        if (closed) throw new Error('服务正在关闭')
        const health = vault.status()
        if (health.state !== 'ready') throw new ConfigureError('vault_unavailable', health.reason)
        // 先向交易所验一次，没过什么也不存
        const verdict = await validate(record)
        if (!verdict.ok) {
          const { error, message, code, field, detail } = verdict
          throw new ConfigureError(error, message, {
            ...(code === undefined ? {} : { code }),
            ...(field === undefined ? {} : { field }),
            ...(detail === undefined ? {} : { detail }),
          })
        }
        try {
          vault.write(vaultNameOf(provider, id), { ...record, uid: verdict.uid })
        } catch {
          throw new ConfigureError('vault_unavailable', VAULT_WRITE)
        }
        // 正连着的用新密钥重连；没连的只是存下
        if (wanted === null || wanted === id) reopen()
        return { connection: rowOf(id), warnings: verdict.warnings }
      }),
    connect(id) {
      const again = wanted === id && session !== null
      wanted = id
      if (load(id).state !== 'ok') return null
      if (!again) reopen()
      return rowOf(id)
    },
    disconnect(id) {
      if (wanted === id) {
        wanted = null
        reopen()
      }
      return load(id).state === 'none' ? null : rowOf(id)
    },
    clear: (id) =>
      serial(async () => {
        vault.remove(vaultNameOf(provider, id))
        if (wanted === id) wanted = null
        reopen()
      }),
    close() {
      if (closed) return
      endSession()
      closed = true
      listeners.clear()
      watchers.clear()
    },
  }
}
