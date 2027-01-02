// SPDX-License-Identifier: AGPL-3.0-only
import { symbolFits } from '@katanaview/market/formula'
import type { Drawing } from '@katanaview/chart'
import { isPanelKind, type PanelKind } from '../catalog'
import { LINK_GROUPS, type LinkGroup } from '../../ui/Led'
import type { LinkMessage } from './link-bus'
import type { AgentOrigin, SettingValue, SyncFlag } from './types'

// 联动组跨窗口（多窗口第 1 步，决策记录 0028）：一个窗口里同一联动组字母发生的事，经 BroadcastChannel 告诉同源的别的窗口，
// 别的窗口把它落到自己工作区里同组的面板上。参照 TradingView 桌面版的颜色联动（行为参照，不涉及它的实现）；
// BroadcastChannel 的语义读自 MDN「Broadcast Channel API」，2026-10-19：同源的窗口、标签页、Worker 之间收发，发送方不收自己发的。
// 这里只管线上的消息长什么样、怎么校验；谁该收、落到哪些面板由控制器定（workspace/store.ts）。
// 传五样：品种、周期（带工作区「同步周期」开关的设置项）、十字线、可见时间范围（以及价格范围、「看这一段」，同 link-bus）。
// 十字线和范围都是视图状态，不进存档；品种和周期是面板的设置，收到的窗口照常改自己工作区里的面板并存档。
// 另外传全局同步的画图（#694）：工作区归打开它的窗口所有（决策记录 0028），别的窗口改不了它的存档，
// 所以一个窗口在全局同步的图上画了，告诉别的窗口，由它们改自己拥有的、开了全局同步的工作区里的图。

export const LINK_CHANNEL = 'katana.console.link'

/**
 * 品种、周期是 Agent 改的（#1266）：带上这一次写入的身份（#712 的 AgentOrigin，由发送窗口的控制器按授权键填），
 * 收到的窗口照同一个 markAgentWrites 给跟着换的、已经带标记的面板重新打上「未核对」。人改的不带。
 */
export type BridgeMessage =
  | { type: 'link'; group: LinkGroup; kind: PanelKind; flag: SyncFlag | null; message: LinkMessage }
  | { type: 'symbol'; group: LinkGroup; symbol: string | null; origin?: AgentOrigin }
  | { type: 'interval'; group: LinkGroup; kind: PanelKind; key: string; value: SettingValue; origin?: AgentOrigin }
  | { type: 'drawings'; symbol: string; drawings: readonly Drawing[] }

type ChannelLike = Pick<BroadcastChannel, 'postMessage' | 'onmessage' | 'close'>

export type LinkBridge = {
  send(message: BridgeMessage): void
  /** 收别的窗口发来的（校验过的）消息；返回退订。 */
  subscribe(listener: (message: BridgeMessage) => void): () => void
  dispose(): void
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isGroup = (value: unknown): value is LinkGroup => LINK_GROUPS.includes(value as LinkGroup)
const isFlag = (value: unknown): value is SyncFlag =>
  value === 'interval' || value === 'crosshair' || value === 'time' || value === 'drawings'

function decodeLinkMessage(raw: unknown): LinkMessage | null {
  if (!isObject(raw)) return null
  if (raw.type === 'crosshair') {
    if (raw.at === null) return { type: 'crosshair', at: null }
    const at = raw.at
    if (!isObject(at) || !finite(at.time)) return null
    const symbol = typeof at.symbol === 'string' ? at.symbol : null
    const price = finite(at.price) ? at.price : null
    return { type: 'crosshair', at: { time: at.time, symbol, price } }
  }
  if (raw.type === 'hoverPrice') {
    const source = typeof raw.source === 'string' && raw.source.length > 0 ? { source: raw.source } : {}
    if (raw.at === null) return { type: 'hoverPrice', ...source, at: null }
    const at = raw.at
    if (!isObject(at) || typeof at.symbol !== 'string' || at.symbol.length === 0 || !finite(at.price)) return null
    return { type: 'hoverPrice', ...source, at: { symbol: at.symbol, price: at.price } }
  }
  if (raw.type === 'range')
    return finite(raw.from) && finite(raw.to) ? { type: 'range', from: raw.from, to: raw.to } : null
  if (raw.type === 'show')
    return typeof raw.symbol === 'string' && symbolFits(raw.symbol) && finite(raw.from) && finite(raw.to)
      ? {
          type: 'show',
          symbol: raw.symbol,
          from: raw.from,
          to: raw.to,
          ...(typeof raw.trip === 'string' && raw.trip.length > 0 ? { trip: raw.trip } : {}),
        }
      : null
  if (raw.type === 'priceRangeEnd' && isGroup(raw.group) && typeof raw.symbol === 'string')
    return { type: 'priceRangeEnd', group: raw.group, symbol: raw.symbol }
  if (raw.type === 'priceRangeAsk' && typeof raw.symbol === 'string')
    return { type: 'priceRangeAsk', symbol: raw.symbol }
  if (raw.type === 'priceRange') {
    if (!finite(raw.low) || !finite(raw.high)) return null
    return {
      type: 'priceRange',
      symbol: typeof raw.symbol === 'string' ? raw.symbol : null,
      low: raw.low,
      high: raw.high,
    }
  }
  return null
}

/** 线上收到的任何东西都当不可信：认不出的整条丢掉，不猜。 */
/** 写入身份（#1266）：kind 是 agent、授权键与时间都是字符串、时间读得出；不合规的当没带（当人改的），不因此丢整条消息。 */
function decodeOrigin(raw: unknown): { origin: AgentOrigin } | Record<string, never> {
  if (!isObject(raw) || raw.kind !== 'agent') return {}
  const { agent, at } = raw
  if (typeof agent !== 'string' || agent.length < 1 || agent.length > 200) return {}
  if (typeof at !== 'string' || at.length > 64 || !Number.isFinite(Date.parse(at))) return {}
  return { origin: { kind: 'agent', agent, at } }
}

export function decodeBridgeMessage(raw: unknown): BridgeMessage | null {
  if (!isObject(raw)) return null
  // 画图只查外形，每个图形的细节在图上读出来时由图表包的 parseDrawings 筛（同存档）；大小由写入时的上限管。
  if (raw.type === 'drawings')
    return typeof raw.symbol === 'string' && symbolFits(raw.symbol) && Array.isArray(raw.drawings)
      ? { type: 'drawings', symbol: raw.symbol, drawings: raw.drawings as Drawing[] }
      : null
  if (!isGroup(raw.group)) return null
  if (raw.type === 'symbol') {
    if (raw.symbol !== null && (typeof raw.symbol !== 'string' || !symbolFits(raw.symbol))) return null
    return { type: 'symbol', group: raw.group, symbol: raw.symbol, ...decodeOrigin(raw.origin) }
  }
  if (typeof raw.kind !== 'string' || !isPanelKind(raw.kind)) return null
  if (raw.type === 'interval') {
    const value = raw.value
    const ok =
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      finite(value) ||
      (Array.isArray(value) && value.every((item) => typeof item === 'string'))
    if (typeof raw.key !== 'string' || !ok) return null
    return {
      type: 'interval',
      group: raw.group,
      kind: raw.kind,
      key: raw.key,
      value: value as SettingValue,
      ...decodeOrigin(raw.origin),
    }
  }
  if (raw.type === 'link') {
    const flag = raw.flag === null ? null : isFlag(raw.flag) ? raw.flag : undefined
    const message = decodeLinkMessage(raw.message)
    return flag === undefined || !message ? null : { type: 'link', group: raw.group, kind: raw.kind, flag, message }
  }
  return null
}

/** 开联动通道；没有 BroadcastChannel 的环境（单测、很旧的浏览器）返回 null，联动就只在本窗口里。 */
export function openLinkChannel(): ChannelLike | null {
  return typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(LINK_CHANNEL)
}

export function createLinkBridge(channel: ChannelLike | null): LinkBridge {
  const listeners = new Set<(message: BridgeMessage) => void>()
  if (channel)
    channel.onmessage = (event) => {
      const message = decodeBridgeMessage(event.data)
      if (!message) return
      for (const listener of listeners) listener(message)
    }
  return {
    send: (message) => {
      try {
        channel?.postMessage(message)
      } catch {
        /* 通道关了或消息克隆不了：联动只是少了跨窗口这一步 */
      }
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    dispose: () => {
      listeners.clear()
      if (channel) {
        channel.onmessage = null
        channel.close()
      }
    },
  }
}
