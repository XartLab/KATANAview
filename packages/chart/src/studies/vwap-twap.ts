// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { source } from './moving-averages'
import { float, line, n, out, src, VIOLET } from './study-kit'
import type { Series, Source, StudyDef, StudyOutput } from './types'

const dayOf = (time: number) => Math.floor(time / 86_400_000)

// VWAP 的重置周期（#592）：照 TradingView VWAP 的 Anchor Period 与 ATAS VWAP/TWAP 的周期，先做日 / 周 / 月，都按 UTC 切；
// 周从周一 00:00 UTC 起（1970-01-01 是周四，往前挪 3 天对齐到周一）。
const VWAP_ANCHORS = [
  ['day', 'Day'],
  ['week', 'Week'],
  ['month', 'Month'],
] as const
const VWAP_BAND = 'rgba(154,111,224,0.55)'

function periodOf(anchor: unknown): (time: number) => number {
  switch (anchor) {
    case 'week':
      return (time) => Math.floor((dayOf(time) + 3) / 7)
    case 'month':
      return (time) => {
        const date = new Date(time)
        return date.getUTCFullYear() * 12 + date.getUTCMonth()
      }
    default:
      return dayOf
  }
}

/** 每个周期起点清零的 VWAP 与按成交量加权的标准差：sqrt(Σv·p² / Σv − VWAP²)，口径同 TradingView 内置 VWAP 的
 * 「Standard Deviation」带（照仓库里搬来的 `pine/vendor/standard/vwap.ts` 文件头的公式，那是它的 MIT 移植）。 */
function anchoredVwap(bars: readonly Bar[], price: readonly number[], period: (time: number) => number) {
  let current = Number.NaN
  let volume = 0
  let pv = 0
  let mean = 0
  let m2 = 0
  const vwap: Series = []
  const deviation: Series = []
  const starts: number[] = []
  bars.forEach((bar, index) => {
    if (period(bar.time) !== current) {
      if (index > 0) starts.push(index)
      current = period(bar.time)
      volume = 0
      pv = 0
      mean = 0
      m2 = 0
    }
    // West (1979) 加权递推：与 Σv·p² / Σv − VWAP² 代数等价，但高价窄幅品种不会因平方相减丢精度。
    const vol = Number.isFinite(bar.volume) && bar.volume > 0 ? bar.volume : 0
    if (vol > 0) {
      const p = price[index]
      const nextV = volume + vol
      const delta = p - mean
      const nextMean = mean + (vol / nextV) * delta
      m2 += vol * delta * (p - nextMean)
      pv += p * vol
      volume = nextV
      mean = nextMean
    }
    // 均价直接用 Σv·p / Σv（没有相减，不丢精度）；递推的 mean 只给方差用
    vwap.push(volume > 0 ? pv / volume : null)
    deviation.push(volume > 0 ? Math.sqrt(Math.max(0, m2 / volume)) : null)
  })
  return { vwap, deviation, starts }
}

export const VWAP_TWAP: StudyDef = {
  id: 'vwap-twap',
  title: 'VWAP/TWAP',
  short: 'VWAP',
  overlay: true,
  precision: null,
  inputs: [
    src('hlc3'),
    { key: 'anchor', label: 'Anchor period', type: 'enum', default: 'day', options: VWAP_ANCHORS },
    float('band1', 'Band 1 multiplier', 1, 0, 10, 0.1),
    float('band2', 'Band 2 multiplier', 2, 0, 10, 0.1),
  ],
  compute: (bars, inputs) => {
    const price = source(bars, inputs.source as Source)
    const { vwap, deviation, starts } = anchoredVwap(bars, price, periodOf(inputs.anchor))
    // 每个周期从头算，线在周期之间断开（多日分时里每天一条自己的均价线）。
    const plots = [line('vwap', 'VWAP', vwap, VIOLET, { width: 2, breaks: starts })]
    const bands: StudyOutput['bands'] = []
    for (const [index, key] of ['band1', 'band2'].entries()) {
      const mult = n(inputs, key)
      if (!(mult > 0)) continue // 倍数 0 = 关掉这条带
      const offset = (sign: number) =>
        vwap.map((value, bar) => (value === null ? null : value + sign * mult * deviation[bar]!))
      const tag = index + 1
      plots.push(
        line(`upper${tag}`, `Upper band ${tag}`, offset(1), VWAP_BAND, { breaks: starts }),
        line(`lower${tag}`, `Lower band ${tag}`, offset(-1), VWAP_BAND, { breaks: starts }),
      )
      bands.push({ upper: `upper${tag}`, lower: `lower${tag}`, color: 'rgba(154,111,224,0.06)' })
    }
    return out(plots, { bands })
  },
}
