// SPDX-License-Identifier: AGPL-3.0-only
import { PERP_SUFFIX } from '@katanaview/market/catalog'
import type { ServedFeed, ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { SourcesProvider } from '@katanaview/market/wire/serve'

// 强平的常驻订阅（#1995）：币安、OKX 都没有强平历史，只能从订阅起累积；如果只在图上开着强平副图时才订，
// 盯盘的人没开图的那段强平就永远丢了。所以界面把「自选与工作区里出现过的永续品种」交给服务（derivatives.watch），
// 服务对这些品种常驻订阅强平流（收到的并进衍生品存档，见 exchanges/derivatives-store.ts），列表变了就增减订阅，
// 面板关了、界面断开了订阅也留着（服务在跑就在攒）。服务重启后要等界面连上、再发一次列表才恢复（列表不落盘）。
// 数据源晚连、重连、换了适配器（sources 清单变了）时重新对一遍：订不上的不占名额，换了 feed 的退旧订新。

/**
 * 最多常驻订阅几个品种。待定：没有依据，测量票 #2008（币安 forceOrder 与 OKX liquidation-orders 每条连接的订阅数上限
 * 文档待核对，常驻几十个品种时的流量与负载没测过）。只数真正订上的；超出的由界面告知用户。
 */
export const WATCH_MAX = 32

export type WatchResult = {
  /** 实际常驻订阅上的个数。 */
  watching: number
  /** 列表里的永续个数（去重后）。 */
  requested: number
}

export type WatchScope = {
  clock: ServiceClock
  resolve(id: string, clock: ServiceClock): ServedSource | null
  sources: SourcesProvider
}

export type DerivativesWatch = {
  /** 把要盯的品种换成这一批（全量，不是增量）。 */
  set(symbols: readonly string[], scope: WatchScope): WatchResult
  close(): void
}

/** 品种 id（BTCUSDT-PERP.OKX）拆出数据源 id（okx）；不是永续的返回 null。 */
export function perpSource(ref: string): string | null {
  const dot = ref.lastIndexOf('.')
  if (dot <= 0 || !ref.slice(0, dot).endsWith(PERP_SUFFIX)) return null
  return ref.slice(dot + 1).toLowerCase()
}

export function createDerivativesWatch(log?: (message: string, error?: unknown) => void): DerivativesWatch {
  /** 订上的：记着是哪个 feed 订的，源换了适配器后旧的退订函数指着旧 feed，要退旧订新。 */
  const held = new Map<string, { feed: ServedFeed; stop: () => void }>()
  let wanted: string[] = []
  let scope: WatchScope | null = null
  let unbind: (() => void) | null = null

  const release = (ref: string) => {
    const entry = held.get(ref)
    held.delete(ref)
    try {
      entry?.stop()
    } catch (error) {
      log?.(`强平常驻订阅没能取消：${ref}`, error)
    }
  }

  const reconcile = (): WatchResult => {
    if (!scope) return { watching: 0, requested: wanted.length }
    for (const ref of held.keys()) if (!wanted.includes(ref)) release(ref)
    for (const ref of wanted) {
      const feed = scope.resolve(perpSource(ref)!, scope.clock)?.feed
      const entry = held.get(ref)
      if (entry && entry.feed !== feed) release(ref)
      if (held.has(ref)) continue
      if (held.size >= WATCH_MAX) continue
      if (!feed?.subscribeLiquidations) continue
      try {
        held.set(ref, { feed, stop: feed.subscribeLiquidations({ symbol: ref }, () => {}) })
      } catch (error) {
        log?.(`强平常驻订阅没能建立：${ref}`, error)
      }
    }
    return { watching: held.size, requested: wanted.length }
  }

  return {
    set(symbols, next) {
      wanted = [...new Set(symbols)].filter((ref) => perpSource(ref) !== null)
      if (scope?.sources !== next.sources) {
        unbind?.()
        unbind = next.sources.subscribe(() => reconcile())
      }
      scope = next
      return reconcile()
    },
    close() {
      unbind?.()
      unbind = null
      for (const ref of held.keys()) release(ref)
    },
  }
}
