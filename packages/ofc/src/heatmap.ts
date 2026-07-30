// heatmap-ring-buffer —— 热力图历史列 ring buffer + 自适应强度归一化（issue #14）
//
// 设计目标（对应 issue #14 验收标准）：
//   1. 列数封顶可证：固定容量环形缓冲，push 永不扩容，stats().size ≤ capacity 恒真——
//      "无无界累积"由数据结构本身保证，而非调用方自觉 splice。
//   2. 热路径零分配稳态：写满一圈后，逐出列的 Map 与 HeatLevel 对象全部回收复用
//      （Map.clear + 对象池），10Hz 列写入不再产生新分配；stats().recycledColumns 可证。
//   3. 自适应强度：归一化基准不再是全窗口全价位的绝对 max（单面大墙会把其余全图压黑），
//      而是滚动窗口内"每列峰值"的分位数（默认 p99）——大墙自己钳到 1，其余列不受污染。
//
// 消费方：components/terminal/panels/liquidity-heatmap.tsx（LHM 面板，经 lib/heatmap-ring-buffer.ts
// 转发导入）+ packages/ofc/src/engine.ts（OFC 引擎热力层，issue #ofc-visual-parity 收口的第二消费方，
// 本模块头部注释一开始就点名的"后续步骤"）。
//
// samples 字段（本次新增）：记录折叠进本列的挂单簿采样次数（OFC 引擎按时间桶折叠多次
// pushBookSample 调用时用得上）。LHM 面板从不触碰这个字段，push() 在新列/回收列两条路径
// 都把它清零，IntensityScaler.scale() 按 Math.max(1, samples) 做逐样本均值——LHM 侧
// samples 恒为 0，Math.max(1,0)===1，除以 1 等于不除，行为逐字节不变（两条既有热力图测试
// 仍然全绿即为证据）。

// ─── 数据形状 ─────────────────────────────────────────────────────────────────

export type HeatLevel = { bid: number; ask: number }

export type HeatColumn = {
  ts: number
  lastPrice: number
  levels: Map<number, HeatLevel>
  /** 本列全价位的 max(bid, ask)——写入时增量维护，归一化器的每列聚合输入 */
  colMax: number
  /** 列被逐出时回收的 HeatLevel 对象池（零分配稳态的第二半） */
  pool: HeatLevel[]
  /** 折叠进本列的采样次数（如挂单簿快照数）——归一化按 colMax/samples 做逐样本均值。
   *  LHM 面板从不设置，恒为 0；OFC 引擎每次 pushBookSample 折叠一次自增 1。 */
  samples: number
}

export type HeatmapRingStats = {
  /** 当前列数——恒 ≤ capacity（封顶可证的 debug stat） */
  size: number
  capacity: number
  /** 累计写入列数（含被逐出的） */
  pushed: number
  /** 累计逐出列数；pushed - evicted === size 恒真 */
  evicted: number
  /** 逐出列被整列回收复用的次数——热路径零分配稳态的证据 */
  recycledColumns: number
}

// ─── Ring buffer ─────────────────────────────────────────────────────────────

export class HeatmapRingBuffer {
  private slots: (HeatColumn | null)[]
  private head = 0 // 下一个写入槽位
  private _size = 0
  private _pushed = 0
  private _evicted = 0
  private _recycled = 0
  private _capacity: number

  constructor(capacity: number) {
    this._capacity = Math.max(1, Math.floor(capacity))
    this.slots = new Array<HeatColumn | null>(this._capacity).fill(null)
  }

  get size(): number {
    return this._size
  }

  get capacity(): number {
    return this._capacity
  }

  /** 最旧列在 slots 里的物理下标 */
  private startIndex(): number {
    return (((this.head - this._size) % this._capacity) + this._capacity) % this._capacity
  }

  /**
   * 开一个新列并立即入环，返回给调用方填充（配合 addLevel）。
   * 满员时逐出最旧列：其 Map 清空复用、HeatLevel 对象进池——热路径零分配。
   */
  push(ts: number, lastPrice: number): HeatColumn {
    const old = this.slots[this.head]
    let col: HeatColumn
    if (old) {
      old.levels.forEach((lv) => old.pool.push(lv))
      old.levels.clear()
      old.ts = ts
      old.lastPrice = lastPrice
      old.colMax = 0
      old.samples = 0
      col = old
      this._evicted += 1
      this._recycled += 1
    } else {
      col = { ts, lastPrice, levels: new Map(), colMax: 0, pool: [], samples: 0 }
      this.slots[this.head] = col
    }
    this.head = (this.head + 1) % this._capacity
    if (this._size < this._capacity) this._size += 1
    this._pushed += 1
    return col
  }

  /** 逻辑下标访问：0 = 最旧，size-1 = 最新；越界返回 null */
  at(i: number): HeatColumn | null {
    if (i < 0 || i >= this._size) return null
    return this.slots[(this.startIndex() + i) % this._capacity] ?? null
  }

  newest(): HeatColumn | null {
    return this._size > 0 ? this.at(this._size - 1) : null
  }

  /** 最旧 → 最新遍历，无分配 */
  forEach(fn: (col: HeatColumn, logicalIndex: number) => void): void {
    const start = this.startIndex()
    for (let i = 0; i < this._size; i++) {
      const col = this.slots[(start + i) % this._capacity]
      if (col) fn(col, i)
    }
  }

  /**
   * 调整容量（设置抽屉冷路径，允许分配）：缩容保留最新 next 列，扩容全量保留。
   * 被裁掉的旧列计入 evicted，维持 pushed - evicted === size 不变式。
   */
  setCapacity(next: number): void {
    const cap = Math.max(1, Math.floor(next))
    if (cap === this._capacity) return
    const keepFrom = Math.max(0, this._size - cap)
    const keep: HeatColumn[] = []
    for (let i = keepFrom; i < this._size; i++) {
      const col = this.at(i)
      if (col) keep.push(col)
    }
    this._capacity = cap
    this.slots = new Array<HeatColumn | null>(cap).fill(null)
    this.head = 0
    this._size = 0
    this._evicted += keepFrom
    for (const col of keep) {
      this.slots[this.head] = col
      this.head = (this.head + 1) % cap
      this._size += 1
    }
  }

  clear(): void {
    this.slots.fill(null)
    this.head = 0
    this._size = 0
    // pushed/evicted 是生命周期累计量，clear 后同步归位，保持 pushed - evicted === size
    this._evicted = this._pushed
    this._recycled = 0
  }

  stats(): HeatmapRingStats {
    return {
      size: this._size,
      capacity: this._capacity,
      pushed: this._pushed,
      evicted: this._evicted,
      recycledColumns: this._recycled,
    }
  }
}

/**
 * 向列写入一个价位的挂单量（同价位多次调用做累加合并）。
 * 优先从列对象池取 HeatLevel 复用；增量维护 colMax。
 */
export function addLevel(col: HeatColumn, price: number, bid: number, ask: number): void {
  let lv = col.levels.get(price)
  if (!lv) {
    lv = col.pool.pop() ?? { bid: 0, ask: 0 }
    lv.bid = 0
    lv.ask = 0
    col.levels.set(price, lv)
  }
  lv.bid += bid
  lv.ask += ask
  const m = lv.bid > lv.ask ? lv.bid : lv.ask
  if (m > col.colMax) col.colMax = m
}

// ─── 自适应强度归一化 ─────────────────────────────────────────────────────────

/** 'adaptive' = 滚动分位数（默认 p99，抗大墙污染）；'max' = 滚动最大值（旧行为的封顶版） */
export type IntensityMode = 'adaptive' | 'max'

export class IntensityScaler {
  /** 分位数排序的复用暂存区——避免渲染帧里反复 new Array（容量增长时一次性扩容） */
  private scratch: Float64Array

  constructor(capacityHint = 600) {
    this.scratch = new Float64Array(Math.max(1, capacityHint))
  }

  /**
   * 计算当前归一化基准（分母）。每列聚合值取 colMax/max(1,samples)——逐样本均值，
   * 而非整列累计值（避免折叠了更多采样的列在归一化里天然偏"重"）。
   * 边界语义：空 buffer → 0；全零挂单 → 0；单列 → 该列峰值（自身钳到 1）；
   * 分位数落在 0 而窗口内仍有非零峰值（极稀疏）→ 退化到最大值，避免除零后全图拉满。
   */
  scale(buf: HeatmapRingBuffer, mode: IntensityMode, percentile = 0.99): number {
    const n = buf.size
    if (n === 0) return 0
    if (mode === 'max') {
      let max = 0
      buf.forEach((c) => {
        const v = c.colMax / Math.max(1, c.samples)
        if (v > max) max = v
      })
      return max
    }
    if (this.scratch.length < n) this.scratch = new Float64Array(n)
    let k = 0
    buf.forEach((c) => {
      this.scratch[k++] = c.colMax / Math.max(1, c.samples)
    })
    const view = this.scratch.subarray(0, n)
    view.sort() // TypedArray.sort 默认数值序
    const p = Math.min(1, Math.max(0, percentile))
    const idx = Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))
    const v = view[idx]
    return v > 0 ? v : view[n - 1]
  }

  /** value → [0,1] 强度。scale ≤ 0 或 value ≤ 0 → 0。gamma=0.5 平方根压缩（维持既有观感）。 */
  normalize(value: number, scaleValue: number, gamma = 0.5): number {
    if (scaleValue <= 0 || value <= 0) return 0
    const ratio = value / scaleValue
    return Math.pow(Math.min(1, ratio), gamma)
  }
}

/**
 * 强度 → 渲染 alpha：线性映射进 [alphaMin, alphaMax] 区间并钳位。
 * 强度 0 返回 0（无挂单不画），避免 alphaMin 给空白格上底色。
 * min/max 传反时自动纠正，保证钳位恒成立。
 */
export function intensityToAlpha(intensity: number, alphaMin: number, alphaMax: number): number {
  if (intensity <= 0) return 0
  const lo = Math.min(alphaMin, alphaMax)
  const hi = Math.max(alphaMin, alphaMax)
  const clamped = Math.min(1, intensity)
  return lo + clamped * (hi - lo)
}
