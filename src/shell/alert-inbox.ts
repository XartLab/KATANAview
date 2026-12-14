// SPDX-License-Identifier: AGPL-3.0-only
import type { AlertCondition, AlertTrigger } from '@katanaview/alerts'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { FACT_ALERT_PRICE, inboxClient, SOURCE_ALERTS, type InboxInput } from '../connections/inbox'
import { describeRule } from '../panels/kit/alerts'
import type { ConsoleController } from '../workspace/store'
import { alertPrice, alertText, alertTitle } from './alert-notify'

// 价格告警是收件箱的一个来源（#1915 第四刀）：触发一次放一条（key 是触发记录的 id，同一次触发不会放两遍）。
// 跟提示音、系统通知一样只由判断的那个标签页发（main.tsx 的 onFire）；没连本机服务时放不进去，提示音与弹出提示照常。

/** 条件的方向（看板「监控通知」格上色）：往上的是涨色，往下的是跌色；穿越与通道两边都可能，不上色。 */
const UP: ReadonlySet<AlertCondition> = new Set(['above', 'greater', 'up', 'upPct'])
const DOWN: ReadonlySet<AlertCondition> = new Set(['below', 'less', 'down', 'downPct'])

/**
 * 一次触发成一条收件箱条目：标题是「品种 条件」，正文是这次成交的说明（带告警上写的备注）。
 * 带结构化要点（#2847）：品种、成交价、条件与方向，看板「监控通知」格按它画、点行联动品种。
 */
export function alertInbox(item: AlertTrigger, note?: string): InboxInput {
  const title = alertTitle(item)
  return {
    source: SOURCE_ALERTS,
    key: item.id,
    ts: item.at,
    title,
    body: `# ${title}\n\n${alertText(item, note)}`,
    origin: { kind: 'manual' },
    facts: {
      kind: FACT_ALERT_PRICE,
      subject: item.symbol,
      name: parseSymbolRef(item.symbol).code,
      price: item.last,
      detail: describeRule(item, alertPrice),
      ...(UP.has(item.condition) ? { direction: 'up' } : DOWN.has(item.condition) ? { direction: 'down' } : {}),
    },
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
