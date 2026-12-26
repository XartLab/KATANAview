// SPDX-License-Identifier: AGPL-3.0-only
import { describeRule } from '../../panels/kit/alerts/alerts'
import { log } from '../../logging/log'
import type { AlertMirror } from '../../connections/service/alerts-mirror'

// 价格告警触发了，在这个页面的日志里记一条（照 TradingView 的告警日志：品种、条件、成交价）。触发由本机服务判，
// 页面从告警镜像读到新的触发记录时记；刷新页面不会把已有的旧触发再记一遍（镜像第一次读到的只当起点）。
export function followAlertLog(mirror: Pick<AlertMirror, 'onFired'>): () => void {
  return mirror.onFired((fired) => {
    for (const item of fired)
      log.info(
        'alerts',
        `提醒触发：${item.symbol} ${describeRule(item, String)}（成交价 ${item.last}${item.watch?.missed ? `，没看着时共 ${item.watch.missed.count} 次` : ''}）`,
      )
  })
}
