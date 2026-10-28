// SPDX-License-Identifier: AGPL-3.0-only
import { autoGroup } from '../model/footprint'
import { tpoLetter, tpoProfiles, type TpoProfile } from '../model/tpo'
import type { Bar } from '../model/types'
import { fontSize, px, type Ctx } from './canvas'
import { footprintTick } from './footprint'
import type { Frame } from './frame'

// TPO（图型 tpo，照 TradingView 的 TPO 图型）：每个时段一个轮廓，画在这个时段的柱占的那段横轴上。
// - 一根柱一块、一列是一根柱宽：合并时每行的字母从时段开始往右一个挨一个排；拆开时每块在它自己那根柱上。
// - 字母照 TradingView：A–Z 再 a–z，按块的先后渐变着色（A–Z 蓝到青、a–z 紫到橙，跟涨跌色分开）；列太窄或行太矮写不下时画色块。
//   价值区外的淡一些。
// - POC 一条线横贯这个时段（图表的强调色，跟现价线一样），画在字母下面；初始平衡在轮廓左边一道竖线。
// - 行照足迹：从 0 价位起每 group 个最小价位一行，自动时一行至少 rowHeight 像素；行高超过 4px 时行间留 1px 缝。

/** 写得下字母：列至少多宽、行至少多高（CSS 像素）。 */
const LETTER_WIDTH = 8
const LETTER_HEIGHT = 9
/** 价值区外的透明度；色块在价值区里的透明度。 */
const OUTSIDE = 0.45
const BLOCK = 0.85
const UPPER: [number[], number[]] = [
  [79, 140, 255],
  [46, 196, 182],
]
const LOWER: [number[], number[]] = [
  [179, 136, 255],
  [255, 138, 101],
]

const colors = new Map<number, string[]>()
/** 第 block 块的颜色：A–Z 从蓝渐变到青，a–z 从紫渐变到橙。同一个不透明度的 52 种颜色只拼一次（每帧几千块，不再每块拼一个字符串）。 */
export function tpoColor(block: number, alpha: number): string {
  const at = ((block % 52) + 52) % 52
  let list = colors.get(alpha)
  if (!list) colors.set(alpha, (list = new Array<string>(52)))
  const kept = list[at]
  if (kept !== undefined) return kept
  const [from, to] = at < 26 ? UPPER : LOWER
  const t = (at % 26) / 25
  const [r, g, b] = from.map((value, k) => Math.round(value + (to[k] - value) * t))
  return (list[at] = `rgba(${r},${g},${b},${alpha})`)
}

type Memo = { key: string; first: Bar | undefined; length: number; last: Bar | undefined; profiles: TpoProfile[] }
// 按 K 线数组记住算过的轮廓。实时更新是原地改数组（数组身份不变，#1407），所以还要对第一根、根数和最后一根的对象：
// 追加一根根数变，改最后一根对象就是新的；行高、选项变了也重算。
// 实时更新只会动最后一根（改它或追加一根），所以前面的时段不用重算：只从最后一个时段的第一根起重算那一段（#1410，
// 以前每来一笔整段数据重算，10 万根时每笔 20 ms）。
const memo = new WeakMap<readonly Bar[], Memo>()

export function profilesOf(frame: Frame, tick: number, group: number): TpoProfile[] {
  const { tpo, intervalMs } = frame.options
  const key = JSON.stringify([tick, group, tpo, intervalMs])
  const kept = memo.get(frame.bars)
  const length = frame.bars.length
  const first = frame.bars[0]
  const last = frame.bars[length - 1]
  const same = kept?.key === key && kept.first === first
  if (same && kept.length === length && kept.last === last) return kept.profiles
  const tail = same && kept.length <= length ? kept.profiles[kept.profiles.length - 1]?.from : undefined
  const profiles =
    tail === undefined
      ? tpoProfiles(frame.bars, tick, group, tpo, intervalMs)
      : [...kept!.profiles.slice(0, -1), ...tpoProfiles(frame.bars, tick, group, tpo, intervalMs, tail)]
  memo.set(frame.bars, { key, first, length, last, profiles })
  return profiles
}

/** blocks（块号升序）里第一个满足 test 的下标（test 对升序的块单调：先假后真）；都不满足是 blocks.length。 */
function firstWhere(blocks: readonly number[], test: (at: number) => boolean): number {
  let low = 0
  let high = blocks.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (test(middle)) high = middle
    else low = middle + 1
  }
  return low
}

export function drawTpo(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { options, time, price } = frame
  const { dpr } = frame.layout
  const tpo = options.tpo
  const tick = footprintTick(frame)
  const reference = frame.bars[Math.min(extent.to, frame.bars.length - 1)].close
  const pxPerPrice = Math.abs(price.yOf(reference) - price.yOf(reference + tick)) / tick
  const group = tpo.rows !== null ? Math.max(1, Math.round(tpo.rows)) : autoGroup(tick, pxPerPrice, tpo.rowHeight)
  const spacing = time.barSpacing
  const rowPx = pxPerPrice * group * tick
  const letters = tpo.display === 'letters' && spacing >= LETTER_WIDTH && rowPx >= LETTER_HEIGHT
  const size = Math.min(fontSize(options.font), Math.floor(rowPx * 0.8))
  const family = options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')
  const y = (value: number) => price.yOf(value) * dpr
  /** 第 key 行：上边与高（设备像素）。 */
  const row = (key: number): [number, number] => {
    const a = y((key * group - 0.5) * tick)
    const b = y((key * group + group - 0.5) * tick)
    const top = Math.round(Math.min(a, b))
    const height = Math.round(Math.max(a, b)) - top
    return [top, Math.max(1, height - (height > 4 * dpr ? Math.round(dpr) : 0))]
  }
  const center = (key: number) => y((key * group + (group - 1) / 2) * tick)
  const cell = Math.max(1, px(spacing, dpr) - (spacing > 4 ? Math.round(dpr) : 0))
  if (letters) {
    ctx.font = `${size * dpr}px ${family}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
  }
  for (const profile of profilesOf(frame, tick, group)) {
    if (profile.to < extent.from - 1 || profile.from > extent.to + 1) continue
    const left = time.xOf(profile.from) - spacing / 2
    const right = time.xOf(profile.to) + spacing / 2
    const line = Math.max(1, Math.round(dpr))
    ctx.fillStyle = options.colors.line
    ctx.fillRect(px(left, dpr), Math.round(center(profile.poc) - line / 2), px(right, dpr) - px(left, dpr), line)
    for (const { key, blocks } of profile.rows) {
      const [top, height] = row(key)
      if (top + height < 0 || top > frame.layout.paneHeight * dpr) continue
      const inside = key >= profile.valueArea.low && key <= profile.valueArea.high
      // 只画看得见的块（两边多留一块）：一个时段能有上千块，画出画面外的白费。块按块号升序，序号和位置都单调。
      let lo: number
      let hi: number
      if (tpo.split) {
        lo = firstWhere(blocks, (at) => profile.barOf.get(blocks[at])! >= extent.from - 1)
        hi = firstWhere(blocks, (at) => profile.barOf.get(blocks[at])! > extent.to + 1)
      } else {
        lo = Math.max(0, Math.floor((0 - left) / spacing) - 1)
        hi = Math.min(blocks.length, Math.ceil((frame.layout.paneWidth - left) / spacing) + 2)
      }
      for (let k = lo; k < hi; k++) {
        const block = blocks[k]
        const x = tpo.split ? time.xOf(profile.barOf.get(block)!) - spacing / 2 : left + k * spacing
        const x0 = px(x, dpr)
        if (letters) {
          ctx.fillStyle = tpoColor(block, inside ? 1 : OUTSIDE)
          ctx.fillText(tpoLetter(block), x0 + cell / 2, top + height / 2)
        } else {
          ctx.fillStyle = tpoColor(block, inside ? BLOCK : OUTSIDE)
          ctx.fillRect(x0, top, cell, height)
        }
      }
    }
    const ib = profile.initialBalance
    if (ib) {
      const [a, aHeight] = row(ib.high)
      const [b, bHeight] = row(ib.low)
      const top = Math.min(a, b)
      ctx.fillStyle = options.colors.textMuted
      ctx.fillRect(px(left - 4, dpr), top, Math.max(1, Math.round(2 * dpr)), Math.max(a + aHeight, b + bHeight) - top)
    }
  }
}
