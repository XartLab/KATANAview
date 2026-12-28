// SPDX-License-Identifier: AGPL-3.0-only
// 偏度读数：给定 Delta 处的隐含波动率、风险逆转、蝶式（#2448，给 #2449 用）。
// 定义是外汇与加密期权报价的通行口径：风险逆转 = 看涨一侧 − 看跌一侧，蝶式 = 两侧的平均 − 平值。
// OpenAlgo 没有这两个读数。
import { finiteResult } from './finite.ts'
import type { Result } from './types.ts'

export type DeltaPoint = {
  /** 这个行权价的 Delta：看涨为正，看跌为负。 */
  delta: number
  /** 隐含波动率，小数。 */
  vol: number
}

/**
 * 目标 Delta 处的隐含波动率：在相邻两个报价之间按 Delta 线性插值。
 * 目标落在已有报价之外返回 out-of-range，不外推。
 */
export function volAtDelta(points: readonly DeltaPoint[], target: number): Result<number> {
  if (!Number.isFinite(target)) return { ok: false, reason: 'bad-input' }
  const sorted = points
    .filter((p) => Number.isFinite(p.delta) && Number.isFinite(p.vol))
    .sort((a, b) => a.delta - b.delta)
  for (let i = 0; i + 1 < sorted.length; i++) {
    const [low, high] = [sorted[i]!, sorted[i + 1]!]
    if (target < low.delta || target > high.delta) continue
    if (high.delta === low.delta) return { ok: true, value: low.vol }
    return finiteResult(low.vol + ((high.vol - low.vol) * (target - low.delta)) / (high.delta - low.delta))
  }
  const [only] = sorted
  if (sorted.length === 1 && only!.delta === target) return { ok: true, value: only!.vol }
  return { ok: false, reason: 'out-of-range' }
}

/** 风险逆转：目标 Delta 的看涨隐含波动率 − 同一 Delta 的看跌隐含波动率。target 用正数给（0.25 是 25Δ）。 */
export function riskReversal(calls: readonly DeltaPoint[], puts: readonly DeltaPoint[], target = 0.25): Result<number> {
  const call = volAtDelta(calls, target)
  if (!call.ok) return call
  const put = volAtDelta(puts, -target)
  if (!put.ok) return put
  return finiteResult(call.value - put.value)
}

/** 蝶式：（目标 Delta 的看涨与看跌隐含波动率的平均）− 平值隐含波动率。 */
export function butterfly(
  calls: readonly DeltaPoint[],
  puts: readonly DeltaPoint[],
  atmVol: number,
  target = 0.25,
): Result<number> {
  if (!(Number.isFinite(atmVol) && atmVol > 0)) return { ok: false, reason: 'bad-input' }
  const call = volAtDelta(calls, target)
  if (!call.ok) return call
  const put = volAtDelta(puts, -target)
  if (!put.ok) return put
  return finiteResult(0.5 * (call.value + put.value) - atmVol)
}
