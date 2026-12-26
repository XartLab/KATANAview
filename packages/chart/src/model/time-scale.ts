// SPDX-License-Identifier: AGPL-3.0-only
// 时间轴照 TradingView：K 线按逻辑序号排列，每根占 barSpacing 像素；视图用「最新一根右边空几根」（rightOffset）定位，
// 所以往左补历史不跳；在最新处来新 K 线时画面跟着走，翻到历史时画面不动。

export type TimeScaleOptions = { barSpacing: number; rightOffset: number; minBarSpacing: number; maxBarSpacing: number }

const MIN_VISIBLE_BARS = 2
/** 一根柱露出这么少（根）不算可见：比任何屏幕上的一个像素都小得多，只是吃掉浮点误差。 */
const EDGE_EPSILON = 1e-6

export class TimeScale {
  width = 0
  count = 0
  barSpacing: number
  rightOffset: number
  private defaults: TimeScaleOptions
  /** 宿主要求「宽度变了也保住这段逻辑范围」（宿主把图挤窄又要首根末根不变）：宽度一变就压缩 / 放开柱宽把它写回去。 */
  private held: { from: number; to: number } | null = null

  constructor(options: TimeScaleOptions) {
    this.defaults = { ...options }
    this.barSpacing = options.barSpacing
    this.rightOffset = options.rightOffset
  }

  setOptions(options: Partial<TimeScaleOptions>) {
    const previous = this.defaults
    this.defaults = { ...this.defaults, ...options }
    if (options.rightOffset !== undefined && this.rightOffset === previous.rightOffset)
      this.rightOffset = options.rightOffset
    this.barSpacing = this.clampSpacing(this.barSpacing)
    this.clamp()
  }

  setWidth(width: number) {
    const previous = this.width
    this.width = Math.max(0, width)
    if (this.held && previous > 0 && this.width > 0 && this.width !== previous && this.count > 0)
      this.setLogicalRange(this.held.from, this.held.to)
    else this.clamp()
  }

  /** 从现在起宽度变了就把当前的逻辑范围写回去，直到 release；返回放开它的函数（只放开自己这一次）。 */
  holdRange(): () => void {
    const held = this.logicalRange()
    this.held = held
    return () => {
      if (this.held === held) this.held = null
    }
  }

  /** prepended：往左补了几根（视图不动）；不传时，多出来的算新 K 线。 */
  setCount(count: number, change: { prepended?: number } = {}) {
    const appended = change.prepended === undefined ? count - this.count : 0
    if (this.rightOffset < 0 && this.count > 0) this.rightOffset = Math.min(0, this.rightOffset - appended)
    this.count = count
    this.clamp()
  }

  private get base() {
    return this.count - 1
  }

  xOf(index: number): number {
    return this.width - (this.base + this.rightOffset - index) * this.barSpacing - this.barSpacing / 2
  }

  /** 屏幕 x 对应的逻辑序号（小数）。 */
  indexAt(x: number): number {
    return this.base + this.rightOffset - (this.width - this.barSpacing / 2 - x) / this.barSpacing
  }

  visibleRange(): { from: number; to: number } {
    if (this.count === 0) return { from: 0, to: -1 }
    // 第 i 根占逻辑区间 [i - 0.5, i + 0.5)：露出一点就算可见。边缘正好在柱边上时（setLogicalRange(first - 0.5, last + 0.5)）
    // 除法带来的浮点误差会让边上的一根多算或少算，所以露出不到 EDGE_EPSILON 根不算。
    const from = Math.max(0, Math.floor(this.indexAt(0) + 0.5 + EDGE_EPSILON))
    const to = Math.min(this.base, Math.ceil(this.indexAt(this.width) - 0.5 - EDGE_EPSILON))
    return { from, to }
  }

  /** 可见的逻辑范围：左边缘、右边缘各对应的逻辑序号（带小数；第 i 根占 [i - 0.5, i + 0.5)）。 */
  logicalRange(): { from: number; to: number } {
    return { from: this.indexAt(0), to: this.indexAt(this.width) }
  }

  /** 让左右边缘正好落在 from、to 两个逻辑序号上（间距超出允许范围时夹住，以右边缘为准）。 */
  setLogicalRange(from: number, to: number) {
    if (this.width <= 0 || !(to > from)) return
    this.barSpacing = this.clampSpacing(this.width / (to - from))
    this.rightOffset = to - this.base - 0.5
    this.clamp()
  }

  /** 正数看更新的，负数看更早的。 */
  scrollBars(bars: number) {
    this.rightOffset += bars
    this.clamp()
  }

  /** 拖动：向右拖 dx 像素 = 内容右移 = 看更早的。 */
  pan(dx: number) {
    if (this.barSpacing <= 0) return
    this.rightOffset -= dx / this.barSpacing
    this.clamp()
  }

  zoom(factor: number, anchorX: number) {
    const anchor = this.indexAt(anchorX)
    const spacing = this.clampSpacing(this.barSpacing * factor)
    this.barSpacing = spacing
    this.rightOffset = (this.width - anchorX - spacing / 2) / spacing + anchor - this.base
    this.clamp()
  }

  /** 以右边为锚设每根间距（照 OpenMarket 的滚轮缩放）：最新一根在屏幕里时它的位置不动；翻到历史时右边缘不动。 */
  setSpacing(spacing: number) {
    const latest = this.xOf(this.base)
    this.zoom(this.clampSpacing(spacing) / this.barSpacing, latest >= 0 && latest <= this.width ? latest : this.width)
  }

  /** 直接设右侧留白（程序滚动的补间用）。 */
  setRightOffset(offset: number) {
    this.rightOffset = offset
    this.clamp()
  }

  /** 夹到允许范围后的间距。 */
  clampSpacing(spacing: number) {
    return Math.min(this.defaults.maxBarSpacing, Math.max(this.defaults.minBarSpacing, spacing))
  }

  get defaultSpacing() {
    return this.defaults.barSpacing
  }
  get defaultRightOffset() {
    return this.defaults.rightOffset
  }

  fitContent() {
    if (this.count === 0 || this.width === 0) return
    this.rightOffset = this.defaults.rightOffset
    this.barSpacing = this.clampSpacing(this.width / (this.count + this.rightOffset))
    this.clamp()
  }

  scrollToRealtime() {
    this.rightOffset = this.defaults.rightOffset
    this.clamp()
  }

  reset() {
    this.barSpacing = this.clampSpacing(this.defaults.barSpacing)
    this.scrollToRealtime()
  }

  /** 夹到允许范围后的右侧留白（滚到头就不能再往前）。 */
  clampOffset(offset: number): number {
    if (this.count === 0 || this.width === 0) return offset
    const max = this.width / this.barSpacing - MIN_VISIBLE_BARS
    const min = Math.min(0, MIN_VISIBLE_BARS - this.count)
    return Math.min(Math.max(offset, min), Math.max(min, max))
  }

  private clamp() {
    this.rightOffset = this.clampOffset(this.rightOffset)
  }
}
