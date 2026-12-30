// SPDX-License-Identifier: AGPL-3.0-only
import type { OkxStream } from '../stream.ts'

// 标记价（#407）：网关的风控与保证金估算用它（市价单没有自己的价）。订 OKX 公开的 mark-price 通道，
// 只订用得到的品种（下单检查、挂单、持仓问到谁订谁；订了不退，品种数受用户自己交易的品种限制，同一个主题的订阅走 stream 的引用计数）。
// 通道与字段（markPx）读自 okx-api@3.2.6 的类型（WsMarkPrice 一类），官方文档没读到，推送频率待核对。拿不到就是 null，调用方拒单并说明，不猜。

export type MarkPrices = {
  /** 开始订这个品种的标记价（已经在订的不重复）。 */
  watch(instId: string): void
  /** 最近一次推来的标记价；还没收到是 null。 */
  price(instId: string): string | null
  /** 最近一次推来的时刻（我们的时钟，毫秒）；还没收到是 null。到达价要它判断新旧。 */
  at(instId: string): number | null
  onPrice(listener: (instId: string) => void): () => void
  close(): void
}

export function createMarkPrices(stream: OkxStream, now: () => number = () => Date.now()): MarkPrices {
  const prices = new Map<string, string>()
  const times = new Map<string, number>()
  const listeners = new Set<(instId: string) => void>()
  const stops = new Map<string, () => void>()
  const unlink = stream.onLink((state) => {
    if (state === 'down') {
      prices.clear()
      times.clear()
    }
  })
  return {
    watch(instId) {
      if (stops.has(instId)) return
      stops.set(
        instId,
        stream.subscribe({ channel: 'mark-price', instId }, (push) => {
          if (push.kind !== 'data') return
          for (const item of push.data as { markPx?: unknown }[]) {
            if (typeof item.markPx === 'string' && Number(item.markPx) > 0 && Number.isFinite(Number(item.markPx))) {
              const changed = item.markPx !== prices.get(instId)
              prices.set(instId, item.markPx)
              times.set(instId, now())
              if (changed) for (const listener of listeners) listener(instId)
            }
          }
        }),
      )
    },
    price: (instId) => prices.get(instId) ?? null,
    at: (instId) => times.get(instId) ?? null,
    onPrice(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    close() {
      unlink()
      listeners.clear()
      for (const stop of stops.values()) stop()
      stops.clear()
      prices.clear()
      times.clear()
    },
  }
}
