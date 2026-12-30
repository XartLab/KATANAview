// SPDX-License-Identifier: AGPL-3.0-only
/* oxlint-disable katana-i18n/no-cjk-literal -- 日志与「发出后没回话」的原因是存档文字，不随界面语言变；给用户看的话都是带 i18n 注释的 Message */
// QMT 连接的接入管理（#1697）：把保险箱里的「桥地址 + token」接成一个会话——桥的客户端、对账与回报入台账、下单要用的当天涨跌停价与持仓可用数量。
// 做法对齐 OKX 账户管理器（exchanges/okx/account/manager.ts）：连接的元数据在连接列表（#1688），密钥在保险箱（名字 qmt-<id>），
// 用户点「连接」才连、点「断开」就停，存了不等于连。和 OKX 不同：可以同时连几个（一个连接一个 QMT 资金账号，台账里一个账户）。
//
// 一次会话：桥的客户端连上、收到 hello（带资金账号与模拟 / 实盘标签）→ 台账里账户标已连 → 先订（推送已经在收）后读当天全量（委托、成交、持仓、资产）
// → 对账写进台账；之后每条推送变成增量；桥断了或 QMT 客户端掉线，账户标断开（记录保留）；回来再读一次全量对账（断线期间漏掉的成交由成交号去重补上）。
// 外部下单（QMT 客户端、QMT 里的策略，没有我们的委托备注）进台账时标「外部下单」，备注写它的策略名；只检测，不拦截（decisions.md、gateway.md）。

import type { ExchangeIdentity } from '@katanaview/execution'
import { type Message, type Text } from '@katanaview/market/wire/message'
import { VaultError, type SecretVault } from '../../secrets/vault.ts'
import type { ExchangeLedgerSink } from '../account-sink.ts'
import { BridgeRequestError, createBridgeClient, type BridgeClient, type BridgeState } from './client.ts'
import {
  codeOfRef,
  identityOf,
  refOfCode,
  reportedBalances,
  reportedFill,
  reportedOrder,
  snapshotOf,
} from './mapping.ts'
import type { BridgeEvent, BridgeLimits, BridgeOrder, BridgeSnapshot } from './protocol.ts'
import {
  createQmtcliReader,
  createQmtcliTrader,
  DRY_RUN_TEXT,
  QmtcliError,
  type QmtcliReader,
  type QmtcliTrader,
  type RunQmtcli,
} from './qmtcli.ts'
import { signCommand } from './token.ts'

/** 两种接法：桥（ws 地址 + token，能下单）；qmtcli（填命令，经大 QMT 的策略桥读账户、下单、撤单）。 */
/** 只读锁：设了 'locked' 这条连接只能看不能下单（默认不设 = 可下单，decisions 2026-12-17）。 */
export type QmtBridgeRecord = { url: string; token: string; env: 'demo' | 'live'; trading?: 'locked' }
export type QmtcliRecord = { command: string; env: 'demo' | 'live' }
export type QmtRecord = QmtBridgeRecord | QmtcliRecord
const isCli = (record: QmtRecord): record is QmtcliRecord => 'command' in record

export type QmtLink = 'connecting' | 'live' | 'down' | 'rejected'

export type QmtConnectionStatus = {
  id: string
  provider: 'qmt'
  env?: 'demo' | 'live'
  stored: 'ok' | 'unreadable'
  /** 会话在不在跑（用户点了连接）。 */
  active: boolean
  link: QmtLink | 'idle'
  reason?: Text
  connected: boolean
  /** 桥给的资金账号：台账里账户的 external.ref 是 qmt:<它>。连上过才有。 */
  uid?: string
  /** 这条连接是否设了只读锁（设了只能看不能下单，默认不设）。 */
  trading?: 'enabled' | 'locked'
  warnings: Message[]
}

export type QmtPlaceIn = { code: string; side: 'buy' | 'sell'; qty: number; price: string; remark: string }
/** 下单的结果：accepted 带 QMT 的委托号（桥的 ack 可能没带）；unknown 是发没发出去不知道（不重发，等核实）。 */
export type QmtPlaceOutcome =
  | { kind: 'accepted'; orderId?: string }
  | { kind: 'rejected'; code: string; message: string }
  | { kind: 'unknown'; why: string }
export type QmtCancelOutcome =
  | { kind: 'ok' }
  | { kind: 'rejected'; code: string; message: string }
  | { kind: 'unknown'; why: string }

/** 下单要用的一个会话的视图；场所（venue.ts）经它下单、撤单、查当天的涨跌停价与可用数量。桥与 qmtcli 两种接法各自实现。 */
export type QmtSessionView = {
  id: string
  /** 现在能不能下单：ok 能；offline 会话没连上；xt_offline 桥连着但 QMT 客户端没连上；locked 这条连接设了只读锁。 */
  readiness(): 'ok' | 'offline' | 'xt_offline' | 'locked'
  /** 账户通道连着（核实待核实的单的前提）。 */
  xtConnected(): boolean
  /** 桥：重新读一次当天全量，读不到是 null。qmtcli 是 null：它按时间轮着读，看 ordersAsOf。 */
  reread: (() => Promise<BridgeSnapshot | null>) | null
  /** 桥的当天全量（核实待核实的单用）是几点开始读的；桥是推送，永远是新的。 */
  ordersAsOf(): number
  place(order: QmtPlaceIn): Promise<QmtPlaceOutcome>
  cancel(exchangeOrderId: string): Promise<QmtCancelOutcome>
  /** ref → 持仓与可用数量。 */
  positions(): ReadonlyMap<string, { volume: number; canUse: number }>
  /** 当天的涨跌停价；没取到（或昨天的）是 null，同时去取。 */
  limitsOf(ref: string): BridgeLimits | null
  /** 最近一次全量里的委托（核实待核实的单用）。 */
  orders(): readonly BridgeOrder[]
}

export type QmtManager = {
  attachLedger(sink: ExchangeLedgerSink): void
  connections(): QmtConnectionStatus[]
  validate(
    record: QmtRecord,
  ): Promise<
    | { ok: true; account: string; env: 'sim' | 'live'; trading: 'enabled' | 'locked'; warnings: Message[] }
    | { ok: false; error: string; message: Message }
  >
  /** 验证，过了才存。没过什么也不存。 */
  configure(
    id: string,
    record: QmtRecord,
  ): Promise<
    { ok: true; connection: QmtConnectionStatus; warnings: Message[] } | { ok: false; error: string; message: Message }
  >
  connect(id: string): QmtConnectionStatus | null
  disconnect(id: string): QmtConnectionStatus | null
  clear(id: string): Promise<void>
  /** 这个账户（external.ref 是 qmt:<资金账号>）现在的会话；没连着是 null。 */
  sessionOf(ref: string): QmtSessionView | null
  /** 状态变了、对账完成了通知（场所据此核实待核实的单）。 */
  watch(listener: () => void): () => void
  close(): void
}

export type QmtManagerOptions = {
  vault: SecretVault
  now?: () => number
  log?: (message: string) => void
  /** 验证时最多等多久连上桥，毫秒；取 8 秒（和命令回答同量级，自定）。 */
  verifyMs?: number
  /** qmtcli 接法多久读一次账户，毫秒；取 5 秒（自定）。 */
  pollMs?: number
  /** 测试用：替换跑 qmtcli 的方式。 */
  runQmtcli?: RunQmtcli
}

const NAME = (id: string) => `qmt-${id}`

const SHANGHAI = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' })
/** 取不到涨跌停价时多久再试，毫秒（防止每次下单都去问）。自定。 */
const LIMITS_RETRY_MS = 30_000

export const BAD_URL: Message = /*i18n*/ {
  id: 'service.qmt.badUrl',
  message: '桥地址要写成 ws://主机:端口（桥在另一台机器上时用它的局域网地址）',
}
const BAD_TOKEN: Message = /*i18n*/ { id: 'service.qmt.badToken', message: 'token 至少 16 个字符' }
const UNREACHABLE: Message = /*i18n*/ {
  id: 'service.qmt.unreachable',
  message: '连不上桥：确认桥已经在 Windows 上启动，地址和端口对，防火墙放行',
}
const REJECTED: Message = /*i18n*/ { id: 'service.qmt.rejected', message: '桥拒绝了这个 token：和启动桥时用的对不上' }
const XT_DOWN: Message = /*i18n*/ {
  id: 'service.qmt.xtDown',
  message: '桥连着，但 QMT 客户端没连上：确认 miniQMT 已启动并登录（极简模式）',
}
const CLI_DRY_RUN: Message = /*i18n*/ {
  id: 'service.qmt.cliDryRun',
  message: 'qmtcli 桥在 dry_run：把 connection.json 的 dry_run 改成 false',
}
const BAD_COMMAND: Message = /*i18n*/ {
  id: 'service.qmt.badCommand',
  message: '填 qmtcli 的命令，例如 qmtcli 或 C:/tools/qmtcli.exe（一行，不超过 300 个字符）',
}
const BAD_TRADING: Message = /*i18n*/ { id: 'service.qmt.badTrading', message: '只读锁的值只能是 locked 或 enabled' }
const CLI_SPAWN: Message = /*i18n*/ {
  id: 'service.qmt.cliSpawn',
  message: '跑不起 qmtcli：确认本机装了 qmtcli，命令或路径填得对',
}
const CLI_BRIDGE: Message = /*i18n*/ {
  id: 'service.qmt.cliBridge',
  message: 'qmtcli 读不到账户：确认 QMT 已登录、策略桥在运行（qmtcli doctor --accept 全绿）',
}

export const LOCKED: Message = /*i18n*/ {
  id: 'service.qmt.locked',
  message: '这条连接设了只读锁，只能看不能下单：在连接里去掉只读锁（trading: locked）',
}

/** 地址只认 ws / wss，防止把别的协议或带路径的东西当桥地址。 */
export function parseRecord(body: unknown): { ok: true; record: QmtRecord } | { ok: false; message: Message } {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    return { ok: false, message: /*i18n*/ { id: 'service.credentials.badBody', message: '请求体不对' } }
  const { url, token, env, command, trading } = body as Record<string, unknown>
  if (command !== undefined) {
    if (typeof command !== 'string' || !command.trim() || command.length > 300 || /[\r\n]/.test(command))
      return { ok: false, message: BAD_COMMAND }
    if (env !== 'demo' && env !== 'live')
      return { ok: false, message: /*i18n*/ { id: 'service.qmt.badEnv', message: '要选模拟或实盘' } }
    return { ok: true, record: { command: command.trim(), env } }
  }
  if (typeof url !== 'string' || !/^wss?:\/\/[^\s/]+$/.test(url.trim())) return { ok: false, message: BAD_URL }
  if (typeof token !== 'string' || token.trim().length < 16 || token.length > 256)
    return { ok: false, message: BAD_TOKEN }
  if (env !== 'demo' && env !== 'live')
    return { ok: false, message: /*i18n*/ { id: 'service.qmt.badEnv', message: '要选模拟或实盘' } }
  if (trading !== undefined && trading !== 'locked' && trading !== 'enabled') return { ok: false, message: BAD_TRADING }
  return {
    ok: true,
    record: {
      url: url.trim(),
      token: token.trim(),
      env,
      ...(trading === 'locked' ? { trading: 'locked' as const } : {}),
    },
  }
}

type CliSession = {
  id: string
  record: QmtcliRecord
  reader: QmtcliReader
  identity: ExchangeIdentity | null
  link: QmtLink
  reason?: Text
  account?: string
  trader: QmtcliTrader
  positions: Map<string, { volume: number; canUse: number }>
  orders: BridgeOrder[]
  /** 最近一次读账户是几点开始读的。 */
  readAt: number
  limits: Map<string, { date: string; limits: BridgeLimits | null; at: number }>
  asking: Set<string>
  /** 桥回过 dry_run：下的单没有真发出去。 */
  dryRun: boolean
  timer: ReturnType<typeof setTimeout> | null
  busy: boolean
  stopped: boolean
}

const cliReason = (error: unknown): Message =>
  error instanceof QmtcliError && error.kind === 'spawn' ? CLI_SPAWN : CLI_BRIDGE

type Session = {
  id: string
  record: QmtBridgeRecord
  client: BridgeClient
  identity: ExchangeIdentity | null
  link: QmtLink
  reason?: Text
  positions: Map<string, { volume: number; canUse: number }>
  limits: Map<string, { date: string; limits: BridgeLimits | null; at: number }>
  asking: Set<string>
  orders: BridgeOrder[]
  stops: (() => void)[]
}

export function createQmtManager(options: QmtManagerOptions): QmtManager {
  const { vault } = options
  const now = options.now ?? Date.now
  const log = options.log ?? (() => {})
  const sessions = new Map<string, Session>()
  const cliSessions = new Map<string, CliSession>()
  const pollMs = options.pollMs ?? 5000
  const readerOf = (record: QmtcliRecord) =>
    createQmtcliReader({ command: record.command, now, ...(options.runQmtcli ? { run: options.runQmtcli } : {}) })
  const traderOf = (record: QmtcliRecord) =>
    createQmtcliTrader({ command: record.command, ...(options.runQmtcli ? { run: options.runQmtcli } : {}) })
  const listeners = new Set<() => void>()
  let sink: ExchangeLedgerSink | null = null
  let closed = false
  const notify = () => {
    for (const listener of listeners) listener()
  }

  const read = (id: string): { record: QmtRecord } | 'missing' | 'unreadable' => {
    const stored = vault.read(NAME(id))
    if (!stored.ok) return stored.reason === 'missing' ? 'missing' : 'unreadable'
    const parsed = parseRecord(stored.value)
    return parsed.ok ? { record: parsed.record } : 'unreadable'
  }

  const today = () => SHANGHAI.format(now())

  type LimitsHolder = {
    limits: Map<string, { date: string; limits: BridgeLimits | null; at: number }>
    asking: Set<string>
  }

  function limitsFor(
    holder: LimitsHolder,
    ref: string,
    load: (code: string) => Promise<BridgeLimits | null>,
  ): BridgeLimits | null {
    const found = holder.limits.get(ref)
    if (found && found.date === today() && (found.limits !== null || now() - found.at < LIMITS_RETRY_MS))
      return found.limits
    if (!holder.asking.has(ref)) {
      holder.asking.add(ref)
      void fetchLimits(holder, ref, load)
    }
    return found && found.date === today() ? found.limits : null
  }

  async function fetchLimits(holder: LimitsHolder, ref: string, load: (code: string) => Promise<BridgeLimits | null>) {
    try {
      const code = codeOfRef(ref)
      if (!code) return
      holder.limits.set(ref, { date: today(), limits: await load(code), at: now() })
    } catch (error) {
      log(`QMT 取涨跌停价失败（${ref}）：${String(error)}`)
    } finally {
      holder.asking.delete(ref)
    }
  }

  const bridgeLimits = (session: Session) => async (code: string) => {
    const reply = await session.client.request({ op: 'limits', code })
    return reply.type === 'limits' ? reply.limits : null
  }
  const limitsOfBridge = (session: Session, ref: string) => limitsFor(session, ref, bridgeLimits(session))
  const limitsOfCli = (session: CliSession, ref: string) =>
    limitsFor(session, ref, async (code) => {
      try {
        return await session.trader.limits(code)
      } catch {
        return null
      }
    })

  async function reconcile(session: Session): Promise<BridgeSnapshot | null> {
    try {
      const reply = await session.client.request({ op: 'snapshot' })
      if (reply.type !== 'snapshot' || !session.identity) return null
      session.positions = new Map(
        reply.positions.map((item) => [refOfCode(item.code), { volume: item.volume, canUse: item.can_use }]),
      )
      session.orders = [...reply.orders]
      sink?.snapshot(session.identity, snapshotOf(reply, now()))
      // 持仓与未结委托涉及的品种，先把当天的涨跌停价取好：下单时同步用
      for (const ref of new Set([...session.positions.keys(), ...reply.orders.map((o) => refOfCode(o.code))]))
        limitsOfBridge(session, ref)
      notify()
      return reply
    } catch (error) {
      log(`QMT 读当天全量失败：${String(error)}`)
      return null
    }
  }

  function onUp(session: Session) {
    const hello = session.client.hello()
    if (!hello) return
    session.identity = identityOf(hello.account, hello.env)
    if (hello.xt === 'connected') {
      session.link = 'live'
      delete session.reason
      sink?.link(session.identity, 'connected', false)
      void reconcile(session)
    } else {
      session.link = 'down'
      session.reason = XT_DOWN
      sink?.link(session.identity, 'disconnected', false)
    }
    notify()
  }

  function onState(session: Session, state: BridgeState) {
    if (state === 'up') return onUp(session)
    if (state === 'rejected') {
      session.link = 'rejected'
      session.reason = REJECTED
    } else if (state === 'down') {
      session.link = session.link === 'rejected' ? 'rejected' : 'down'
      session.reason = UNREACHABLE
    }
    if (session.identity) sink?.link(session.identity, 'disconnected', false)
    notify()
  }

  function onEvent(session: Session, event: BridgeEvent) {
    const identity = session.identity
    if (!identity) return
    switch (event.kind) {
      case 'order': {
        const at = session.orders.findIndex((item) => item.order_id === event.data.order_id)
        if (at >= 0) session.orders[at] = event.data
        else session.orders.push(event.data)
        sink?.update(identity, { orders: [reportedOrder(event.data, now())], fills: [], hedge: false })
        break
      }
      case 'trade':
        sink?.update(identity, { orders: [], fills: [reportedFill(event.data)], hedge: false })
        break
      case 'asset':
        sink?.update(identity, { orders: [], fills: [], hedge: false, balances: reportedBalances(event.data) })
        break
      case 'position': {
        const ref = refOfCode(event.data.code)
        if (event.data.volume > 0) session.positions.set(ref, { volume: event.data.volume, canUse: event.data.can_use })
        else session.positions.delete(ref)
        break
      }
      case 'xt':
        if (event.data.state === 'connected') {
          session.link = 'live'
          delete session.reason
          sink?.link(identity, 'connected', false)
          void reconcile(session)
        } else {
          session.link = 'down'
          session.reason = XT_DOWN
          sink?.link(identity, 'disconnected', false)
        }
        notify()
        break
      case 'order_error':
      case 'cancel_error':
        log(`QMT 报错：${event.data.message}（委托 ${event.data.order_id}）`)
        break
    }
  }

  async function poll(session: CliSession) {
    if (session.stopped || session.busy) return
    session.busy = true
    session.readAt = now()
    try {
      const { account, snapshot } = await session.reader.read()
      if (session.stopped) return
      const identity = identityOf(account, session.record.env === 'demo' ? 'sim' : 'live')
      const wasLive = session.link === 'live'
      session.identity = identity
      session.account = account
      session.positions = new Map(
        snapshot.positions.map((item) => [refOfCode(item.code), { volume: item.volume, canUse: item.can_use }]),
      )
      session.orders = [...snapshot.orders]
      session.link = 'live'
      delete session.reason
      if (!wasLive) sink?.link(identity, 'connected', false)
      sink?.snapshot(identity, snapshotOf(snapshot, now()))
      notify()
    } catch (error) {
      if (session.stopped) return
      log(`qmtcli 读账户失败：${String(error)}`)
      const wasLive = session.link === 'live'
      session.link = 'down'
      session.reason = cliReason(error)
      if (wasLive && session.identity) sink?.link(session.identity, 'disconnected', false)
      notify()
    } finally {
      session.busy = false
      if (!session.stopped) session.timer = setTimeout(() => void poll(session), pollMs)
    }
  }

  function startCli(id: string, record: QmtcliRecord) {
    const session: CliSession = {
      id,
      record,
      reader: readerOf(record),
      trader: traderOf(record),
      positions: new Map(),
      orders: [],
      readAt: 0,
      limits: new Map(),
      asking: new Set(),
      dryRun: false,
      identity: null,
      link: 'connecting',
      timer: null,
      busy: false,
      stopped: false,
    }
    cliSessions.set(id, session)
    void poll(session)
  }

  function stopCli(id: string) {
    const session = cliSessions.get(id)
    if (!session) return
    cliSessions.delete(id)
    session.stopped = true
    if (session.timer) clearTimeout(session.timer)
    if (session.identity && session.link === 'live') sink?.link(session.identity, 'disconnected', false)
    notify()
  }

  function start(id: string, record: QmtBridgeRecord): Session {
    const client = createBridgeClient({ url: record.url, token: record.token, log })
    const session: Session = {
      id,
      record,
      client,
      identity: null,
      link: 'connecting',
      positions: new Map(),
      limits: new Map(),
      asking: new Set(),
      orders: [],
      stops: [],
    }
    session.stops.push(client.onState((state) => onState(session, state)))
    session.stops.push(client.onEvent((event) => onEvent(session, event)))
    sessions.set(id, session)
    client.start()
    return session
  }

  function stop(id: string) {
    stopCli(id)
    const session = sessions.get(id)
    if (!session) return
    sessions.delete(id)
    for (const off of session.stops) off()
    session.client.stop()
    if (session.identity) sink?.link(session.identity, 'disconnected', false)
    notify()
  }

  function rowOf(id: string): QmtConnectionStatus | null {
    const stored = read(id)
    if (stored === 'missing') return null
    if (stored === 'unreadable')
      return {
        id,
        provider: 'qmt',
        stored: 'unreadable',
        active: false,
        link: 'idle',
        connected: false,
        warnings: [],
        reason: /*i18n*/ { id: 'service.qmt.unreadable', message: '保存的桥地址和 token 读不出来：删掉重新连接' },
      }
    if (isCli(stored.record)) {
      const cli = cliSessions.get(id)
      return {
        id,
        provider: 'qmt',
        env: stored.record.env,
        stored: 'ok',
        active: cli !== undefined,
        link: cli ? cli.link : 'idle',
        ...(cli?.reason ? { reason: cli.reason } : cli?.dryRun ? { reason: CLI_DRY_RUN } : {}),
        connected: cli !== undefined,
        ...(cli?.account ? { uid: cli.account, trading: 'enabled' as const } : {}),
        warnings: cli?.dryRun ? [CLI_DRY_RUN] : [],
      }
    }
    const session = sessions.get(id)
    const hello = session?.client.hello() ?? null
    const locked = stored.record.trading === 'locked'
    return {
      id,
      provider: 'qmt',
      env: stored.record.env,
      stored: 'ok',
      active: session !== undefined,
      link: session ? session.link : 'idle',
      ...(session?.reason ? { reason: session.reason } : {}),
      connected: session !== undefined,
      ...(hello ? { uid: hello.account } : {}),
      trading: locked ? ('locked' as const) : ('enabled' as const),
      warnings: locked ? [LOCKED] : [],
    }
  }

  async function validate(record: QmtRecord) {
    if (isCli(record)) {
      try {
        const { account } = await readerOf(record).read()
        return {
          ok: true as const,
          account,
          env: record.env === 'demo' ? ('sim' as const) : ('live' as const),
          trading: 'enabled' as const,
          warnings: [],
        }
      } catch (error) {
        const message = cliReason(error)
        return { ok: false as const, error: message === CLI_SPAWN ? 'spawn' : 'network', message }
      }
    }
    const probe = createBridgeClient({ url: record.url, token: record.token })
    try {
      const outcome = await new Promise<'up' | 'rejected' | 'timeout'>((resolve) => {
        const timer = setTimeout(() => resolve('timeout'), options.verifyMs ?? 8000)
        probe.onState((state) => {
          if (state === 'up' || state === 'rejected') {
            clearTimeout(timer)
            resolve(state)
          }
        })
        probe.start()
      })
      if (outcome === 'rejected') return { ok: false as const, error: 'rejected', message: REJECTED }
      const hello = probe.hello()
      if (outcome !== 'up' || !hello) return { ok: false as const, error: 'network', message: UNREACHABLE }
      return {
        ok: true as const,
        account: hello.account,
        env: hello.env,
        trading: record.trading === 'locked' ? ('locked' as const) : ('enabled' as const),
        warnings: [...(record.trading === 'locked' ? [LOCKED] : []), ...(hello.xt === 'disconnected' ? [XT_DOWN] : [])],
      }
    } finally {
      probe.stop()
    }
  }

  function bridgeView(session: Session): QmtSessionView {
    const { client } = session
    return {
      id: session.id,
      readiness: () =>
        client.state() !== 'up'
          ? 'offline'
          : session.link !== 'live'
            ? 'xt_offline'
            : session.record.trading === 'locked'
              ? 'locked'
              : 'ok',
      xtConnected: () => session.link === 'live',
      reread: () => reconcile(session),
      ordersAsOf: () => Number.MAX_SAFE_INTEGER,
      positions: () => session.positions,
      limitsOf: (target) => limitsOfBridge(session, target),
      orders: () => session.orders,
      async place(order) {
        // 每条下单带网关签的一次性令牌（token.ts）：桥再验一遍，没有令牌的命令桥一律不接
        const command = {
          op: 'order' as const,
          code: order.code,
          side: order.side,
          qty: order.qty,
          price: order.price,
          remark: order.remark,
        }
        const at = client.bridgeNow() ?? now()
        try {
          const reply = await client.request({ ...command, auth: signCommand(session.record.token, command, at) })
          if (reply.type !== 'ack') return { kind: 'unknown', why: '桥回了认不得的帧' }
          if (reply.ok) return { kind: 'accepted', ...(reply.order_id ? { orderId: reply.order_id } : {}) }
          return { kind: 'rejected', code: reply.code, message: reply.message }
        } catch (error) {
          return { kind: 'unknown', why: error instanceof BridgeRequestError ? error.kind : String(error) }
        }
      },
      async cancel(exchangeOrderId) {
        const command = { op: 'cancel' as const, order_id: exchangeOrderId }
        const at = client.bridgeNow() ?? now()
        try {
          const reply = await client.request({ ...command, auth: signCommand(session.record.token, command, at) })
          if (reply.type !== 'ack') return { kind: 'unknown', why: '桥回了认不得的帧' }
          return reply.ok ? { kind: 'ok' } : { kind: 'rejected', code: reply.code, message: reply.message }
        } catch (error) {
          return { kind: 'unknown', why: String(error) }
        }
      },
    }
  }

  function cliView(session: CliSession): QmtSessionView {
    return {
      id: session.id,
      readiness: () => (session.link === 'live' ? 'ok' : 'offline'),
      xtConnected: () => session.link === 'live',
      reread: null,
      ordersAsOf: () => session.readAt,
      positions: () => session.positions,
      limitsOf: (target) => limitsOfCli(session, target),
      orders: () => session.orders,
      async place(order) {
        const outcome = await session.trader.place(order)
        const dry = outcome.kind === 'dry_run'
        if (session.dryRun !== dry && (dry || outcome.kind === 'accepted')) {
          session.dryRun = dry
          notify()
        }
        switch (outcome.kind) {
          case 'accepted':
            return { kind: 'accepted', orderId: outcome.orderId }
          case 'dry_run':
            return { kind: 'rejected', code: 'dry_run', message: DRY_RUN_TEXT }
          case 'duplicate':
            return { kind: 'unknown', why: '桥说这个备注已经提交过' }
          case 'rejected':
            return { kind: 'rejected', code: 'qmtcli', message: outcome.message }
          case 'unknown':
            return { kind: 'unknown', why: outcome.message }
        }
      },
      async cancel(exchangeOrderId) {
        const outcome = await session.trader.cancel(exchangeOrderId)
        if (outcome.kind === 'ok') return { kind: 'ok' }
        if (outcome.kind === 'rejected') return { kind: 'rejected', code: 'qmtcli', message: outcome.message }
        return { kind: 'unknown', why: outcome.message }
      },
    }
  }

  return {
    attachLedger(next) {
      if (sink || closed) return
      sink = next
      for (const session of sessions.values()) if (session.link === 'live') onUp(session)
      for (const session of cliSessions.values())
        if (session.link === 'live' && session.identity) sink.link(session.identity, 'connected', false)
    },
    connections: () =>
      vault
        .list()
        .filter((name) => name.startsWith('qmt-'))
        .map((name) => rowOf(name.slice(4)))
        .filter((row): row is QmtConnectionStatus => row !== null)
        .sort((a, b) => a.id.localeCompare(b.id)),
    validate,
    async configure(id, record) {
      const verdict = await validate(record)
      if (!verdict.ok) return verdict
      try {
        vault.write(NAME(id), record)
      } catch (error) {
        if (!(error instanceof VaultError)) throw error
        return {
          ok: false,
          error: 'vault_unavailable',
          message: /*i18n*/ { id: 'service.qmt.vaultUnavailable', message: '保险箱用不了，没有保存' },
        }
      }
      // 换了地址或 token：正在连着的会话按新的重连
      if (sessions.has(id) || cliSessions.has(id)) {
        stop(id)
        if (isCli(record)) startCli(id, record)
        else start(id, record)
      }
      return { ok: true, connection: rowOf(id)!, warnings: verdict.warnings }
    },
    connect(id) {
      if (closed) return null
      const stored = read(id)
      if (stored === 'missing' || stored === 'unreadable') return null
      if (!sessions.has(id) && !cliSessions.has(id)) {
        if (isCli(stored.record)) startCli(id, stored.record)
        else start(id, stored.record)
      }
      return rowOf(id)
    },
    disconnect(id) {
      if (read(id) === 'missing') return null
      stop(id)
      return rowOf(id)
    },
    async clear(id) {
      stop(id)
      vault.remove(NAME(id))
    },
    sessionOf(ref) {
      for (const session of sessions.values()) {
        const hello = session.client.hello()
        if (!hello || `qmt:${hello.account}` !== ref) continue
        return bridgeView(session)
      }
      for (const session of cliSessions.values())
        if (session.account && `qmt:${session.account}` === ref) return cliView(session)
      return null
    },
    watch(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    close() {
      closed = true
      for (const id of [...sessions.keys(), ...cliSessions.keys()]) stop(id)
      listeners.clear()
    },
  }
}
