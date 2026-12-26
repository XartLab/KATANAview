// SPDX-License-Identifier: AGPL-3.0-only
import { zonedParts, zonedWallToTime } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import type { HealthRule, MonitorView } from '../../connections/service/monitor'
import { intlLocale } from '../../i18n/intl-locale'
import type { DisplayZone } from '../../time/zone-core'
import { instanceNameOf } from './run-center-model'

// 告警规则对话框里三张表单（分组行，#2921）的纯函数：选项、规则名、校验、静默的结束时刻。
// target 的格式以服务为准（packages/service/src/alerts/store.ts 的 decodeRule）：engine 或 (instance|account|source):<1–64 个非空白字符>。

export const ALL_INSTANCES = 'instance:*'
const TARGET = /^(engine|(instance|account|source):[^\s]{1,64})$/
const NAME_MAX = 100

export type TargetGroup = 'all' | 'instance' | 'source' | 'account' | 'engine'
const GROUP_ORDER: readonly TargetGroup[] = ['all', 'engine', 'instance', 'source', 'account']
export type TargetOption = { target: string; label: string; group: TargetGroup }

/** 「看谁」的选项：所有实例在最前，其余只取监控里真有的实例与组件；读不到的不补。 */
export function targetOptions(view: Pick<MonitorView, 'components' | 'instances'>): TargetOption[] {
  const options: TargetOption[] = [{ target: ALL_INSTANCES, label: t`所有实例`, group: 'all' }]
  const base = (instance: MonitorView['instances'][number]) =>
    instance.symbols.length > 0 ? `${instance.catalogId} · ${instance.symbols.join(' / ')}` : instance.catalogId
  const counts = new Map<string, number>()
  for (const instance of view.instances) counts.set(base(instance), (counts.get(base(instance)) ?? 0) + 1)
  for (const instance of view.instances) {
    const label = base(instance)
    options.push({
      target: `instance:${instance.id}`,
      label: counts.get(label)! > 1 ? `${label} (${instanceNameOf(instance.id)})` : label,
      group: 'instance',
    })
  }
  for (const component of view.components) {
    if (component.kind === 'engine' && component.id === 'engine')
      options.push({ target: 'engine', label: t`引擎`, group: 'engine' })
    else if (component.id.startsWith('source:'))
      options.push({ target: component.id, label: component.name, group: 'source' })
    else if (component.id.startsWith('account:'))
      options.push({ target: component.id, label: t`账户 ${component.name}`, group: 'account' })
  }
  const seen = new Set<string>()
  return options
    .filter((option) => TARGET.test(option.target) && !seen.has(option.target) && seen.add(option.target))
    .sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group))
}

/** target 的人话名；选项里没有（实例停了、连接删了）就照原样写。 */
export const targetLabel = (target: string, options: readonly TargetOption[]): string =>
  options.find((option) => option.target === target)?.label ?? target

export type Metric = HealthRule['metric']
/** 默认阈值：错误 3 次沿用这张表单原来的默认；延迟 800 毫秒是起步值，没有实测出处（待定，跟规则一起调）。 */
export const DEFAULT_THRESHOLD: Record<Metric, number> = { errors: 3, latencyP95: 800 }

/** 引擎的「延迟」样本其实是前后两帧隔多久（monitor.ts），别的才是行情到达延迟：分开叫。 */
export const metricName = (metric: Metric, target: string): string =>
  metric === 'errors' ? t`错误次数` : target === 'engine' ? t`帧间隔 p95` : t`延迟 p95`
export const metricUnit = (metric: Metric): string => (metric === 'errors' ? t`次` : t`毫秒`)

type Parsed = { ok: true; value: number } | { ok: false; reason: string }

function positive(text: string, integer: string | null): Parsed {
  const trimmed = text.trim()
  if (trimmed === '') return { ok: false, reason: t`填一个数` }
  const value = Number(trimmed)
  if (!Number.isFinite(value)) return { ok: false, reason: t`只能填数字` }
  if (value <= 0) return { ok: false, reason: t`要大于 0` }
  if (integer !== null && !Number.isInteger(value)) return { ok: false, reason: integer }
  return { ok: true, value }
}

/** 阈值框：空、不是数、≤0 不行；错误次数还得是整数。 */
export const parseThreshold = (text: string, metric: Metric): Parsed =>
  positive(text, metric === 'errors' ? t`错误次数要填整数` : null)

/** 规则的人话名：「所有实例 · 5 分钟内错误 ≥ 3 次」「引擎 · 帧间隔 p95 ≥ 800 毫秒」。服务限 100 字，超了截断。 */
export function ruleName(target: string, label: string, metric: Metric, threshold: number): string {
  const condition =
    metric === 'errors' ? t`5 分钟内错误 ≥ ${threshold} 次` : t`${metricName(metric, target)} ≥ ${threshold} 毫秒`
  return `${label} · ${condition}`.slice(0, NAME_MAX)
}

/** 选的渠道里还在的那几个；一个都不在了就是「所有开着的渠道」（同服务的 routeOf）。 */
export const pickedChannels = (picked: readonly string[] | undefined, channels: readonly { id: string }[]): string[] =>
  (picked ?? []).filter((id) => channels.some((channel) => channel.id === id))

export const joinNames = (names: readonly string[]): string =>
  new Intl.ListFormat(intlLocale(), { style: 'narrow', type: 'conjunction' }).format(names)

export type SilenceLength = '15m' | '1h' | '4h' | 'today' | 'custom'
export const SILENCE_MINUTES: Record<'15m' | '1h' | '4h', number> = { '15m': 15, '1h': 60, '4h': 240 }

/** 显示时区里「今天结束」（明天零点）那一刻。 */
export function endOfDay(at: number, zone: DisplayZone): number {
  const p = zonedParts(at, zone)
  return zonedWallToTime({ year: p.year, month: p.month, day: p.day + 1 }, zone)
}

/** 静默到几点；自定义分钟数不合格时给原因。 */
export function silenceEnd(
  length: SilenceLength,
  from: number,
  custom: string,
  zone: DisplayZone,
): { ok: true; to: number } | { ok: false; reason: string } {
  if (length === 'today') return { ok: true, to: endOfDay(from, zone) }
  if (length !== 'custom') return { ok: true, to: from + SILENCE_MINUTES[length] * 60_000 }
  const minutes = positive(custom, t`分钟数要填整数`)
  return minutes.ok ? { ok: true, to: from + minutes.value * 60_000 } : minutes
}
