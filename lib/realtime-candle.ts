import type { Candle, Timeframe } from './market-data'

export type RealtimeQuote = {
  price: number
  /** 行情源的累计成交量；缺失时必须为 undefined，不能用价格变化推算。 */
  volume?: number
  /** 行情观测时间，Unix 秒。 */
  time: number
}

export type RealtimeCandleState = {
  lastEventTime: number | null
  barTime: number | null
  cumulativeVolumeBaseline: number | null
}

export type RealtimeCandleResult = {
  candles: Candle[]
  state: RealtimeCandleState
  /** real = 当前 bar 成交量由真实累计量差得出；unknown = 本次没有真实成交量，原值不变。 */
  volumeProvenance: 'real' | 'unknown' | 'unchanged'
}

const TIMEFRAME_STEP_SEC: Record<Timeframe, number> = {
  '1D': 5 * 60,
  '5D': 30 * 60,
  '1M': 24 * 3600,
  '1Y': 24 * 3600,
}

export function createRealtimeCandleState(): RealtimeCandleState {
  return { lastEventTime: null, barTime: null, cumulativeVolumeBaseline: null }
}

function validVolume(volume: number | undefined): volume is number {
  return volume !== undefined && Number.isFinite(volume) && volume >= 0
}

/**
 * Apply one quote observation to the current candle.
 *
 * Quote volume is a session cumulative value, so the current bar uses the
 * difference from the first observation in that bar. A missing volume leaves
 * the existing candle volume untouched and is explicitly reported as unknown.
 * No volume is inferred from price movement.
 */
export function aggregateRealtimeQuote(
  candles: readonly Candle[],
  timeframe: Timeframe,
  quote: RealtimeQuote,
  previousState: RealtimeCandleState = createRealtimeCandleState(),
): RealtimeCandleResult {
  if (candles.length === 0 || !Number.isFinite(quote.price) || !Number.isFinite(quote.time)) {
    return { candles: [...candles], state: previousState, volumeProvenance: 'unchanged' }
  }

  const eventTime = Math.floor(quote.time)
  if (previousState.lastEventTime !== null && eventTime < previousState.lastEventTime) {
    return { candles: [...candles], state: previousState, volumeProvenance: 'unchanged' }
  }

  const step = TIMEFRAME_STEP_SEC[timeframe]
  const barTime = Math.floor(eventTime / step) * step
  const current = candles[candles.length - 1]
  const isSameBar = current.time === barTime
  const next = [...candles]
  let active: Candle

  if (isSameBar) {
    active = {
      ...current,
      high: Math.max(current.high, quote.price),
      low: Math.min(current.low, quote.price),
      close: quote.price,
    }
  } else if (barTime > current.time) {
    active = {
      time: barTime,
      open: quote.price,
      high: quote.price,
      low: quote.price,
      close: quote.price,
      volume: 0,
    }
    next.push(active)
  } else {
    return {
      candles: next,
      state: { ...previousState, lastEventTime: eventTime },
      volumeProvenance: 'unchanged',
    }
  }

  const observedVolume = quote.volume
  const hasVolume = validVolume(observedVolume)
  const newBar = previousState.barTime !== barTime
  let baseline = previousState.cumulativeVolumeBaseline
  let provenance: RealtimeCandleResult['volumeProvenance'] = 'unchanged'

  if (hasVolume) {
    if (newBar || baseline === null || observedVolume < baseline) baseline = observedVolume
    const currentBaseline = baseline ?? observedVolume
    active = { ...active, volume: Math.max(0, observedVolume - currentBaseline) }
    provenance = 'real'
  } else if (!isSameBar) {
    // A new bar without a volume observation is not allowed to inherit or fake
    // the previous bar's volume. Keep it explicitly at zero until real volume arrives.
    active = { ...active, volume: 0 }
    baseline = null
    provenance = 'unknown'
  } else {
    // Missing volume on an existing bar leaves its last known value untouched.
    provenance = 'unknown'
  }

  next[next.length - 1] = active
  return {
    candles: next,
    state: {
      lastEventTime: eventTime,
      barTime,
      cumulativeVolumeBaseline: baseline,
    },
    volumeProvenance: provenance,
  }
}
