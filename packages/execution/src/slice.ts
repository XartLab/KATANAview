// SPDX-License-Identifier: AGPL-3.0-only
import {
  canon,
  dec,
  parseDec,
  floorLot,
  D,
  ZERO,
  type Dec,
  type InstrumentSpec,
  type Side,
  type SliceMethod,
  type SlicePiece,
  type SliceRun,
  type SliceRsi,
  type IcebergTrigger,
} from '@katanaview/ledger'
import type { EngineOrder } from './matching.ts'

// OKX API v5 Place algo order，2026-12-29。比例是小数，ATAS 的百分比则按百分数输入。
const positive = (s: string) => parseDec(s)?.gt(0) === true
const integer = (s: string) => positive(s) && Number.isSafeInteger(Number(s))
export function validSlice(qty: string, m: SliceMethod, spec: InstrumentSpec, price: string | null) {
  const step = dec(spec.qtyStep)
  if (!step.gt(0) || !dec(spec.tickSize).gt(0) || !dec(qty).mod(step).isZero()) return false
  if (m.kind === 'chase')
    return (
      parseDec(m.chaseVal ?? '0')?.gte(0) === true &&
      (m.maxChaseType === undefined ? m.maxChaseVal === undefined : positive(m.maxChaseVal ?? ''))
    )
  if (m.kind === 'pullback' || m.kind === 'close_chase') return parseDec(m.offset)?.gte(0) === true
  if (!('szLimit' in m) || !positive(m.szLimit)) return false
  const limit = dec(m.szLimit)
  if (m.kind === 'smart_iceberg' && !limit.mod(step).isZero()) return false
  const size = m.kind === 'twap' ? floorLot(limit, step) : limit
  if (!size.gt(0) || size.lt(dec(spec.minQty ?? '0')) || size.gt(qty)) return false
  if (
    m.pxLimit !== undefined &&
    (!parseDec(m.pxLimit)?.gte(0) || (dec(m.pxLimit).gt(0) && (!price || !dec(price).eq(m.pxLimit))))
  )
    return false
  if (m.kind === 'twap')
    return (
      integer(m.timeInterval) &&
      (m.pxVar === undefined
        ? parseDec(m.pxSpread ?? '')?.gte(0) === true
        : m.pxSpread === undefined && !!parseDec(m.pxVar)?.gte('0.0001') && dec(m.pxVar).lte('0.01'))
    )
  return (
    integer(m.lmtOrderNumber) &&
    size.times(m.lmtOrderNumber).lte(qty) &&
    (m.triggerParams ?? []).every(
      (t) =>
        t.triggerStrategy === 'instant' ||
        (t.triggerStrategy === 'price'
          ? positive(t.triggerPx ?? '')
          : !!t.triggerCond && !!t.timeframe && !!parseDec(t.thold ?? '')?.gte(1) && dec(t.thold!).lte(100)),
    )
  )
}
export function newSlice(method: SliceMethod, qty: string, step: string, now: number): SliceRun {
  const m = method.kind === 'twap' ? { ...method, szLimit: canon(floorLot(dec(method.szLimit), dec(step))) } : method
  const endsAt =
    m.kind === 'twap'
      ? now + dec(qty).div(m.szLimit).integerValue(D.ROUND_CEIL).toNumber() * Number(m.timeInterval) * 1000
      : undefined
  return {
    method: m,
    startedAt: now,
    ...(endsAt !== undefined && Number.isSafeInteger(endsAt) ? { endsAt } : {}),
  }
}
const align = (v: Dec, tick: Dec, buy: boolean) =>
  v
    .div(tick)
    .integerValue(buy ? D.ROUND_FLOOR : D.ROUND_CEIL)
    .times(tick)
export function followPrice(m: Extract<SliceMethod, { offset: string }>, side: Side, best: Dec, tick: Dec) {
  const d =
    m.offsetMode === 'ticks'
      ? tick.times(m.offset)
      : m.offsetMode === 'percent'
        ? best.times(m.offset).div(100)
        : dec(m.offset)
  return align(side === 'buy' ? best.minus(d) : best.plus(d), tick, side === 'buy')
}

// 模拟场所只在已到达的行情上推进。按周期收盘更新 Wilder RSI，固定 14 期（OKX triggerParams）。
function nextRsi(t: IcebergTrigger, price: Dec, time: number, prev?: SliceRsi): SliceRsi {
  const bucket = Math.floor(
    time / ({ '3m': 3, '5m': 5, '15m': 15, '30m': 30, '1H': 60, '4H': 240, '1D': 1440 }[t.timeframe!] * 60000),
  )
  const close = price.toNumber()
  if (!prev) return { bucket, close, gain: 0, loss: 0, count: 0 }
  if (bucket === prev.bucket) return close === prev.close ? prev : { ...prev, close }
  const next = { ...prev, bucket, close, previous: prev.close }
  if (prev.previous === undefined) return next
  const change = prev.close - prev.previous
  const n = Math.min(++next.count, 14)
  next.gain = (prev.gain * (n - 1) + Math.max(change, 0)) / n
  next.loss = (prev.loss * (n - 1) + Math.max(-change, 0)) / n
  if (n === 14 && next.gain + next.loss > 0) next.last = (100 * next.gain) / (next.gain + next.loss)
  return next
}
function meetsRsi(t: IcebergTrigger, value: number, prev?: number) {
  const limit = Number(t.thold)
  if (t.triggerCond === 'above') return value > limit
  if (t.triggerCond === 'below') return value < limit
  return (
    prev !== undefined &&
    ((t.triggerCond !== 'cross_down' && prev <= limit && value > limit) ||
      (t.triggerCond !== 'cross_up' && prev >= limit && value < limit))
  )
}
export function simulation(run: SliceRun, order: EngineOrder, reduceOnly: boolean, step: Dec, tick: Dec) {
  let state = run
  let saved = run
  const m = run.method,
    buy = order.side === 'buy'
  function triggered(t: IcebergTrigger, index: number, price: Dec, time: number) {
    if (t.triggerStrategy === 'instant') return true
    if (t.triggerStrategy === 'price')
      return state.initialBest && dec(state.initialBest).gt(t.triggerPx!)
        ? price.lte(t.triggerPx!)
        : price.gte(t.triggerPx!)
    const prev = state.rsi?.[index]
    const next = nextRsi(t, price, time, prev)
    if (next !== prev) state = { ...state, rsi: { ...state.rsi, [index]: next } }
    return next.bucket !== prev?.bucket && next.last !== undefined && meetsRsi(t, next.last, prev?.last)
  }
  const active = () => state.piece
  const update = (change: Partial<SlicePiece>) => {
    state = { ...state, piece: { ...active()!, ...change } }
  }
  const bound = (a: Dec, b: Dec) => (buy ? D.min(a, b) : D.max(a, b))
  const offset = (v: Dec, d: Dec) => (buy ? v.plus(d) : v.minus(d))
  let initial: Dec | undefined
  return {
    needsSave(flush = false) {
      if (state === saved) return false
      // 等 RSI 时只缓存在本周期内变动的收盘价。任一条件换周期或退出时一起写。
      if (flush || !state.rsi || state.triggered || state.initialBest !== saved.initialBest) return true
      for (const index in state.rsi) {
        if (state.rsi[index]?.bucket !== saved.rsi?.[index]?.bucket) return true
      }
      return false
    },
    snapshot(live: boolean) {
      if (!live && active()?.open) update({ open: false })
      saved = state
      return state
    },
    advance(time: number, last: Dec, bid: Dec | null, ask: Dec | null) {
      if (time < order.activeFrom) return 'wait'
      const best = (buy ? bid : ask) ?? last,
        against = (buy ? ask : bid) ?? last
      initial ??= state.initialBest ? dec(state.initialBest) : best
      if (!state.initialBest) state = { ...state, initialBest: canon(initial) }

      const previous = active(),
        open = previous?.open,
        count = previous?.no ?? 0
      // 已在场的限价先参加本笔撮合，不能先跟着成交价移开。
      if (open && (buy ? last.lt(previous.price) : last.gt(previous.price))) {
        order.limit = dec(previous.price)
        order.role = 'maker'
        return 'live'
      }
      let price = best,
        qty = order.qty.minus(order.filled),
        taking = false
      if (m.kind === 'twap') {
        const size = dec(m.szLimit),
          interval = Number(m.timeInterval) * 1000,
          elapsed = time - (state.startedAt ?? time)
        if (!open && elapsed < count * interval) return 'wait'
        qty = D.min(size, qty)
        const late = elapsed >= (count + (open ? 0 : 1)) * interval
        const spread = m.pxVar ? best.times(m.pxVar) : dec(m.pxSpread!)
        price = late ? bound(against, offset(best, spread)) : best
        taking = late
      } else if (m.kind === 'smart_iceberg') {
        if (!state.triggered) {
          if (m.triggerParams?.length && !m.triggerParams.some((t, index) => triggered(t, index, last, time)))
            return 'wait'
          state = { ...state, triggered: true }
        }
        qty = floorLot(qty.div(Math.max(1, Number(m.lmtOrderNumber) - count)), step)
        taking = m.aggressiveness === 'radical' || (m.aggressiveness === 'mid' && !!open)
        price = taking ? against : best
      } else if (m.kind === 'chase') {
        if (m.maxChaseVal) {
          const max = m.maxChaseType === 'ratio' ? initial.times(m.maxChaseVal) : dec(m.maxChaseVal)
          if (best.minus(initial).abs().gte(max)) return 'cancel'
        }
        price = offset(best, (m.chaseType === 'ratio' ? best.times(m.chaseVal ?? 0) : dec(m.chaseVal ?? '0')).negated())
      } else price = followPrice(m, order.side, best, tick)
      if ('pxLimit' in m && m.pxLimit !== undefined && dec(m.pxLimit).gt(0)) price = bound(price, dec(m.pxLimit))
      price = align(price, tick, buy)
      if (!price.gt(0)) return 'wait'
      if (open && m.kind === 'twap' && !taking) price = dec(previous.price)
      const px = canon(price)
      if (open) {
        if (previous.price !== px) update({ price: px })
      } else state = { ...state, piece: { no: count + 1, qty: canon(qty), filledQty: '0', price: px, open: true } }
      order.limit = price
      order.role = taking && (buy ? price.gte(against) : price.lte(against)) ? 'taker' : 'maker'
      return 'live'
    },
    room() {
      const c = active()
      return c ? dec(c.qty).minus(c.filledQty) : ZERO
    },
    fill(qty: Dec) {
      const piece = active()!
      const filled = qty.plus(piece.filledQty)
      update({ filledQty: canon(filled), open: !filled.eq(piece.qty) })
    },
  }
}
