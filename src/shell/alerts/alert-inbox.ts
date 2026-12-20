// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertTrigger } from '@katanaview/alerts'
import { inboxClient, SOURCE_ALERTS, type InboxInput } from '../../connections/agent/inbox'
import type { ConsoleController } from '../../workspace/store'
import { alertText, alertTitle } from './alert-notify'

// 价格告警是收件箱的一个来源（#1915 第四刀）：触发一次放一条（key 是触发记录的 id，同一次触发不会放两遍）。
// 跟提示音、系统通知一样只由判断的那个标签页发（main.tsx 的 onFire）；没连本机服务时放不进去，提示音与弹出提示照常。

/** 一次触发成一条收件箱条目：标题是「品种 条件」，正文是这次成交的说明（带告警上写的备注）。 */
export function alertInbox(item: AlertTrigger, note?: string): InboxInput {
  const title = alertTitle(item)
  return {
    source: SOURCE_ALERTS,
    key: item.id,
    ts: item.at,
    title,
    body: `# ${title}\n\n${alertText(item, note)}`,
    origin: { kind: 'manual' },
  }
}

export function publishAlerts(
  controller: Pick<ConsoleController, 'store'>,
  fired: readonly AlertTrigger[],
  publish: (input: InboxInput) => Promise<boolean> = inboxClient.publish,
) {
  const { alerts } = controller.store.state.prefs.alerts
  for (const item of fired) void publish(alertInbox(item, alerts.find((alert) => alert.id === item.alert)?.note))
}
