// SPDX-License-Identifier: AGPL-3.0-only
import type { Component, Dimension, DimensionState, LinkState, MonitorEvent } from '../../connections/monitor'
import type { LedState } from '../../ui/Led'

// 监控页（#1991 M1）的纯函数：灯、读数的写法。没有数据就是没有（null），不写 0、不补。

/** 灯：在线绿、断了红、没报过或没连的灭；在线但心跳超时（stale）黄，不当在线。 */
export function linkLed(state: LinkState, stale: boolean): LedState {
  if (state === 'down') return 'danger'
  if (state === 'up') return stale ? 'warn' : 'ok'
  return 'off'
}

export const dimensionLed = (state: DimensionState): LedState =>
  state === 'ok' ? 'ok' : state === 'degraded' ? 'warn' : state === 'down' ? 'danger' : 'off'

export const DIMENSION_ORDER: readonly Dimension[] = [
  'market',
  'depth',
  'trading',
  'contract',
  'protection',
  'recovery',
]

/** 毫秒读数：小于 10 的留一位小数，其余取整；没有样本是 null。 */
export function milliseconds(value: number | null | undefined): string | null {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  return value < 10 ? value.toFixed(1) : String(Math.round(value))
}

/** 多久之前：小于一分钟写秒，一小时内写分，其余写小时；时间在未来（两边时钟差）按 0 秒。 */
export function ageText(at: number | null, now: number): { unit: 's' | 'm' | 'h'; value: number } | null {
  if (at === null) return null
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  if (seconds < 60) return { unit: 's', value: seconds }
  if (seconds < 3600) return { unit: 'm', value: Math.floor(seconds / 60) }
  return { unit: 'h', value: Math.floor(seconds / 3600) }
}

/** 异常的组件排最前（断了、心跳超时），其余按名字。 */
export function sortComponents(components: readonly Component[]): Component[] {
  const rank = (item: Component) => (item.state === 'down' ? 0 : item.stale ? 1 : item.state === 'unknown' ? 3 : 2)
  return [...components].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
}

/** 没解除的 action 事件有几条（页签与头上的计数）。 */
export const openActions = (events: readonly MonitorEvent[]): number =>
  events.filter((event) => event.tier === 'action' && event.resolvedAt === null).length

/**
 * 还有没停的实例（急停才有东西可停）：状态不是 stopped 的都算，暂停、只停开仓、风控暂停、出错的实例还挂着单与仓位。
 * 一个都没有时头上不摆「急停」红按钮（#2355：红色只给真要处理的事）。
 */
export const hasLiveInstance = (instances: readonly { state: string }[]): boolean =>
  instances.some((instance) => instance.state !== 'stopped')

/** 事件流在运行中心正文里最多露几条，其余点「显示全部」（#2355：监控首屏一屏看完，体验值）。 */
export const EVENTS_SHOWN = 5

/** 预算占用的比例（0 到 1，超线也照写）；没设线或没算过是 null。 */
export const percent = (value: number | null): number | null =>
  value === null || !Number.isFinite(value) ? null : Math.round(value * 100)

export type AlertState = 'escalated' | 'triggered' | 'active' | 'muted' | 'stopped' | 'expired'
export type AlertTone = 'bright' | 'dim' | 'amber'

/** 一条价格提醒现在算哪种状态：已升级压过已触发；生效的遇到静默算静默中（照 TradingView 的 Active / Stopped / Expired 再加我们的两种）。 */
export function alertState(status: string, muted: boolean, escalated: boolean): AlertState {
  if (escalated) return 'escalated'
  if (status === 'triggered') return 'triggered'
  if (status === 'expired') return 'expired'
  if (status === 'stopped') return 'stopped'
  return muted ? 'muted' : 'active'
}

/** 状态的颜色档：生效=中性亮，已停止 / 已过期 / 静默中=中性暗，已触发 / 已升级=琥珀（没有橙：橙留给状态灯）。 */
export const ALERT_TONE: Record<AlertState, AlertTone> = {
  active: 'bright',
  muted: 'dim',
  stopped: 'dim',
  expired: 'dim',
  triggered: 'amber',
  escalated: 'amber',
}

const STATE_RANK: Record<AlertState, number> = {
  escalated: 0,
  triggered: 1,
  active: 2,
  muted: 3,
  stopped: 4,
  expired: 5,
}

export type AlertSort = 'time' | 'status' | 'name'

type Sortable = { name: string; symbol: string; state: AlertState; time: number }

/** 搜索按名称或品种（不分大小写、子串）；排序：时间新的在前、状态（要处理的在前）、名称。 */
export function filterSortAlerts<T extends Sortable>(items: readonly T[], query: string, sort: AlertSort): T[] {
  const needle = query.trim().toLowerCase()
  const shown = needle
    ? items.filter((item) => item.name.toLowerCase().includes(needle) || item.symbol.toLowerCase().includes(needle))
    : [...items]
  return shown.sort((a, b) =>
    sort === 'name'
      ? a.name.localeCompare(b.name)
      : sort === 'status'
        ? STATE_RANK[a.state] - STATE_RANK[b.state] || b.time - a.time
        : b.time - a.time,
  )
}

/** 急停要按住多久（毫秒）：组件和提示文案都用这一个数，两处不会不一致。起步值 2 秒，沿用组件的默认（没有实测，#1996）。 */
export const ESTOP_HOLD_MS = 2000
