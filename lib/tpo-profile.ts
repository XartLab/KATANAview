// lib/tpo-profile.ts —— TPO（Time Price Opportunity）profile 纯函数（Phase 4.2，clean-room）。
//
// TPO 把「价格 × 时间」成交机会图按时间段字母化：每一价格档位行 × 每一个时间段（bracket）
// 一个字母（A/B/C…），只要该时间段内在该价位出现过 tick 级成交/档位，就标一个字母。
// 价格行上的字母数 = 该价位被"访问"过的不同时间段数（TPO Count），POC = Count 最大的价位。
//
// clean-room 说明：本模块不读取、不拷贝任何 kline-orderbook-chart 编译产物（闭源）。
// 纯数据、无颜色、无 React、无 Canvas。输入是扁平 {time, price} 事件列表；FootprintBar 数组
// 由调用方归一化（lib/tpo-profile.tsx 的 barsToEvents/tradesToEvents）。
//
// 时间单位：time 以"秒"计，与 FootprintBar.time（UTCTimestamp 秒）以及把 trade eventTime
// 毫秒 ÷1000 后的单位一致。
//
// bracket 语义：bracketsPerBar × 60 秒为一个字母段。
//   - bracketsPerBar = 1 时每根 1 分钟 bar 一个字母（对齐 fixture 分钟聚合路径）；
//   - bracketsPerBar = 30 时每 30 分钟一个字母（对齐经典 TPO 30 分钟 bracket）。
// 超过 26 段用双字母（A..Z, AA..ZZ），见 bracketLetter()。

export type TpoEvent = {
  /** 事件时间（秒）——FootprintBar.time 或 trade eventTime / 1000 */
  time: number
  /** 成交/档位价格（原始值，函数内部按 tick 对齐分桶） */
  price: number
}

export type TpoRow = {
  /** 对齐到 tick 网格的价格行 */
  price: number
  /** 该价位被访问过的不同 bracket 数量（TPO Count） */
  count: number
  /** 命中的 bracket 下标（升序）。canvas 用 Set 查成员——勿对 letters 做子串匹配（双字母歧义，如 "AB"⊂"AAB"） */
  brackets: number[]
  /** 字母可读串，如 "ABD"；仅展示/测试用 */
  letters: string
  /** 是否为 POC 行 */
  isPoc: boolean
}

export type TpoProfile = {
  /** 价格行，按价格降序（高在上） */
  rows: TpoRow[]
  /** POC 价位（无数据为 null） */
  pocPrice: number | null
  /** 单行最大 count */
  maxCount: number
  /** bracket 总数（= 字母列数） */
  bracketCount: number
  /** 每个 bracket 的字母标签，长度 = bracketCount */
  letters: string[]
  minPrice: number
  maxPrice: number
}

const EMPTY_PROFILE: TpoProfile = {
  rows: [],
  pocPrice: null,
  maxCount: 0,
  bracketCount: 0,
  letters: [],
  minPrice: 0,
  maxPrice: 0,
}

/** 下标 → 字母：0=A…25=Z，26=AA，27=AB…（Excel 列式双字母，>26 段可读扩展） */
export function bracketLetter(index: number): string {
  if (!Number.isInteger(index) || index < 0) return ''
  let n = index + 1
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

/**
 * 构建 TPO profile（纯函数）。
 *
 * @param events          扁平 {time, price} 事件列表（time/price 非有限值或 price<=0 自动跳过）
 * @param tick            价格行分桶步长（>0；非有限或 <=0 返回空 profile）
 * @param bracketsPerBar  每个字母段覆盖的 1 分钟 bar 数（>=1，向下取整）
 */
export function buildTpo(
  events: readonly TpoEvent[],
  tick: number,
  bracketsPerBar: number,
): TpoProfile {
  if (!Number.isFinite(tick) || tick <= 0) return EMPTY_PROFILE
  const perBar = Math.max(1, Math.floor(bracketsPerBar))
  const bracketSeconds = perBar * 60

  let minTime = Infinity
  let maxTime = -Infinity
  const valid: Array<{ t: number; p: number }> = []
  for (const ev of events) {
    if (!ev) continue
    const t = Number(ev.time)
    const p = Number(ev.price)
    if (!Number.isFinite(t) || !Number.isFinite(p) || p <= 0) continue
    valid.push({ t, p })
    if (t < minTime) minTime = t
    if (t > maxTime) maxTime = t
  }
  if (valid.length === 0) return EMPTY_PROFILE

  // bracket 数：把 minTime..maxTime 的时间跨度切成每 bracketSeconds 一段
  const span = maxTime - minTime
  const bracketCount = span <= 0 ? 1 : Math.floor(span / bracketSeconds) + 1
  const letters = Array.from({ length: bracketCount }, (_, i) => bracketLetter(i))

  // 价格行分桶（对齐到 tick 网格）→ 该行命中的 bracket 下标集合（同一 bracket 内去重）
  const byPrice = new Map<number, Set<number>>()
  for (const { t, p } of valid) {
    const rowPrice = Number((Math.round(p / tick) * tick).toFixed(10))
    const b = span <= 0 ? 0 : Math.min(bracketCount - 1, Math.floor((t - minTime) / bracketSeconds))
    let set = byPrice.get(rowPrice)
    if (!set) {
      set = new Set()
      byPrice.set(rowPrice, set)
    }
    set.add(b)
  }

  let minPrice = Infinity
  let maxPrice = -Infinity
  for (const p of byPrice.keys()) {
    if (p < minPrice) minPrice = p
    if (p > maxPrice) maxPrice = p
  }

  const rows: TpoRow[] = []
  let maxCount = 0
  for (const [price, set] of byPrice) {
    const brackets = [...set].sort((a, b) => a - b)
    rows.push({
      price,
      count: set.size,
      brackets,
      letters: brackets.map((i) => letters[i]).join(''),
      isPoc: false,
    })
    if (set.size > maxCount) maxCount = set.size
  }
  rows.sort((a, b) => b.price - a.price)

  // POC：count 最大的行；并列时取价格最接近盘中点（min..max 中值），再并列取低价。
  const mid = (minPrice + maxPrice) / 2
  let pocIdx = -1
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].count !== maxCount) continue
    if (pocIdx === -1) {
      pocIdx = i
      continue
    }
    const dist = Math.abs(rows[i].price - mid)
    const curDist = Math.abs(rows[pocIdx].price - mid)
    if (dist < curDist) pocIdx = i
    else if (dist === curDist && rows[i].price < rows[pocIdx].price) pocIdx = i
  }
  if (pocIdx >= 0) rows[pocIdx].isPoc = true

  return {
    rows,
    pocPrice: pocIdx >= 0 ? rows[pocIdx].price : null,
    maxCount,
    bracketCount,
    letters,
    minPrice,
    maxPrice,
  }
}
