// SPDX-License-Identifier: AGPL-3.0-only
import type { RetryClock } from '../../retry-clock.ts'
import { rateMismatch } from '../../rate-rules.ts'
import {
  applyAccountEvent,
  emptyAccountState,
  isLiveOrder,
  type AccountAlert,
  type AccountBalance,
  type AccountEvent,
  type AccountFeed,
  type AccountFill,
  type AccountOrder,
  type AccountPosition,
  type AccountState,
} from '@katanaview/market/wire/account'
import { type Capability } from '@katanaview/market/wire/protocol'
import { textOf, type Message, type Text } from '@katanaview/market/wire/message'
import { VaultError, type SecretVault, type VaultStatus } from '../../../secrets/vault.ts'
import {
  createConnectionStore,
  redactMessage,
  type ConnectionEnv,
  type ConnectionRecord,
  type OkxCredentials,
} from './credentials.ts'
import {
  externalOrderMessage,
  feeMissing,
  positionModeProblem,
  toBalances,
  toConfig,
  toFill,
  toFillFromOrder,
  toOrder,
  toPosition,
} from './mapping.ts'
import { type ExchangeLedgerSink } from '../../account-sink.ts'
import {
  CLOCK_SLACK_MS,
  fillsOverlap,
  identityOf,
  incrementOf,
  isHedge,
  reportedAlgo,
  reportedBalances,
  reportedFundingBill,
  reportedPositions,
  reportedTransferBill,
  snapshotOf,
  type FillRound,
  type MetaByRef,
} from './ledger-sink.ts'
import type { AccountIdentity } from '../../multi-account.ts'
import {
  OkxApiError,
  failureField,
  type OkxFailureCategory,
  type OkxFailureField,
  type OkxPrivateRest,
} from './rest.ts'
import type { OkxPrivateStream } from './stream.ts'
import { createOkxDirect } from '../trade/direct.ts'
import type { OkxTradeRest } from '../trade/rest.ts'
import type { OkxAlgoPushRaw, OkxBillRaw, OkxFillRaw, OkxOrderRaw, OkxPrivatePush } from './types.ts'
import type {
  ExchangeIdentity,
  ReportedAlgo,
  ReportedBalances,
  ReportedCashflow,
  ReportedFill,
  ReportedOrder,
  VenueIncrement,
} from '@katanaview/execution'

// OKX 账户的接入管理（#405，只读）：把保险箱里的模拟盘密钥、REST、私有 WebSocket 接成一个「账户数据源」。
// 密钥按连接存（#1456）：每个连接一个保险箱名 conn-<id>，增删改验都带连接 id；一份管理器的账户通道一次只接一个连接。
// 同时连几个账户在外面做（../../multi-account.ts）：一个连接一份管理器，每份只看得见自己那一把密钥。
// 接哪个由用户点的「连接」「断开」定（#1484）：服务按先后记着用户连上的模拟盘连接（wanted，只在内存里，界面在服务连上时按偏好重新告诉它），
// 一份管理器接着先连上的那个；存密钥不等于连接，保险箱里的密钥断开时原样留着。
// 模拟盘和实盘连接都能连；环境跟着接的那个连接走。
//
// 一次会话 = 一组密钥 + 一个 REST 客户端 + 一个私有 WebSocket。流程：
//   1. WebSocket 登录并订上 account / positions / orders / orders-algo 四个频道（okx-api 管登录、心跳、断线重连与重订）；
//   2. 三个频道都订上之后，用 REST 读全量（配置、余额、持仓、在途与近期委托、近期成交）——先订后读，推送与快照之间不会漏；
//      读的这段时间里到的推送先排着，读完按「更新时间较新的覆盖」合进去；
//   3. 发整体快照给所有订阅者，之后每条推送变成增量事件；
//   4. WebSocket 断了：状态变成 disconnected，订阅者收到掉线状态；okx-api 重连、重订上之后回到第 2 步用 REST 对账，
//      断线期间漏掉的成交、变了的委托与持仓经快照补上（成交按 品种:成交号 去重，不重不漏）。
// 密钥被拒（无效、环境不符、口令错、签名错……）：状态是 rejected（对外是 not_configured 加原因），停掉会话不再重试；行情不受影响。
// 外部下单：委托的 tag 不是我们的（wire/account.ts 的 KATANA_ORDER_TAG）就标 external，并发一条告警；只检测，不拦截。
// 持仓模式：读 account/config；净持仓和双向持仓都支持，只显示当前是哪种；读到认不得的值才在 trading 能力里写原因，**不改**。
// 台账（#1459）：交易模块给了回报入口（attachLedger）就把账户、委托、成交、持仓对齐经它写进台账（网关是台账唯一的写者，这里只交数据）：
// 每次整体快照写一次，推送的增量只写委托与成交；账户通道掉线或断开就把账户标「断开」（记录保留，决策 4、9），连上再标回来。
// 没有任何写：REST 客户端只暴露读（rest.ts），这里也没有别的出口。

export type AccountLink =
  /** 没有密钥、保险箱用不了、已存的读不出来。 */
  | 'not_configured'
  /** 有密钥，正在连接 / 首次读全量。 */
  | 'connecting'
  | 'live'
  /** WebSocket 断了，等重连和对账。 */
  | 'down'
  /** OKX 拒绝了这把密钥。 */
  | 'rejected'
  /** 连上了但读全量或订阅失败（OKX 的错误、限频、网络），在重试。 */
  | 'failed'

export type AccountStatus = {
  vault: VaultStatus
  /** 账户通道现在接在哪个连接上；没有是 null。 */
  connection: string | null
  /** 保险箱里有没有连接的密钥（不论连得上连不上）。 */
  configured: boolean
  link: AccountLink
  /** 给人看的原因（连不上、被拒、没配置）。不含密钥。 */
  reason?: Text
  /** 读到的账户配置；还没读到是 null。 */
  config: AccountState['config']
}

/**
 * 验证 / 保存失败的类（HTTP 回答里的 error 字段）。invalid（格式不对）由 HTTP 层先拦；unauthorized（服务不认调用方的 token）在 access.ts。
 * rejected 被拒但说不出更细的原因；permission、clock_skew、ip_not_allowed、env_mismatch 是 #1456 新分的四类；
 * vault_unavailable 保险箱用不了；network 没拿到 OKX 的响应；other 其余（限频、OKX 没返回账户配置……）。
 * 验证没过一律不保存。
 */
export type ConnectionFailure = OkxFailureCategory | 'vault_unavailable'

/** 验证没过或保险箱用不了，没有保存。 */
export class ConfigureError extends Error {
  readonly code: ConnectionFailure
  /** 给界面看的原因（HTTP 回答里的 message）；Error 自己的 message 是它的中文源文。 */
  readonly text: Text
  /** 交易所的错误码、指向的字段与原话（有就带上，#1650）。 */
  readonly extra: { code?: string; field?: OkxFailureField | null; detail?: string }
  constructor(code: ConnectionFailure, text: Text, extra: ConfigureError['extra'] = {}) {
    super(textOf(text))
    this.name = 'ConfigureError'
    this.code = code
    this.text = text
    this.extra = extra
  }
}

/**
 * 每一类失败给人看的话。OKX 的错误码与含义来自记忆里的文档错误码表、文案是我们自己写的，**待核对**：
 * 假 OKX 能复现每一类，实机上 OKX 真的回哪个码、什么文案，要用真密钥对着官方文档再看一遍。
 */
export function describeFailure(error: OkxApiError, env: ConnectionEnv): Message {
  // 放进占位符、不翻译的 OKX 原话（rest.ts 已脱敏）；没有原话（网络、内部错误）才用我们自己写的那句。
  const detail = error.raw ?? error.message
  switch (error.category) {
    case 'rejected':
      return /*i18n*/ {
        id: 'service.okx.failure.rejected',
        message: 'OKX 拒绝了这把密钥：{detail}',
        values: { detail },
      }
    case 'permission':
      return /*i18n*/ {
        id: 'service.okx.failure.permission',
        message: '这把密钥的权限不够：{detail}。到 OKX 的 API 管理里给它「读取」权限',
        values: { detail },
      }
    case 'clock_skew':
      return /*i18n*/ {
        id: 'service.okx.failure.clockSkew',
        message: '本机时间和 OKX 对不上（时间戳已经过期），请校准系统时间后再试。{detail}',
        values: { detail },
      }
    case 'ip_not_allowed':
      return /*i18n*/ {
        id: 'service.okx.failure.ipNotAllowed',
        message:
          '这台机器的 IP 不在这把密钥的白名单里：到 OKX 的 API 管理里把它加上，或换一把没有绑 IP 的密钥。{detail}',
        values: { detail },
      }
    case 'env_mismatch':
      return env === 'demo'
        ? /*i18n*/ {
            id: 'service.okx.failure.envMismatchDemo',
            message:
              '这把密钥和「模拟」环境不符，它可能是实盘密钥：把环境改成「实盘」，或到 OKX 的模拟盘页面新建一把。{detail}',
            values: { detail },
          }
        : /*i18n*/ {
            id: 'service.okx.failure.envMismatchLive',
            message:
              '这把密钥和「实盘」环境不符，它可能是模拟盘密钥：把环境改成「模拟」，或到 OKX 新建一把实盘密钥。{detail}',
            values: { detail },
          }
    case 'network':
      return /*i18n*/ {
        id: 'service.okx.failure.network',
        message: '{detail}，没有保存；检查网络后再试',
        values: { detail },
      }
    case 'other':
      return /*i18n*/ { id: 'service.okx.failure.other', message: 'OKX 没有通过验证：{detail}', values: { detail } }
  }
}

/** 验证的结果。permissions 是 OKX 报的这把密钥的权限，warnings 在带提现权限（泄露后能转走钱）或没有交易权限（只能看、不能下单）时有话说（#407）。 */
export type Verdict =
  | { ok: true; uid: string; permissions: string[]; warnings: Message[] }
  | {
      ok: false
      error: ConnectionFailure
      message: Message
      code?: string
      field?: OkxFailureField | null
      detail?: string
    }

const WITHDRAW_WARNING: Message = /*i18n*/ {
  id: 'service.okx.withdrawWarning',
  message: '这把密钥带提现权限，泄露后能把钱转走：到 OKX 把提现关掉',
}
const READ_ONLY_NOTE: Message = /*i18n*/ {
  id: 'service.okx.readOnlyNote',
  message: '只能看，不能下单：要下单请给这把密钥加「交易」权限',
}

export function permissionWarnings(permissions: readonly string[]): Message[] {
  return [
    ...(permissions.includes('withdraw') ? [WITHDRAW_WARNING] : []),
    ...(permissions.includes('trade') ? [] : [READ_ONLY_NOTE]),
  ]
}

/** 列表里的一行：元数据加现状，没有密钥的任何片段。 */
export type ConnectionStatus = {
  id: string
  /** 存过但读不出来时没有这两项。 */
  provider?: 'okx'
  env?: ConnectionEnv
  stored: 'ok' | 'unreadable'
  /** 账户通道是不是接在这一个上；没接的那些 link 是 idle，原因写在 reason。 */
  active: boolean
  link: AccountLink | 'idle'
  reason?: Text
  /** 用户有没有把它连上（界面点了「连接」）。 */
  connected: boolean
  /** 账户通道现在被哪个连接占着（连上了但没轮到的那些才有）。 */
  heldBy?: string
  /**
   * 这个连接对应的 OKX 账户 uid（#1670）：界面按它把台账里的交易所账户（ref 是 okx:<uid>:<env>）对回连接，表格里显示连接的名字。
   * 来自这一次服务运行里验过密钥（保存）或连上账户通道时读到的；服务重启后、还没验过也没连过的连接没有。
   */
  uid?: string
  /** 只有接着的那个读得到。 */
  config: AccountState['config']
  warnings: Message[]
  /** 这个连接自己的账户、下单两项能力（多账户层按实例填，界面不借整个数据源的）。 */
  capabilities?: { account: Capability; trading: Capability }
}

export type OkxTradeSession = {
  uid: string
  env: ConnectionEnv
  permissions: readonly string[]
  rest: OkxTradeRest
}

export type OkxAccountManager = {
  /** account / trading 两个能力的现状，适配器放进数据源声明。 */
  capabilities(): { account: Capability; trading: Capability }
  /** 能力或状态变了通知（适配器据此重发数据源清单）；返回取消订阅函数。 */
  watch(listener: () => void): () => void
  feed: AccountFeed
  /** 账户通道连着时的交易会话（OKX 场所下单用，#407）：哪个账户、密钥有什么权限、写接口；没连着是 null。 */
  tradeSession(identity?: AccountIdentity): OkxTradeSession | null
  /** 接上台账的回报入口（交易模块造好以后调；账户通道已经连着就马上补一次快照）。只接一次。 */
  attachLedger(sink: ExchangeLedgerSink): void
  status(): AccountStatus
  /** 开始：有已存的模拟盘连接就连。只调一次。 */
  start(): void
  /** 所有连接（只有元数据与现状，按 id 排）。 */
  connections(): ConnectionStatus[]
  /** 向 OKX 发一次只读请求验这组密钥，不落盘、不影响正在跑的账户通道。 */
  validate(record: ConnectionRecord): Promise<Verdict>
  /** 验证，过了才存进 conn-<id>，然后重新挑账户通道的连接。没过抛 ConfigureError，什么也不存。 */
  configure(id: string, record: ConnectionRecord): Promise<{ connection: ConnectionStatus; warnings: Message[] }>
  /** 存着但没记 uid 的旧记录：向 OKX 确认一次并补记。确认不了回原因，确认到了（或本来就有）是 null。 */
  confirmUid(id: string): Promise<Message | null>
  /**
   * 把这个连接连上：排在已经连上的后面；账户通道空着就接它。不动保险箱。
   * 没存过、读不出来的返回 null。
   */
  connect(id: string): ConnectionStatus | null
  /** 断开：账户通道不再用它的密钥发任何请求，保险箱里的密钥原样留着；通道让给下一个连上的。没连过也算成功。 */
  disconnect(id: string): ConnectionStatus | null
  /** 删掉这个连接的密钥；它正是账户通道接着的，就断开，再挑下一个。没存过也算成功。 */
  clear(id: string): Promise<void>
  close(): void
}

export type OkxAccountManagerOptions = {
  vault: SecretVault
  /** onRateMismatch：交易所说超限、按规则表却还没到。 */
  makeRest(credentials: OkxCredentials, env: ConnectionEnv, onRateMismatch?: (route: string) => void): OkxPrivateRest
  makeStream(credentials: OkxCredentials, env: ConnectionEnv): OkxPrivateStream
  /** 下单用的写接口（#407）；不给就是只读账户，trading 能力说明原因。 */
  makeTrade?(credentials: OkxCredentials, env: ConnectionEnv, onRateMismatch?: (route: string) => void): OkxTradeRest
  now?: () => number
  retryClock?: RetryClock
  /** 读全量失败后第几次重试等多久，毫秒。 */
  retryMs?: (failures: number) => number
  log?: (message: string) => void
  /**
   * 读到账户 uid 时问一次，在写台账、说连上之前：回 false 表示这个账户归别的连接了（问的人已经把这一路停掉），这次读作废。
   */
  claim?(uid: string, env: ConnectionEnv): boolean
  /** 品种目录（ref → 面值等）：台账回报把张数换成基础币要用；读不到目录这一次就不报（不猜单位）。 */
  metas?: (env: ConnectionEnv) => Promise<MetaByRef>
  /** 括号单认腿前查 order-algo 的那一次请求的超时（毫秒）；不给就是 SIDE_LOOKUP_TIMEOUT_MS。测试里缩短用，别的请求不受它影响。 */
  sideLookupTimeoutMs?: number
}

/**
 * 括号单认腿前查 order-algo（GET /api/v5/trade/order-algo）的超时：5 秒（#2344）。只管这一次请求，下单、读账户等别的 REST 仍用 account/rest.ts 的 DEFAULT_TIMEOUT_MS（15 秒）。
 * 依据（没有模拟盘账户可用，下面是公开接口的往返耗时，**待核对**；测量方法、样本、分位见 #2344 与对应 PR）：
 * - 实测 GET https://www.okx.com/api/v5/public/time 的往返耗时（本机直连，2026-11-25 两个时段各 250 个，每次间隔 300 毫秒，低于它每 2 秒 10 次的限频）。
 *   每次新建连接（TCP 与 TLS 握手都算）：p50 163–164、p95 180–182、p99 194–227、最大 257–273 毫秒；复用连接：p50 128–129、p95 135–138、p99 175–182、最大 232–347 毫秒；1000 个样本没有失败、没有 429。
 * - 认腿查询是私有接口，比公开接口多验签与查库，服务端耗时没有测到（要模拟盘账户）。OKX 文档（2026-11-25 读）给了这个接口的限频（每 2 秒 20 次），没有给服务端耗时或超时数值，只有错误码 50004「API endpoint request timeout」。
 * - 推导：5 秒 = 3 秒 + 2 秒。3 秒是 TCP 的 SYN 连丢两次要等的时间（RFC 6298 的初始重传超时 1 秒，再翻倍一次，累计 3 秒）；2 秒是实测最大的 0.35 秒加上服务端处理的余量（未测）。
 *   约是实测 p99 最大值（0.23 秒）的 22 倍；小于 REST 通用的 15 秒，这个数才起作用。
 * - 偏长不偏短：超时以后退回按成交价认腿，台账不许事后改已结束的委托，认反了没法纠正；等得久的代价只是这一张触发单的回报晚几秒进台账（别的委托的回报不等它）。
 */
const SIDE_LOOKUP_TIMEOUT_MS = 5_000

const FILL_PAGE = 100
const FILL_PAGES = 5
/** 核对成交有没有给全时，已结束的委托每类最多往回翻这么多页（一页 100 张）。 */
const ORDER_PAGES = 50
/** 丢掉过的、读不出来的成交还没补齐时，先按 retryMs 退避着再读几次，再往后隔 REREAD_SLOW_MS 读一次。 */
const REREADS = 10
const REREAD_SLOW_MS = 600_000
/** 收到 balance_and_position 的资金费 / 转账推送后，bills-archive 若因落账延迟暂未查到对应新流水，按 retryMs 退避补查的最多次数。 */
const BILL_EMPTY_RETRIES = 6
/** 推送时间（pTime）与账单时间戳（ts）之间的允许偏差，避免毫秒级偏移误判未匹配。 */
const BILL_MATCH_SLACK_MS = 5_000
/** 读全量期间排着的推送最多留多少条（正常远用不到）；超了先记下没读全，整份作废重新读。 */
const BUFFER_LIMIT = 2000
/** 推送里见过的成交号每攒这么多，去台账问一次哪些已经入账。 */
const HEARD_LIMIT = 5000
/** 读不到品种目录时，等着写进台账的推送最多留多少条；超了整份作废，标成没连上，等目录读到了重新对账。 */
const REPORT_LIMIT = 5000

/** 密钥还没存就先记下「要连」的连接：id 的形状和最多记几个。 */
export const WANTED_ID = /^[a-z][a-z0-9-]{0,31}$/
export const MAX_WANTED = 64

export const NOT_CONNECTABLE: Message = /*i18n*/ {
  id: 'service.okx.notConnectable',
  message: '存的密钥读不出来：点「设置」重新填一次 Key',
}
const NOT_CONFIGURED: Message = /*i18n*/ { id: 'service.okx.notConfigured', message: '还没填 OKX 的 Key' }
const TRADING_OFFLINE: Message = /*i18n*/ { id: 'service.okx.tradingOffline', message: '账户没连上，不能下单' }
const NO_TRADE_PERMISSION: Message = /*i18n*/ {
  id: 'service.okx.noTradePermission',
  message: '这把密钥没有交易权限，不能下单：到 OKX 的 API 管理里给它「交易」权限',
}
const TRADING_READ_ONLY: Message = /*i18n*/ {
  id: 'service.okx.tradingReadOnly',
  message: '这个账户通道没有下单接口',
}

export function createOkxAccountManager(options: OkxAccountManagerOptions): OkxAccountManager {
  const { vault } = options
  const now = options.now ?? (() => Date.now())
  const sideLookupTimeoutMs = options.sideLookupTimeoutMs ?? SIDE_LOOKUP_TIMEOUT_MS
  const retryMs = options.retryMs ?? ((failures) => Math.min(1000 * 2 ** failures, 30_000))
  const log = options.log ?? ((message) => console.error(`[okx-account] ${message}`))
  const store = createConnectionStore(vault)

  let link: AccountLink = 'not_configured'
  let reason: Text | undefined = NOT_CONFIGURED
  let activeId: string | null = null
  let activeEnv: ConnectionEnv = 'demo'
  let state: AccountState = emptyAccountState()
  let started = false
  let closed = false

  const capabilityListeners = new Set<() => void>()
  const watchers = new Set<{
    onEvent: (event: AccountEvent) => void
    onStatus: (live: boolean, message?: Text) => void
  }>()

  // 台账回报：账户通道上现在这个交易所账户（快照报过才有），断开时据它标「断开」
  let ledgerSink: ExchangeLedgerSink | null = null
  // 每个连接最近知道的账户 uid（保存时验过并存进保险箱、连上时读到）。
  const uids = new Map<string, string>()
  for (const { id } of store.list()) {
    const saved = store.load(id)
    if (saved.state === 'ok' && saved.record.uid !== undefined) uids.set(id, saved.record.uid)
  }
  /** 翻到页数上限还没读完的成交（从最新到最早、中间不缺），一个账户一份；读完就没有了。手动断开再连也接着读，服务重启从头读。 */
  const partials = new Map<string, { rows: OkxFillRaw[]; readAt: number }>()
  let reported: { uid: string; env: ConnectionEnv; hedge: boolean } | null = null
  const reportLink = (state: 'connected' | 'disconnected') => {
    if (ledgerSink && reported) ledgerSink.link(identityOf(reported.uid, reported.env), state, reported.hedge)
  }
  /** 读到的 uid 补进保险箱里的同一条记录（只补 uid），重启后查重仍认得。写不进不影响连接。 */
  function rememberUid(id: string, uid: string) {
    uids.set(id, uid)
    const saved = store.load(id)
    if (saved.state !== 'ok' || saved.record.uid !== undefined) return
    try {
      store.save(id, { ...saved.record, uid })
    } catch {
      log('账户 uid 没写回保险箱')
    }
  }
  // 换算要等品种目录，所以回报排成一条队（快照、增量不乱序），做完队头才轮到下一条。读不到目录时队头留着，退避重试；
  // 换了会话的作废，通道断了的留着，接上以后先写它们再写新的快照。
  type Report = {
    session: number
    /** 快照交给台账或作废后，唤醒等这份快照的成交核对。 */
    finished?: () => void
    /** 队尾这批推送增量还能往里并；开始写了、后面排了别的就不能。 */
    open?: true
    /** 推送增量还没交出去的。 */
    list?: Increment[]
    /** 写进台账。中途 current 变假（被 now 抢先交了、通道断了）就停下，返回 false。 */
    write(sink: ExchangeLedgerSink, metas: MetaByRef, current: () => boolean): Promise<boolean>
    /** 当场交给台账，不等任何请求；要先去查触发边的交不了，返回 false。 */
    now(sink: ExchangeLedgerSink, metas: MetaByRef): boolean
  }
  const reports: Report[] = []
  const finishHead = () => reports.shift()?.finished?.()
  let reporting = false
  /** 现在这个环境的品种目录：读到一次就一直用；换到另一个环境的连接就重读（两边规格不同，#3546）。 */
  let directory: MetaByRef | null = null
  let rateNote: Message | null = null
  const noteRate = (route: string) => {
    log(`OKX 说 ${route} 超限，按规则表（okx/rules.ts）还没到`)
    rateNote = rateMismatch(route)
  }
  let directoryFailures = 0
  /** 退避等着的时候叫醒它。 */
  let wake: () => void = () => {}
  async function loadDirectory(): Promise<MetaByRef> {
    const env = activeEnv
    const found = await options.metas!(env)
    // 等的时候换了环境：这份不能用，调用方看 directory 还空着会再读
    if (env !== activeEnv) return found
    directory = found
    directoryFailures = 0
    wake()
    return found
  }
  /** 现在能写的队头；通道断着时先不写。 */
  const headReport = (): Report | undefined => {
    while (reports[0] && reports[0].session !== generation) finishHead()
    return link === 'live' ? reports[0] : undefined
  }
  const reportError = (error: unknown) =>
    log(`OKX 账户回报没写进台账：${error instanceof Error ? error.message : String(error)}`)
  async function runReports() {
    // 同一段网络数据里的几条推送先都排进来，一起写
    await Promise.resolve()
    for (let report = headReport(); report && ledgerSink; report = headReport()) {
      if (!directory) {
        try {
          await loadDirectory()
        } catch (error) {
          log(`读不到 OKX 品种目录，账户回报先排着：${error instanceof Error ? error.message : String(error)}`)
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, retryMs(directoryFailures++))
            wake = () => {
              clearTimeout(timer)
              resolve()
            }
          })
        }
        continue
      }
      delete report.open
      const current = () => headReport() === report
      let done = true
      try {
        done = await report.write(ledgerSink, directory, current)
      } catch (error) {
        reportError(error)
      }
      if (done && reports[0] === report) finishHead()
    }
    reporting = false
  }
  function reportLater(report: Omit<Report, 'session'>) {
    if (!ledgerSink || !options.metas || crowded()) return report.finished?.()
    delete reports.at(-1)?.open
    reports.push({ ...report, session: generation })
    if (reporting) return
    reporting = true
    void runReports()
  }
  /** 排着的当场全部交给台账。目录还没读到、要先查触发边的留在队里。 */
  function handOver(): boolean {
    let handed = false
    if (!ledgerSink || !directory) return handed
    for (let report = headReport(); report; report = headReport()) {
      // 写的时候可能又来推送（写台账会触发撤单）：另排一批，不并进正在交的这批
      delete report.open
      try {
        if (!report.now(ledgerSink, directory)) return handed
      } catch (error) {
        reportError(error)
      }
      handed = true
      if (reports[0] === report) finishHead()
    }
    return handed
  }
  /** 推送里见过、还没确认入账的成交（品种:成交号）：接口没给全它们以前，不算核全。 */
  const heard = new Set<string>()
  const hear = (push: OkxPrivatePush) => {
    // 双向持仓的成交不进台账
    if (push.kind !== 'orders' || isHedge(state.config)) return
    for (const row of push.data) {
      const fill = toFillFromOrder(row)
      if (!fill?.ref) continue
      heard.add(`${fill.ref}:${fill.tradeId}`)
      if (heard.size % HEARD_LIMIT === 0 && reported) void forget(identityOf(reported.uid, reported.env), [])
    }
  }
  /** 入了账的、这一轮接口里读到的不用再记。 */
  async function forget(identity: ExchangeIdentity, read: readonly AccountFill[]) {
    const keys = [...heard]
    const known = await ledgerSink?.fillsState(identity, keys)
    for (const key of known?.booked ?? []) heard.delete(key)
    for (const fill of read) heard.delete(`${fill.ref}:${fill.tradeId}`)
    return known
  }
  /** 排着的回报作废。成交不用另外记：连上时已经写着没核全。 */
  function dropReports() {
    for (const report of reports) report.finished?.()
    reports.length = 0
  }
  // 括号单的止盈止损共用一个算法单客户端号，触发的是哪一边：推送的 actualSide 没到时查 GET /trade/order-algo（#2341）。
  // 只缓存两样：查到了的 tp / sl，和还在进行中的请求（同一个号同时只查一次）。查失败、查不到不缓存：这个号下一次有回报时再查。
  // 换会话时清掉。
  const sideLookups = new Map<string, Promise<'tp' | 'sl' | null>>()
  // 扣着等查询的触发单回报：号 → 这个号最近一条扣着的回报写完的时刻。同一个号内部按到达次序，别的号和别的回报不等它。
  const heldBy = new Map<string, Promise<void>>()
  type Increment = {
    orders: AccountOrder[]
    fills: AccountFill[]
    balances: ReportedBalances | null
    /** 持仓变了：那一刻的账户，持仓只用来认「交易所那边已经是零」，报整份。 */
    moved: AccountState | null
  }
  const reportSnapshot = (round: FillRound | 'unread') => {
    const config = state.config
    if (config && activeId !== null) uids.set(activeId, config.uid)
    if (!ledgerSink || !config) return
    reported = { uid: config.uid, env: activeEnv, hedge: isHedge(config) }
    const snapshotState = state
    const identity = identityOf(config.uid, activeEnv)
    const at = now()
    const waiting = [...heard]
    const report: Omit<Report, 'session'> = {
      async write(sink, metas, current) {
        const data = snapshotOf(snapshotState, metas, at, round, waiting)
        // 前面扣着的触发单回报先写完，快照不越过它们。
        // 已知限制：快照写入排在这条回报队列里，下面按号串行去查 order-algo，最坏情况是每个待认腿的号最多等一次 REST 超时（15 秒），
        // 而且只发生在连上和重连时；这次不拆，专门的数值与拆法待测量，见 #2344。
        await Promise.all(heldBy.values())
        if (!current()) return false
        // 断线期间触发了、orders-algo 的推送也丢了：快照里的触发单一样要先知道触发的是哪一边，再写（#2341）
        const keys = await sink.unresolvedSides(identity, data)
        if (!current()) return false
        if (keys.length > 0) await settleSides(sink, identity, keys, data.hedge, pricedIn(data.orders, data.fills))
        // 查的这段里通道断了、换了会话、已经交出去的，这一条不写
        if (!current()) return false
        sink.snapshot(identity, data)
        return true
      },
      now(sink, metas) {
        const data = snapshotOf(snapshotState, metas, at, round, waiting)
        if (heldBy.size > 0 || sink.unresolvedNow(identity, data).length > 0) return false
        sink.snapshot(identity, data)
        return true
      },
    }
    return new Promise<void>((finished) => reportLater({ ...report, finished }))
  }

  let stopSession: (() => void) | null = null
  /** 标成没连上，退避着重新读全量。 */
  let resync: ((why: string) => void) | null = null
  /** 有回报没写进台账：歇一下，把挂单、仓位和成交重新报一份。resyncNow 是整个重新读一遍。 */
  let reread: (() => void) | null = null
  let resyncNow: (() => void) | null = null
  let trade: OkxTradeRest | null = null
  let reads: OkxPrivateRest | null = null
  let generation = 0
  let queue: Promise<unknown> = Promise.resolve()

  const statusText = () =>
    link === 'live' ? undefined : (reason ?? /*i18n*/ { id: 'service.okx.notLive', message: '账户没连上' })
  const broadcastStatus = () => {
    for (const watcher of watchers) watcher.onStatus(link === 'live', statusText())
  }
  const emit = (event: AccountEvent) => {
    for (const watcher of watchers) watcher.onEvent(event)
  }
  const notify = () => {
    for (const listener of capabilityListeners) listener()
  }
  function setLink(next: AccountLink, why?: Text) {
    const text = next === 'live' ? undefined : why
    const changed = link !== next || reason !== text
    const wasLive = link === 'live'
    // 要断了：已经收到的先交给台账，再标断开
    if (wasLive && next !== 'live') handOver()
    link = next
    reason = text
    if (!changed) return
    if (wasLive && next !== 'live') reportLink('disconnected')
    if (next !== 'live') broadcastStatus()
    notify()
  }

  // ---- 能力声明 ----

  function capabilities(): { account: Capability; trading: Capability } {
    const off = (code: 'not_configured' | 'disconnected' | 'error', text: Text): Capability => ({
      ok: false,
      reason: { code, text },
    })
    switch (link) {
      case 'not_configured':
        return {
          account: off('not_configured', reason ?? NOT_CONFIGURED),
          trading: off('not_configured', TRADING_OFFLINE),
        }
      case 'rejected':
        return {
          account: off(
            'not_configured',
            reason ?? /*i18n*/ { id: 'service.okx.keyRejected', message: 'OKX 拒绝了这把密钥' },
          ),
          trading: off('not_configured', TRADING_OFFLINE),
        }
      case 'connecting':
        return {
          account: off(
            'disconnected',
            reason ?? /*i18n*/ { id: 'service.okx.connecting', message: '正在连接 OKX 账户' },
          ),
          trading: off(
            'disconnected',
            /*i18n*/ { id: 'service.okx.tradingNotYetLive', message: '账户还没连上，不能下单' },
          ),
        }
      case 'down':
        return {
          account: off(
            'disconnected',
            reason ?? /*i18n*/ { id: 'service.okx.reconnecting', message: 'OKX 账户连接断开，正在重连' },
          ),
          trading: off('disconnected', /*i18n*/ { id: 'service.okx.tradingDown', message: '账户连接断开，不能下单' }),
        }
      case 'failed':
        return {
          account: off(
            'error',
            reason ?? /*i18n*/ { id: 'service.okx.readFailedRetry', message: 'OKX 账户读取失败，正在重试' },
          ),
          trading: off('error', /*i18n*/ { id: 'service.okx.tradingReadFailed', message: '账户读取失败，不能下单' }),
        }
      case 'live': {
        // 持仓模式认不得（不是净持仓也不是双向持仓）：说原因，不替用户改。
        const problem = state.config ? positionModeProblem(state.config) : null
        const canTrade = trade !== null && (state.config?.permissions ?? []).includes('trade')
        return {
          account: { ok: true },
          trading: problem
            ? off('error', problem)
            : canTrade
              ? { ok: true }
              : trade === null
                ? { ok: false, reason: { code: 'source_unsupported', text: TRADING_READ_ONLY } }
                : // 只读的密钥不是故障：灯是灰的「不可用」，原因写在行里（同没有场所的账户）
                  { ok: false, reason: { code: 'source_unsupported', text: NO_TRADE_PERMISSION } },
        }
      }
    }
  }

  // ---- 把推送折进状态 ----

  type Applied = { next: AccountState; events: AccountEvent[] }

  /** 一条推送 → 事件和新状态。更新时间不比现有的新的条目丢掉（读全量期间排着的旧推送、重复推送）。 */
  function applyPush(current: AccountState, push: OkxPrivatePush): Applied {
    let next = current
    const events: AccountEvent[] = []
    const take = (event: AccountEvent) => {
      events.push(event)
      next = applyAccountEvent(next, event)
    }
    if (push.kind === 'balance') {
      for (const row of push.data) {
        const mapped = toBalances(row)
        const known = new Map(next.balances.map((item) => [item.ccy, item]))
        const fresh: AccountBalance[] = mapped.balances.filter(
          (item) => item.updatedAt >= (known.get(item.ccy)?.updatedAt ?? 0),
        )
        if (fresh.length > 0 || mapped.equityUsd !== null)
          take({ type: 'balances', equityUsd: mapped.equityUsd, balances: fresh })
      }
    } else if (push.kind === 'positions') {
      const known = new Map(next.positions.map((item) => [item.id, item]))
      const fresh: AccountPosition[] = []
      for (const row of push.data) {
        const mapped = toPosition(row)
        if (mapped && mapped.updatedAt >= (known.get(mapped.id)?.updatedAt ?? 0)) fresh.push(mapped)
      }
      if (fresh.length > 0) take({ type: 'positions', positions: fresh })
    } else if (push.kind === 'orders') {
      // 一条推送通常只有一行：直接找，不为它把现有的几百项都建成索引
      const { orders: known, fills: seen } = next
      const fresh: AccountOrder[] = []
      const fills: AccountFill[] = []
      for (const row of push.data) {
        const mapped = toOrder(row)
        if (mapped && mapped.updatedAt >= (known.find((item) => item.id === mapped.id)?.updatedAt ?? 0))
          fresh.push(mapped)
        // 成交按 品种:成交号 去重：推送里的和对账补上来的是同一笔就只留一次。
        const fill = toFillFromOrder(row)
        const repeated = (item: AccountFill) => item.id === fill?.id
        if (fill && !seen.some(repeated) && !fills.some(repeated)) fills.push(fill)
      }
      const created = fresh.filter((item) => !known.some((order) => order.id === item.id))
      if (fresh.length > 0) take({ type: 'orders', orders: fresh })
      if (fills.length > 0) take({ type: 'fills', fills })
      for (const order of created) {
        if (!order.external) continue
        const alert = externalAlert(order, next.config)
        if (!next.alerts.some((item) => item.id === alert.id)) take({ type: 'alert', alert })
      }
    }
    return { next, events }
  }

  const externalAlert = (order: AccountOrder, config: AccountState['config']): AccountAlert => ({
    ...(config ? { account: identityOf(config.uid, activeEnv).ref } : {}),
    id: `external:${order.id}`,
    kind: 'external_order',
    message: externalOrderMessage(order),
    instId: order.instId,
    orderId: order.id,
    time: now(),
  })

  // ---- 读全量（对账） ----

  /**
   * 从最新往回读成交，读过 since（上次核全的那一刻）为止；没有 since 就读到交易所没有更早的（近 3 天）。
   * 一次最多 FILL_PAGES 页。没读完的留在 partials 里：下一次先读新来的，接上以后从停下的地方往回读，两次读到的合起来核对。
   */
  async function loadFills(
    rest: OkxPrivateRest,
    account: string,
    since: number | null,
    alive: () => boolean,
  ): Promise<FillRound> {
    const readAt = now()
    const before = partials.get(account)
    const held = before && fillsOverlap(before.readAt, readAt) ? before.rows : []
    let rows: OkxFillRaw[] = []
    let joined = held.length === 0
    let stop: FillRound['stop'] = 'capped'
    for (let page = 0; page < FILL_PAGES && stop === 'capped'; page += 1) {
      const after = rows.at(-1)?.billId
      const batch = await rest.fills({ limit: FILL_PAGE, ...(after === undefined ? {} : { after }) })
      // 断开（会话换代）以后不再翻页：不再拿这个连接的密钥发请求。
      if (!alive()) throw new OkxApiError('stopped', '账户通道已断开', 'other')
      rows = rows.concat(batch)
      if (batch.length < FILL_PAGE) stop = 'end'
      if (!joined && rows.some((row) => row.billId === held[0]!.billId)) {
        joined = true
        const read = new Set(rows.map((row) => row.billId))
        rows = rows.concat(held.filter((row) => !read.has(row.billId)))
      }
      // 严格早于那一刻才算读过：同一毫秒的可能还有几笔在下一页
      const last = rows.at(-1)
      if (stop === 'capped' && since !== null && last && Number(last.ts) < since) stop = 'reached'
    }
    const orders = stop === 'capped' || since === null ? [] : await loadEnded(rest, since, alive)
    if (stop === 'capped') partials.set(account, { rows, readAt })
    else partials.delete(account)
    const fills = new Map<string, AccountFill>()
    const feeUnknown = new Set<string>()
    let unreadable = 0
    let contractUnreadable = false
    for (const row of rows) {
      const fill = toFill(row)
      if (!fill) {
        unreadable += 1
        // 现货是 BTC-USDT 两段，合约都多带一段（-SWAP、到期日）
        if (row.instId?.split('-').length !== 2) contractUnreadable = true
        continue
      }
      fills.set(fill.id, fill)
      if (feeMissing(row)) feeUnknown.add(fill.id)
    }
    return {
      fills: [...fills.values()],
      feeUnknown,
      unreadable,
      contractUnreadable,
      readAt,
      stop,
      orders,
    }
  }

  /** 读取一轮（最多 FILL_PAGES 页）OKX 资金费账单（type=8），不自行改游标；调用方确认写进台账后再推进断点。 */
  async function loadFundingBills(
    rest: OkxPrivateRest,
    startAfter: string | undefined,
    begin: number | undefined,
    alive: () => boolean,
  ): Promise<{ cashflows: ReportedCashflow[]; capped: boolean; after?: string }> {
    const found = new Map<string, ReportedCashflow>()
    let after = startAfter
    let done = false
    for (let page = 0; page < FILL_PAGES; page += 1) {
      const batch: OkxBillRaw[] = await rest.bills({
        type: '8',
        limit: FILL_PAGE,
        ...(after === undefined ? {} : { after }),
        ...(begin === undefined ? {} : { begin: String(begin) }),
      })
      if (!alive()) throw new OkxApiError('stopped', '账户通道已断开', 'other')
      for (const row of batch) {
        const mapped = reportedFundingBill(row)
        if (mapped) found.set(mapped.dedupeKey, mapped)
        else if (row.type === '8') {
          const nonZero = [row.balChg, row.posBalChg, row.pnl].some((v) => v !== undefined && Number(v) !== 0)
          if (nonZero) log(`跳过无法映射的 OKX 资金费账单（billId=${row.billId}，instId=${row.instId}）`)
        }
      }
      const tail = batch.at(-1)
      if (batch.length < FILL_PAGE || !tail || tail.billId === after) {
        done = true
        break
      }
      if (begin !== undefined && Number(tail.ts) < begin) {
        done = true
        break
      }
      after = tail.billId
    }
    const cashflows = [...found.values()].sort((a, b) => a.time - b.time)
    return !done && after !== undefined ? { cashflows, capped: true, after } : { cashflows, capped: false }
  }

  /** 读取一轮（最多 FILL_PAGES 页）OKX 划转 / 充提账单（type=1），不自行改游标；调用方确认写进台账后再推进断点。 */
  async function loadTransferBills(
    rest: OkxPrivateRest,
    startAfter: string | undefined,
    begin: number | undefined,
    alive: () => boolean,
  ): Promise<{ cashflows: ReportedCashflow[]; capped: boolean; after?: string }> {
    const found = new Map<string, ReportedCashflow>()
    let after = startAfter
    let done = false
    for (let page = 0; page < FILL_PAGES; page += 1) {
      const batch: OkxBillRaw[] = await rest.bills({
        type: '1',
        limit: FILL_PAGE,
        ...(after === undefined ? {} : { after }),
        ...(begin === undefined ? {} : { begin: String(begin) }),
      })
      if (!alive()) throw new OkxApiError('stopped', '账户通道已断开', 'other')
      for (const row of batch) {
        const mapped = reportedTransferBill(row)
        if (mapped) found.set(mapped.dedupeKey, mapped)
      }
      const tail = batch.at(-1)
      if (batch.length < FILL_PAGE || !tail || tail.billId === after) {
        done = true
        break
      }
      if (begin !== undefined && Number(tail.ts) < begin) {
        done = true
        break
      }
      after = tail.billId
    }
    const cashflows = [...found.values()].sort((a, b) => a.time - b.time)
    return !done && after !== undefined ? { cashflows, capped: true, after } : { cashflows, capped: false }
  }

  /** since 以后下的、已经结束的委托：它们报的成交量拿来核对成交给没给全。 */
  async function loadEnded(rest: OkxPrivateRest, since: number, alive: () => boolean): Promise<AccountOrder[]> {
    const read = async (type: 'SPOT' | 'SWAP') => {
      const rows: OkxOrderRaw[] = []
      for (let page = 0; page < ORDER_PAGES; page += 1) {
        const batch = await rest.recentOrders(type, rows.at(-1)?.ordId)
        if (!alive()) throw new OkxApiError('stopped', '账户通道已断开', 'other')
        rows.push(...batch)
        if (batch.length < 100 || batch.every((row) => Number(row.cTime) < since)) break
      }
      return rows
    }
    const rows = (await Promise.all([read('SPOT'), read('SWAP')])).flat()
    return rows.map(toOrder).filter((order): order is AccountOrder => order !== null)
  }

  async function loadSnapshot(
    rest: OkxPrivateRest,
    previous: AccountState,
    alive: () => boolean,
    withFills: (identity: ExchangeIdentity, hedge: boolean) => Promise<FillRound | 'unread'>,
  ): Promise<{ state: AccountState; round: FillRound | 'unread' }> {
    const [configRows, balanceRows, positionRows, pending, spot, swap] = await Promise.all([
      rest.config(),
      rest.balance(),
      rest.positions(),
      rest.pendingOrders(),
      rest.recentOrders('SPOT'),
      rest.recentOrders('SWAP'),
    ])
    const config = configRows[0] ? toConfig(configRows[0], activeEnv) : null
    if (!config) throw new OkxApiError('no_config', 'OKX 没有返回账户配置', 'other')
    const balance = toBalances(balanceRows[0] ?? { totalEq: '', uTime: '', details: [] })
    if (!alive()) throw new OkxApiError('stopped', '账户通道已断开', 'other')
    if (activeId !== null) rememberUid(activeId, config.uid)
    if (options.claim && !options.claim(config.uid, activeEnv))
      throw new OkxApiError('stopped', '账户通道已断开', 'other')
    const round = await withFills(identityOf(config.uid, activeEnv), isHedge(config))

    // 在途的以 orders-pending 为准（同一张委托在 history 里不会是在途）；其余近期委托来自 history。
    const orderRows = new Map<string, AccountOrder>()
    for (const row of [...swap, ...spot, ...pending]) {
      const mapped = toOrder(row)
      if (mapped) orderRows.set(mapped.id, mapped)
    }
    const orders = [...orderRows.values()].sort((a, b) => a.createdAt - b.createdAt)
    const positions = positionRows.map(toPosition).filter((item): item is AccountPosition => item !== null)

    let next: AccountState = {
      ...emptyAccountState(),
      config,
      equityUsd: balance.equityUsd,
      balances: balance.balances.filter((item) => item.equity !== 0 || item.cash !== 0),
      fills: previous.fills,
      alerts: previous.alerts,
    }
    next = applyAccountEvent(next, { type: 'positions', positions })
    next = applyAccountEvent(next, { type: 'orders', orders })
    if (round !== 'unread') next = applyAccountEvent(next, { type: 'fills', fills: round.fills })

    // 外部下单的告警：第一次读全量只告警还在途的（历史上用户自己下过的不翻出来吓人）；重连之后的对账，断线期间新出现的外部委托都告警。
    const firstLoad = previous.syncedAt === null
    const before = new Set(previous.orders.map((item) => item.id))
    const alerts = [...next.alerts]
    for (const order of next.orders) {
      if (!order.external || alerts.some((item) => item.id === `external:${order.id}`)) continue
      if (firstLoad ? isLiveOrder(order) : !before.has(order.id)) alerts.push(externalAlert(order, config))
    }
    return { state: { ...next, alerts, syncedAt: now() }, round }
  }

  // ---- 会话 ----

  function startSession(credentials: OkxCredentials) {
    const id = ++generation
    const alive = () => id === generation && !closed
    rateNote = null
    const rest = options.makeRest(credentials, activeEnv, noteRate)
    const stream = options.makeStream(credentials, activeEnv)
    trade = options.makeTrade?.(credentials, activeEnv, noteRate) ?? null
    reads = rest
    let loading = false
    let again = false
    let streamUp = false
    /** 私有流连上过几次。 */
    let connections = 0
    let failures = 0
    let retry: ReturnType<typeof setTimeout> | undefined
    let buffered: OkxPrivatePush[] = []
    /** 排着的推送超限、整份作废过：这一轮读到的可能比它们旧，要再读一轮。 */
    let overflowed = false
    /** 接着的成交要读到哪里；filling 是正在读（或歇着等下一次）。 */
    let filling = false
    let refill = false
    let wakeFills: () => void = () => {}
    /** 资金费账单独立于成交和账户连接在后台同步：账单接口失败只退避重试自身，不拖住连上或成交对账（#2030）。 */
    let fundingSyncing = false
    let fundingAgain = false
    let fundingExpectedAt: number | null = null
    let fundingEmptyTries = 0
    const fundingSeen = new Set<string>()
    let wakeFunding: () => void = () => {}
    /** 转账账单同样独立后台同步：失败只退避重试自身，不拖住账户连接、成交或资金费同步。 */
    let transferSyncing = false
    let transferAgain = false
    let transferExpectedAt: number | null = null
    let transferEmptyTries = 0
    const transferSeen = new Set<string>()
    let wakeTransfer: () => void = () => {}
    const pushTimeOf = (rows: readonly { pTime?: string }[]) => {
      let latest = 0
      for (const row of rows) {
        const parsed = Number(row.pTime)
        if (Number.isFinite(parsed) && parsed > latest) latest = parsed
      }
      return latest > 0 ? latest : now()
    }
    /** 定过期初仓位的账户：先连上能交易，成交在后面读。 */
    let baselined = false
    /** 回报因为读不到品种目录积压超限、整份作废过：目录读到了才重新对账，之前一直算没连上。 */
    let directoryFirst = false

    setLink('connecting', /*i18n*/ { id: 'service.okx.connecting', message: '正在连接 OKX 账户' })

    const reject = (message: string) => {
      if (!alive()) return
      clearTimeout(retry)
      // 被拒就别再重连了（okx-api 会一直试，每次都登录失败）：停掉这一路。
      stopSession?.()
      stopSession = null
      state = emptyAccountState()
      trade = null
      reads = null
      setLink(
        'rejected',
        /*i18n*/ {
          id: 'service.okx.failure.rejected',
          message: 'OKX 拒绝了这把密钥：{detail}',
          values: { detail: message },
        },
      )
    }

    const fail = (error: unknown) => {
      if (!alive()) return
      if (error instanceof OkxApiError && error.kind === 'auth') return reject(error.message)
      const message =
        error instanceof OkxApiError ? error.message : new OkxApiError('unknown', '读取 OKX 账户失败', 'other').message
      log(message)
      setLink(
        'failed',
        /*i18n*/ { id: 'service.okx.retrying', message: '{detail}，正在重试', values: { detail: message } },
      )
      clearTimeout(retry)
      if (streamUp) retry = setTimeout(() => void reconcile(), retryMs(failures++))
    }

    resync = (why) => {
      directoryFirst = true
      fail(new OkxApiError('directory', why, 'other'))
    }

    async function begin(identity: ExchangeIdentity, hedge: boolean) {
      if (ledgerSink && !(await ledgerSink.begin(identity, hedge, now())))
        throw new OkxApiError('ledger', '「没核全」的标记写不进台账', 'other')
    }

    const pause = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms)
        wakeFills = () => {
          clearTimeout(timer)
          resolve()
        }
      })
    /** 成交在后面接着读：一直读到上次核全的那一刻，丢掉过的、读不出来的也读回来为止。读的时候照常交易。 */
    async function readFills({ wait = 0, afterSnapshot }: { wait?: number; afterSnapshot?: Promise<void> } = {}) {
      const config = state.config
      if (!ledgerSink || !config) return
      if (filling) {
        refill = true
        return wakeFills()
      }
      filling = true
      const identity = identityOf(config.uid, activeEnv)
      let tries = 0
      let failed = 0
      const again = () => (tries < REREADS ? retryMs(tries++) : REREAD_SLOW_MS)
      try {
        if (wait > 0) await pause(wait)
        if (afterSnapshot) {
          await afterSnapshot
          if (!alive() || link !== 'live') return
          const known = await ledgerSink.fillsState(identity)
          if (!refill && !known?.unread) return
        }
        while (alive() && link === 'live') {
          refill = false
          const connection = connections
          try {
            await begin(identity, isHedge(config))
            const known = await ledgerSink.fillsState(identity)
            const round = await loadFills(rest, identity.ref, known?.checkedTo ?? null, alive)
            // 仓位跟成交要是同一刻的：读这一轮的时候又成交过，拿先前那份来比会说对不上
            const shown = state.positions
            const positions = (await rest.positions())
              .map(toPosition)
              .filter((item): item is AccountPosition => item !== null)
            // 读的时候断过、已经连回来的：断开那段不在这一份里，重读
            if (connection !== connections) continue
            if (!alive() || link !== 'live') return
            failed = 0
            // 问的时候来过仓位推送的，推送更新，留着它
            if (state.positions === shown) state = { ...state, positions: positions.filter((item) => item.qty !== 0) }
            const seen = new Set(state.fills.map((fill) => fill.id))
            const fresh = round.fills.filter((fill) => !seen.has(fill.id))
            if (fresh.length > 0) {
              const event: AccountEvent = { type: 'fills', fills: fresh }
              state = applyAccountEvent(state, event)
              emit(event)
            }
            const submitted = reportSnapshot(round)
            // 双向持仓的成交不进台账，读一轮给界面看就够
            if (isHedge(config)) return
            if (round.stop === 'capped') continue
            // fillsState 只排在已交给台账的回报后面。快照还在等品种或触发边时，查到的是 begin 写的「没核全」。
            await submitted
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            const after = await forget(identity, round.fills)
            if (refill) continue
            if (!after?.unread) return
            await pause(again())
          } catch (error) {
            if (!alive()) return
            if (error instanceof OkxApiError && error.kind === 'auth') return reject(error.message)
            log(`读 OKX 成交失败，稍后再读：${error instanceof Error ? error.message : String(error)}`)
            await pause(retryMs(failed++))
          }
        }
      } finally {
        filling = false
      }
    }
    const pauseFunding = (ms: number) =>
      new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, ms)
        wakeFunding = () => {
          clearTimeout(timer)
          resolve()
        }
      })

    /**
     * 独立同步 OKX 资金费账单（#2030）：
     * - 每轮最多翻 FILL_PAGES 页，只有本轮流水与断点游标在同一事务落盘后才继续下一页；
     * - 途中断线或重启不会丢段，fundingCheckedTo 只有整轮翻完后才往前推；
     * - 账单接口失败只独立退避重试，不影响账户连接状态和成交 / 仓位同步。
     */
    async function syncFunding() {
      const config = state.config
      if (!ledgerSink || !config) return
      if (fundingSyncing) {
        fundingAgain = true
        wakeFunding()
        return
      }
      fundingSyncing = true
      const identity = identityOf(config.uid, activeEnv)
      const hedge = isHedge(config)
      let failed = 0
      try {
        while (alive() && link === 'live') {
          fundingAgain = false
          const connection = connections
          try {
            const known = await ledgerSink.fillsState(identity)
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            if (!known) {
              if (reports.length === 0) return
              await pauseFunding(retryMs(failed++))
              continue
            }
            const cursor = known.fundingCursor
            // 上次资金费同步水位（旧账户首次升级回退到 checkedTo）往回多读 CLOCK_SLACK_MS（30 秒）：
            // 30 秒与 OKX 50102 时钟容差一致（见 ledger-sink.ts CLOCK_SLACK_MS），覆盖钟差与结算落账边界；
            // 重叠区间由台账按 okx:bill:<billId> 去重。
            const watermark = known.fundingCheckedTo ?? known.checkedTo
            const targetTo = cursor ? cursor.targetTo : Math.max(1, now() - CLOCK_SLACK_MS)
            const expectedAt = fundingExpectedAt
            const baseBegin = cursor
              ? cursor.begin
              : watermark && watermark > 0
                ? Math.max(0, watermark - CLOCK_SLACK_MS)
                : undefined
            const begin =
              cursor || baseBegin === undefined || expectedAt === null
                ? baseBegin
                : Math.min(baseBegin, Math.max(0, expectedAt - CLOCK_SLACK_MS))
            const round = await loadFundingBills(rest, cursor?.after, begin, alive)
            if (!alive() || link !== 'live') return
            // 读的途中断过线：本轮作废、不写也不推游标，等新连接从上次已落盘断点续翻。
            if (connection !== connections) continue
            failed = 0
            const fresh = round.cashflows.filter((item) => !fundingSeen.has(item.dedupeKey))
            for (const item of fresh) fundingSeen.add(item.dedupeKey)
            if (
              fundingExpectedAt !== null &&
              fresh.some((item) => item.time >= fundingExpectedAt! - BILL_MATCH_SLACK_MS)
            ) {
              fundingExpectedAt = null
              fundingEmptyTries = 0
            }
            const retryEmpty = !round.capped && fundingExpectedAt !== null && fundingEmptyTries < BILL_EMPTY_RETRIES
            const funding: VenueIncrement['funding'] = round.capped
              ? { cursor: { after: round.after!, ...(begin === undefined ? {} : { begin }), targetTo } }
              : retryEmpty
                ? { cursor: null }
                : { checkedTo: targetTo, cursor: null }
            ledgerSink.update(identity, {
              orders: [],
              fills: [],
              cashflows: round.cashflows,
              funding,
              hedge,
              balances: null,
            })
            // 确认本轮流水与断点 / 水位已经写进台账，再决定继续翻页还是结束。
            const committed = await ledgerSink.fillsState(identity)
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            if (!committed) return
            if (round.capped) {
              if (committed.fundingCursor?.after !== round.after) await pauseFunding(retryMs(failed++))
              continue
            }
            if (committed.fundingCursor !== null || (!retryEmpty && (committed.fundingCheckedTo ?? 0) < targetTo)) {
              await pauseFunding(retryMs(failed++))
              continue
            }
            if (fundingAgain) continue
            if (retryEmpty) {
              await pauseFunding(retryMs(fundingEmptyTries++))
              continue
            }
            if (fundingExpectedAt !== null) {
              fundingExpectedAt = null
              fundingEmptyTries = 0
            }
            return
          } catch (error) {
            if (!alive()) return
            if (error instanceof OkxApiError && error.kind === 'auth') return reject(error.message)
            log(`读 OKX 资金费账单失败，稍后再读：${error instanceof Error ? error.message : String(error)}`)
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
     * 独立同步 OKX 划转 / 充提账单（type=1）：
     * - 与资金费共用分页断点落盘机制，但使用独立的 transferCursor 与 transferCheckedTo；
     * - 旧账户升级后不拿 checkedTo 假装已同步转账，首次从头回补；
     * - 账单接口失败只退避重试自身，不影响连接、成交与资金费同步。
     */
    async function syncTransfers() {
      const config = state.config
      if (!ledgerSink || !config) return
      if (transferSyncing) {
        transferAgain = true
        wakeTransfer()
        return
      }
      transferSyncing = true
      const identity = identityOf(config.uid, activeEnv)
      const hedge = isHedge(config)
      let failed = 0
      try {
        while (alive() && link === 'live') {
          transferAgain = false
          const connection = connections
          try {
            const known = await ledgerSink.fillsState(identity)
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            if (!known) {
              if (reports.length === 0) return
              await pauseTransfer(retryMs(failed++))
              continue
            }
            const cursor = known.transferCursor
            // 同资金费，往回多读 CLOCK_SLACK_MS（30 秒，与 OKX 50102 时钟容差一致），重叠区间按 okx:bill:<billId> 去重。
            const watermark = known.transferCheckedTo
            const targetTo = cursor ? cursor.targetTo : Math.max(1, now() - CLOCK_SLACK_MS)
            const expectedAt = transferExpectedAt
            const baseBegin = cursor
              ? cursor.begin
              : watermark && watermark > 0
                ? Math.max(0, watermark - CLOCK_SLACK_MS)
                : undefined
            const begin =
              cursor || baseBegin === undefined || expectedAt === null
                ? baseBegin
                : Math.min(baseBegin, Math.max(0, expectedAt - CLOCK_SLACK_MS))
            const round = await loadTransferBills(rest, cursor?.after, begin, alive)
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            failed = 0
            const fresh = round.cashflows.filter((item) => !transferSeen.has(item.dedupeKey))
            for (const item of fresh) transferSeen.add(item.dedupeKey)
            if (
              transferExpectedAt !== null &&
              fresh.some((item) => item.time >= transferExpectedAt! - BILL_MATCH_SLACK_MS)
            ) {
              transferExpectedAt = null
              transferEmptyTries = 0
            }
            const retryEmpty = !round.capped && transferExpectedAt !== null && transferEmptyTries < BILL_EMPTY_RETRIES
            const transferUnread = round.capped || retryEmpty || transferAgain
            const transfer: VenueIncrement['transfer'] = round.capped
              ? { cursor: { after: round.after!, ...(begin === undefined ? {} : { begin }), targetTo }, unread: true }
              : retryEmpty
                ? { cursor: null, unread: true }
                : { checkedTo: targetTo, cursor: null, unread: transferUnread }
            ledgerSink.update(identity, {
              orders: [],
              fills: [],
              cashflows: round.cashflows,
              transfer,
              hedge,
              balances: null,
            })
            const committed = await ledgerSink.fillsState(identity)
            if (!alive() || link !== 'live') return
            if (connection !== connections) continue
            if (!committed) return
            if (round.capped) {
              if (committed.transferCursor?.after !== round.after) await pauseTransfer(retryMs(failed++))
              continue
            }
            if (committed.transferCursor !== null || (!retryEmpty && (committed.transferCheckedTo ?? 0) < targetTo)) {
              await pauseTransfer(retryMs(failed++))
              continue
            }
            if (transferAgain) continue
            if (retryEmpty) {
              await pauseTransfer(retryMs(transferEmptyTries++))
              continue
            }
            if (transferExpectedAt !== null) {
              transferExpectedAt = null
              transferEmptyTries = 0
            }
            return
          } catch (error) {
            if (!alive()) return
            if (error instanceof OkxApiError && error.kind === 'auth') return reject(error.message)
            ledgerSink.update(identity, {
              orders: [],
              fills: [],
              transfer: { unread: true },
              hedge,
              balances: null,
            })
            log(`读 OKX 转账账单失败，稍后再读：${error instanceof Error ? error.message : String(error)}`)
            await pauseTransfer(retryMs(failed++))
          }
        }
      } finally {
        transferSyncing = false
      }
    }

    reread = () => void readFills({ wait: retryMs(0) })
    resyncNow = () => void reconcile()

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
          if (directoryFirst) await loadDirectory()
          if (!alive()) return
          directoryFirst = false
          const connection = connections
          const { state: snapshot, round } = await loadSnapshot(rest, state, alive, async (identity, hedge) => {
            if (hedge && ledgerSink) return 'unread'
            // 别的都还没写、还没说连上，先存「从已核全那一刻起没核全」
            await begin(identity, hedge)
            const known = baselined ? null : await ledgerSink?.fillsState(identity)
            baselined ||= known?.baselined === true
            // 第一次同步要拿成交定期初仓位，只有它等一轮
            return baselined ? 'unread' : loadFills(rest, identity.ref, known?.checkedTo ?? null, alive)
          })
          if (!alive()) return
          // 读的时候私有流断过：这份是断开前读的，不能拿它说连上了。还断着就等重新连上再读，已经连回来的马上重读
          if (!streamUp) return
          if (connection !== connections) continue
          // 读的这段时间里到的推送，按更新时间合进去（旧的丢掉）。
          if (overflowed) {
            overflowed = false
            again = true
            continue
          }
          let next = snapshot
          for (const push of buffered) next = applyPush(next, push).next
          buffered = []
          state = next
          failures = 0
          setLink('live')
          emit({ type: 'snapshot', state })
          const submitted = reportSnapshot(round)
          broadcastStatus()
          notify()
          // 首轮已经读到底仍有坏记录，和后台核对一样退避后再试。分页和重连补读不用等。
          const unreadable = round !== 'unread' && round.stop !== 'capped' && round.unreadable > 0
          void readFills({
            afterSnapshot: round === 'unread' ? undefined : submitted,
            wait: unreadable ? retryMs(0) : 0,
          })
          void syncFunding()
          void syncTransfers()
        } while (again && alive())
      } catch (error) {
        fail(error)
      } finally {
        loading = false
      }
    }

    stream.onLink((linkState) => {
      if (!alive()) return
      if (linkState === 'up') {
        streamUp = true
        connections += 1
        void reconcile()
        return
      }
      streamUp = false
      clearTimeout(retry)
      fundingExpectedAt = null
      fundingEmptyTries = 0
      transferExpectedAt = null
      transferEmptyTries = 0
      wakeFunding()
      wakeTransfer()
      if (link !== 'rejected')
        setLink(
          'down',
          /*i18n*/ { id: 'service.okx.downReconcile', message: 'OKX 账户连接断开，正在重连；恢复后会用 REST 对账' },
        )
    })
    stream.start((push) => {
      if (!alive()) return
      if (push.kind === 'rejected') return reject(push.message)
      hear(push)
      if (push.kind === 'failed') {
        log(`订阅出错 ${push.code}：${push.message}`)
        return setLink(
          'failed',
          /*i18n*/ {
            id: 'service.okx.subscribeFailed',
            message: 'OKX 订阅出错 {code}：{detail}',
            values: { code: push.code, detail: push.message },
          },
        )
      }
      // 条件单自己结束了（#1702）：不进账户状态（它不是普通委托），直接报给台账
      if (push.kind === 'algo') return reportAlgos(push.data)
      // balance_and_position 的 funding_fee / transfer 推送：在线立即触发补读，若 bills-archive 延迟可见则退避重试（#2030）
      if (push.kind === 'funding') {
        const at = pushTimeOf(push.data)
        fundingExpectedAt = fundingExpectedAt === null ? at : Math.max(fundingExpectedAt, at)
        fundingEmptyTries = 0
        if (link === 'live' && !loading) void syncFunding()
        else fundingAgain = true
        return
      }
      if (push.kind === 'transfer') {
        const at = pushTimeOf(push.data)
        transferExpectedAt = transferExpectedAt === null ? at : Math.max(transferExpectedAt, at)
        transferEmptyTries = 0
        if (link === 'live' && !loading) {
          if (ledgerSink && state.config) {
            ledgerSink.update(identityOf(state.config.uid, activeEnv), {
              orders: [],
              fills: [],
              transfer: { unread: true },
              hedge: isHedge(state.config),
              balances: null,
            })
          }
          void syncTransfers()
        } else {
          transferAgain = true
        }
        return
      }
      // 还没读完全量（或断着）：先排着，读完按更新时间合进去。
      if (link !== 'live' || loading) {
        buffered.push(push)
        if (buffered.length > BUFFER_LIMIT) {
          buffered = []
          overflowed = true
        }
        return
      }
      const { next, events } = applyPush(state, push)
      state = next
      for (const event of events) emit(event)
      reportIncrement(events)
    })

    stopSession = () => {
      clearTimeout(retry)
      wakeFills()
      wakeFunding()
      wakeTransfer()
      stream.close()
      rest.close?.()
    }
  }

  function reportAlgos(rows: readonly OkxAlgoPushRaw[]) {
    const config = state.config
    if (!ledgerSink || !config) return
    const algos = rows.map(reportedAlgo).filter((item) => item !== null)
    if (algos.length === 0) return
    const hedge = isHedge(config)
    const identity = identityOf(config.uid, activeEnv)
    const now = (sink: ExchangeLedgerSink) => {
      sink.update(identity, { algos, orders: [], fills: [], hedge, balances: null })
      return true
    }
    reportLater({ write: async (sink) => now(sink), now })
  }

  /** 推送的增量：委托变化与成交写进台账（持仓不在这里比，见 venue-reports.ts）。 */
  function reportIncrement(events: readonly AccountEvent[]) {
    const config = state.config
    if (!ledgerSink || !config) return
    const orders = events.flatMap((event) => (event.type === 'orders' ? event.orders : []))
    const fills = events.flatMap((event) => (event.type === 'fills' ? event.fills : []))
    // 余额推送只带变了的币种，台账存的是整份：把合并后的全部余额报过去
    const balances = events.some((event) => event.type === 'balances') ? reportedBalances(state) : null
    const moved = events.some((event) => event.type === 'positions') ? state : null
    if (orders.length === 0 && fills.length === 0 && !balances && !moved) return
    const item: Increment = { orders, fills, balances, moved }
    const last = reports.at(-1)
    if (last?.open && last.list && last.session === generation) {
      if (crowded()) return
      last.list.push(item)
      return
    }
    const hedge = isHedge(config)
    const session = generation
    const identity = identityOf(config.uid, activeEnv)
    /** 还没交出去的；交一条去一条，写到一半被 now 接手也不重不漏。 */
    const list: Increment[] = [item]
    const convert = (raw: Increment, metas: MetaByRef): VenueIncrement => ({
      ...incrementOf(raw.orders, raw.fills, hedge, metas, raw.balances),
      ...(raw.moved ? reportedPositions(raw.moved, metas) : {}),
    })
    const wholeOf = (metas: MetaByRef) => {
      const all = list.map((raw) => convert(raw, metas))
      return { all, orders: all.flatMap((each) => each.orders), fills: all.flatMap((each) => each.fills) }
    }
    reportLater({
      open: true,
      list,
      async write(sink, metas, current) {
        // 没有扣着的、这一批里也没有要去问触发边的（多数时候）：按次序直接交出去
        if (list.length > 1 && heldBy.size === 0) {
          const { all, ...whole } = wholeOf(metas)
          const unresolved = await sink.unresolvedSides(identity, whole)
          if (!current()) return false
          if (unresolved.length === 0) {
            list.length = 0
            for (const increment of all) sink.update(identity, increment)
            return true
          }
        }
        for (let raw = list[0]; raw; raw = list[0]) {
          const increment = convert(raw, metas)
          const unresolved = await sink.unresolvedSides(identity, increment)
          if (!current()) return false
          list.shift()
          writeIncrement(sink, identity, increment, unresolved, hedge, session)
        }
        return true
      },
      now(sink, metas) {
        const { all, ...whole } = wholeOf(metas)
        list.length = 0
        if (heldBy.size === 0 && sink.unresolvedNow(identity, whole).length === 0)
          for (const increment of all) sink.update(identity, increment)
        else
          for (const increment of all)
            writeIncrement(sink, identity, increment, sink.unresolvedNow(identity, increment), hedge, session)
        return true
      },
    })
  }

  /** 读不到品种目录、排着的推送超限：排着的都作废（以后整份对账补），标成没连上，不装作还同步着。 */
  let waiting = 0
  function crowded(): boolean {
    if (directory || ++waiting <= REPORT_LIMIT) return false
    waiting = 0
    dropReports()
    log(`读不到 OKX 品种目录，等着写进台账的推送超过 ${REPORT_LIMIT} 条：全部作废，目录读到以后重新对账`)
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 跟别的 OkxApiError 一样，是给界面的原因里填的明细
    resync?.('OKX 品种目录一直读不出来，台账没有同步')
    return true
  }

  /** 一条增量写进台账；asked 是这一条里要先查触发边的号。 */
  function writeIncrement(
    sink: ExchangeLedgerSink,
    identity: ExchangeIdentity,
    increment: VenueIncrement,
    asked: readonly string[],
    hedge: boolean,
    session: number,
  ) {
    // 括号单触发出来的单要先知道触发的是止盈还是止损：推送里没有 actualSide 就先去查（#2341）。
    // 只扣住这几个号的触发单回报；别的委托、成交、余额照常先写，查询慢或挂住也不挡它们。
    const unresolved = new Set(asked)
    // 同一个号前面还有扣着的回报没写完：这条也跟着扣，不能越过它
    const held = (id: string | null | undefined): id is string => !!id && (unresolved.has(id) || heldBy.has(id))
    const heldOrders = increment.orders.filter((item) => held(item.clientId))
    const keyOfExchange = new Map(heldOrders.map((item) => [item.exchangeOrderId, item.clientId!]))
    const keyOfFill = (item: ReportedFill): string | undefined => {
      if (held(item.clientId)) return item.clientId
      return item.exchangeOrderId ? keyOfExchange.get(item.exchangeOrderId) : undefined
    }
    const heldFills = increment.fills.filter((item) => keyOfFill(item) !== undefined)
    if (heldOrders.length === 0 && heldFills.length === 0) {
      sink.update(identity, increment)
      return
    }
    const free = {
      ...increment,
      orders: increment.orders.filter((item) => !heldOrders.includes(item)),
      fills: increment.fills.filter((item) => !heldFills.includes(item)),
    }
    if (free.orders.length > 0 || free.fills.length > 0 || free.balances || free.positions) sink.update(identity, free)
    const parts = new Map<string, { orders: ReportedOrder[]; fills: ReportedFill[] }>()
    const partOf = (key: string) => parts.get(key) ?? parts.set(key, { orders: [], fills: [] }).get(key)!
    for (const item of heldOrders) partOf(item.clientId!).orders.push(item)
    for (const item of heldFills) partOf(keyOfFill(item)!).fills.push(item)
    for (const [key, part] of parts) holdAndWrite(sink, identity, key, part, hedge, session)
  }

  /** 这一批回报里，号 key 的触发单带没带成交价（带了，查不到触发边时台账才有价格可以退而求其次）。 */
  function pricedIn(orders: readonly ReportedOrder[], fills: readonly ReportedFill[]) {
    return (key: string): boolean =>
      orders.some((item) => item.clientId === key && item.avgPrice !== null) ||
      fills.some((item) => item.clientId === key)
  }

  /** 扣住一个号的触发单回报：排在这个号前一条扣着的后面，查完触发边再写；别的号不等它。 */
  function holdAndWrite(
    sink: ExchangeLedgerSink,
    identity: ExchangeIdentity,
    key: string,
    part: { orders: ReportedOrder[]; fills: ReportedFill[] },
    hedge: boolean,
    session: number,
  ) {
    const previous = heldBy.get(key) ?? Promise.resolve()
    const task: Promise<void> = previous.then(async () => {
      try {
        if (session !== generation || link !== 'live') return
        // 前一条扣着的已经查到、结论在台账里了就不再查
        if ((await sink.unresolvedSides(identity, part)).includes(key))
          await settleSides(sink, identity, [key], hedge, pricedIn(part.orders, part.fills))
        // 查的这段里通道断了或换了会话的，这一条作废
        if (session !== generation || link !== 'live') return
        sink.update(identity, { ...part, hedge, balances: null })
      } catch (error) {
        log(`括号单 ${key} 的触发单回报没写进台账：${error instanceof Error ? error.message : String(error)}`)
      } finally {
        if (heldBy.get(key) === task) heldBy.delete(key)
      }
    })
    heldBy.set(key, task)
  }

  /**
   * 查 order-algo 看括号单触发的是哪一边。
   * 查询的上限 = SIDE_LOOKUP_TIMEOUT_MS（5 秒，依据在它上面的注释），小于 account/rest.ts 的 DEFAULT_TIMEOUT_MS（15 秒，别的 REST 请求用的）；超时按失败处理：退回按成交价认，并记日志。
   * 查询次数没有人为上限，但有自然上限：认到腿（legClaims 有结论）以后 unresolvedSides 不再返回这个号，不会再查；
   * 所以一张触发单最多查到它第一条带价格的回报为止（带价格的回报认得出腿，没有价格的回报写不进台账、也不留结论，才会再来问）。
   */
  function lookupSide(clientId: string, rest: OkxTradeRest | null): Promise<'tp' | 'sl' | null> {
    const cached = sideLookups.get(clientId)
    if (cached) return cached
    const run = (async (): Promise<'tp' | 'sl' | null> => {
      if (!rest) {
        log(`括号单 ${clientId} 触发了、推送里没带 actualSide，这个账户通道没有交易接口，没法查 order-algo`)
        return null
      }
      try {
        const outcome = await rest.algoOrder({ algoClOrdId: clientId }, { timeoutMs: sideLookupTimeoutMs })
        if (outcome.kind !== 'ok') {
          log(`查 order-algo（${clientId}）失败：${outcome.message}`)
          return null
        }
        const side = outcome.data?.actualSide
        if (side === 'tp' || side === 'sl') return side
        log(
          outcome.data
            ? `order-algo（${clientId}）的响应里没有可用的 actualSide（${JSON.stringify(side ?? null)}）`
            : `order-algo 查不到 ${clientId}`,
        )
        return null
      } catch (error) {
        log(`查 order-algo（${clientId}）出错：${error instanceof Error ? error.message : String(error)}`)
        return null
      }
    })()
    sideLookups.set(clientId, run)
    // 查到了的留着；查不到、失败的不留（这个号下一次有回报时再查）；还在进行中的由这一项去重
    void run.then((side) => {
      if (side === null && sideLookups.get(clientId) === run) sideLookups.delete(clientId)
    })
    return run
  }

  /**
   * 去 order-algo 查这几个号触发的是哪一边，查到的以 triggered 先报进台账。一个一个查，不并发。
   * 查不到的不在这里认：回报照常写，台账按成交价认；这一批带着成交价时记一条日志。
   */
  async function settleSides(
    sink: ExchangeLedgerSink,
    identity: ExchangeIdentity,
    keys: readonly string[],
    hedge: boolean,
    priced: (key: string) => boolean,
  ) {
    const rest = trade
    const algos: ReportedAlgo[] = []
    for (const clientId of keys) {
      const side = await lookupSide(clientId, rest)
      if (side) algos.push({ clientId, state: 'triggered', at: now(), side })
      else if (priced(clientId))
        log(`括号单 ${clientId} 的回报带着成交价，这一次查 order-algo 仍没拿到触发的是哪一边：按成交价认`)
    }
    if (algos.length > 0) sink.update(identity, { algos, orders: [], fills: [], hedge, balances: null })
  }

  function endSession() {
    handOver()
    if (reports.length > 0) {
      log(`OKX 账户断开时还有 ${reports.length} 批回报没写进台账，下次连上靠对账补`)
      dropReports()
    }
    waiting = 0
    resync = reread = resyncNow = null
    reportLink('disconnected')
    reported = null
    generation += 1
    wake()
    sideLookups.clear()
    heldBy.clear()
    stopSession?.()
    stopSession = null
    heard.clear()
    trade = null
    reads = null
    state = emptyAccountState()
  }

  // ---- 对外 ----

  const NO_DEMO: Message = /*i18n*/ { id: 'service.okx.noDemo', message: '还没有 OKX 连接' }
  const NOT_ACTIVE: Message = /*i18n*/ {
    id: 'service.okx.notActive',
    message: '密钥已存好，账户通道现在没有接这个连接',
  }
  const NOT_OPENED: Message = /*i18n*/ {
    id: 'service.okx.notOpened',
    message: '账户通道还没打开：在连接列表里点「连接」',
  }

  /** 用户连上的连接，先连的在前（只在内存里）；密钥还没存的连接也先记着（见 connect）。 */
  let wanted: string[] = []

  /** 连上的连接里最早的那个；没有是 null。 */
  const pickActive = (): string | null => {
    const usable = new Set(
      store
        .list()
        .filter((item) => item.state === 'ok')
        .map((item) => item.id),
    )
    return wanted.find((id) => usable.has(id)) ?? null
  }

  /** 重新挑账户通道接哪个连接；挑中的就是 force 指的那个（密钥刚换）时重连。 */
  function reselect(force?: string, first = false) {
    const next = pickActive()
    if (!first && next === activeId && next !== force) return
    endSession()
    activeId = next
    const nextItem = next === null ? undefined : store.list().find((item) => item.id === next)
    if (nextItem?.state === 'ok') {
      if (nextItem.env !== activeEnv) directory = null
      activeEnv = nextItem.env
    }
    if (next === null) {
      const stored = store.list()
      const broken = stored.find((item) => item.state === 'unreadable')
      setLink(
        'not_configured',
        broken?.state === 'unreadable'
          ? broken.message
          : stored.some((item) => item.state === 'ok')
            ? NOT_OPENED
            : NOT_CONFIGURED,
      )
      return
    }
    const loaded = store.load(next)
    if (loaded.state === 'ok') startSession(loaded.record.credentials)
    else setLink('not_configured', loaded.state === 'none' ? NO_DEMO : loaded.message)
  }

  function initialize() {
    const health = vault.status()
    if (health.state !== 'ready')
      return setLink(
        'not_configured',
        /*i18n*/ {
          id: 'service.okx.vaultUnusable',
          message: '密钥保险箱用不了：{reason}',
          values: { reason: health.reason },
        },
      )
    reselect(undefined, true)
  }

  const status = (): AccountStatus => ({
    vault: vault.status(),
    connection: activeId,
    configured: store.list().length > 0,
    link,
    ...(link === 'live' ? {} : { reason: reason ?? NOT_CONFIGURED }),
    config: state.config,
  })

  function rowOf(item: ReturnType<typeof store.list>[number]): ConnectionStatus {
    if (item.state === 'unreadable')
      return {
        id: item.id,
        stored: 'unreadable',
        active: false,
        connected: false,
        link: 'idle',
        reason: item.message,
        config: null,
        warnings: [],
      }
    const active = item.id === activeId
    const connected = wanted.includes(item.id)
    const uid = uids.get(item.id)
    return {
      id: item.id,
      provider: item.provider,
      env: item.env,
      ...(uid === undefined ? {} : { uid }),
      stored: 'ok',
      active,
      connected,
      link: active ? link : 'idle',
      ...(active
        ? link === 'live'
          ? {}
          : { reason: reason ?? NOT_CONFIGURED }
        : {
            reason: connected ? NOT_ACTIVE : NOT_OPENED,
          }),
      config: active ? state.config : null,
      // 没有交易权限由这一行的交易能力写原因，这里不再说一遍
      warnings: active
        ? [
            ...(state.config?.permissions.includes('withdraw') ? [WITHDRAW_WARNING] : []),
            ...(rateNote ? [rateNote] : []),
          ]
        : [],
    }
  }

  async function verify(record: ConnectionRecord): Promise<Verdict> {
    const { credentials } = record
    try {
      const rows = await options.makeRest(credentials, record.env).config()
      const config = rows[0] ? toConfig(rows[0], record.env) : null
      if (!config) throw new OkxApiError('no_config', 'OKX 没有返回账户配置', 'other')
      return {
        ok: true,
        uid: config.uid,
        permissions: config.permissions,
        warnings: permissionWarnings(config.permissions),
      }
    } catch (error) {
      // 不是我们造的 OkxApiError（rest.ts 已经把别的都换成它了）就当 other；文案再过一遍脱敏。
      const failure = error instanceof OkxApiError ? error : new OkxApiError('unknown', 'OKX 请求失败', 'other')
      return {
        ok: false,
        error: failure.category,
        message: redactMessage(describeFailure(failure, record.env), credentials),
        // 错误码、指向的字段、OKX 原话（#1650）：界面按码写一句话并指到字段，认不出的码把原话折叠着给人看。
        code: failure.code,
        field: failureField(failure.code, failure.category),
        ...(failure.raw === undefined ? {} : { detail: failure.raw }),
      }
    }
  }

  async function confirmUid(id: string): Promise<Message | null> {
    const saved = store.load(id)
    if (saved.state === 'none') return null
    if (saved.state !== 'ok')
      return /*i18n*/ {
        id: 'service.okx.uidUnreadable',
        message: '存的密钥读不出来',
      }
    if (saved.record.uid !== undefined) return null
    const verdict = await verify(saved.record)
    if (!verdict.ok) return verdict.message
    rememberUid(id, verdict.uid)
    return null
  }

  /** 一次只做一件配置（填、删），免得两个请求交叉。 */
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task)
    queue = run.catch(() => {})
    return run
  }

  return {
    capabilities,
    watch(listener) {
      capabilityListeners.add(listener)
      return () => {
        capabilityListeners.delete(listener)
      }
    },
    feed: {
      subscribe(onEvent, onStatus) {
        const watcher = { onEvent, onStatus }
        watchers.add(watcher)
        if (link === 'live') {
          onEvent({ type: 'snapshot', state })
          onStatus(true)
        } else onStatus(false, statusText())
        return () => {
          watchers.delete(watcher)
        }
      },
    },
    tradeSession() {
      const config = state.config
      if (link !== 'live' || !config || !trade) return null
      return { uid: config.uid, env: activeEnv, permissions: config.permissions, rest: trade }
    },
    attachLedger(sink) {
      if (ledgerSink || closed) return
      ledgerSink = sink
      sink.addSource({
        provider: 'okx',
        handOver,
        reread: () => reread?.(),
        ready: () => link === 'live' && trade !== null && directory !== null,
        direct(ref) {
          const uid = activeId === null ? undefined : uids.get(activeId)
          const [, wanted = '', env] = ref.split(':')
          if (!reads || !trade || !options.metas || env !== activeEnv || (uid ?? wanted) !== wanted) return null
          return createOkxDirect({
            retryClock: options.retryClock,
            uid: wanted,
            known: uid !== undefined,
            rest: reads.urgent,
            trade,
            metas: () => options.metas!(activeEnv),
            log,
          })
        },
      })
      if (link === 'live') resyncNow?.()
    },
    status,
    start() {
      if (started || closed) return
      started = true
      initialize()
    },
    connections: () => store.list().map(rowOf),
    validate: verify,
    confirmUid,
    configure: (id, record) =>
      serial(async () => {
        if (closed) throw new Error('服务正在关闭')
        const health = vault.status()
        if (health.state !== 'ready') throw new ConfigureError('vault_unavailable', health.reason)
        // 先向 OKX 验一次：没过（被拒、权限不够、时间不对、IP 不在白名单、环境不符、连不上……）就别存。
        const verdict = await verify(record)
        if (!verdict.ok) {
          const { code, field, detail } = verdict
          throw new ConfigureError(verdict.error, verdict.message, {
            ...(code === undefined ? {} : { code }),
            ...(field === undefined ? {} : { field }),
            ...(detail === undefined ? {} : { detail }),
          })
        }
        try {
          store.save(id, { ...record, uid: verdict.uid })
        } catch (error) {
          throw new ConfigureError(
            'vault_unavailable',
            error instanceof VaultError
              ? error.message
              : /*i18n*/ { id: 'service.okx.vaultWriteFailed', message: '保险箱写入失败' },
          )
        }
        // 只存密钥不建台账账户：账户在第一次真正同步（连上后的第一份快照）时才进台账（#1660），保存之后、还没连的不出现在账户面板。
        uids.set(id, verdict.uid)
        // 换密钥：它正连着的话，用新密钥重连；没连的只是存下，不打开通道。
        reselect(wanted.includes(id) ? id : undefined)
        const row = store.list().find((item) => item.id === id)
        return {
          connection: rowOf(
            row ?? {
              id,
              state: 'unreadable',
              message: /*i18n*/ { id: 'service.okx.unreadableAfterSave', message: '保存后读不出来' },
            },
          ),
          warnings: verdict.warnings,
        }
      }),
    connect(id) {
      const item = store.list().find((entry) => entry.id === id)
      // 连接开着、密钥还没有（服务重启后保险箱在内存里，用户要重填）：先记下「要连」，密钥保存时（configure 里的 reselect）就打开账户通道
      if (!item && WANTED_ID.test(id) && wanted.length < MAX_WANTED && !wanted.includes(id)) wanted = [...wanted, id]
      if (!item || item.state !== 'ok') return null
      if (!wanted.includes(id)) wanted = [...wanted, id]
      reselect()
      return rowOf(store.list().find((entry) => entry.id === id) ?? item)
    },
    disconnect(id) {
      wanted = wanted.filter((entry) => entry !== id)
      reselect()
      const item = store.list().find((entry) => entry.id === id)
      return item ? rowOf(item) : null
    },
    clear: (id) =>
      serial(async () => {
        store.remove(id)
        uids.delete(id)
        wanted = wanted.filter((entry) => entry !== id)
        reselect()
      }),
    close() {
      if (closed) return
      closed = true
      endSession()
      capabilityListeners.clear()
      watchers.clear()
    },
  }
}
