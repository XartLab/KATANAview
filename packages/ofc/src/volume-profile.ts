// volume-profile.ts —— VRPOC 量分布侧栏(Phase 1.3)。
//
// 对齐宿主 lib/vrvp-primitive.ts 的语义：右侧水平量柱、POC 强调 + 全宽虚线、70% 价值区
// （value area）贪心扩张。与宿主的一个差异：用足迹档位量（bid+ask 之和）落桶，而非把蜡烛
// 量在 low..high 区间内均摊——对订单流数据更精确（宿主消费的是 Candle，本模块消费 FootprintBar）。
//
// 核心设计 "绝对价格网格"：bin 边界锚定在绝对价格（origin = floor(lo / binSize) * binSize），
// 引擎在 setBars 时按全部已加载 bars 一次性算出 profile 并缓存；平移（offset）/缩放（barW）
// 只是改变可见窗口，不触发重分桶——这正是宿主 VRVP 每次 updateData 重算、而我们刻意避免的行为。

import type { FootprintBar } from './types'

export type VolumeBin = {
  /** bin 中心价格 */
  price: number
  /** 桶内总成交量 */
  volume: number
  isPoc: boolean
  isVa: boolean
}

export type VolumeProfile = {
  bins: VolumeBin[]
  pocPrice: number
  maxVol: number
}

const DEFAULT_BIN_COUNT = 64
const VA_RATIO = 0.7 // 价值区包含的总量占比（对齐宿主 vrvp-primitive.ts）

/**
 * 构建可见加载区间的量分布 profile（纯函数）。
 * @param bars     参与统计的足迹 bar（引擎传全部已加载 bars）
 * @param tick     价格最小档（binSize 兜底，避免 lo===hi 时除零）
 * @param binCount 目标桶数（默认 64，与宿主 80 同级但适配更窄的订单流图）
 */
export function buildVolumeProfile(bars: FootprintBar[], tick: number, binCount = DEFAULT_BIN_COUNT): VolumeProfile {
  if (!bars.length) return { bins: [], pocPrice: 0, maxVol: 0 }

  let lo = Infinity
  let hi = -Infinity
  for (const b of bars) {
    if (Number.isFinite(b.low) && b.low < lo) lo = b.low
    if (Number.isFinite(b.high) && b.high > hi) hi = b.high
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { bins: [], pocPrice: 0, maxVol: 0 }

  const n = Math.max(4, Math.round(binCount))
  const binSize = (hi - lo) / n || tick
  const origin = Math.floor(lo / binSize) * binSize
  const binCountActual = Math.max(1, Math.ceil((hi - origin) / binSize))
  const vols = new Float64Array(binCountActual)

  for (const b of bars) {
    for (const lv of b.levels) {
      const total = lv.bidVolume + lv.askVolume
      if (total <= 0) continue
      const idx = Math.floor((lv.price - origin) / binSize)
      if (idx < 0 || idx >= binCountActual) continue
      vols[idx] += total
    }
  }

  // POC：量最大的桶
  let pocIdx = 0
  let maxVol = 0
  for (let i = 0; i < binCountActual; i++) {
    if (vols[i] > maxVol) {
      maxVol = vols[i]
      pocIdx = i
    }
  }
  if (maxVol === 0) return { bins: [], pocPrice: 0, maxVol: 0 }

  // 价值区：从 POC 出发，每步并入相邻桶中量较大的一侧，直到覆盖 VA_RATIO 总量
  const totalVol = vols.reduce((s, v) => s + v, 0)
  let vaVol = vols[pocIdx]
  let vaLo = pocIdx
  let vaHi = pocIdx
  while (vaVol / totalVol < VA_RATIO && (vaLo > 0 || vaHi < binCountActual - 1)) {
    const up = vaHi < binCountActual - 1 ? vols[vaHi + 1] : -1
    const dn = vaLo > 0 ? vols[vaLo - 1] : -1
    if (up >= dn) {
      vaHi += 1
      vaVol += vols[vaHi]
    } else {
      vaLo -= 1
      vaVol += vols[vaLo]
    }
  }

  const bins: VolumeBin[] = []
  for (let i = 0; i < binCountActual; i++) {
    if (vols[i] === 0) continue
    bins.push({
      price: origin + (i + 0.5) * binSize,
      volume: vols[i],
      isPoc: i === pocIdx,
      isVa: i >= vaLo && i <= vaHi,
    })
  }

  return { bins, pocPrice: origin + (pocIdx + 0.5) * binSize, maxVol }
}
