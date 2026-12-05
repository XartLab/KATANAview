// SPDX-License-Identifier: AGPL-3.0-only
import { conditionKind, type AlertRule, type AlertStatus, type AlertTrigger, type PriceAlert } from '@katanaview/alerts'
import { msg, t } from '@lingui/core/macro'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { formatPrice } from '@katana-ui/react/quant/format'
import type { LedState } from '../../ui/Led'
import { PITCHES } from '../kit/alert-sound'
import { textOf, type Text } from '../../i18n/text'
import { describeRule } from '../kit/alerts'
import { tableCsv } from '@katana-ui/react/blocks'
import type { HostWorkspaces } from '../kit/host'
import { workspaceName } from '../kit/workspace-name'
import { formatDate, formatDayMinute, formatIso } from '../../time/format'
import type { PanelContext } from '../kit/types'
import { ALERT_REF, alertLabel, alertUnit, parseAlert } from '../kit/tape-alerts'

/** 轻提醒的音高名（按当前语言）；没有这个音高时 null。 */
const toneName = (tone: string): string | null => {
  const found = PITCHES.find(([id]) => id === tone)
  return found ? textOf(found[1]) : null
}

// 告警面板的纯逻辑：筛选、排序、每一格写什么。告警本身（增删改、判定）在 kit/alerts.ts；磁带提醒存成各磁带面板的图层（tape/tape-alerts.ts）。
// 状态的颜色照 TradingView 的告警管理：生效绿、已触发停止橙、手动停止灰、已过期红。

export const STATUS_FILTERS: readonly (readonly [string, Text])[] = [
  ['all', msg`全部`],
  ['active', msg`生效`],
  ['triggered', msg`已触发`],
  ['stopped', msg`已停止`],
  ['expired', msg`已过期`],
]

export const STATUS_LED: Record<AlertStatus, LedState> = {
  active: 'ok',
  triggered: 'warn',
  stopped: 'off',
  expired: 'danger',
}

/** 按状态筛；新建的在前（同一毫秒建的，后加的在前）。 */
export function visibleAlerts(alerts: readonly PriceAlert[], filter: string): PriceAlert[] {
  return alerts
    .map((alert, index) => ({ alert, index }))
    .filter(({ alert }) => filter === 'all' || alert.status === filter)
    .sort((a, b) => b.alert.createdAt - a.alert.createdAt || b.index - a.index)
    .map(({ alert }) => alert)
}

/** 价格：知道品种精度就按精度，不知道照原样，都加千分位。 */
export const formatLevel = (value: number, precision: number | null) => formatPrice(value, { precision })

export const symbolCode = (ref: string) => parseSymbolRef(ref).code

/** 「上穿 96,500.0」「进入通道 95,000.0–96,000.0」「上涨 2% / 1 小时」。 */
export const conditionText = (alert: AlertRule, precision: number | null) =>
  describeRule(alert, (value) => formatLevel(value, precision))

/** 条件格子下面那一行：触发方式。 */
export const repeatText = (alert: PriceAlert) => {
  if (alert.repeat === 'once') return t`触发一次`
  if (alert.repeat === 'every') return t`每次都触发`
  return t`每分钟最多一次`
}

/**
 * 触发记录导出成 CSV（照 TradingView 告警日志的 Export：时刻、品种、条件、成交价，2026-10-22 读自其帮助中心）：
 * 时刻写 ISO（带显示时区的偏移），价格不加千分位，新的在前，跟面板里一样。
 */
export function logCsv(log: readonly AlertTrigger[]): string {
  return tableCsv(
    [t`时刻`, t`品种`, t({ message: '条件', context: '列头' }), t`成交价`],
    log.map((item) => [formatIso(item.at), item.symbol, describeRule(item, String), String(item.last)]),
  )
}

// 触发记录的筛选（#2719，TSP 对齐表 M12：触发记录可按条件筛）：按条件类型、品种、时间范围。三样都记在面板设置里（跟状态筛选一样跟着面板存）。
// 时间范围：「最近 1 小时 / 24 小时 / 7 天」在选的那一刻换成起点（since:<毫秒>，渲染时不取时间），或者选记录里出现过的某一天（day:<显示时区的日期>）。

export const LOG_KINDS: readonly (readonly [string, Text])[] = [
  ['all', msg`全部条件`],
  ['level', msg`价位`],
  ['channel', msg`通道`],
  ['move', msg`涨跌幅度`],
  ['change', msg`日涨跌幅`],
  ['average', msg`分时均价`],
]
const HOUR = 3_600_000
/** 相对的时间范围：选的那一刻往前多久。 */
export const LOG_RECENT: readonly (readonly [string, number, Text])[] = [
  ['1h', HOUR, msg`最近 1 小时`],
  ['24h', 24 * HOUR, msg`最近 24 小时`],
  ['7d', 7 * 24 * HOUR, msg`最近 7 天`],
]
export type LogFilter = { kind: string; symbol: string; range: string }

/** 时间范围的设置值认不认：all、since:<毫秒>、day:<YYYY-MM-DD>。 */
export const isLogRange = (value: string) =>
  value === 'all' || /^since:\d{1,15}$/.test(value) || /^day:\d{4}-\d{2}-\d{2}$/.test(value)

/** 选了「最近 …」：换成那一刻往前的起点；其余原样。now 由调用方在事件里取。 */
export function logRangeValue(choice: string, now: number): string {
  const recent = LOG_RECENT.find(([id]) => id === choice)
  return recent ? `since:${now - recent[1]}` : choice
}

/** 记录里出现过的品种与日子（显示时区），新的在前、不重复：下拉的选项。 */
export function logChoices(log: readonly AlertTrigger[]): { symbols: string[]; days: string[] } {
  return {
    symbols: [...new Set(log.map((item) => item.symbol))],
    days: [...new Set(log.map((item) => formatDate(item.at)))],
  }
}

/** 按条件类型、品种、时间范围筛触发记录，先后不变。 */
export function filterLog(log: readonly AlertTrigger[], filter: LogFilter): AlertTrigger[] {
  const since = filter.range.startsWith('since:') ? Number(filter.range.slice(6)) : null
  const day = filter.range.startsWith('day:') ? filter.range.slice(4) : null
  return log.filter(
    (item) =>
      (filter.kind === 'all' || conditionKind(item.condition) === filter.kind) &&
      (filter.symbol === 'all' || item.symbol === filter.symbol) &&
      (since === null || item.at >= since) &&
      (day === null || formatDate(item.at) === day),
  )
}

/** 时间范围下拉上当前值的写法：since 写「自 10-08 11:00 起」，day 写日期。 */
export const logRangeLabel = (range: string) =>
  range.startsWith('since:')
    ? t`自 ${formatDayMinute(Number(range.slice(6)))} 起`
    : range.startsWith('day:')
      ? range.slice(4)
      : t`全部时间`

/** 导出触发记录的文件名：katana-alert-log-20261022.csv（显示时区里的日期）。 */
export const logFileName = (now: number) => `katana-alert-log-${formatDate(now).replaceAll('-', '')}.csv`

export const expiryText = (alert: PriceAlert) =>
  alert.expiresAt === null ? t`不过期` : formatDayMinute(alert.expiresAt)

export const timeText = (time: number | null) => (time === null ? '—' : formatDayMinute(time))

/** 新建：在这个面板的品种上（没选品种时先打开品种搜索选一个）。 */
export const newAlert = (ctx: PanelContext) =>
  ctx.openDialog(ctx.instance.symbol ? { type: 'alert', symbol: ctx.instance.symbol } : { type: 'instruments' })

/** 磁带提醒在告警面板里的一行（#36：磁带提醒也进全局告警列表，每条带开关）。 */
export type TapeAlertRow = {
  widgetId: string
  layerId: string
  /** 磁带在哪：工作区名；磁带改过名的带上名字，没改名而同一工作区有几台磁带的带上第几台。 */
  where: string
  symbol: string | null
  /** 「2. 累计成交 ≥ 5」：序号跟磁带工具条「提醒」里的一样。 */
  label: string
  unit: string
  color: string
  /** 提示音的名字；不响是 null。 */
  tone: string | null
  on: boolean
}

/** 各工作区里智能磁带的提醒，按工作区、格子、面板、提醒的先后。 */
export function tapeAlertRows(state: HostWorkspaces): TapeAlertRow[] {
  return state.workspaces.flatMap((workspace) => {
    const tapes = workspace.layout.panes.flatMap((pane) => pane.widgets).filter((widget) => widget.kind === 'smartTape')
    return tapes.flatMap((widget, tape) => {
      const name = workspaceName(workspace)
      const nth = tape + 1
      const where = widget.title ? `${name} · ${widget.title}` : tapes.length > 1 ? t`${name} · 磁带 ${nth}` : name
      return widget.config.layers
        .filter((layer) => layer.ref === ALERT_REF)
        .map((layer, index): TapeAlertRow => {
          const alert = parseAlert(layer)
          return {
            widgetId: widget.id,
            layerId: layer.id,
            where,
            symbol: widget.symbol,
            label: `${index + 1}. ${alertLabel(layer)}`,
            unit: alertUnit(alert, widget.config.settings.units),
            color: alert.color,
            tone: alert.sound ? toneName(alert.tone) : null,
            on: !layer.hidden,
          }
        })
    })
  })
}
