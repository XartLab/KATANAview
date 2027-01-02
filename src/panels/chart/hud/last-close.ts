// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import type { LegendValues } from '../live/live-chart-options'
import type { Volume24h } from './volume-24h'

// 每张图最后一根 K 线的收盘价（ChartBody 在图例读数更新时记一笔），给工具条上的最新价用：
// 头上的价跟价格轴、图例的收盘是同一个数，不再另取 24 小时行情里的 last（两个来源推送时刻不同，会差几个 tick，#352 评审）。

export type LastClose = {
  close: number
  precision: number
  volume24h?: Volume24h
  /** 这个价是哪个品种的：图换了品种、新品种还没有数据时，旧价不能接着用。 */
  symbol?: string | null
}

const closes = new Map<string, LastClose>()
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}

/**
 * 图例读数更新时调用。图例在看历史（十字线在某一根上）时不是最后一根，那时不更新，留着上一次的；
 * 没有读数（没品种、数据还没来）清掉。收盘价、精度与 24 小时成交量都没变就不通知，免得工具条白白重画。
 */
export function noteLastClose(
  id: string,
  values: Pick<LegendValues, 'latest' | 'bar' | 'precision' | 'volume24h'> | null,
  symbol?: string | null,
): void {
  if (values === null) {
    if (closes.delete(id)) emit()
    return
  }
  if (!values.latest) return
  const next = {
    close: values.bar.close,
    precision: values.precision,
    volume24h: values.volume24h ?? undefined,
    symbol,
  }
  const previous = closes.get(id)
  if (
    previous?.symbol === next.symbol &&
    previous?.close === next.close &&
    previous.precision === next.precision &&
    previous.volume24h?.total === next.volume24h?.total &&
    previous.volume24h?.coveredMs === next.volume24h?.coveredMs
  )
    return
  closes.set(id, next)
  emit()
}

/** symbol 给了就只认这个品种的价。 */
export const lastCloseOf = (id: string, symbol?: string | null): LastClose | null => {
  const last = closes.get(id)
  if (!last) return null
  return symbol !== undefined && last.symbol !== undefined && last.symbol !== symbol ? null : last
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useLastClose = (id: string, symbol?: string | null): LastClose | null =>
  useSyncExternalStore(
    subscribe,
    () => lastCloseOf(id, symbol),
    () => lastCloseOf(id, symbol),
  )
