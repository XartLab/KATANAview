// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { formatHourMinute } from '../../../time/format'
import type { DisplayZone } from '../../../time/zone-core'
import type { ChartStatus } from '../trade/trade-feed'

type FeedDisconnectNote = {
  reason: 'service' | 'feed'
  stoppedAt: number
  zone?: DisplayZone
}

/**
 * 行情断了、图上是离线数据、往左补没取到，图上各怎么说。只说发生了什么，为什么在数据源那边看（用户嫌图上废话多，2026-12-30 定）。
 * 断开时只留一句：数据停在哪、会不会重试，别的都不再叠。
 */
export function feedNotes(
  status: ChartStatus | null,
  disconnect?: FeedDisconnectNote | null,
): { down?: string; offline?: string; older?: string } {
  if (disconnect?.reason === 'service')
    return { down: t`本机服务断了 · 停在 ${formatHourMinute(disconnect.stoppedAt, disconnect.zone)}，正在重连` }
  if (disconnect?.reason === 'feed') {
    const offline = status?.offline
    if (offline && !offline.older && offline.through)
      return { down: t`行情断了 · 停在 ${shortDate(offline.through)}，正在重连` }
    return { down: t`行情断了 · 停在 ${formatHourMinute(disconnect.stoppedAt, disconnect.zone)}，正在重连` }
  }
  if (!status) return {}
  const { offline } = status
  if (status.state === 'ready' && !status.live && status.message) {
    // 图上是离线历史：停在哪天以它为准，数据源那句说的是它自己最后一次给出数据的时候。
    if (offline && !offline.older && offline.through)
      return { down: t`行情断了，数据停在 ${shortDate(offline.through)}，会自动重试` }
    return { down: status.message }
  }
  return {
    ...(offline && {
      offline: offline.older
        ? t`更早的 K 线是本机离线数据`
        : offline.through
          ? t`本机离线数据，停在 ${offline.through}`
          : t`本机离线数据`,
    }),
    ...(status.state === 'ready' && status.historyError && { older: t`更早的没取到，往回拖再试` }),
  }
}

/** YYYY-MM-DD 去掉今年的年份。 */
const shortDate = (date: string) => (date.startsWith(`${new Date().getFullYear()}-`) ? date.slice(5) : date)
