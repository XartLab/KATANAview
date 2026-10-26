// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { pocIndex, profileRows, valueArea } from './profile'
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

export function dynamicLevelsChannel(bars: readonly Bar[], inputs: StudyInputs, env: StudyEnv): StudyOutput {
  const period = Math.max(1, Math.round(Number(inputs.period) || 0))
  const mode = String(inputs.mode)
  const poc: Series = bars.map(() => null)
  const vah: Series = bars.map(() => null)
  const val: Series = bars.map(() => null)
  if (env.tick > 0)
    for (let index = period; index < bars.length; index++) {
      const rows = profileRows(bars, index - period, index - 1, env.tick, 1)
      const count = rows.price.length
      if (count === 0) continue
      const first = rows.price[0]
      const size = Math.round((rows.price[count - 1] - first) / env.tick) + 1
      if (size > MAX_ROWS) continue
      // 补成连续的行（没成交的行是 0），价值区才是按最小价位一行一行扩。
      const volume = new Float64Array(size)
      const delta = new Float64Array(size)
      for (let k = 0; k < count; k++) {
        const at = Math.round((rows.price[k] - first) / env.tick)
        volume[at] = rows.volume[k]
        delta[at] = rows.buy[k] - rows.sell[k]
      }
      const pocAt = modePoc(volume, delta, mode)
      const area = valueArea(volume, SHARE, STEP, pocAt)
      if (!area) continue
      const price = (at: number) => first + at * env.tick
      poc[index] = price(pocAt)
      // 行起价是格子底；价值区的上沿是最高那一行的价位，下沿是最低那一行的价位（跟足迹、成交量分布的价值区线同一个口径）。
      vah[index] = price(area.high)
      val[index] = price(area.low)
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
  title: '动态价位通道（Dynamic Levels Channel）',
  short: 'DLC',
  overlay: true,
  precision: null,
  needs: 'trades',
  inputs: [
    {
      key: 'mode',
      label: '计算方式',
      type: 'enum',
      default: 'volume',
      options: [
        [MODES[0], '成交量'],
        [MODES[1], '正 Delta'],
        [MODES[2], '负 Delta'],
        [MODES[3], 'Delta（绝对值）'],
      ],
    },
    { key: 'period', label: '周期（根）', type: 'int', default: 40, min: 1, max: 5000 },
  ],
  compute: dynamicLevelsChannel,
}
