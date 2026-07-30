// @katana/ofc scale —— 纯函数刻度计算,从 engine.ts 内联逻辑中提取,可独立测试。

import type { FootprintBar } from './types'

/**
 * 推导足迹图的 tick（最小报价单位）。
 * tick 以数据自证为准（相邻 level 价差最小值），外部 hint 仅兜底——
 * 避免"真实报价量级的 tick × 合成数据量级的价格"错配导致足迹格糊屏。
 * 从最近一根 level 数 >=2 的 bar 反向推导：进行中 bar 刚跨分钟开仓时只有
 * 0-1 个 level，若只看最后一根会周期性退回 hint，导致格高/热力键抖动。
 *
 * @param bars 足迹 bar 序列（从旧到新）
 * @param tickHint 外部提供的 tick 提示（找不到合格 bar 时的兜底）
 * @param fallback tickHint 也不合法时的最终兜底（调用方通常传当前 tick）
 */
export function deriveTick(bars: FootprintBar[], tickHint: number, fallback: number): number {
  let derived = Infinity
  for (let bi = bars.length - 1; bi >= 0; bi--) {
    const levels = bars[bi].levels
    if (levels.length < 2) continue
    const ps = [...levels].map((l) => l.price).sort((a, b) => a - b)
    for (let i = 1; i < ps.length; i++) {
      const d = ps[i] - ps[i - 1]
      if (d > 1e-9 && d < derived) derived = d
    }
    break
  }
  if (Number.isFinite(derived) && derived > 0) return derived
  if (Number.isFinite(tickHint) && tickHint > 0) return tickHint
  return fallback
}

export function niceSteps(lo: number, hi: number, count: number): number[] {
  const span = hi - lo
  const raw = span / count
  const mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? mag * 10
  const out: number[] = []
  for (let p = Math.ceil(lo / step) * step; p < hi; p += step) out.push(p)
  return out
}
