// SPDX-License-Identifier: AGPL-3.0-only
import { textOf } from '../../i18n/text'
import { translateText } from '../../i18n/translate-message'
import { t } from '@lingui/core/macro'
import { venueById } from '@katanaview/market/catalog'
import type { LocalServiceState } from '../service/local-service'
import type { ServiceLinkState } from '../service/service-link'
import { describeServiceLink } from '../service/service-link-view'
import type { DataSource } from '../sources/source-types'

// 「连接」窗与顶栏本机服务弹出层的说法（#380）：纯函数，不碰 React。界面只负责摆，状态怎么说、数怎么数都在这里，单测直接测。
// 参照（2026-10-18 读）：
// - TradingView 交易面板：券商是一格一格的图标卡，点卡进入那家的连接流程（interactivebrokers.com 的 TradingView 接入说明里写
//   「Choose the Interactive Brokers tile in the Trading Panel」）；TradingView 自家帮助页没读到，卡片网格的细节待核对。
// - ATAS Connections（help.atas.net 的 Connection Settings Window）：一行一个连接，有名称、状态、连接 / 断开；多个连接可以同时开。
// - OpenMarket「连接智能体」弹窗（用户给的截图）：一句可复制的指令 + 「正在等待你的智能体」。

/** 灯的状态：跟 Led 组件一致。 */
export type Tone = 'off' | 'on' | 'ok' | 'warn' | 'danger'

export type CardFact = { label: string; value: string }

export type SourceCardView = {
  id: string
  /** 卡片上的名字：去掉服务拼上的「（本机服务）」，数据源都是经本机服务来的，写在详情里。 */
  name: string
  /** 供数的交易所（id；一个连接可以供好几个）。 */
  venues: string[]
  tone: Tone
  /** 一行状态：已连接 / 未连接 / 出错原因。 */
  status: string
  on: boolean
  /** 主操作：开着是「断开」，没开是「连接」。 */
  action: string
  facts: CardFact[]
}

// 数据源名字末尾的「（本机服务）」：中文是源文，英文是 (local service)（服务来的数据源名字是 t 拼的，两种都要认）。
const SERVICE_SUFFIX = /（本机服务）$| \(local service\)$/

/** 给人看的数据源名字：去掉服务拼上的「（本机服务）」（连接卡片、品种目录没取到的那一行）。 */
export const sourceShortName = (source: Pick<DataSource, 'name'>): string =>
  textOf(source.name).replace(SERVICE_SUFFIX, '')

/**
 * 一个数据源的卡片怎么写。on 是用户有没有打开它；服务与行情通道有问题、数据源自己不可用时，开着也不写「已连接」：
 * 灯与字都照实说，免得「已连接」的数和下面亮着的东西对不上。
 */
export function describeSourceCard(
  source: DataSource,
  on: boolean,
  service: LocalServiceState,
  link: ServiceLinkState,
): SourceCardView {
  const facts: CardFact[] = [
    {
      label: t`交易所`,
      value: source.venues.map((id) => translateText(venueById(id)?.name ?? id)).join(t`、`),
    },
    { label: t`说明`, value: textOf(source.note) },
    { label: t({ message: '范围', context: 'scope' }), value: textOf(source.scope) },
    { label: t`来源`, value: t`本机服务` },
  ]
  const base = {
    id: source.id,
    name: sourceShortName(source),
    venues: source.venues.map((id) => venueById(id)?.id ?? id),
    on,
    action: on ? t`断开` : t({ message: '连接', context: '连接按钮' }),
    facts,
  }
  if (!on) {
    if (source.state === 'unavailable') return { ...base, tone: 'warn', status: t`现在不可用` }
    if (source.state === 'needs_setup') return { ...base, tone: 'warn', status: t`还没配置` }
    return { ...base, tone: 'off', status: t`未连接` }
  }
  if (service.status === 'disconnected') return { ...base, tone: 'warn', status: t`已开启，本机服务没连上` }
  if (service.status === 'checking' || service.status === 'absent')
    return { ...base, tone: 'on', status: t`正在连接本机服务…` }
  if (link.status === 'retrying') return { ...base, tone: 'warn', status: t`已开启，行情通道断开了，正在重连` }
  if (link.status === 'incompatible' || link.status === 'rejected')
    return { ...base, tone: 'danger', status: t`已开启，但行情通道不可用：${textOf(link.message)}` }
  if (link.status === 'connecting') return { ...base, tone: 'on', status: t`正在连接…` }
  // 本机链路好好的、服务到交易所的行情断了（服务会自己重连）：照样算断开，提示音也跟着这盏灯（#744）。
  if (source.offline) return { ...base, tone: 'warn', status: t`已开启，${source.offline}` }
  // 能力声明可用、请求却失败（币安 451 这类）：不写「已连接」，原因写在行内。
  if (source.failure) return { ...base, tone: 'danger', status: t`出错：${source.failure.text}` }
  if (source.state === 'unavailable') return { ...base, tone: 'warn', status: t`已开启，数据源现在不可用` }
  if (source.state === 'needs_setup') return { ...base, tone: 'warn', status: t`已开启，还没配置` }
  return { ...base, tone: 'ok', status: t`已连接` }
}

/** Agent 读的说明文件在界面同一个来源的根路径：应用自己提供（public/llms.txt），怎么连、能做什么都写在那里。 */
export const AGENT_GUIDE_PATH = '/llms.txt'

/**
 * 复制给 Agent 的那一句：只指路，不讲做法（做法在说明文件里）。句式照 OpenMarket「连接智能体」弹窗（用户给的截图，2026-10-18 读）；
 * 说明文件的路径与格式照 llms.txt 约定（llmstxt.org，根路径下的 Markdown；2026-10-18 页面没读到，凭已知约定，待核对）。
 */
export const agentInvite = (address: string): string =>
  `Read ${address.replace(/\/+$/, '')}${AGENT_GUIDE_PATH} and connect yourself to KATANA`

// ---- 顶栏的本机服务弹出层 ----

export type StatusRow = { label: string; value: string; tone: Tone }

export type ServiceStatusView = {
  /** 顶栏上的灯与字：服务和行情通道里更糟的那个。 */
  tone: Tone
  label: string
  /** 悬停提示（一句话）。 */
  hint: string
  rows: StatusRow[]
  /** 出问题时怎么办；没问题是 null。 */
  advice: string | null
  /** 弹出层里给不给「重新检查」。 */
  recheck: boolean
}

const RANK: Record<Tone, number> = { ok: 0, off: 1, on: 2, warn: 3, danger: 4 }

/** 本机服务（HTTP 健康检查）加行情通道（WebSocket）合起来怎么说。出问题时灯变色，并写处理办法。 */
export function describeServiceStatus(service: LocalServiceState, link: ServiceLinkState): ServiceStatusView {
  const channel = describeServiceLink(link)
  switch (service.status) {
    case 'checking':
      return {
        tone: 'on',
        label: t`正在连接本机服务`,
        hint: t`正在找本机服务…`,
        rows: [{ label: t`状态`, value: t`正在找本机服务…`, tone: 'on' }],
        advice: null,
        recheck: false,
      }
    case 'absent':
      return {
        tone: 'off',
        label: t`未连接本机服务`,
        hint: t`没有找到本机服务：请用桌面版打开 KATANA`,
        rows: [{ label: t`状态`, value: t`没有找到`, tone: 'off' }],
        advice: t`行情数据源要靠本机服务提供，现在没有找到它。请用桌面版打开 KATANA。`,
        recheck: true,
      }
    case 'disconnected': {
      const lost = service.wasConnected
      return {
        tone: lost ? 'danger' : 'warn',
        label: lost ? t`本机服务已断开` : t`连不上本机服务`,
        hint: textOf(service.message),
        rows: [
          { label: t`状态`, value: lost ? t`已断开` : t`连不上`, tone: lost ? 'danger' : 'warn' },
          { label: t`原因`, value: textOf(service.message), tone: 'off' },
        ],
        advice: lost
          ? t`本机服务停了，界面会自动重连。一直连不上，请重启 KATANA。`
          : t`请确认本机服务在运行，再点「重新检查」。`,
        recheck: true,
      }
    }
    case 'connected': {
      const rows: StatusRow[] = [
        { label: t`状态`, value: t`已连接`, tone: 'ok' },
        { label: t`版本`, value: service.version, tone: 'off' },
      ]
      if (channel) rows.push({ label: t`行情通道`, value: channelValue(link), tone: channel.led })
      const problem = link.status === 'retrying' || link.status === 'incompatible' || link.status === 'rejected'
      if (!problem || !channel)
        return {
          tone: 'ok',
          label: t`已连接本机服务`,
          hint: t`版本 ${service.version}`,
          rows,
          advice: null,
          recheck: false,
        }
      return {
        tone: RANK[channel.led] > RANK.ok ? channel.led : 'warn',
        label: channel.label,
        hint: channel.detail,
        rows,
        advice: channelAdvice(link),
        recheck: true,
      }
    }
  }
}

function channelValue(link: ServiceLinkState): string {
  switch (link.status) {
    case 'waiting':
      return t`待用，有数据源用到时才连`
    case 'connecting':
      return t`正在连接…`
    case 'up':
      return t`已连上`
    case 'retrying':
      return t`已断开，稍后自动重连`
    case 'incompatible':
      return t`版本对不上`
    case 'rejected':
      return t`被本机服务拒绝`
    case 'idle':
      return '—'
  }
}

function channelAdvice(link: ServiceLinkState): string | null {
  switch (link.status) {
    case 'retrying':
      return t`行情通道断开了（${textOf(link.message)}），界面正在自动重连。一直连不上，请重启 KATANA。`
    case 'incompatible':
      return textOf(link.message)
    case 'rejected':
      return t`${textOf(link.message)}。点「重新检查」重新连接。`
    default:
      return null
  }
}
