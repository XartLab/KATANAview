// SPDX-License-Identifier: AGPL-3.0-only
import { PRICE_VOLUME, type Bar } from '../model/types'
import { pocIndex, valueArea } from './profile'
import { emptyOutput, type Series, type StudyDef, type StudyEnv, type StudyInputs, type StudyOutput } from './types'

// 动态价位通道（照 ATAS 开源的 Technical/DynamicLevelsChannel.cs，2026-10-26 读；只照算法、默认参数与界面选项，
// 该仓库没有许可证，没有搬代码；帮助页 help.atas.net/en/support/solutions/articles/72000602381）：
// 每根柱上用「它之前的最近 period 根已收盘的柱」（不含它自己）的价位明细，按一个最小价位一行并成分布，取 POC，再从 POC 往两边
// 扩出价值区（成交量占 70%，每次比上下各 3 行，加大的那边，一样大加上面）；VAH、VAL 画线，之间填色，POC 画线。
// 计算方式：Volume 取成交量最大的行；PosDelta 取 Delta（主动买 − 主动卖）最大且为正的行；NegDelta 取 Delta 最小且为负的行；
// Delta 取 Delta 绝对值最大的行。价值区永远按成交量扩。Delta 模式没有符合的行时，那一根 POC、VAH、VAL 都空着（ATAS 是沿用上一根的 POC）。
// 前 period 根、没有最小价位、窗口里没有价位明细的柱不出值。没做：告警、信号箭头、按天数限制显示。

const COLORS = { poc: '#00ffff', edge: '#ff5a5a', fill: 'rgba(255, 90, 90, 0.1)' }
const SHARE = 0.7
const STEP = 3
/** 窗口里价位跨度的行数上限，防止最小价位设得极小时撑爆内存。 */
const MAX_ROWS = 200_000

const MODES = ['volume', 'posDelta', 'negDelta', 'delta'] as const

/** Delta 模式下选 POC 那一行（没有符合的是 -1；并列取价格最低的）。 */
function modePoc(volume: Float64Array, delta: Float64Array, mode: string): number {
  if (mode === 'volume') return pocIndex(volume)
  let best = -1
  for (let index = 0; index < delta.length; index++) {
    const value = delta[index]
    const better =
      mode === 'posDelta'
        ? value > 0 && (best < 0 || value > delta[best])
        : mode === 'negDelta'
          ? value < 0 && (best < 0 || value < delta[best])
          : value !== 0 && (best < 0 || Math.abs(value) > Math.abs(delta[best]))
    if (better) best = index
  }
  return best
}

/** 一根柱并进分布的贡献：每个价位格子（价格 ÷ 最小价位取整的下标，升序）的成交量与 Delta（主动买 − 主动卖）。 */
type Contribution = { keys: number[]; volume: number[]; delta: number[] }

function contribution(bar: Bar, inverse: number): Contribution {
  const { stride, volume: V, buyVolume: B, sellVolume: S } = PRICE_VOLUME
  const keys: number[] = []
  const volume: number[] = []
  const delta: number[] = []
  const levels = bar.priceVolumes
  if (levels)
    for (let at = 0; at < levels.length; at += stride) {
      // 同 profileRows 的取格：价位升序，同一格的挨着，合并成一项。
      const key = Math.round(levels[at] * inverse)
      if (keys.length > 0 && keys[keys.length - 1] === key) {
        volume[volume.length - 1] += levels[at + V]
        delta[delta.length - 1] += levels[at + B] - levels[at + S]
      } else {
        keys.push(key)
        volume.push(levels[at + V])
        delta.push(levels[at + B] - levels[at + S])
      }
    }
  return { keys, volume, delta }
}

export function dynamicLevelsChannel(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  const period = Math.max(1, Math.round(Number(inputs.period) || 0))
  const mode = String(inputs.mode)
  const poc: Series = bars.map(() => null)
  const vah: Series = bars.map(() => null)
  const val: Series = bars.map(() => null)
  if (env.tick > 0) {
    const inverse = 1 / env.tick
    const places = Math.max(0, -Math.floor(Math.log10(env.tick) - 1e-9)) + 2
    const parts = bars.map((bar) => contribution(bar, inverse))
    // 滚动的价位聚合：新柱进窗口时加、离开的柱减；count 是有几根柱在这一格有成交，减到 0 才删，不靠量减到 0 判断（小数量会有浮点残差）。
    const sums = new Map<number, { volume: number; delta: number; count: number }>()
    const add = (part: Contribution, sign: 1 | -1) => {
      part.keys.forEach((key, k) => {
        let entry = sums.get(key)
        if (!entry) {
          entry = { volume: 0, delta: 0, count: 0 }
          sums.set(key, entry)
        }
        entry.volume += sign * part.volume[k]
        entry.delta += sign * part.delta[k]
        entry.count += sign
        if (entry.count === 0) sums.delete(key)
      })
    }
    for (let index = 0; index < bars.length; index++) {
      // 窗口是 [index − period, index − 1]：先把刚收盘的上一根加进来，再把滑出窗口的那根减掉。
      if (index >= 1) add(parts[index - 1], 1)
      if (index - period - 1 >= 0) add(parts[index - period - 1], -1)
      if (index < period || sums.size === 0) continue
      let min = Infinity
      let max = -Infinity
      for (const key of sums.keys()) {
        if (key < min) min = key
        if (key > max) max = key
      }
      const size = max - min + 1
      if (size > MAX_ROWS) continue
      // 补成连续的行（没成交的行是 0），价值区才是按最小价位一行一行扩。
      const volume = new Float64Array(size)
      const delta = new Float64Array(size)
      for (const [key, entry] of sums) {
        volume[key - min] = entry.volume
        delta[key - min] = entry.delta
      }
      const pocAt = modePoc(volume, delta, mode)
      const area = valueArea(volume, SHARE, STEP, pocAt)
      if (!area) continue
      // 最低那格的价位照 profileRows 的写法取整到最小价位的小数位，再往上按最小价位加。
      const first = Number((min * env.tick).toFixed(places))
      const price = (at: number) => first + at * env.tick
      poc[index] = price(pocAt)
      // 行起价是格子底；价值区的上沿是最高那一行的价位，下沿是最低那一行的价位（跟足迹、成交量分布的价值区线同一个口径）。
      vah[index] = price(area.high)
      val[index] = price(area.low)
    }
  }
  const line = (key: string, title: string, values: Series, color: string) => ({
    key,
    title,
    kind: 'line' as const,
    values,
    color,
    width: 2,
  })
  return {
    ...emptyOutput(),
    plots: [
      line('vah', 'VAH', vah, COLORS.edge),
      line('val', 'VAL', val, COLORS.edge),
      line('poc', 'POC', poc, COLORS.poc),
    ],
    bands: [{ upper: 'vah', lower: 'val', color: COLORS.fill }],
  }
}

export const DYNAMIC_LEVELS_CHANNEL: StudyDef = {
  id: 'dynamic-levels-channel',
  title: 'Dynamic Levels Channel',
  short: 'DLC',
  overlay: true,
  precision: null,
  needs: 'trades',
  inputs: [
    {
      key: 'mode',
      label: 'Calculate by',
      type: 'enum',
      default: 'volume',
      options: [
        [MODES[0], 'Volume'],
        [MODES[1], 'Positive Delta'],
        [MODES[2], 'Negative Delta'],
        [MODES[3], 'Delta (absolute)'],
      ],
    },
    { key: 'period', label: 'Period (bars)', type: 'int', default: 40, min: 1, max: 5000 },
  ],
  compute: dynamicLevelsChannel,
}
