/**
 * AlphaTrend — example custom indicator.
 *
 * The two phases of a custom indicator:
 *   compute(ohlcv, params) — pure function, runs when data or params change.
 *     Return any plain object cached and forwarded to render.
 *   render(draw, computed, ohlcv) — runs every frame. Use engine-backed
 *     draw.* helpers only. Keep it cheap.
 *
 * Usage:
 *   import { registerAlphaTrend } from './indicators/alphaTrend.js'
 *   const id = registerAlphaTrend(bridge, { period: 14, coef: 1 })
 *   bridge.setIndicatorEnabled(id, false)
 *   bridge.updateIndicatorParams(id, { period: 21, coef: 1.5 })
 *   bridge.removeIndicator(id)
 */

const DEFAULTS = {
  period:      14,
  coef:        1.0,
  upColor:     '#26a69a',
  downColor:   '#ef5350',
  lineWidth:   1.8,
  showSignals: true,
}

export function registerAlphaTrend(bridge, params = {}) {
  return bridge.addIndicator({
    name: 'AlphaTrend',
    params: { ...DEFAULTS, ...params },

    compute(ohlcv, params) {
      const { open, high, low, close, length } = ohlcv
      const empty = { trend: [], buys: [], sells: [] }
      if (length < params.period + 2) return empty

      const atr = simpleATR(high, low, close, params.period)
      const trend = new Array(length).fill(NaN)

      for (let i = 0; i < length; i++) {
        const a = atr[i]
        if (!Number.isFinite(a)) continue
        const upT   = low[i]  - params.coef * a
        const downT = high[i] + params.coef * a
        const bullishBar = close[i] >= open[i]
        const prev = Number.isFinite(trend[i - 1])
          ? trend[i - 1]
          : (bullishBar ? upT : downT)
        trend[i] = bullishBar
          ? Math.max(upT, prev)
          : Math.min(downT, prev)
      }

      const buys = [], sells = []
      for (let i = 3; i < length; i++) {
        const cur = trend[i], past = trend[i - 2]
        const pCur = trend[i - 1], pPast = trend[i - 3]
        if (!Number.isFinite(cur) || !Number.isFinite(past)) continue
        if (!Number.isFinite(pCur) || !Number.isFinite(pPast)) continue
        if (pCur <= pPast && cur > past) buys.push(i)
        if (pCur >= pPast && cur < past) sells.push(i)
      }

      return { trend, buys, sells }
    },

    render(draw, computed, ohlcv) {
      const { trend, buys, sells } = computed
      const n = trend.length
      if (n === 0) return
      const p = this.params
      const last = trend[n - 1]
      const prev = Number.isFinite(trend[n - 2]) ? trend[n - 2] : last
      const color = last >= prev ? p.upColor : p.downColor
      draw.seriesLine(trend, color, p.lineWidth)
      if (p.showSignals) {
        for (const i of buys)  { draw.markerUp(i, ohlcv.low[i],  p.upColor, 6) }
        for (const i of sells) { draw.markerDown(i, ohlcv.high[i], p.downColor, 6) }
      }
      draw.priceLabel(last, `AlphaTrend(${p.period})`, color, 10)
    },
  })
}

function simpleATR(high, low, close, period) {
  const len = close.length
  const atr = new Array(len).fill(NaN)
  if (len === 0) return atr
  let sumTR = 0
  for (let i = 0; i < len; i++) {
    let tr
    if (i === 0) {
      tr = high[i] - low[i]
    } else {
      const a = high[i] - low[i]
      const b = Math.abs(high[i] - close[i - 1])
      const c = Math.abs(low[i]  - close[i - 1])
      tr = a > b ? (a > c ? a : c) : (b > c ? b : c)
    }
    sumTR += tr
    if (i >= period) {
      let oldTR
      const k = i - period
      if (k === 0) {
        oldTR = high[0] - low[0]
      } else {
        const a = high[k] - low[k]
        const b = Math.abs(high[k] - close[k - 1])
        const c = Math.abs(low[k]  - close[k - 1])
        oldTR = a > b ? (a > c ? a : c) : (b > c ? b : c)
      }
      sumTR -= oldTR
    }
    if (i >= period - 1) atr[i] = sumTR / period
  }
  return atr
}
