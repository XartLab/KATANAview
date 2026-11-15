// SPDX-License-Identifier: AGPL-3.0-only
import { PERP_SUFFIX } from '@katanaview/market'
import type { ServedSource, ServiceClock } from '@katanaview/market/wire'

// 强平的常驻订阅（#1995）：币安、OKX 都没有强平历史，只能从订阅起累积；如果只在图上开着强平副图时才订，
// 盯盘的人没开图的那段强平就永远丢了。所以界面把「自选与工作区里出现过的永续品种」交给服务（derivatives.watch），
// 服务对这些品种常驻订阅强平流（收到的并进衍生品存档，见 exchanges/derivatives-store.ts），列表变了就增减订阅，
// 面板关了、界面断开了订阅也留着（服务在跑就在攒）。服务重启后要等界面连上、再发一次列表才恢复（列表不落盘）。

/**
 * 最多常驻订阅几个品种。待定：没有依据，测量票 #2008（币安 forceOrder 与 OKX liquidation-orders 每条连接的订阅数上限
 * 文档待核对，常驻几十个品种时的流量与负载没测过）。超过的按列表顺序截掉，界面能从返回值看到实际订了几个。
 */
export const WATCH_MAX = 32

export type DerivativesWatch = {
  /** 把要盯的品种换成这一批（全量，不是增量）；返回实际常驻订阅的个数。 */
  set(
    symbols: readonly string[],
    resolve: (id: string, clock: ServiceClock) => ServedSource | null,
    clock: ServiceClock,
  ): number
  close(): void
}

/** 品种 id（BTCUSDT-PERP.OKX）拆出数据源 id（okx）；不是永续的返回 null。 */
export function perpSource(ref: string): string | null {
  const dot = ref.lastIndexOf('.')
  if (dot <= 0 || !ref.slice(0, dot).endsWith(PERP_SUFFIX)) return null
  return ref.slice(dot + 1).toLowerCase()
}

export function createDerivativesWatch(log?: (message: string, error?: unknown) => void): DerivativesWatch {
  const held = new Map<string, () => void>()
  const release = (ref: string) => {
    const stop = held.get(ref)
    held.delete(ref)
    try {
      stop?.()
    } catch (error) {
      log?.(`强平常驻订阅没能取消：${ref}`, error)
    }
  }
  return {
    set(symbols, resolve, clock) {
      const wanted: string[] = []
      for (const ref of symbols) {
        if (wanted.length >= WATCH_MAX) break
        if (perpSource(ref) !== null && !wanted.includes(ref)) wanted.push(ref)
      }
      for (const ref of held.keys()) if (!wanted.includes(ref)) release(ref)
      for (const ref of wanted) {
        if (held.has(ref)) continue
        const feed = resolve(perpSource(ref)!, clock)?.feed
        if (!feed?.subscribeLiquidations) continue
        try {
          held.set(
            ref,
            feed.subscribeLiquidations({ symbol: ref }, () => {}),
          )
        } catch (error) {
          log?.(`强平常驻订阅没能建立：${ref}`, error)
        }
      }
      return held.size
    },
    close() {
      for (const ref of held.keys()) release(ref)
    },
  }
}
