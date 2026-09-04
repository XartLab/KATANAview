// DOM 有界环形历史 —— 供信号检测器做"历史纯函数"分析（Phase 2.1）
//
// 用途：spoofing（best 处瞬现大单又撤）、absorption（穿过某档反复成交而价不动）、
//       aggressive trades（滚动窗口主动买卖量）、DOM 累计 delta（会话体积差）。
// 数据面：每价格档一个固定容量环（最近 N 次 bid/ask 快照）+ 一个有界逐笔成交环 + 单调 seq。
// 铁律：
//   1. 有界可证——level 环容量 ≤ levelCapacity、成交环 ≤ printCapacity，无无界累积；
//   2. 本文件不含任何颜色/React/Canvas，只存数据；信号判定在 dom-signals.ts（纯函数）。

export type DomLevelSample = {
  /** 全局单调序号：同一 level 的样本按 seq 严格递增，可直接做"窗口长度"的单位 */
  seq: number
  /** epoch 毫秒（无时钟源时调用方可传 0；seq 仍是可靠排序键） */
  ts: number
  price: number
  /** 该价位买一方向挂单量（该档无买盘时为 0） */
  bid: number
  /** 该价位卖一方向挂单量（该档无卖盘时为 0） */
  ask: number
}

export type DomPrintEntry = {
  seq: number
  ts: number
  price: number
  size: number
  side: 'buy' | 'sell' // 主动方向
}

export type DomHistoryOptions = {
  /** 单档快照环容量（默认 24） */
  levelCapacity?: number
  /** 逐笔成交环容量（默认 300） */
  printCapacity?: number
}

/** 单档固定容量环（最旧→最新）。写满后逐出最旧样本。 */
class LevelRing {
  private samples: DomLevelSample[] = []
  private head = 0
  private size = 0
  constructor(readonly capacity: number) {}

  push(s: DomLevelSample): void {
    this.samples[this.head] = s
    this.head = (this.head + 1) % this.capacity
    if (this.size < this.capacity) this.size += 1
  }

  /** 最新样本副本；空环返回 null */
  latest(): DomLevelSample | null {
    if (this.size === 0) return null
    return { ...this.samples[(this.head - 1 + this.capacity) % this.capacity] }
  }

  /** 最旧→最新**副本**（检测器只读；拷贝避免调用方污染环内对象） */
  toArray(): DomLevelSample[] {
    if (this.size === 0) return []
    const out: DomLevelSample[] = []
    for (let k = 0; k < this.size; k++) {
      const s = this.samples[(this.head - this.size + k + this.capacity) % this.capacity]
      out.push({ ...s })
    }
    return out
  }
}

export class DomHistory {
  private readonly levelCapacity: number
  private readonly printCapacity: number
  private levels = new Map<number, LevelRing>()
  private prints: DomPrintEntry[] = []
  private printHead = 0
  private printSize = 0
  private seq = 0

  constructor(opts: DomHistoryOptions = {}) {
    this.levelCapacity = Math.max(2, opts.levelCapacity ?? 24)
    this.printCapacity = Math.max(1, opts.printCapacity ?? 300)
  }

  /** 写入一个价位档的快照。同价位多次调用累加为该价位的样本环。 */
  pushLevel(price: number, bid: number, ask: number, ts = 0): void {
    let ring = this.levels.get(price)
    if (!ring) {
      ring = new LevelRing(this.levelCapacity)
      this.levels.set(price, ring)
    }
    ring.push({ seq: this.seq++, ts, price, bid, ask })
  }

  /** 写入一条逐笔成交（环满时逐出最旧）。 */
  pushPrint(price: number, size: number, side: 'buy' | 'sell', ts = 0): void {
    this.prints[this.printHead] = { seq: this.seq++, ts, price, size, side }
    this.printHead = (this.printHead + 1) % this.printCapacity
    if (this.printSize < this.printCapacity) this.printSize += 1
  }

  /** 某价位的最新样本**副本**；从未见过的价位返回 null */
  latest(price: number): DomLevelSample | null {
    return this.levels.get(price)?.latest() ?? null
  }

  /** 某价位的样本环**副本**（最旧→最新，空 → []）；从未见过的价位返回 null */
  level(price: number): readonly DomLevelSample[] | null {
    const ring = this.levels.get(price)
    return ring ? ring.toArray() : null
  }

  /** 全部价位档的最新快照（price → 最新样本**副本**）。按 price 升序迭代。 */
  latestLevels(): Map<number, DomLevelSample> {
    const out = new Map<number, DomLevelSample>()
    const prices = [...this.levels.keys()].sort((a, b) => a - b)
    for (const p of prices) {
      const s = this.levels.get(p)?.latest()
      if (s) out.set(p, s)
    }
    return out
  }

  /** 全部成交环（最旧→最新**副本**） */
  printHistory(): DomPrintEntry[] {
    const out: DomPrintEntry[] = []
    for (let k = 0; k < this.printSize; k++) {
      const e = this.prints[(this.printHead - this.printSize + k + this.printCapacity) % this.printCapacity]
      if (e) out.push({ ...e })
    }
    return out
  }

  /** 最近 n 条成交（不足则全量），最旧→最新 */
  recentPrints(n: number): DomPrintEntry[] {
    const all = this.printHistory()
    return all.slice(Math.max(0, all.length - Math.max(1, n)))
  }

  /** 当前历史规模（debug/测试用） */
  stats(): { levels: number; prints: number; seq: number } {
    return { levels: this.levels.size, prints: this.printSize, seq: this.seq }
  }

  /** 清空全部历史（切标的时调用） */
  clear(): void {
    this.levels.clear()
    this.prints = []
    this.printHead = 0
    this.printSize = 0
    this.seq = 0
  }
}
