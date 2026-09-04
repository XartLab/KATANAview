// cvd.ts —— Cumulative Volume Delta（PRD cvd-indicator.md §2.2 / §2.3）。
//
// CVD[i] = Σ delta[0..i]；reliable 标记：连续 reliableMin（默认 2）个非零 delta bar 之后的 CVD 段视为可靠，
// 之前的段不可靠（虚线 / alpha 0.4）。对齐 PRD 示例：
//   delta: +100  -50  +200  +0  +300  +0  +100
//   flag :   ✗    ✗    ✓    ✓    ✓    ✓    ✓      ← 第 2 根凑满连续 2 个非零，从第 3 根起可靠
// 一旦进入可靠段就保持（零 delta bar 不打断），与示例第 4/6 根一致。纯函数，不依赖 canvas。

import type { FootprintBar } from './types'

export type CvdPoint = {
  /** 截至本 bar 的累计 delta */
  cvd: number
  /** 本 bar 的 delta（ask − bid） */
  delta: number
  /** 本 bar 所在的 CVD 段是否可靠 */
  reliable: boolean
}

export function computeCvd(bars: readonly FootprintBar[], reliableMin = 2): CvdPoint[] {
  const out: CvdPoint[] = new Array(bars.length)
  let cum = 0
  let run = 0
  let seen = false
  const need = Math.max(1, Math.round(reliableMin))
  for (let i = 0; i < bars.length; i++) {
    const d = bars[i].delta
    cum += d
    let reliable = seen
    if (!seen) {
      run = d !== 0 ? run + 1 : 0
      if (run >= need) seen = true
      reliable = false
    }
    out[i] = { cvd: cum, delta: d, reliable }
  }
  return out
}
