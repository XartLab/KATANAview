// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import type { ExecutionGateway } from '@katanaview/execution'
import { canon, dec, D, ZERO, type Dec, type InstrumentInput, type Order } from '@katanaview/ledger'
import type { PaperInstance, PaperStrategy } from '@katanaview/market/wire/trading'
import type { PineExit, PineTarget } from '@katanaview/pine-wasm'

type Request = Parameters<ExecutionGateway['place']>[0]
type Leg = 'takeProfit' | 'stopLoss'
type Place = { client: string; request: Request; reduce: boolean; protection?: Leg; flip?: Entry }
export type Action = Place | { client: string; cancel: string; replacement?: string }
type Entry = { key: number; id: string; comment: string; target: number; exits: PineExit[] }
export type Run = {
  id: string
  input: PaperStrategy
  state: 'running' | 'stopped'
  lastAction: PaperInstance['lastAction']
  missed: number
  cursor: number
  day: string
  baseline: string
  queue: Action[]
  closePrice?: string
  frame?: PineTarget
  flips?: Record<string, Entry>
  spent?: Record<string, string>
  revision?: number
  lastFill?: string
  expires?: number
  entered?: number
}
export type Holding = { net: Dec; average: string | null; working: Order[]; spec: InstrumentInput; today: Dec | null }
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 24)
const live = (order: Order) => dec(order.qty).minus(order.filledQty)
export function cancel(run: Run, order: Order): Action {
  return { client: `cancel.${digest(`${order.id}:${run.cursor}:${run.revision}`)}`, cancel: order.id }
}

/** 以原始入场为单位，价格只向风险较小的一侧贴档，数量永不向上补足。 */
export function reconcile(run: Run, held: Holding, mode: 'close' | 'offline' | 'fill', flip?: Entry) {
  const { input, frame } = run
  if (!frame) return []
  const { account, instrument } = input
  const { net, working, spec } = held
  const unit = dec(String(input.quantity))
  const step = dec(spec.qtyStep ?? '0')
  const tick = dec(spec.tickSize ?? '0')
  const actions: Action[] = []
  const stamp = `${run.id}:${run.cursor}:${run.revision ?? 0}`
  const entries = working.filter((o) => !o.reduceOnly && !o.exit)
  const guards = working.filter((o) => o.reduceOnly && o.type !== 'market' && !run.flips?.[o.clientId ?? ''])
  const kept = new Set<string>()
  const replacement = new Map<string, string>()
  const round = (value: Dec) => (step.gt(0) ? value.div(step).integerValue(D.ROUND_FLOOR).times(step) : value)
  const target = round(unit.times(Math.abs(frame.target))).times(Math.sign(frame.target))
  function place(
    key: string,
    reason: string,
    buy: boolean,
    amount: Dec,
    reduce: boolean,
    price?: Dec,
    stop?: Dec,
    group?: string,
    protection?: Leg,
    reverse?: Entry,
  ) {
    const qty = round(amount)
    if (!qty.gt(0)) {
      run.lastAction = /*i18n*/ { id: 'service.paper.dust', message: '数量按步长取整后为零，未下单' }
      return
    }
    const align = (value: Dec, up: boolean) =>
      canon(
        tick.gt(0)
          ? value
              .div(tick)
              .integerValue(up ? D.ROUND_CEIL : D.ROUND_FLOOR)
              .times(tick)
          : value,
      )
    const type = price ? (stop ? 'stop_limit' : 'limit') : stop ? 'stop' : 'market'
    const side = buy ? 'buy' : 'sell'
    const request: Request = {
      account,
      instrument,
      side,
      type,
      qty: canon(qty),
      comment: `${input.name} · ${new Date(run.cursor).toISOString()} · ${reason}`.trim().slice(0, 400),
      ...(reduce ? { reduceOnly: true } : {}),
      ...(price ? { price: align(price, protection ? buy : !buy) } : {}),
      ...(stop ? { stopPrice: align(stop, !buy) } : {}),
      ...(group ? { ocoGroupId: group } : {}),
    }
    const family = `${key}.${type}.`
    const current = working.find((o) => o.clientId?.startsWith(family) && o.side === side)
    if (
      current &&
      live(current).eq(qty) &&
      current.price === (request.price ?? null) &&
      current.stopPrice === (request.stopPrice ?? null)
    ) {
      kept.add(current.id)
      return
    }
    const client = family + digest(`${stamp}:${side}:${request.qty}:${request.price}:${request.stopPrice}`)
    actions.push({
      client,
      request,
      reduce,
      ...(protection ? { protection } : {}),
      ...(reverse ? { flip: reverse } : {}),
    })
    if (current && protection) replacement.set(current.id, client)
  }

  function open(entry: Entry) {
    const need = unit.times(Math.abs(entry.target)).minus(net.abs())
    if (need.gt(0))
      place(`e${entry.key}`, `entry ${entry.id} ${entry.comment}`, entry.target > 0, D.min(unit, need), false)
  }
  if (mode !== 'fill') {
    const fresh = frame.lots.filter((l) => l.fresh)
    const next = fresh.at(-1)
    const reversing = net.times(target).lt(0)
    const toClose = reversing ? net.abs() : net.abs().minus(target.abs())
    if (toClose.gt(0) && !working.some((o) => o.type === 'market' && o.reduceOnly)) {
      const reverse = reversing && next && mode === 'close' ? { ...next, target: frame.target } : undefined
      place('c', 'close', net.lt(0), toClose, true, undefined, undefined, undefined, undefined, reverse)
    } else if (mode === 'close' && !reversing && !toClose.gt(0)) {
      let left = target.abs().minus(net.abs())
      for (const lot of fresh) {
        if (left.lte(0) && !target.isZero()) break
        const amount = D.min(unit.times(Math.abs(lot.units)), left)
        place(`e${lot.key}`, `entry ${lot.id} ${lot.comment}`, lot.units > 0, amount, false)
        left = left.minus(amount)
      }
    }
  } else if (flip && net.isZero()) open(flip)
  if (mode !== 'fill' || (!net.isZero() && run.entered != null)) {
    for (const entry of frame.pending) {
      const key = `e${entry.key}`
      const prior = working.find((o) => o.clientId?.startsWith(`${key}.`))
      if (entry.key === run.entered || (mode === 'fill' && entry.long === net.gt(0))) {
        if (prior) kept.add(prior.id)
        continue
      }
      if (!entry.fresh || mode === 'offline') {
        if (prior) kept.add(prior.id)
        continue
      }
      const future = unit.times(entry.target)
      const reducing = !net.isZero() && net.gt(0) !== entry.long
      const reverse = reducing && net.times(future).lt(0)
      const amount = reducing
        ? reverse
          ? net.abs()
          : net.abs().minus(future.abs())
        : D.min(unit, future.abs().minus(net.abs()))
      if (amount.gt(0))
        place(
          key,
          `entry ${entry.id} ${entry.comment}`,
          entry.long,
          amount,
          reducing,
          entry.limit == null ? undefined : new D(entry.limit),
          entry.stop == null ? undefined : new D(entry.stop),
          entry.cancel ? digest(`${run.id}:${entry.cancel}`) : undefined,
          undefined,
          reverse ? entry : undefined,
        )
    }
    for (const old of working)
      if (old.type !== 'market' && (entries.includes(old) || run.flips?.[old.clientId ?? '']) && !kept.has(old.id))
        actions.unshift(cancel(run, old))
  }

  if (!net.isZero() && held.average) {
    const buy = net.lt(0)
    const distance = (ticks: number) => dec(held.average!).plus(new D(input.tick).times(ticks).times(buy ? -1 : 1))
    const candidates = [
      ...frame.lots.filter((l) => l.units > 0 !== buy),
      ...frame.pending.filter((e) => e.key === run.entered && e.long !== buy),
    ]
    for (const lot of candidates) {
      for (const exit of lot.exits) {
        const group = digest(`${run.id}:${lot.key}:${exit.id}`)
        const left = unit.times(exit.units).minus(run.spent?.[group] ?? ZERO)
        if (!left.gt(0)) continue
        const amount = D.min(net.abs(), left)
        const limit = exit.limit != null ? new D(exit.limit) : exit.profit != null ? distance(exit.profit) : undefined
        const stop = exit.stop != null ? new D(exit.stop) : exit.loss != null ? distance(-exit.loss) : undefined
        const reason = `exit ${exit.id}`
        if (stop) place(group, reason, buy, amount, true, undefined, stop, group, 'stopLoss')
        if (limit) place(group, reason, buy, amount, true, limit, undefined, group, 'takeProfit')
      }
    }
  }
  for (const old of guards) {
    if (kept.has(old.id)) continue
    const next = replacement.get(old.id)
    if (!net.isZero() && old.type === 'stop' && !next) continue
    actions.push({ ...cancel(run, old), ...(next ? { replacement: next } : {}) })
  }
  return actions
}
