// SPDX-License-Identifier: AGPL-3.0-only
import { monitorClient, type MonitorResult } from '../../connections/service/monitor'
import { localService, type LocalServiceMonitor } from '../../connections/service/local-service'
import type { ConsoleController } from '../store'

/**
 * 外观里的涨跌约定（红涨绿跌 / 绿涨红跌）同步给本机服务（#3089）：服务推的邮件按它给涨跌上色。
 * 设置存在个人偏好里（页面这边），服务读不到，所以连上服务时、设置变了时各发一次；同一个服务、同一个值只发一次。
 * 服务没开监控（测试车道、旧版本回 404）也不再重发；连不上的下次连上再发。返回停止跟随的函数。
 */
export function followUpdownToService(
  controller: ConsoleController,
  push: (updown: 'intl' | 'cn') => Promise<MonitorResult> = monitorClient.setUpdown,
  service: Pick<LocalServiceMonitor, 'endpoint' | 'subscribe'> = localService,
): () => void {
  let sent: string | null = null
  const sync = () => {
    const at = service.endpoint()
    if (!at) return
    // 没选过（auto）的按国际的绿涨红跌推。
    const choice = controller.store.state.prefs.appearance.updownChoice
    const updown = choice === 'auto' ? 'intl' : choice
    const key = `${at.url}|${at.token}|${updown}`
    if (key === sent) return
    sent = key
    void push(updown).then((result) => {
      if (!result.ok && result.error === 'offline' && sent === key) sent = null
    })
  }
  const stopService = service.subscribe(sync)
  const subscription = controller.store.subscribe(sync)
  sync()
  return () => {
    stopService()
    subscription.unsubscribe()
  }
}
