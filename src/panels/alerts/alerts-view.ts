// SPDX-License-Identifier: AGPL-3.0-only
import { conditionKind, type AlertRule, type AlertStatus, type AlertTrigger, type PriceAlert } from '@katanaview/alerts'
import { msg, t } from '@lingui/core/macro'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { formatPrice } from '@katana-ui/react/quant/format'
import type { LedState } from '../../ui/Led'
import { PITCHES } from '../kit/alerts/alert-sound'
import { textOf, type Text } from '../../i18n/text'
import { describeRule, readingText } from '../kit/alerts/alerts'
import { tableCsv } from '@katana-ui/react/blocks'
import type { UnjudgedReason } from '../../connections/service/monitor'
import type { HostWorkspaces } from '../kit/host'
import { workspaceName } from '../kit/workspace-name'
import { formatDate, formatDayMinute, formatIso } from '../../time/format'
import type { PanelContext } from '../kit/types'
import { ALERT_REF, alertLabel, alertUnit, parseAlert } from '../kit/alerts/tape-alerts'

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

/** 生效的提醒现在为什么没判：写在条件下面，替掉触发方式那一行。 */
export const unjudgedText = (reason: UnjudgedReason) => {
  if (reason === 'prevClose') return t`没有昨收，没法判断`
  if (reason === 'bars') return t`取不到分钟 K`
  return t`暂时没法判断`
}

/** 触发记录条件下面那一行：命中时的涨跌幅或均价；价位类看成交价就够，是 null。 */
export const hitText = (item: AlertTrigger, precision: number | null) =>
  readingText(item, (value) => formatLevel(value, precision))

// 触发记录的筛选（TSP 对齐表 M12）：条件类型、品种、时间，三样都跟着面板存。

export const LOG_KINDS: readonly (readonly [string, Text])[] = [
  ['all', msg`全部条件`],
  ['level', msg`价位`],
  ['change', msg`日涨跌幅`],
  ['average', msg`分时均价`],
  ['channel', msg`通道`],
  ['move', msg`区间涨跌`],
]
const HOUR = 3_600_000
export const LOG_RANGES: readonly (readonly [string, Text])[] = [
  ['all', msg`全部时间`],
  ['hour', msg`最近 1 小时`],
  ['today', msg`今天`],
  ['week', msg`最近 7 天`],
]
/** 时间范围的设置值认不认：LOG_RANGES 的几项，或者某一天（显示时区的 YYYY-MM-DD）。 */
export const isLogRange = (value: string) =>
  LOG_RANGES.some(([id]) => id === value) || /^\d{4}-\d{2}-\d{2}$/.test(value)

export type LogFilter = { kind: string; symbol: string; range: string }
export const NO_FILTER: LogFilter = { kind: 'all', symbol: 'all', range: 'all' }

/** 按条件类型、品种、时间筛，几样同时满足，先后不变。 */
export function filterLog(log: readonly AlertTrigger[], filter: LogFilter, now: number): AlertTrigger[] {
  const inRange = (at: number) => {
    if (filter.range === 'all') return true
    if (filter.range === 'hour') return at >= now - HOUR
    if (filter.range === 'week') return at >= now - 7 * 24 * HOUR
    return formatDate(at) === (filter.range === 'today' ? formatDate(now) : filter.range)
  }
  return log.filter(
    (item) =>
      (filter.kind === 'all' || conditionKind(item.condition) === filter.kind) &&
      (filter.symbol === 'all' || item.symbol === filter.symbol) &&
      inRange(item.at),
  )
}

/** 品种与日期的下拉选项：记录里出现过的，新的在前；正筛着的那一项记录里没有了也留着，不让下拉变空。 */
export function logChoices(log: readonly AlertTrigger[], filter: LogFilter): { symbols: string[]; days: string[] } {
  const keep = (values: string[], current: string | null) => [
    ...new Set(current === null ? values : [...values, current]),
  ]
  return {
    symbols: keep(
      log.map((item) => item.symbol),
      filter.symbol === 'all' ? null : filter.symbol,
    ),
    days: keep(
      log.map((item) => formatDate(item.at)),
      LOG_RANGES.some(([id]) => id === filter.range) ? null : filter.range,
    ),
  }
}

/**
 * 触发记录导出成 CSV（照 TradingView 告警日志的 Export：时刻、品种、条件、成交价，2026-10-22 读自其帮助中心）：
 * 时刻写 ISO（带显示时区的偏移），价格不加千分位，新的在前，跟面板里一样；多一列命中时的读数（涨跌幅、均价）。
 */
export function logCsv(log: readonly AlertTrigger[]): string {
  return tableCsv(
    [t`时刻`, t`品种`, t({ message: '条件', context: '列头' }), t`成交价`, t`命中时`],
    log.map((item) => [
      formatIso(item.at),
      item.symbol,
      describeRule(item, String),
      String(item.last),
      readingText(item, (value) => String(Number(value.toPrecision(7)))) ?? '',
    ]),
  )
}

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
