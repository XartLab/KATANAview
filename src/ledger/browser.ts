// SPDX-License-Identifier: AGPL-3.0-only
import { log } from '../logging/log'
import { openIdbPort } from './idb-store'
import { createLedger, type ChannelLike, type Ledger } from '@katanaview/ledger'

// 浏览器里的台账接线（决策记录 0014）：存在 IndexedDB 里；开着几个标签页时用 BroadcastChannel 通知彼此读增量，
// 没有它的浏览器在标签页重新可见时补读；请求持久存储，让浏览器不在空间紧张时自己清掉（Safari 对久不访问的站点另有上限，
// 所以台账也提供整库导出）。main.tsx 与浏览器测试页共用。

export function createBrowserLedger(): {
  ledger: Ledger
  dispose: () => void
} {
  const ledger = createLedger({
    open: openIdbPort,
    log,
    channel:
      typeof BroadcastChannel === 'undefined'
        ? null
        : () => {
            const bus = new BroadcastChannel('katana.console.ledger')
            const channel: ChannelLike = {
              postMessage: (message) => bus.postMessage(message),
              onmessage: null,
              close: () => bus.close(),
            }
            bus.onmessage = (event: MessageEvent<unknown>) => channel.onmessage?.({ data: event.data })
            return channel
          },
  })
  void navigator.storage?.persist?.().catch(() => {})
  const syncWhenVisible = () => {
    if (document.visibilityState === 'visible') ledger.sync().catch(() => {})
  }
  if (typeof BroadcastChannel === 'undefined') document.addEventListener('visibilitychange', syncWhenVisible)
  return {
    ledger,
    dispose: () => {
      document.removeEventListener('visibilitychange', syncWhenVisible)
      ledger.close()
    },
  }
}
