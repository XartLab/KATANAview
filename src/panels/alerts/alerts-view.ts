// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertStatus, AlertTrigger, Late, LotNotice, PriceAlert, WatchFault } from '@katanaview/alerts'
import { msg, plural, t } from '@lingui/core/macro'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { formatPrice } from '@katana-ui/react/quant/format'
import type { LedState } from '../../ui/Led'
import { PITCHES } from '../kit/alerts/alert-sound'
import { textOf, type Text } from '../../i18n/text'
import { basisText, describeRule, faultText, LOT_ENDS, LOT_ROLES } from '../kit/alerts/alerts'
import { tableCsv } from '@katana-ui/react/blocks'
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
export const conditionText = (alert: Parameters<typeof describeRule>[0], precision: number | null) =>
  describeRule(alert, (value) => formatLevel(value, precision))

/** 持仓提醒（#3067）在告警面板里认批次：品种下的小标签写「09-30 买入」，条件下写「止损 · 成本 21.50」；不是持仓提醒是 null。 */
export const lotLabel = (alert: PriceAlert): string | null => {
  if (!alert.lot) return null
  const day = alert.lot.day.slice(5)
  return t`${day} 买入`
}
export const lotCostText = (alert: PriceAlert, precision: number | null): string | null => {
  if (!alert.lot) return null
  const cost = formatLevel(alert.lot.cost, precision)
  return t`成本 ${cost}`
}

/** 持仓提醒是哪一条（止盈、止损、到期）；批次卖完的写原因。 */
export const lotRoleText = (alert: PriceAlert): string | null => (alert.lot ? textOf(LOT_ROLES[alert.lot.role]) : null)
export const lotEndText = (alert: PriceAlert): string | null =>
  alert.lot?.ended ? textOf(LOT_ENDS[alert.lot.ended]) : null

/** 条件格子下面那一行：触发方式。 */
export const repeatText = (alert: PriceAlert) => {
  if (alert.repeat === 'once') return t`触发一次`
  if (alert.repeat === 'every') return t`每次都触发`
  return t`每分钟最多一次`
}

/** 条件下面那一行：没在看的写原因；指标、画线改过的写明跟着换了；其余是触发方式。 */
export function detailText(alert: PriceAlert, fault: WatchFault | null): string {
  const { watch } = alert
  const why = fault && faultText(fault, watch?.timing ?? 'close')
  if (
    why &&
    (fault.code === 'changing' ||
      fault.code === 'settling' ||
      ['stalled', 'lasttrade', 'noexright'].includes(fault.code))
  )
    return why
  // 刚连上，几秒就好，不写从几点起。
  const since = fault?.since !== undefined && fault.code !== 'loading' ? fault.since : null
  const parts =
    why && fault.code !== 'polling'
      ? [...(since === null ? [] : [t`从 ${formatDayMinute(since)} 起`]), why]
      : [...(watch ? [basisText(watch)] : []), repeatText(alert), ...(why ? [why] : [])]
  if (watch?.orphan) parts.push(t`图上已经删了，按最后的样子继续看`)
  else if (watch?.followed) {
    const { from } = watch.followed
    const now = watch.against ? `${watch.label} / ${watch.against}` : watch.label
    parts.push(from === now ? t`跟着图上改了` : t`跟着图上改了（原来是 ${from}）`)
  }
  return parts.join(' · ')
}

/** 当作没有成交跳过去的 K 线后来又到了：哪根、按完整的数据该不该响。不出声，只写在记录里。 */
function lateText({ count, from, to, hits }: Late): string {
  const [first, last] = [formatDayMinute(from), formatDayMinute(to)]
  if (count === 1) return hits > 0 ? t`${last} 那根后来才到，按完整数据应响` : t`${last} 那根后来才到，按完整数据不应响`
  const bars = plural(count, { other: '# 根' })
  const times = plural(hits, { other: '# 次' })
  return hits > 0
    ? t`${first} 到 ${last} 的 ${bars}后来才到，按完整数据应响 ${times}`
    : t`${first} 到 ${last} 的 ${bars}后来才到，按完整数据不应响`
}

/** 持仓提醒记下的事（不是价格碰到了）。 */
export const noticeLogText = (notice: LotNotice) =>
  notice === 'exRight' ? t`除权除息，已停下，请重新设` : t`行情停了，没在盯`

/** 断线、停机期间错过、合并成一条的：发生过几次、最近在哪根；后来才到的写该不该响；都不是是空的。 */
export function missedText({ watch }: Pick<AlertTrigger, 'watch'>): string {
  if (watch?.late) return lateText(watch.late)
  const missed = watch?.missed
  if (!missed) return ''
  const times = plural(missed.count, { other: '# 次' })
  const at = formatDayMinute(missed.to)
  return missed.partial
    ? t`没看着时发生过 ${times}，最近在 ${at} 那根，更早的查不到了`
    : t`没看着时发生过 ${times}，最近在 ${at} 那根`
}

/**
 * 触发记录导出成 CSV（照 TradingView 告警日志的 Export：时刻、品种、条件、成交价，2026-10-22 读自其帮助中心）：
 * 时刻写 ISO（带显示时区的偏移），价格不加千分位，新的在前，跟面板里一样。
 */
export function logCsv(log: readonly AlertTrigger[]): string {
  return tableCsv(
    [t`时刻`, t`品种`, t({ message: '条件', context: '列头' }), t`成交价`],
    log.map((item) => [
      formatIso(item.at),
      item.symbol,
      [describeRule(item, String), missedText(item)].filter(Boolean).join(' · '),
      String(item.last),
    ]),
  )
}

/** 导出触发记录的文件名：katana-alert-log-20261022.csv（显示时区里的日期）。 */
export const logFileName = (now: number) => `katana-alert-log-${formatDate(now).replaceAll('-', '')}.csv`

/** 「到期」列（告警自己的过期时间）。持仓提醒没有过期时间，跟着批次走：写「—」，悬停说「批次卖完自动停」，免得和「到期提醒」看着矛盾。 */
export const expiryText = (alert: PriceAlert) =>
  alert.lot ? '—' : alert.expiresAt === null ? t`不过期` : formatDayMinute(alert.expiresAt)
export const expiryTitle = (alert: PriceAlert) => (alert.lot ? t`持仓提醒不过期，批次卖完自动停` : expiryText(alert))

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
