'use client'

/**
 * 交易所 tick size（CERE-328，PRD v2 footprint-panel.md §12）。
 *
 * Binance USDS-M `exchangeInfo` 的 `PRICE_FILTER.tickSize` 经本仓服务端代理 `/api/exchange-info` 下发
 * （`docs/compatibility/scope.md` 红线：前端不直连交易所）。客户端按 symbol 做进程内缓存，取不到时返回
 * null，由调用方回落 `inferTick(price)` 启发式。只支持加密符号（`normalizeCryptoSymbol` 非 null）；
 * A 股等其它符号直接返回 null、不发请求。
 */

import { useEffect, useState } from 'react'
import { normalizeCryptoSymbol } from './market-data-real-sources'

export type ExchangeTickInfo = {
  symbol: string
  tickSize: number
  stepSize: number | null
  source: string
  fetchedAt: number
}

const cache = new Map<string, ExchangeTickInfo | null>()
const inflight = new Map<string, Promise<ExchangeTickInfo | null>>()

/** 解析 `/api/exchange-info` 响应；非法数值 → null */
export function parseExchangeTickPayload(payload: unknown): ExchangeTickInfo | null {
  if (!payload || typeof payload !== 'object') return null
  const p = payload as Record<string, unknown>
  const tickSize = Number(p.tickSize)
  if (!Number.isFinite(tickSize) || tickSize <= 0) return null
  const stepSize = Number(p.stepSize)
  return {
    symbol: String(p.symbol ?? ''),
    tickSize,
    stepSize: Number.isFinite(stepSize) && stepSize > 0 ? stepSize : null,
    source: String(p.source ?? 'exchange-info'),
    fetchedAt: Number.isFinite(Number(p.fetchedAt)) ? Number(p.fetchedAt) : Date.now(),
  }
}

/** 取 symbol 的交易所 tick；失败/不支持 → null（调用方回落启发式） */
export async function fetchExchangeTick(symbol: string, fetchImpl: typeof fetch = fetch): Promise<ExchangeTickInfo | null> {
  const canonical = normalizeCryptoSymbol(symbol)
  if (!canonical) return null
  if (cache.has(canonical)) return cache.get(canonical) ?? null
  const pending = inflight.get(canonical)
  if (pending) return pending
  const task = (async () => {
    try {
      const res = await fetchImpl(`/api/exchange-info?symbol=${encodeURIComponent(canonical)}`, { cache: 'no-store' })
      if (!res.ok) return null
      const info = parseExchangeTickPayload(await res.json())
      cache.set(canonical, info)
      return info
    } catch {
      return null
    } finally {
      inflight.delete(canonical)
    }
  })()
  inflight.set(canonical, task)
  return task
}

/** 测试/热切换用：清空客户端缓存 */
export function clearExchangeTickCache() {
  cache.clear()
  inflight.clear()
}

/** React hook：symbol 变化时取一次；返回 null = 未知/不支持（回落启发式）。
 *  渲染期直接读进程内缓存，effect 只负责发起未命中的请求并在回调里落状态（不在 effect 里同步 setState）。 */
export function useExchangeTick(symbol: string): ExchangeTickInfo | null {
  const canonical = normalizeCryptoSymbol(symbol)
  const [fetched, setFetched] = useState<Record<string, ExchangeTickInfo | null>>({})
  const cached = canonical ? cache.get(canonical) : null
  useEffect(() => {
    if (!canonical || cache.has(canonical)) return
    let alive = true
    void fetchExchangeTick(symbol).then((v) => {
      if (alive) setFetched((prev) => (prev[canonical] === v ? prev : { ...prev, [canonical]: v }))
    })
    return () => {
      alive = false
    }
  }, [symbol, canonical])
  if (!canonical) return null
  if (cached !== undefined) return cached
  return fetched[canonical] ?? null
}

/**
 * 把设置里的 Tick（0 = 自动）折算成引擎的 (baseTick, grouping)：
 * - 自动：baseTick = 交易所 tick（或启发式），grouping = 0（引擎按行高自动合并）
 * - 手动 T：baseTick 不变，grouping = round(T / baseTick)（≥1）；T 不是 baseTick 整数倍时取最近整数倍
 */
export function resolveFootprintTick(setting: number, baseTick: number): { baseTick: number; grouping: number } {
  if (!(baseTick > 0)) return { baseTick: 0.01, grouping: 0 }
  if (!(setting > 0)) return { baseTick, grouping: 0 }
  const grouping = Math.max(1, Math.round(setting / baseTick))
  return { baseTick, grouping }
}
