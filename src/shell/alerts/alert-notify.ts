// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AlertTrigger } from '@katanaview/alerts'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { describeRule, LOT_ROLES } from '../../panels/kit/alerts/alerts'
import { textOf } from '../../i18n/text'
import { formatTime } from '../../time/format'
import type { ConsoleController } from '../../workspace/store'
import { alertMirror } from '../../connections/service/alerts-mirror'

// 告警触发时说什么：页内弹出提示（AlertToasts）与系统通知（#535）共用一份写法。
// 系统通知照 ATAS 的桌面通知（Show）与 TradingView 的 App 通知：几个标签页里只有一个发（main.tsx 用 Web Locks 选出来），开几个标签页也只一条；
// 浏览器的通知权限在「设置 › 告警」打开开关时要，没给就不发。

/** 价格照原样的小数位，加千分位（这里不知道品种的精度，告警价是用户填的，成交价是数据源给的）。 */
const price = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 10 })

/** 「605990 不高于 21.07」；持仓提醒（#3067）在条件前写是哪一条：「605990 止损 不高于 21.07」。 */
export const alertTitle = (item: AlertTrigger) => {
  const lot = alertMirror.get().book.alerts.find((alert) => alert.id === item.alert)?.lot
  const role = lot ? `${textOf(LOT_ROLES[lot.role])} ` : ''
  return `${parseSymbolRef(item.symbol).code} ${role}${describeRule(item, price)}`
}
export const alertText = (item: AlertTrigger, note?: string) => {
  const time = formatTime(item.at)
  const last = price(item.last)
  return note ? t`${time} 成交 ${last} · ${note}` : t`${time} 成交 ${last}`
}

/** 浏览器能不能发系统通知：没有 Notification 是 unsupported，其余照它的 permission。 */
export const desktopPermission = (): NotificationPermission | 'unsupported' =>
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission

/** 开着「系统通知」且有权限时，每条触发发一条系统通知；点通知把窗口叫到前面。 */
export function notifyDesktop(controller: Pick<ConsoleController, 'store'>, fired: readonly AlertTrigger[]) {
  const { alertPrefs } = controller.store.state.prefs
  const { alerts } = alertMirror.get().book
  if (!alertPrefs.desktop || desktopPermission() !== 'granted') return
  for (const item of fired) {
    const note = alerts.find((alert) => alert.id === item.alert)?.note
    const notification = new Notification(alertTitle(item), { body: alertText(item, note), tag: item.id })
    notification.onclick = () => window.focus()
  }
}
