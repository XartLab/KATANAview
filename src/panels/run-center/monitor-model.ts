// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Component,
  Dimension,
  DimensionState,
  LinkState,
  MonitorEvent,
  Percentiles,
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

/**
 * 晚到占比（0 到 1）写成百分数：小于 10% 留一位小数，其余取整；没有样本是 null。
 * 有晚到但四舍五入成 0.0 的，写「<0.1%」：有过一次就不能写成 0（#2415）。
 */
export function lateShareText(share: number | null | undefined): string | null {
  if (share === null || share === undefined || !Number.isFinite(share)) return null
  const percent = share * 100
  if (percent <= 0) return '0%'
  if (percent < 0.05) return '<0.1%'
  return percent < 10 ? `${percent.toFixed(1)}%` : `${Math.round(percent)}%`
}

export type LatencyReadout = {
  /** 列上显示的 p50 · p99 · max（毫秒的写法同 milliseconds）。 */
  p50: string
  p99: string
  max: string
  /** 悬停才给的：p95 与窗口里的样本数。 */
  p95: string
  count: number
  /** 晚到占比的百分数写法。 */
  late: string
  /** 有过晚到（占比 > 0）就用警示色。 */
  lateWarn: boolean
}

/** 一个组件的延迟读数在界面上怎么写；没有样本是 null（界面写「无数据」，不写 0）。 */
export function latencyReadout(latency: Percentiles | null | undefined): LatencyReadout | null {
  if (!latency) return null
  const p50 = milliseconds(latency.p50)
  const p95 = milliseconds(latency.p95)
  const p99 = milliseconds(latency.p99)
  const max = milliseconds(latency.max)
  const late = lateShareText(latency.lateShare)
  if (p50 === null || p95 === null || p99 === null || max === null || late === null) return null
  return { p50, p99, max, p95, count: latency.count, late, lateWarn: latency.lateShare > 0 }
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

/** 状态不是 stopped 的实例：暂停、只停开仓、风控暂停、出错的实例还挂着单与仓位，都算没停。 */
export const hasLiveInstance = (instances: readonly { state: string }[]): boolean =>
  instances.some((instance) => instance.state !== 'stopped')

/**
 * 「急停」摆在头上常驻（它调的是全局 risk.estop()：上交易锁、撤所有账户的挂单，不只停策略实例，#2358 审查），
 * 颜色按有没有东西可停定：有没停的实例、有活动挂单（working / partial）、有未平仓位，任一成立就是危险色；
 * 三样都没有是中性色（红色只给真有事的时候，降噪）。台账或监控读不到（没就绪）时不知道有没有，按危险色：宁可多红一次。
 */
export type EstopTone = 'danger' | 'neutral'
export function estopTone(input: {
  /** 监控读不到（null）时不知道实例的状况，按危险色。 */
  instances: readonly { state: string }[] | null
  /** 活动挂单；台账没就绪是 null。 */
  workingOrders: number | null
  /** 未平仓位（数量非 0）的条数；台账没就绪是 null。 */
  openPositions: number | null
}): EstopTone {
  if (input.instances === null || hasLiveInstance(input.instances)) return 'danger'
  if (input.workingOrders === null || input.openPositions === null) return 'danger'
  return input.workingOrders > 0 || input.openPositions > 0 ? 'danger' : 'neutral'
}

/** 持仓行里数量不是 0 的有几条（台账的 positions 把平掉的腿也留着，数量是 0；读不出数的不当 0，算未平）。 */
export const countOpenPositions = (rows: readonly { qty: string }[]): number =>
  rows.filter((row) => Number(row.qty) !== 0).length

/** 事件流在运行中心正文里最多露几条，其余点「显示全部」（#2355：监控首屏一屏看完）。5 是体验值，没有出处也没有推导，测量票 #2361 在量。 */
export const EVENTS_SHOWN = 5

/** 展开后最多列几条（服务一次给的上限就是这个量级，列表再长也看不过来）；超出的不悄悄丢，界面写明「另有 M 条」（#2358 审查）。取值没有出处，同 #2361 一并量。 */
export const EVENTS_MAX = 50

/** 事件流现在列哪几条：收起列最近 EVENTS_SHOWN 条，展开列最近 EVENTS_MAX 条；beyond 是列不下的条数（只在总数超过 EVENTS_MAX 时大于 0）。 */
export function eventWindow<T>(
  events: readonly T[],
  expanded: boolean,
): { shown: T[]; beyond: number; canExpand: boolean } {
  return {
    shown: events.slice(0, expanded ? EVENTS_MAX : EVENTS_SHOWN),
    beyond: Math.max(0, events.length - EVENTS_MAX),
    canExpand: events.length > EVENTS_SHOWN,
  }
}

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
