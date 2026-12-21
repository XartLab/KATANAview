// SPDX-License-Identifier: AGPL-3.0-only
import type { ChartApi } from '@katanaview/chart'

// 图例不悬停时读哪一根（K16，#2671）：平时是最新一根；分时看往日（use-intraday-window.ts 摆到某一天）时是那几天的最后一根，
// 不然图例写的是今天的开高低收、均价，跟图上画的那一天对不上。按引擎实例记，换了图（引擎重建）自然作废。

const rests = new WeakMap<ChartApi, number>()
const listeners = new WeakMap<ChartApi, () => void>()

/** 设图例不悬停时读的那一根（柱序号）；null 回到最新一根。设了就让图例重读一次。 */
export function setLegendRest(api: ChartApi, index: number | null) {
  if ((rests.get(api) ?? null) === index) return
  if (index === null) rests.delete(api)
  else rests.set(api, index)
  listeners.get(api)?.()
}

export const legendRest = (api: ChartApi): number | null => rests.get(api) ?? null

/** 图例的主人（LiveChart）登记重读的办法；返回注销。 */
export function onLegendRest(api: ChartApi, reread: () => void): () => void {
  listeners.set(api, reread)
  return () => {
    if (listeners.get(api) === reread) listeners.delete(api)
  }
}
