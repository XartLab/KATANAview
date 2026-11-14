// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Component,
  Dimension,
  DimensionState,
  Instance,
  LinkState,
  MonitorEvent,
  Tier,
} from '../../connections/monitor'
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

export const isAbnormalInstance = (instance: Instance): boolean =>
  instance.sync.state === 'unsynced' || instance.state === 'error' || instance.state === 'risk_paused'

/** 没解除的 action 事件有几条（页签与头上的计数）。 */
export const openActions = (events: readonly MonitorEvent[]): number =>
  events.filter((event) => event.tier === 'action' && event.resolvedAt === null).length

export const TIER_RANK: Record<Tier, number> = { action: 0, notice: 1, record: 2 }

/** 预算占用的比例（0 到 1，超线也照写）；没设线或没算过是 null。 */
export const percent = (value: number | null): number | null =>
  value === null || !Number.isFinite(value) ? null : Math.round(value * 100)
