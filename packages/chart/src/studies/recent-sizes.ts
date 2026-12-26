// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'

// 「多大算大」按这个品种自己近期的分布定（自适应大单、按大小分层的 CVD、找大单共用）：每根柱看它开始之前 hours 小时里的全部样本，
// 问某个大小排在前百分之几、前百分之几从多大起。只看之前的，不看这根自己的，所以：
// - 正在形成的那根从头到尾用同一个门槛，已经画上去的不会因为后来的成交又消失；
// - 收完的柱算一次就不变，新来一笔只重算最后一根（结果按柱对象记着，见 Memo）。
// 前面的样本够不够用由指标看 total 自己定，不够时不拿这根自己的凑：凑了，同一根里后来的成交会把先画上的撤掉。

const HOUR = 3_600_000
/** 记住几组参数的结果（几张图、几个实例各一组），多了丢最早用的。 */
const MEMO_KEYS = 12

export type Recent = {
  /** 样本总数。 */
  readonly total: number
  /** 样本实际覆盖几小时：历史只加载了一段时比要的少。 */
  readonly hours: number
  /** 大小不小于 value 的样本有几个。 */
  atLeast(value: number): number
  /** 最大的那 fraction（0.01 是 1%）从多大起：不小于它的样本不超过总数的 fraction；连一个名额都不够、或最大的那种一样大的太多时，是出现过的最大那个大小。没有样本是 Infinity。 */
  top(fraction: number): number
}

/** 样本成对平铺：大小、几个。 */
export type Samples = readonly number[] | Float64Array

/** 树状数组：按大小升序的样本个数，加、减、求前缀和都是对数时间。 */
class Window implements Recent {
  total = 0
  hours = 0
  private readonly tree: Float64Array
  private readonly values: Float64Array
  // 不写成参数属性：本机服务开发时由 Node 直接剥类型跑这份源码，参数属性剥不掉。
  constructor(values: Float64Array) {
    this.values = values
    this.tree = new Float64Array(values.length + 1)
  }
  indexOf(value: number): number {
    let low = 0
    let high = this.values.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (this.values[mid] < value) low = mid + 1
      else high = mid
    }
    return low
  }
  add(index: number, count: number) {
    this.total += count
    for (let at = index + 1; at < this.tree.length; at += at & -at) this.tree[at] += count
  }
  atLeast(value: number): number {
    let below = 0
    for (let at = this.indexOf(value); at > 0; at -= at & -at) below += this.tree[at]
    return this.total - below
  }
  top(fraction: number): number {
    if (this.total === 0) return Infinity
    // 前缀和到 need 的第一个位置：它右边（含后一个大小起）就是最大的那些。
    // 1 - 80 / 100 是 0.19999…：正好整数个名额时不能因此少算一个。
    const need = this.total - Math.max(1, Math.floor(this.total * fraction + 1e-6))
    let at = 0
    let sum = 0
    for (let step = 2 ** Math.floor(Math.log2(this.tree.length)); step >= 1; step /= 2)
      if (at + step < this.tree.length && sum + this.tree[at + step] < need) {
        at += step
        sum += this.tree[at]
      }
    let index = need <= 0 ? 0 : at + 1
    // 近期里已经没有的大小（个数是 0）跳过，门槛写成真出现过的那个大小；右边一个都没有时退回最大的那个（正是 at）。
    while (index < this.values.length && this.countAt(index) === 0) index++
    return this.values[index < this.values.length ? index : at]
  }
  private countAt(index: number): number {
    let sum = this.tree[index + 1]
    const stop = index + 1 - ((index + 1) & -(index + 1))
    for (let at = index; at > stop; at -= at & -at) sum -= this.tree[at]
    return sum
  }
}

/** 柱用编号认，不留它的引用：一根指着前一根的话，记住最后一根就留住了整段历史，图关了也不放。 */
type Slot<T> = { id: number; first: number; prev: number; value: T }
type Memo<T> = { bars: WeakMap<Bar, Slot<T>>; tail: { first: number; prev: number; window: Window } | null }
/** 第一根前面没有柱。 */
const NONE = 0

/** 一个指标的「逐根按近期分布算」：samples 取一根柱的样本。 */
export function recentSizes<T>() {
  const memos = new Map<string, Memo<T>>()
  let serial = NONE
  return (
    bars: readonly Bar[],
    /** 参数的键：参数不同的结果分开记。 */
    key: string,
    hours: number,
    samples: (bar: Bar) => Samples,
    visit: (bar: Bar, recent: Recent) => T,
  ): T[] => {
    const memo: Memo<T> = memos.get(key) ?? { bars: new WeakMap(), tail: null }
    memos.delete(key)
    memos.set(key, memo)
    if (memos.size > MEMO_KEYS) memos.delete(memos.keys().next().value!)

    const count = bars.length
    const out = new Array<T>(count)
    /** 每根的窗口从哪根起；连着的几根只往后走。 */
    const starts = new Int32Array(count)
    const ids = new Float64Array(count)
    const before = (index: number) => (index > 0 ? ids[index - 1] : NONE)
    let from = -1
    for (let index = 0, start = 0; index < count; index++) {
      while (bars[start].time < bars[index].time - hours * HOUR) start++
      starts[index] = start
      const slot = memo.bars.get(bars[index])
      ids[index] = slot?.id ?? ++serial
      if (slot && slot.first === ids[start] && slot.prev === before(index)) out[index] = slot.value
      else if (from < 0) from = index
    }
    if (from < 0) return out
    const compute = (index: number, window: Window) => {
      window.hours = Math.min(hours, (bars[index].time - bars[starts[index]].time) / HOUR)
      const value = visit(bars[index], window)
      out[index] = value
      memo.bars.set(bars[index], { id: ids[index], first: ids[starts[index]], prev: before(index), value })
    }
    const last = count - 1
    // 实时：只有最后一根变了，前面的窗口跟上一次一样。
    if (from === last && memo.tail && memo.tail.prev === before(last) && memo.tail.first === ids[starts[last]]) {
      compute(last, memo.tail.window)
      return out
    }

    // 从第一根要算的起，把窗口里的样本按大小排好，再一根一根往右滑。
    const base = starts[from]
    const taken: Samples[] = []
    let size = 0
    for (let index = base; index < count; index++) {
      const list = samples(bars[index])
      taken.push(list)
      size += list.length / 2
    }
    const all = new Float64Array(size)
    let at = 0
    for (const list of taken) for (let k = 0; k < list.length; k += 2) all[at++] = list[k]
    all.sort()
    let unique = 0
    for (let k = 0; k < size; k++) if (k === 0 || all[k] !== all[unique - 1]) all[unique++] = all[k]
    const window = new Window(all.subarray(0, unique))
    const apply = (index: number, sign: 1 | -1) => {
      const list = taken[index - base]
      for (let k = 0; k < list.length; k += 2) window.add(window.indexOf(list[k]), sign * list[k + 1])
    }
    let start = base
    for (let index = base; index < from; index++) apply(index, 1)
    for (let index = from; index < count; index++) {
      while (start < starts[index]) apply(start++, -1)
      compute(index, window)
      if (index < last) apply(index, 1)
      else if (last > 0) memo.tail = { first: ids[starts[last]], prev: before(last), window }
    }
    return out
  }
}
