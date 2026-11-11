// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { AlertTrigger } from '@katanaview/alerts'
import { parseSymbolRef } from '@katanaview/market'
import { describeRule } from '../panels/kit/alerts'
import { watchlistName } from '../panels/kit/watchlist-name'
import { formatTime } from '../time/format'
import type { ConsoleController } from '../workspace/store'

// 告警触发时说什么：页内弹出提示（AlertToasts）与系统通知（#535）共用一份写法。
// 系统通知照 ATAS 的桌面通知（Show）与 TradingView 的 App 通知：只由判断的那个标签页发（main.tsx 的 onFire），开几个标签页也只一条；
// 浏览器的通知权限在「设置 › 告警」打开开关时要，没给就不发。

/** 价格照原样的小数位，加千分位（这里不知道品种的精度，告警价是用户填的，成交价是数据源给的）。 */
const price = (value: number) => value.toLocaleString('en-US', { maximumFractionDigits: 10 })

export const alertTitle = (item: AlertTrigger) => `${parseSymbolRef(item.symbol).code} ${describeRule(item, price)}`
export const alertText = (item: AlertTrigger, note?: string) => {
  const time = formatTime(item.at)
  const last = price(item.last)
  return note ? t`${time} 成交 ${last} · ${note}` : t`${time} 成交 ${last}`
}

/** 提示里的备注：价格告警是用户写的备注；列表告警（alert 是 `list:<列表 id>`）是列表的名字，让人看出是哪张列表响的。 */
export function triggerNote(
  prefs: Pick<ConsoleController['store']['state']['prefs'], 'alerts' | 'watchlists'>,
  item: AlertTrigger,
): string | undefined {
  if (item.alert.startsWith('list:')) {
    const list = prefs.watchlists.find((entry) => entry.id === item.alert.slice('list:'.length))
    return list ? t`列表「${watchlistName(list)}」` : undefined
  }
  return prefs.alerts.alerts.find((alert) => alert.id === item.alert)?.note
}

/** 浏览器能不能发系统通知：没有 Notification 是 unsupported，其余照它的 permission。 */
export const desktopPermission = (): NotificationPermission | 'unsupported' =>
  typeof Notification === 'undefined' ? 'unsupported' : Notification.permission

/** 开着「系统通知」且有权限时，每条触发发一条系统通知；点通知把窗口叫到前面。 */
export function notifyDesktop(controller: Pick<ConsoleController, 'store'>, fired: readonly AlertTrigger[]) {
  const { alertPrefs } = controller.store.state.prefs
  if (!alertPrefs.desktop || desktopPermission() !== 'granted') return
  for (const item of fired) {
    const note = triggerNote(controller.store.state.prefs, item)
    const notification = new Notification(alertTitle(item), { body: alertText(item, note), tag: item.id })
    notification.onclick = () => window.focus()
  }
}
