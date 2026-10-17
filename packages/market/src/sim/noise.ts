// SPDX-License-Identifier: AGPL-3.0-only
// 计数器式哈希噪声：同一组整数永远给同一个数，可以随机访问，不用按顺序生成。
// 混合函数是 MurmurHash3 的 fmix32（公有领域），输入逐个混进去。

const fmix32 = (value: number): number => {
  let h = value
  h ^= h >>> 16
  h = Math.imul(h, 0x85ebca6b)
  h ^= h >>> 13
  h = Math.imul(h, 0xc2b2ae35)
  h ^= h >>> 16
  return h >>> 0
}

/** 32 位无符号哈希。输入都应是整数（不到 2^31 的非负数最稳）。 */
export function hash(seed: number, a: number, b = 0, c = 0): number {
  let h = fmix32(seed ^ 0x9e3779b9)
  h = fmix32(h ^ Math.imul(a, 0xcc9e2d51))
  h = fmix32(h ^ Math.imul(b, 0x1b873593))
  return fmix32(h ^ Math.imul(c, 0xe6546b64))
}

const TWO_32 = 4294967296

/** (0, 1) 上的均匀数。 */
export const uniform = (seed: number, a: number, b = 0, c = 0): number => (hash(seed, a, b, c) + 0.5) / TWO_32

/** 标准正态（Box–Muller），用于少量、要准的地方（分钟节点）。 */
export function normal(seed: number, a: number, b = 0, c = 0): number {
  const u1 = uniform(seed, a, b, c)
  const u2 = uniform(seed ^ 0x5bd1e995, a, b, c)
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

/** 近似标准正态（四个 16 位均匀数相加，Irwin–Hall），用于大量、只要形状的地方（分钟内的秒点）。尾部偏薄。 */
export function quickNormal(seed: number, a: number, b = 0, c = 0): number {
  const h1 = hash(seed, a, b, c)
  const h2 = hash(seed ^ 0x27d4eb2f, a, b, c)
  const sum = (h1 & 0xffff) + (h1 >>> 16) + (h2 & 0xffff) + (h2 >>> 16)
  // 四个 [0, 1) 均匀数之和：均值 2，方差 4/12。
  return (sum / 65536 - 2) * Math.sqrt(3)
}
