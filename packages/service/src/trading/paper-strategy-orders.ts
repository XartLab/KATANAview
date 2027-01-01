// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import type { ExecutionGateway } from '@katanaview/execution'
import {
  canon,
  dec,
  D,
  floorLot,
  strategyLeg,
  ZERO,
  type Dec,
  type InstrumentInput,
  type Order,
  type StrategyLots,
} from '@katanaview/ledger'
import { rulesFor } from '@katanaview/market/rules'
import { parseRef, toInstrument } from '../exchanges/ashare/symbols.ts'
import type { PaperInstance, PaperStrategy } from '@katanaview/market/wire/trading'
import type { PineExit, PineTarget } from '@katanaview/pine-wasm'

type Request = Parameters<ExecutionGateway['place']>[0]
type Leg = 'takeProfit' | 'stopLoss'
type Place = { client: string; request: Request; reduce: boolean; protection?: Leg; flip?: Entry }
export type Action = Place | { client: string; cancel: string; replacements?: { client: string; qty: string }[] }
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
  revision?: number
  lastFill?: string
  expires?: number
}
export type Holding = {
  net: Dec
  lots: StrategyLots | undefined
  working: Order[]
  spec: InstrumentInput
  today: Dec | null
  last: { id: string; client: string } | undefined
}
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 24)
const live = (order: Order) => dec(order.qty).minus(order.filledQty)
export function cancel(run: Run, order: Order): Action {
  return { client: `cancel.${digest(`${order.id}:${run.cursor}:${run.revision}`)}`, cancel: order.id }
}

/** 以原始入场为单位，价格只向风险较小的一侧贴档，数量永不向上补足。 */
export function reconcile(run: Run, held: Holding, mode: 'close' | 'offline' | 'fill' | 'protect', flip?: Entry) {
  const { input, frame } = run
  if (!frame) return []
  const { account, instrument } = input
  const { net, working, spec } = held
  const unit = dec(String(input.quantity))
  const symbol = spec.kind === 'stock' ? parseRef(instrument) : null
  const stock = symbol && toInstrument(symbol, '')
  const lotRule = stock && rulesFor(stock, run.cursor)?.lot
  const step = new D(lotRule?.step ?? spec.qtyStep ?? '0')
  const tick = dec(spec.tickSize ?? '0')
  const actions: Action[] = []
  const stamp = `${run.id}:${run.cursor}:${run.revision ?? 0}`
  const entries = working.filter((o) => !o.exit && o.type !== 'market')
  const guards = working.filter((o) => o.exit)
  for (const order of working) {
    if (!order.reduceOnly || order.exit) continue
    const leg = strategyLeg(order.clientId)
    if ((leg?.kind === 'close' && !held.lots?.has(leg.key)) || (leg?.kind === 'reverse' && net.isZero()))
      actions.push(cancel(run, order))
  }
  const kept = new Set<string>()
  const replacements = new Map<string, { client: string; qty: string }[]>()
  const round = (value: Dec) => floorLot(value, step, lotRule ? new D(lotRule.min) : step)
  const target = (lotRule ? unit.times(Math.abs(frame.target)) : round(unit.times(Math.abs(frame.target)))).times(
    Math.sign(frame.target),
  )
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
    const qty = reduce && amount.eq(net.abs()) ? amount : round(amount)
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
      !!current.reduceOnly === reduce &&
      (current.ocoGroupId ?? null) === (group ?? null) &&
      live(current).eq(qty) &&
      current.price === (request.price ?? null) &&
      current.stopPrice === (request.stopPrice ?? null)
    ) {
      kept.add(current.id)
      return current.clientId!
    }
    const client = family + digest(`${stamp}:${side}:${request.qty}:${request.price}:${request.stopPrice}`)
    actions.push({
      client,
      request,
      reduce,
      ...(protection ? { protection } : {}),
      ...(reverse ? { flip: reverse } : {}),
    })
    return client
  }

  function open(entry: Entry) {
    const need = unit.times(Math.abs(entry.target)).minus(net.abs())
    if (need.gt(0))
      place(`e${entry.key}`, `entry ${entry.id} ${entry.comment}`, entry.target > 0, D.min(unit, need), false)
  }
  if (mode === 'close' || mode === 'offline') {
    const fresh = frame.lots.filter((l) => l.fresh)
    const next = fresh.at(-1)
    const reversing = net.times(target).lt(0)
    const toClose = reversing ? net.abs() : net.abs().minus(target.abs())
    if (toClose.gt(0) && !working.some((o) => o.type === 'market' && o.reduceOnly)) {
      const reverse = reversing && next && mode === 'close' ? { ...next, target: frame.target } : undefined
      if (reverse)
        place(`r${reverse.key}`, 'close', net.lt(0), toClose, true, undefined, undefined, undefined, undefined, reverse)
      else {
        let left = toClose
        for (const [key, lot] of held.lots ?? []) {
          const wanted = frame.lots.find((l) => l.key === key)
          const excess = lot.qty.minus(wanted ? unit.times(Math.abs(wanted.units)) : ZERO)
          if (!excess.gt(0)) continue
          const amount = D.min(left, excess)
          place(`c${key}`, 'close', net.lt(0), amount, true)
          left = left.minus(amount)
          if (!left.gt(0)) break
        }
        if (left.gt(0)) place('c', 'close', net.lt(0), left, true)
      }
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
  if (mode !== 'protect' && (mode !== 'fill' || !net.isZero())) {
    for (const entry of frame.pending) {
      const prior = entries.find((o) => strategyLeg(o.clientId)?.key === entry.key)
      if (held.lots?.has(entry.key) || (mode === 'fill' && entry.long === net.gt(0))) {
        if (prior) kept.add(prior.id)
        continue
      }
      const reducing = !net.isZero() && net.gt(0) !== entry.long
      const convertToClose = reducing && prior && !prior.reduceOnly
      if ((!entry.fresh || mode === 'offline') && !convertToClose) {
        if (prior && !!prior.reduceOnly === reducing) kept.add(prior.id)
        continue
      }
      const future = unit.times(entry.target)
      const reverse = reducing && net.times(future).lt(0)
      const amount = reducing
        ? reverse
          ? net.abs()
          : net.abs().minus(future.abs())
        : D.min(unit, future.abs().minus(net.abs()))
      if (amount.gt(0))
        place(
          `${reducing ? 'r' : 'e'}${entry.key}`,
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
    for (const old of entries) if (!kept.has(old.id)) actions.unshift(cancel(run, old))
  }

  const buy = net.lt(0)
  const projected = new Set<number>()
  for (const [key, lot] of held.lots ?? []) {
    const plan = frame.lots.find((l) => l.key === key) ?? frame.pending.find((e) => e.key === key)
    // 核已投影市价平仓，但实单可能被拒。保留该批最后的止损，直到真实平仓。
    if (!plan) continue
    projected.add(key)
    const distance = (ticks: number) => lot.average.plus(new D(input.tick).times(ticks).times(buy ? -1 : 1))
    const units = 'units' in plan ? Math.abs(plan.units) : 1
    const remaining = { stopLoss: lot.qty, takeProfit: lot.qty }
    const allocated = { stopLoss: 0, takeProfit: 0 }
    for (const exit of plan.exits) {
      const group = digest(`${run.id}:${key}:${exit.id}`)
      const spent = lot.spent.get(group) ?? ZERO
      const limit = exit.limit != null ? new D(exit.limit) : exit.profit != null ? distance(exit.profit) : undefined
      const stop = exit.stop != null ? new D(exit.stop) : exit.loss != null ? distance(-exit.loss) : undefined
      const leg = (kind: Leg, price: Dec) => {
        allocated[kind] += exit.units
        const final = allocated[kind] >= units - 1e-12
        const amount = final ? remaining[kind] : D.min(remaining[kind], round(unit.times(exit.units)).minus(spent))
        if (!amount.gt(0)) return
        remaining[kind] = remaining[kind].minus(amount)
        const client = place(
          `g${key}.${group}`,
          `exit ${exit.id}`,
          buy,
          amount,
          true,
          kind === 'takeProfit' ? price : undefined,
          kind === 'stopLoss' ? price : undefined,
          group,
          kind,
        )
        if (!client) return
        const slot = `${key}.${kind}`
        const required = replacements.get(slot) ?? []
        required.push({ client, qty: canon(amount) })
        replacements.set(slot, required)
      }
      if (stop) leg('stopLoss', stop)
      if (limit) leg('takeProfit', limit)
    }
  }
  for (const old of guards) {
    if (kept.has(old.id)) continue
    const key = strategyLeg(old.clientId)?.key
    if (key != null && held.lots?.has(key) && !projected.has(key) && old.type === 'stop') continue
    const required = replacements.get(`${key}.${old.exit!.leg}`)
    actions.push({ ...cancel(run, old), ...(required ? { replacements: required } : {}) })
  }
  return actions
}
