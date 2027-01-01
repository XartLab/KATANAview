// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { alertContextFromTrigger, isJsonAlertTemplate, renderAlertMessage, type AlertTrigger } from '@katanaview/alerts'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { missedText } from '../../panels/alerts/alerts-view'
import { basisText, describeRule, LOT_ROLES } from '../../panels/kit/alerts/alerts'
import { textOf } from '../../i18n/text'
import { formatTime } from '../../time/format'
import { uiNow } from '../../time/ui-clock'
import type { ConsoleController } from '../../workspace/store'
import { alertMirror } from '../../connections/service/alerts-mirror'

// 告警触发时说什么：页内弹出提示（AlertToasts）与系统通知（#535）共用一份写法。
// 系统通知照 ATAS 的桌面通知（Show）与 TradingView 的 App 通知：几个标签页里只有一个发（main.tsx 用 Web Locks 选出来），开几个标签页也只一条；
// 浏览器的通知权限在「设置 › 告警」打开开关时要，没给就不发。

/** 价格照原样的小数位，加千分位（这里不知道品种的精度，告警价是用户填的，成交价是数据源给的）。 */
const price = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 10 })

/** 「605990 不高于 21.07」；持仓提醒（#3067）在条件前写是哪一条：「605990 止损 不高于 21.07」。 */
const alertTitle = (item: AlertTrigger) => {
  const lot = alertMirror.get().book.alerts.find((alert) => alert.id === item.alert)?.lot
  const role = lot ? `${textOf(LOT_ROLES[lot.role])} ` : ''
  return `${parseSymbolRef(item.symbol).code} ${role}${describeRule(item, price)}`
}
const alertText = (item: AlertTrigger, note?: string) => {
  if (item.notice)
    return item.notice === 'exRight' ? t`除权除息，止盈止损已停下，请重新设` : t`行情超过 90 秒没来，现在没在盯`
  const missed = missedText(item)
  const basis = item.watch && basisText(item.watch)
  if (missed) return [missed, basis].filter(Boolean).join(' · ')
  const trimmed = note?.trim()
  const renderedNote =
    trimmed && !isJsonAlertTemplate(trimmed)
      ? renderAlertMessage(trimmed, alertContextFromTrigger(item, { now: uiNow() }))
      : undefined
  const time = formatTime(item.at)
  const last = price(item.last)
  return [t`${time} 成交 ${last}`, basis, renderedNote].filter(Boolean).join(' · ')
}

/** 一起错过的几条里最多写出几条，再多写「等 N 条」。 */
const MISSED_MAX = 4

export type AlertNotice = { title: string; text: string; item: AlertTrigger }
/**
 * 这一批触发要说的话：一条触发一句；服务没看着期间错过的几条合成一句，不一串弹出来。item 是「看图」去的那一条。
 */
export function alertNotices(fired: readonly AlertTrigger[]): AlertNotice[] {
  const { alerts } = alertMirror.get().book
  const one = (item: AlertTrigger): AlertNotice => ({
    title: alertTitle(item),
    text: alertText(item, alerts.find((alert) => alert.id === item.alert)?.note),
    item,
  })
  const missed = fired.filter((item) => item.watch?.missed)
  if (missed.length < 2) return fired.map(one)
  const names = missed
    .slice(0, MISSED_MAX)
    .map(alertTitle)
    .join(t`；`)
  const more = missed.length > MISSED_MAX ? t`${names} 等 ${missed.length} 条` : names
  return [
    ...fired.filter((item) => !item.watch?.missed).map(one),
    { title: t`没看着的时候，${missed.length} 条提醒发生过`, text: more, item: missed.at(-1)! },
  ]
}

/** 浏览器能不能发系统通知：没有 Notification 是 unsupported，其余照它的 permission。 */
export const desktopPermission = (): NotificationPermission | 'unsupported' =>
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission

/** 开着「系统通知」且有权限时，每条触发发一条系统通知；点通知把窗口叫到前面。 */
export function notifyDesktop(controller: Pick<ConsoleController, 'store'>, fired: readonly AlertTrigger[]) {
  const { alertPrefs } = controller.store.state.prefs
  if (!alertPrefs.desktop || desktopPermission() !== 'granted') return
  for (const { title, text, item } of alertNotices(fired)) {
    const notification = new Notification(title, { body: text, tag: item.id })
    notification.onclick = () => window.focus()
  }
}
