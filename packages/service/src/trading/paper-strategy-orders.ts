// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import type { ExecutionGateway } from '@katanaview/execution'
import {
  canon,
  dec,
  D,
  floorLot,
  strategyLeg,
  StrategyLots,
  ZERO,
  type Dec,
  type InstrumentInput,
  type Order,
  type StrategyAllocation,
} from '@katanaview/ledger'
import { rulesFor } from '@katanaview/market/rules'
import { parseRef, toInstrument } from '../exchanges/ashare/symbols.ts'
import type { Track } from './paper-track.ts'
import type { PaperInstance, PaperStrategy } from '@katanaview/market/wire/trading'
import type { PineExit, PineTarget } from '@katanaview/pine-wasm'

type Request = Parameters<ExecutionGateway['place']>[0]
type Leg = 'takeProfit' | 'stopLoss'
export type Entry = { key: number; id: string; comment: string; target: number; exits: PineExit[] }
type Place = {
  client: string
  request: Request
  reduce: boolean
  protection?: Leg
  flip?: Entry
  replacements?: Cover[]
}
type Cover = { client: string; qty: string }
type Cancel = { client: string; cancel: string; replacements?: Cover[] }
export type Action = Place | Cancel | { allocation: StrategyAllocation; replacements: Cover[] }
export type Run = {
  id: string
  input: PaperStrategy
  state: 'running' | 'stopped'
  lastAction: PaperInstance['lastAction']
  missed: number
  cursor: number
  day: string
  baseline: string
  /** 停机以后仓位也平了，累计盈亏定住。 */
  settled?: boolean
  queue: Action[]
  closePrice?: string
  frame?: PineTarget
  flips?: Record<string, Entry & { stop: string | null }>
  resume?: { key: number; long: boolean; stop: string }[]
  allocation?: StrategyAllocation
  revision?: number
  lastFill?: string
  started?: number
  track?: Track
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
type Mode = 'close' | 'offline' | 'fill' | 'protect'
export type Desired = {
  orders: Place[]
  retain: Set<string>
  dust: boolean
  allocation?: StrategyAllocation
  protectedLots: Set<number>
  reduceBy: Dec
  allowEntry: boolean
}
const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 24)
const live = (order: Order) => dec(order.qty).minus(order.filledQty)
export function cancel(run: Run, order: Order): Cancel {
  return { client: `cancel.${digest(`${order.id}:${run.cursor}:${run.revision}`)}`, cancel: order.id }
}

/** 先留下脚本仍持有的份额。只转移平旧开新可以相抵的实仓，不生成成交。 */
function assignLots(held: Holding, frame: PineTarget, unit: Dec, mode: Mode) {
  const { lots, net } = held
  if (!lots?.size || mode !== 'close' || net.times(frame.target).lte(0)) return lots
  if (frame.lots.every((plan) => lots.has(plan.key))) return lots
  const targets = new Map(frame.lots.map((l) => [l.key, unit.times(Math.abs(l.units))]))
  const assigned = new StrategyLots(lots)
  let moved = false
  for (const plan of frame.lots) {
    if (lots.has(plan.key)) continue
    let need = targets.get(plan.key)!
    let cost = ZERO
    let qty = ZERO
    for (const [key, lot] of lots) {
      const source = assigned.get(key)
      if (!source) continue
      const amount = D.min(need, source.qty.minus(targets.get(key) ?? ZERO))
      if (!amount.gt(0)) continue
      const left = source.qty.minus(amount)
      if (left.isZero()) assigned.delete(key)
      else assigned.set(key, { ...source, qty: left })
      qty = qty.plus(amount)
      cost = cost.plus(amount.times(lot.average))
      need = need.minus(amount)
      if (need.isZero()) break
    }
    if (qty.gt(0)) {
      assigned.set(plan.key, { qty, average: cost.div(qty), spent: new Map() })
      moved = true
    }
  }
  return moved ? assigned : lots
}

/** 纯投影。只读本次内核帧、账户和已确认的挂单，不写实例或台账。 */
export function desiredOrders(run: Run, held: Holding, mode: Mode, flip?: Entry): Desired {
  const desired: Desired = {
    orders: [],
    retain: new Set(),
    dust: false,
    protectedLots: new Set(),
    reduceBy: ZERO,
    allowEntry: mode === 'close' || !!flip || (mode === 'fill' && !!run.resume?.length),
  }
  const { input, frame } = run
  if (!frame) return desired
  const { account, instrument } = input
  const { net, working, spec } = held
  const unit = dec(String(input.quantity))
  const symbol = spec.kind === 'stock' ? parseRef(instrument) : null
  const stock = symbol && toInstrument(symbol, '')
  const lotRule = stock && rulesFor(stock, run.cursor)?.lot
  const step = new D(lotRule?.step ?? spec.qtyStep ?? '0')
  const tick = dec(spec.tickSize ?? '0')
  const round = (value: Dec) => floorLot(value, step, lotRule ? new D(lotRule.min) : step)
  // 断线中旧批已平、同向新批已开，即使净额相等也只能补平，不能认领错过的入场。
  const units =
    mode === 'offline'
      ? Math.min(
          Math.abs(frame.target),
          frame.lots.reduce((sum, l) => sum + (held.lots?.has(l.key) ? Math.abs(l.units) : 0), 0),
        )
      : Math.abs(frame.target)
  const target = (lotRule ? unit.times(units) : round(unit.times(units))).times(Math.sign(frame.target))
  const lots = assignLots(held, frame, unit, mode)
  if (lots && lots !== held.lots && held.last) desired.allocation = lots.snapshot(held.last.id)
  const stamp = `${run.id}:${run.cursor}:${run.revision ?? 0}`
  const align = (value: Dec, up: boolean) =>
    canon(
      tick.gt(0)
        ? value
            .div(tick)
            .integerValue(up ? D.ROUND_CEIL : D.ROUND_FLOOR)
            .times(tick)
        : value,
    )
  function want(
    key: string,
    reason: string,
    buy: boolean,
    amount: Dec,
    reduce: boolean,
    extra: { price?: Dec; stop?: Dec; group?: string; protection?: Leg; reverse?: Entry } = {},
  ) {
    const { price, stop, group, protection, reverse } = extra
    const qty = reduce && amount.eq(net.abs()) ? amount : round(amount)
    if (!qty.gt(0)) {
      desired.dust = true
      return
    }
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
    const client = `${key}.${type}.${digest(`${stamp}:${side}:${request.qty}:${request.price}:${request.stopPrice}`)}`
    desired.orders.push({
      client,
      request,
      reduce,
      ...(protection ? { protection } : {}),
      ...(reverse ? { flip: reverse } : {}),
    })
  }

  const entries = new Map<number, Order>()
  const plans = new Map<number, PineTarget['lots'][number] | PineTarget['pending'][number]>()
  for (const plan of frame.pending) plans.set(plan.key, plan)
  for (const plan of frame.lots) plans.set(plan.key, plan)
  for (const order of working) {
    const leg = strategyLeg(order.clientId)
    if (!leg) continue
    if (order.exit) {
      // 内核已投影市价平仓，实单仍可能被拒。最后一张止损留到成交。
      if (order.type === 'stop' && lots?.has(leg.key) && !plans.has(leg.key)) desired.retain.add(order.id)
    } else if (order.type === 'market') {
      if (!order.reduceOnly || (leg.kind === 'reverse' ? !net.isZero() : lots?.has(leg.key)))
        desired.retain.add(order.id)
    } else {
      entries.set(leg.key, order)
      if (mode === 'protect' && run.state === 'running') desired.retain.add(order.id)
    }
  }
  if (mode === 'close' || mode === 'offline') {
    const fresh = frame.lots.filter((l) => l.fresh)
    const next = fresh.at(-1)
    const reversing = net.times(target).lt(0)
    let left = reversing ? net.abs() : net.abs().minus(target.abs())
    if (left.gt(0)) desired.reduceBy = round(left)
    if (left.gt(0) && !working.some((o) => o.type === 'market' && o.reduceOnly && desired.retain.has(o.id))) {
      if (reversing && next && mode === 'close') {
        want(`r${next.key}`, 'close', net.lt(0), left, true, { reverse: { ...next, target: frame.target } })
      } else {
        for (const [key, lot] of lots ?? []) {
          const plan = plans.get(key)
          const excess = lot.qty.minus(plan && 'units' in plan ? unit.times(Math.abs(plan.units)) : ZERO)
          const amount = D.min(left, excess)
          if (!amount.gt(0)) continue
          want(`c${key}`, 'close', net.lt(0), amount, true)
          left = left.minus(amount)
          if (!left.gt(0)) break
        }
        if (left.gt(0)) want('c', 'close', net.lt(0), left, true)
      }
    } else if (mode === 'close' && !reversing && !left.gt(0)) {
      let need = target.abs().minus(net.abs())
      for (const lot of fresh) {
        if (need.lte(0) && !target.isZero()) break
        const amount = D.min(unit.times(Math.abs(lot.units)).minus(lots?.get(lot.key)?.qty ?? ZERO), need)
        want(`e${lot.key}`, `entry ${lot.id} ${lot.comment}`, lot.units > 0, amount, false)
        need = need.minus(amount)
      }
    }
  } else if (flip && net.isZero()) {
    want(
      `e${flip.key}`,
      `entry ${flip.id} ${flip.comment}`,
      flip.target > 0,
      D.min(unit, unit.times(Math.abs(flip.target))),
      false,
    )
  }
  if (mode !== 'protect') {
    for (const entry of frame.pending) {
      const prior = entries.get(entry.key)
      if (lots?.has(entry.key) || (mode === 'fill' && !net.isZero() && entry.long === net.gt(0))) {
        if (prior) desired.retain.add(prior.id)
        continue
      }
      const reducing = !net.isZero() && net.gt(0) !== entry.long
      // 延续在场的突破。刚在本根新报或改报的反手信号要等下一定稿确认，不能在止损这笔开仓。
      const resume =
        net.isZero() &&
        run.resume?.some((e) => e.key === entry.key && e.long === entry.long) &&
        (mode === 'close' || (mode === 'fill' && !entry.fresh))
      if (mode === 'fill' && net.isZero() && !resume) continue
      const opened = mode === 'fill' && reducing && strategyLeg(held.last?.client)?.kind === 'entry'
      if (!prior && !resume && !(entry.fresh && (mode === 'close' || opened))) continue
      if (mode === 'offline' && prior && !reducing && prior.reduceOnly) continue
      if (mode === 'offline' && prior && !!prior.reduceOnly === reducing) {
        desired.retain.add(prior.id)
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
        want(
          `${reducing ? 'r' : 'e'}${entry.key}`,
          `entry ${entry.id} ${entry.comment}`,
          entry.long,
          amount,
          reducing,
          {
            ...(entry.limit == null ? {} : { price: new D(entry.limit) }),
            ...(entry.stop == null ? {} : { stop: new D(entry.stop) }),
            ...(entry.cancel ? { group: digest(`${run.id}:${entry.cancel}`) } : {}),
            ...(reverse ? { reverse: entry } : {}),
          },
        )
    }
  }

  const buy = net.lt(0)
  for (const [key, plan] of plans) {
    const lot = lots?.get(key)
    if (!lot || net.isZero()) continue
    const distance = (ticks: number) => lot.average.plus(new D(input.tick).times(ticks).times(buy ? -1 : 1))
    const units = 'units' in plan ? Math.abs(plan.units) : 1
    if (plan.exits.some((e) => e.stop != null || e.loss != null)) desired.protectedLots.add(key)
    const remaining = { stopLoss: lot.qty, takeProfit: lot.qty }
    const allocated = { stopLoss: 0, takeProfit: 0 }
    for (const exit of plan.exits) {
      const group = digest(`${run.id}:${key}:${exit.id}`)
      const spent = lot.spent.get(group) ?? ZERO
      const limit = exit.limit != null ? new D(exit.limit) : exit.profit != null ? distance(exit.profit) : undefined
      const stop = exit.stop != null ? new D(exit.stop) : exit.loss != null ? distance(-exit.loss) : undefined
      const leg = (kind: Leg, price: Dec) => {
        // 全仓指令彼此独立，逐笔撮合共用这个批次的余额。只有分档指令分摊取整尾差。
        const full = exit.units >= units - 1e-12
        let amount = lot.qty
        if (!full) {
          allocated[kind] += exit.units
          amount =
            allocated[kind] >= units - 1e-12
              ? remaining[kind]
              : D.min(remaining[kind], round(unit.times(exit.units)).minus(spent))
          if (!amount.gt(0)) return
          remaining[kind] = remaining[kind].minus(amount)
        }
        want(`g${key}.${group}`, `exit ${exit.id}`, buy, amount, true, {
          group,
          protection: kind,
          ...(kind === 'stopLoss' ? { stop: price } : { price }),
        })
      }
      if (stop) leg('stopLoss', stop)
      if (limit) leg('takeProfit', limit)
    }
  }
  return desired
}

/** 条件和活量没变就保留原单，含已触发的部分成交单。改保护用先挂后撤。 */
export function diffOrders(run: Run, working: Order[], desired: Desired, retryStops = false): Action[] {
  const keep = new Set(desired.retain)
  const actions: Action[] = []
  const guards: Place[] = []
  const submit: Place[] = []
  const cancelEntries: Cancel[] = []
  const retire: Cancel[] = []
  const stops: Cover[] = []
  const limits: Cover[] = []
  for (const order of desired.orders) {
    const { request, reduce, protection } = order
    const family = order.client.slice(0, order.client.lastIndexOf('.') + 1)
    const current = working.find(
      (o) =>
        !keep.has(o.id) &&
        o.clientId?.startsWith(family) &&
        o.side === request.side &&
        !!o.reduceOnly === reduce &&
        (o.ocoGroupId ?? null) === (request.ocoGroupId ?? null) &&
        live(o).eq(request.qty) &&
        o.price === (request.price ?? null) &&
        o.stopPrice === (request.stopPrice ?? null),
    )
    let client = current?.clientId ?? order.client
    if (current) keep.add(current.id)
    else if (!protection) submit.push(order)
    else if (retryStops && protection === 'stopLoss') {
      // 写命令按委托号缓存拒单。只给仍缺的止损换号，保留批次、OCO 和原入场意图。
      client = family + digest(`${order.client}:${run.revision}`)
      guards.push({ ...order, client })
    } else guards.push(order)
    if (protection) {
      const required = protection === 'stopLoss' ? stops : limits
      required.push({ client, qty: request.qty })
    }
  }
  for (const old of working) {
    // 同实例的只减仓单共享可平量。只有反向普通入场需要先让位，即使日亏停机前原本要保留它。
    // 旧保护绝不让位，仍等新保护确认；脚本还要的反手由 submit 按最新目标恢复。
    if (!old.exit && !old.reduceOnly && old.side === guards[0]?.request.side) {
      actions.push(cancel(run, old))
      continue
    }
    if (keep.has(old.id)) continue
    const remove = cancel(run, old)
    if (!old.exit) cancelEntries.push(remove)
    else {
      remove.replacements = old.exit.leg === 'stopLoss' ? stops : limits
      retire.push(remove)
    }
  }
  actions.push(...guards)
  if (desired.allocation) actions.push({ allocation: desired.allocation, replacements: stops })
  actions.push(...retire, ...cancelEntries)
  for (const order of submit) {
    // 止损被拒时先不加仓或反手，纯平仓仍可执行。
    actions.push(stops.length && (!order.reduce || order.flip) ? { ...order, replacements: stops } : order)
  }
  return actions
}

export class MissingStop extends Error {}

/** 对账后只看真实在场余量。共享同批上限的止损不能累加成另一批的保护。 */
export function verifyOrders(desired: Desired, held: Holding) {
  const { net, working, lots } = held
  const side = net.gt(0) ? 'sell' : 'buy'
  const covered = new Map<number, Dec>()
  let reducing = ZERO
  let invalid: Error | undefined
  for (const order of working) {
    if (!order.exit) {
      if (order.reduceOnly && order.type === 'market' && order.side === side) reducing = reducing.plus(live(order))
      if (
        !order.reduceOnly &&
        !desired.retain.has(order.id) &&
        (!desired.allowEntry ||
          !desired.orders.some((item) => !item.reduce && order.clientId?.startsWith(item.client.split('.')[0] + '.')))
      )
        invalid ??= new Error(`unexpected entry ${order.id}`)
      continue
    }
    const leg = strategyLeg(order.clientId)
    const lot = leg && lots?.get(leg.key)
    if (!leg || leg.kind !== 'guard' || !lot || !order.reduceOnly || order.side !== side || live(order).gt(lot.qty)) {
      invalid ??= new Error(`invalid protection ${order.id}`)
      continue
    }
    if (order.exit.leg === 'stopLoss') covered.set(leg.key, (covered.get(leg.key) ?? ZERO).plus(live(order)))
  }
  for (const item of desired.orders) {
    const request = item.request
    if (item.protection === 'stopLoss') {
      const key = strategyLeg(item.client)!.key
      const price = dec(request.stopPrice!)
      if (
        !working.some(
          (o) =>
            o.exit?.leg === 'stopLoss' &&
            o.reduceOnly &&
            o.side === side &&
            o.ocoGroupId === request.ocoGroupId &&
            o.stopPrice &&
            (side === 'sell' ? dec(o.stopPrice).gte(price) : dec(o.stopPrice).lte(price)) &&
            live(o).gte(request.qty),
        )
      )
        throw new MissingStop(`missing stop ${key} ${request.qty} @ ${request.stopPrice}`)
    }
  }
  for (const key of desired.protectedLots) {
    const lot = lots?.get(key)
    if (!lot || (covered.get(key) ?? ZERO).lt(lot.qty)) throw new MissingStop(`uncovered allocation ${key}`)
  }
  if (invalid) throw invalid
  if (reducing.lt(desired.reduceBy)) throw new Error(`missing reduction ${desired.reduceBy.minus(reducing).toFixed()}`)
  let total = ZERO
  for (const lot of lots?.values() ?? []) total = total.plus(lot.qty)
  if (!total.eq(net.abs())) throw new Error('strategy allocations differ from position')
}
