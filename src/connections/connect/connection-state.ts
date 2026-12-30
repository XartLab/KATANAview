// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '../../i18n/text'
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { textOf as sourceTextOf } from '@katanaview/market/wire/message'
import { type Capability, type CapabilityId, type SourceInfo } from '@katanaview/market/wire/protocol'
import { translateText } from '../../i18n/translate-message'
import {
  hasAccount,
  isCustomConnection,
  isLocalPathConnection,
  isProcessConnection,
  needsSecretsFor,
  type Connection,
} from './connection'
import type { CustomProbe } from '../sources/custom-source-state'
import type { CustomSourceSummary } from '../sources/custom-sources'
import type { ServerConnection } from './connection-vault'
import type { LocalServiceState } from '../service/local-service'
import type { ServiceLinkState } from '../service/service-link'
import type { TdxLocalState } from '../sources/tdx-local'
import { binanceHint } from '../service/exchange-errors'
import { engineStageText } from '../service/engine-process'
import { classifyFailure, type FailureCategory, type SourceFailure } from '../sources/source-health'

// 连接的状态机（#1455 实现决定 2 与 5，#1457）。一个连接有三条通道，各算各的、互不牵连：行情、账户、能否下单。
// 纯函数，不碰 React：输入是连接对象和现在看得到的东西（本机服务、行情通道、服务报的数据源、请求失败的记录），输出每条通道的状态。
// 状态：
//   idle          没连着，也没手动断开过（存好的行默认就是这样）
//   manual        已断开（手动）：用户点了「断开」，下次启动不自动连
//   unconfigured  未配置：缺 key，或数据源还没配置
//   verifying     正在验证：连着本机服务、等服务取到第一份真数据，或正在验证 key
//   connected     已连接（账户通道没有新数据时 stale 为真，写「数据可能过期」）
//   reconnecting  断开且正在重连（服务自己会重连的那类断开）
//   error         出错，带分类（category）和原因
//   unavailable   不可用：这个源本来就没有这条通道，或服务现在给不了
// ATAS X 的 Status Monitor 状态值没读到（待核对），这里的状态集是我们自己的，不冒充它的。

export const CHANNELS = ['market', 'account', 'trading'] as const
export type ChannelId = (typeof CHANNELS)[number]

export type ChannelStatus =
  | { kind: 'idle' }
  | { kind: 'manual' }
  | { kind: 'unconfigured'; reason: string; noCredentials?: true }
  | { kind: 'verifying'; step?: string }
  | { kind: 'connected'; stale: boolean }
  | { kind: 'reconnecting'; reason: string }
  | { kind: 'error'; category: FailureCategory; reason: string }
  /** na 为真是「不适用」：这类连接本来就没有这条通道（自定义 API 没有账户和下单），不是坏了。 */
  | { kind: 'unavailable'; reason: string; na?: true }

/** 灯的颜色，同 ui/Led 与 connection-view 的 Tone。 */
export type Led = 'off' | 'on' | 'ok' | 'warn' | 'danger'

export type Channel = {
  status: ChannelStatus
  led: Led
  /** 一个短语：灯的读屏文字也是它。 */
  text: string
  /** 原因或说明，没有是空串。 */
  detail: string
}

export type ConnectionChannels = Record<ChannelId, Channel>

/** 算状态要看的东西。 */
export type ConnectionContext = {
  service: LocalServiceState
  link: ServiceLinkState
  /** 服务报的这个提供方的数据源；服务没报是 null。 */
  info: SourceInfo | null
  /** 最近一次真实请求的失败（source-health）。 */
  failure?: SourceFailure | undefined
  /** 正在验证（保存前验 key、点了「测试」还没回来）。 */
  verifying?: boolean
  /** 账户通道现在连着、数据是新的（okx-account 的 live）。 */
  accountLive?: boolean
  /**
   * 服务里这个连接的现状（GET /connections 的一行）。undefined 是还没问到；null 是问到了、服务里没有这个连接（没存过密钥）。
   * 没接账户通道的行 link 是 idle，原因在行里。
   */
  server?: ServerConnection | null
  /** 自定义 API 连接：服务里它的配置（undefined 是清单还没取到，null 是服务里没有）和最近一次试取的结果。 */
  custom?: { summary: CustomSourceSummary | null | undefined; probe: CustomProbe | undefined } | undefined
  /** 本地通达信连接：服务里这个路径现在的状况（GET /tdx-local）；undefined 是还没问到，null 是问了没问成（服务连不上）。 */
  local?: TdxLocalState | null | undefined
}

const channel = (status: ChannelStatus, detail = ''): Channel => {
  switch (status.kind) {
    case 'idle':
      return { status, led: 'off', text: t`未连接`, detail }
    case 'manual':
      return { status, led: 'off', text: t`已断开（手动）`, detail }
    case 'unconfigured':
      return { status, led: 'off', text: t`未配置`, detail: status.reason }
    case 'verifying':
      return { status, led: 'on', text: status.step ?? t`正在验证`, detail }
    case 'connected':
      return {
        status,
        led: status.stale ? 'warn' : 'ok',
        text: status.stale ? t`已连接，数据可能过期` : t`已连接`,
        detail,
      }
    case 'reconnecting':
      return { status, led: 'warn', text: t`断开，正在重连`, detail: status.reason }
    case 'error':
      return { status, led: 'danger', text: t`出错`, detail: status.reason }
    case 'unavailable':
      return { status, led: 'off', text: status.na ? t`不适用` : t`不可用`, detail: status.reason }
  }
}

const all = (status: ChannelStatus, detail = ''): ConnectionChannels => ({
  market: channel(status, detail),
  account: channel(status, detail),
  trading: channel(status, detail),
})

const MARKET: readonly CapabilityId[] = ['bars', 'quotes']

const firstMissing = (info: SourceInfo, ids: readonly CapabilityId[]): Capability | null => {
  for (const id of ids) {
    const capability = info.capabilities[id]
    if (!capability?.ok) return capability ?? { ok: false }
  }
  return null
}

/** 能力不可用时的状态：断开是重连，缺 key 是未配置，出错是出错，别的是不可用。 */
function missing(capability: Capability): ChannelStatus {
  const source = capability.reason?.text
  const reason = source === undefined ? t`服务没有说原因` : translateText(source)
  switch (capability.reason?.code) {
    case 'disconnected':
      return { kind: 'reconnecting', reason }
    case 'not_configured':
      return { kind: 'unconfigured', reason }
    case 'error':
      return {
        kind: 'error',
        category: classifyFailure(source === undefined ? reason : sourceTextOf(source)).category,
        reason,
      }
    default:
      return { kind: 'unavailable', reason }
  }
}

/** 行情请求失败的原因：币安的 451 按排障清单写（#1650，中文原话在英文界面里读不懂）；别的照服务给的原话。 */
function marketFailureReason(connection: Connection, failure: SourceFailure): string {
  if (connection.provider === 'binance' && failure.category === 'region' && /\b451\b/.test(failure.text))
    return binanceHint(451)?.text ?? failure.text
  // OKX 公开行情不填任何东西就能连：连不上多半是网络（限制访问的网络要走代理），说原因，也说下一步。
  if (connection.provider === 'okx' && (failure.category === 'network' || failure.category === 'other'))
    return t`${failure.text}：连不上 OKX 的行情。检查网络，被限制访问的网络要走代理；通了以后点「测试」重试，不用重新填任何东西。`
  return failure.text
}

/**
 * 自定义 API：只有行情这一条通道（供表格），账户与能否下单是「不适用」（连没连着都是）。行情看本机服务连不连得上（配置与 token 都在那边）、
 * 配置在不在、token 够不够、最近一次试取成没成。它走本机服务的管理接口，不经行情通道：行情通道断了与它无关。
 */
function describeCustom(connection: Connection, context: ConnectionContext): ConnectionChannels {
  const na = { kind: 'unavailable', na: true, reason: t`自定义 API 只供表格数据，没有账户和下单。` } as const
  const market = ((): ChannelStatus => {
    if (!connection.on) return connection.manual ? { kind: 'manual' } : { kind: 'idle' }
    if (context.verifying) return { kind: 'verifying' }
    const { service, custom } = context
    switch (service.status) {
      case 'checking':
        return { kind: 'verifying' }
      case 'absent':
        return { kind: 'unavailable', reason: t`没有找到本机服务：请用桌面版打开 KATANA` }
      case 'disconnected':
        return { kind: 'reconnecting', reason: t`本机服务没连上：${textOf(service.message)}` }
      case 'connected':
        break
    }
    if (custom === undefined || custom.summary === undefined) return { kind: 'verifying' }
    const { summary, probe } = custom
    if (summary === null)
      return { kind: 'unavailable', reason: t`本机服务里没有这个数据源的配置：删掉这一行，重新添加。` }
    if (summary.auth !== 'none' && !summary.tokenStored)
      return { kind: 'unconfigured', reason: t`缺 token：打开设置，填好 token 再保存。` }
    if (probe === undefined || probe.kind === 'testing') return { kind: 'verifying' }
    if (probe.kind === 'ok') return { kind: 'connected', stale: false }
    return { kind: 'error', category: classifyFailure(probe.message).category, reason: probe.message }
  })()
  return { market: channel(market), account: channel(na), trading: channel(na) }
}

/**
 * 读本机文件夹的连接（本地通达信）：只有行情这一条通道，账户与能否下单是「不适用」。行情看本机服务连不连得上、服务里的路径现在能不能用
 * （存在、读得了、像 vipdoc）。它没有连接 / 断开：路径存着就是连着（删掉连接才删路径），数据怎么用在「A 股数据源」里选。
 */
function describeLocalPath(context: ConnectionContext): ConnectionChannels {
  const na = { kind: 'unavailable', na: true, reason: t`读本机的行情文件，没有账户` } as const
  const market = ((): ChannelStatus => {
    const { service, local } = context
    if (context.verifying) return { kind: 'verifying' }
    switch (service.status) {
      case 'checking':
        return { kind: 'verifying' }
      case 'absent':
        return { kind: 'unavailable', reason: t`没有找到本机服务：请用桌面版打开 KATANA` }
      case 'disconnected':
        return { kind: 'reconnecting', reason: t`本机服务没连上：${textOf(service.message)}` }
      case 'connected':
        break
    }
    if (local === undefined) return { kind: 'verifying' }
    if (local === null) return { kind: 'unavailable', reason: t`问不到本机服务里的路径现状` }
    switch (local.state) {
      case 'not_configured':
        return { kind: 'unconfigured', reason: t`服务里没有这个路径：打开设置，填 vipdoc 路径。` }
      case 'error': {
        const reason = local.reason ?? t`服务没有说原因`
        return { kind: 'error', category: classifyFailure(reason).category, reason }
      }
      case 'ready':
        return { kind: 'connected', stale: false }
    }
  })()
  return { market: channel(market), account: channel(na), trading: channel(na) }
}

/**
 * 本机服务看着的后台进程（策略引擎）：一条状态写在第一盏灯上，账户与下单「不适用」。状态与原因都看服务里这一行
 * （link：running / starting / restarting / failed / stopped，reason 是进程最后几行错误输出）。
 */
function describeProcess(connection: Connection, context: ConnectionContext): ConnectionChannels {
  const na = { kind: 'unavailable', na: true, reason: t`本机进程，没有账户和下单` } as const
  const main = ((): ChannelStatus => {
    if (!connection.on) return connection.manual ? { kind: 'manual' } : { kind: 'idle' }
    if (context.verifying) return { kind: 'verifying' }
    const { service, server } = context
    switch (service.status) {
      case 'checking':
        return { kind: 'verifying' }
      case 'absent':
        return { kind: 'unavailable', reason: t`没有找到本机服务：请用桌面版打开 KATANA` }
      case 'disconnected':
        return { kind: 'reconnecting', reason: t`本机服务没连上：${textOf(service.message)}` }
      case 'connected':
        break
    }
    if (server === undefined) return { kind: 'verifying' }
    if (server === null) return { kind: 'unconfigured', reason: t`服务里没有这个连接的设置：打开设置，重新填一次` }
    const reason = server.reason ?? t`服务没有说原因`
    switch (server.link) {
      case 'running':
        return { kind: 'connected', stale: false }
      case 'restarting':
        return { kind: 'reconnecting', reason }
      case 'failed':
        return { kind: 'error', category: classifyFailure(reason).category, reason }
      case 'stopped':
        return { kind: 'idle' }
      default: {
        const step = engineStageText(server.stage)
        return { kind: 'verifying', ...(step === undefined ? {} : { step }) }
      }
    }
  })()
  return { market: channel(main), account: channel(na), trading: channel(na) }
}

/**
 * 一个连接现在三条通道各是什么状态。
 * - 没连着（on 为假）：手动断开的写「已断开（手动）」，其余写「未连接」。三条通道一样。
 * - 本机服务或行情通道有问题，三条通道一起说（账户和下单也经过它们）。
 * - 行情请求失败（context.failure，比如币安 451）只改行情通道：能力声明可用、请求却不行，不能写「已连接」。
 */
// BIT 的账户绑定这条连接本身，不借用 OKX 推送或同为 live 的下单场所。
export function bitAccount(row: ServerConnection | null | undefined): Channel {
  if (row === undefined) return channel({ kind: 'verifying' })
  if (!row || row.stored === 'unreadable')
    return channel({ kind: 'unconfigured', reason: row?.reason ?? t`请重新填写 BIT 密钥。` })
  if (row.reason && row.link !== 'live') return channel({ kind: 'unavailable', reason: row.reason })
  if (row.connected && row.active && row.link === 'live') return channel({ kind: 'connected', stale: false })
  if (row.link === 'error') return channel({ kind: 'error', category: 'other', reason: t`BIT 账户同步失败。` })
  return channel({ kind: 'verifying' })
}

function bitChannels(connection: Connection, server: ConnectionContext['server'], market: Channel): ConnectionChannels {
  const account = bitAccount(server)
  const trading = {
    ...channel({ kind: 'unavailable', na: true, reason: t`BIT 只同步账户、持仓和订单。` }),
    text: t`不可下单`,
  }
  if (connection.fields.bitApi === 'uta') {
    return { account, trading, market: channel({ kind: 'unavailable', na: true, reason: t`UTA 行情需另接数据源。` }) }
  }
  // 公共行情能力不能替代本连接的认证，尤其是在服务尚未收到启用请求时。
  return {
    market: market.status.kind === 'connected' && account.status.kind !== 'connected' ? account : market,
    account,
    trading,
  }
}

export function describeConnection(connection: Connection, context: ConnectionContext): ConnectionChannels {
  if (isCustomConnection(connection)) return describeCustom(connection, context)
  if (isLocalPathConnection(connection)) return describeLocalPath(context)
  if (isProcessConnection(connection)) return describeProcess(connection, context)
  if (!connection.on) return all(connection.manual ? { kind: 'manual' } : { kind: 'idle' })
  const { service, link, info } = context
  if (context.verifying) return all({ kind: 'verifying' })

  switch (service.status) {
    case 'checking':
      return all({ kind: 'verifying' }, t`正在连接本机服务…`)
    case 'absent':
      return all({ kind: 'unavailable', reason: t`没有找到本机服务：请用桌面版打开 KATANA` })
    case 'disconnected':
      return all({ kind: 'reconnecting', reason: t`本机服务没连上：${textOf(service.message)}` })
    case 'connected':
      break
  }
  switch (link.status) {
    case 'retrying':
      return all({ kind: 'reconnecting', reason: t`行情通道断开了：${textOf(link.message)}` })
    case 'incompatible':
    case 'rejected':
      return all({ kind: 'error', category: 'other', reason: textOf(link.message) })
    case 'connecting':
      return all({ kind: 'verifying' })
    default:
      break
  }
  if (!info) {
    const unavailable = all({ kind: 'unavailable', reason: t`本机服务没有这个数据源` })
    return connection.provider === 'bit' ? bitChannels(connection, context.server, unavailable.market) : unavailable
  }

  // 行情
  const missingMarket = firstMissing(info, connection.provider === 'bit' ? ['quotes'] : MARKET)
  const market: ChannelStatus = missingMarket
    ? missing(missingMarket)
    : info.state === 'needs_setup'
      ? { kind: 'unconfigured', reason: translateText(info.note) }
      : info.state === 'unavailable'
        ? { kind: 'unavailable', reason: translateText(info.note) }
        : context.failure
          ? {
              kind: 'error',
              category: context.failure.category,
              reason: marketFailureReason(connection, context.failure),
            }
          : { kind: 'connected', stale: false }

  if (connection.provider === 'bit') return bitChannels(connection, context.server, channel(market))

  // 要密钥、但只读行情的（Alpaca，#1995）：没有账户和下单，不借用账户通道的状态。
  if (needsSecretsFor(connection) && !hasAccount(connection.provider)) {
    const none = t`这个连接只接行情，没有账户和下单。`
    return {
      market: channel(market),
      account: channel({ kind: 'unavailable', na: true, reason: none }),
      trading: channel({ kind: 'unavailable', na: true, reason: none }),
    }
  }

  // 免 key 的连接没有账户和下单。
  if (!needsSecretsFor(connection)) {
    const none = t`只有行情，没有账户`
    return {
      market: channel(market),
      account: channel({ kind: 'unavailable', reason: none }),
      trading: channel({ kind: 'unavailable', reason: none }),
    }
  }

  // 服务里这个连接的现状：没存过密钥、读不出来、或账户通道接在别的连接上时，账户与下单两条通道照实说，不借用数据源的能力声明
  // （那是账户通道接着的那个连接的）。
  const { server } = context
  const notMine = (reason: string): ConnectionChannels => ({
    market: channel(market),
    account: channel({ kind: 'unconfigured', reason, ...(server === null ? { noCredentials: true } : {}) }),
    trading: channel({ kind: 'unconfigured', reason }),
  })
  if (server === null) return notMine(t`服务里没有这个连接的密钥：打开设置，重新填一次`)
  if (server?.stored === 'unreadable') return notMine(server.reason ?? t`服务里存的密钥读不出来：打开设置，重新填一次`)
  // 界面说要连、服务还没收到（点的瞬间、服务刚重启）：照实说在连，不画绿灯也不画不可用。
  if (server && !server.connected)
    return {
      market: channel(market),
      account: channel({ kind: 'verifying' }),
      trading: channel({ kind: 'verifying' }),
    }
  if (server && !server.active) {
    // 几个账户同时连着时，没通的、或和别的连接绑了同一个账户的那一行，照服务给它自己的原因写
    const reason = server.reason ?? t`账户通道没有接上`
    return {
      market: channel(market),
      account: channel({ kind: 'unavailable', reason }),
      trading: channel({ kind: 'unavailable', reason }),
    }
  }

  // 同时连着几个账户时，数据源的能力声明是合起来的（有一个能下单就算能）：这一行以它自己那一份为准。
  const own = server?.capabilities
  const accountCapability = own?.account ?? info.capabilities.account ?? { ok: false }
  const account: ChannelStatus = accountCapability.ok
    ? { kind: 'connected', stale: own === undefined && context.accountLive === false }
    : missing(accountCapability)
  const tradingCapability = own?.trading ?? info.capabilities.trading ?? { ok: false }
  const trading: ChannelStatus = tradingCapability.ok ? { kind: 'connected', stale: false } : missing(tradingCapability)
  // 能下单时灯旁边写「可以下单」（#407）；这个账户自己读得到、下不了单的写「只能看」。
  const word = tradingCapability.ok ? t`可以下单` : own && accountCapability.ok ? t`只能看` : undefined
  const tradingChannel = word === undefined ? channel(trading) : { ...channel(trading), text: word }
  return { market: channel(market), account: channel(account), trading: tradingChannel }
}
