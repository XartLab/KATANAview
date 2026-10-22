// SPDX-License-Identifier: AGPL-3.0-only
import { hash, quickNormal, uniform } from './noise'

// 价格路径：对数价格是一条布朗运动，单位方差 / 分钟。三层，每层都只看「种子 + 位置」，所以任意一段都能单独算出来：
// 1. 分钟节点：Lévy 的二分布朗桥构造——先定 2^DEPTH 分钟的终点，再一层层定中点，随机数由「种子 + 层 + 序号」哈希得到。
// 2. 分钟内的最高、最低：按首尾固定的布朗桥的极值分布直接抽（一步算出，不用走完 60 秒）。
//    P(最高 ≥ m) = exp(-2(m - a)(m - b))，a、b 是首尾，单位时间一分钟。
// 3. 秒点（只在要秒级的时候算）：一条首尾固定的布朗桥，再把超出首尾的部分按比例拉伸到上面抽到的最高、最低，
//    所以秒线合起来跟分钟线完全对得上。试几条桥，挑拉伸后最平顺的，免得一秒拽出一根尖刺。

/** 2^24 分钟 ≈ 31.9 年。 */
export const DEPTH = 24
const TOTAL = 2 ** DEPTH
const SECONDS = 60

/** 分钟 [from, to]（两端都含）上的节点值，单位是「一分钟的标准差」。0 ≤ from ≤ to ≤ 2^DEPTH。 */
export function minuteNodes(seed: number, from: number, to: number): Float64Array {
  const out = new Float64Array(to - from + 1)
  const fill = (lo: number, hi: number, vlo: number, vhi: number, level: number, index: number) => {
    if (hi < from || lo > to) return
    if (lo >= from) out[lo - from] = vlo
    if (hi <= to) out[hi - from] = vhi
    if (hi - lo === 1) return
    const mid = (lo + hi) / 2
    // 已知两端时中点的条件分布：均值是两端平均，标准差是 √(区间长) / 2。
    const vmid = (vlo + vhi) / 2 + (Math.sqrt(hi - lo) / 2) * quickNormal(seed, level + 1, index)
    fill(lo, mid, vlo, vmid, level + 1, index * 2)
    fill(mid, hi, vmid, vhi, level + 1, index * 2 + 1)
  }
  fill(0, TOTAL, 0, Math.sqrt(TOTAL) * quickNormal(seed, 0, 0, 1), 0, 0)
  return out
}

/** 这一分钟的最高、最低（路径值）。 */
export function minuteExtremes(seed: number, minute: number, v0: number, v1: number): { high: number; low: number } {
  const gap = (v1 - v0) ** 2
  return {
    high: (v0 + v1 + Math.sqrt(gap - 2 * Math.log(uniform(seed, minute, 1, 21)))) / 2,
    low: (v0 + v1 - Math.sqrt(gap - 2 * Math.log(uniform(seed, minute, 1, 22)))) / 2,
  }
}

/** 按分钟播种的 mulberry32（公有领域）：同一分钟同一路每次给同一串数。 */
export function minuteRandom(seed: number, minute: number, stream: number): () => number {
  let state = hash(seed, minute, stream)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 秒点试几条桥，挑拉伸后最平顺的那条。 */
const TRIES = 8

/**
 * 分钟内 61 个点（第 0 秒到第 60 秒）的路径值，写进 out（长度 61）：首尾是 v0、v1，最高、最低正好是
 * minuteExtremes 给的值。
 */
export function secondPath(seed: number, minute: number, v0: number, v1: number, out: Float64Array): Float64Array {
  const { high, low } = minuteExtremes(seed, minute, v0, v1)
  const candidate = new Float64Array(SECONDS + 1)
  let best = Infinity
  for (let attempt = 0; attempt < TRIES; attempt += 1) {
    stretchedBridge(minuteRandom(seed, minute, 200 + attempt), v0, v1, high, low, candidate)
    // 拉伸会把只有一两秒越过首尾的桥拽出尖刺；挑一秒最大跳动最小的那条。
    let roughness = 0
    for (let i = 0; i < SECONDS; i += 1) roughness = Math.max(roughness, Math.abs(candidate[i + 1] - candidate[i]))
    if (roughness < best) {
      best = roughness
      out.set(candidate)
    }
  }
  return out
}

/** 一条首尾是 v0、v1 的布朗桥，越过首尾的部分按比例拉伸到 high、low。 */
function stretchedBridge(
  random: () => number,
  v0: number,
  v1: number,
  high: number,
  low: number,
  out: Float64Array,
): void {
  // 每秒增量：两个均匀数之和的三角分布，方差调到 1/60；60 步之后形状接近正态。
  const step = Math.sqrt(6 / SECONDS)
  out[0] = 0
  for (let i = 1; i <= SECONDS; i += 1) out[i] = out[i - 1] + (random() + random() - 1) * step
  const drift = out[SECONDS]
  for (let i = 0; i <= SECONDS; i += 1) {
    const t = i / SECONDS
    out[i] = v0 + out[i] - t * drift + t * (v1 - v0)
  }
  // 浮点里 (v0 + d) - d 不一定正好回到 v0：末点直接写成 v1，跟下一分钟的第 0 秒是同一个数（逐笔的买一卖一要跨分钟接上）。
  out[SECONDS] = v1
  // 拉伸到抽好的最高、最低：首尾之间的部分不动，超出的部分按比例伸缩，保持单调、首尾不变。
  const top = Math.max(v0, v1)
  const bottom = Math.min(v0, v1)
  let peak = 1
  let trough = 1
  for (let i = 2; i < SECONDS; i += 1) {
    if (out[i] > out[peak]) peak = i
    if (out[i] < out[trough]) trough = i
  }
  // 中间从没越过首尾的话，挑最接近的那一秒当极值点。
  if (out[peak] <= top) out[peak] = top + 1e-12
  if (out[trough] >= bottom) out[trough] = bottom - 1e-12
  const up = (high - top) / (out[peak] - top)
  const down = (bottom - low) / (bottom - out[trough])
  for (let i = 1; i < SECONDS; i += 1) {
    if (out[i] > top) out[i] = top + (out[i] - top) * up
    else if (out[i] < bottom) out[i] = bottom - (bottom - out[i]) * down
  }
  out[peak] = high
  out[trough] = low
}
