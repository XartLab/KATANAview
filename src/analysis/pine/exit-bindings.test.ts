// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { loadPine, type PineBar } from '@katanaview/pine-wasm'
import { expect, it } from 'vite-plus/test'

type Entry = { kind: 'entry'; id: string; limit: number | null; qty: number }
type Exit = { kind: 'exit'; id: string; from: string; stop: number; percent: number }
type Close = { kind: 'close'; id: string }
type Action = Entry | Exit | Close | { kind: 'cancel'; id: string }
type Step = { price: number; actions: Action[] }

function permutations(actions: Action[]): Action[][] {
  if (!actions.length) return [[]]
  return actions.flatMap((first) => permutations(actions.filter((a) => a !== first)).map((rest) => [first, ...rest]))
}

function scenario(seed: number, exits: boolean): Step[] {
  const seedIndex = seed
  const pick = (n: number) => Math.floor(((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) * n)
  const steps: Step[] = Array.from({ length: 16 }, () => ({
    price: 7 + pick(6),
    actions: Array.from({ length: 1 + pick(3) }, (): Action => {
      const id = pick(2) ? 'A' : 'B'
      const kind = pick(exits ? 10 : 7)
      if (kind < 4) return { kind: 'entry', id, qty: 2 + pick(5), limit: pick(2) ? 7 + pick(4) : null }
      if (kind < 6) return { kind: 'close', id: kind === 4 ? id : '' }
      if (kind === 6) return { kind: 'cancel', id: exits && pick(3) === 0 ? 'X' : id }
      return {
        kind: 'exit',
        id: pick(3) ? 'X' : 'Y',
        from: pick(2) ? id : '',
        stop: 7 + pick(4),
        percent: pick(2) ? 50 : 100,
      }
    }),
  }))
  if (exits) {
    // 每 24 个种子走遍四种指令的全部顺序。先持有 A，换仓后再穿过止损价。
    const stop = 8 + pick(3)
    const orders = permutations([
      { kind: 'close', id: '' },
      { kind: 'close', id: 'A' },
      { kind: 'exit', id: 'X', from: '', stop, percent: pick(2) ? 50 : 100 },
      { kind: 'entry', id: 'B', qty: 2 + pick(5), limit: null },
    ])
    steps.unshift(
      { price: stop + 1, actions: [{ kind: 'entry', id: 'A', qty: 2 + pick(5), limit: null }] },
      { price: stop + 1, actions: orders[(seedIndex - 1) % orders.length]! },
      { price: stop + 1, actions: [] },
      { price: stop - 1, actions: [] },
    )
  }
  return steps
}

function script(steps: Step[], onClose: boolean) {
  const command = (a: Action) => {
    switch (a.kind) {
      case 'entry':
        return `strategy.entry("${a.id}", strategy.long, qty=${a.qty}${a.limit === null ? '' : `, limit=${a.limit}`})`
      case 'exit':
        return `strategy.exit("${a.id}", "${a.from}", stop=${a.stop}, qty_percent=${a.percent})`
      case 'cancel':
        return `strategy.cancel("${a.id}")`
      case 'close':
        return a.id ? `strategy.close("${a.id}")` : 'strategy.close_all()'
    }
  }
  return (
    `//@version=6\nstrategy("random", pyramiding=50, process_orders_on_close=${onClose})\n` +
    steps
      .map(({ actions }, i) =>
        actions.length ? `if bar_index == ${i}\n    ${actions.map(command).join('\n    ')}\n` : '',
      )
      .join('')
  )
}

// 用对象引用表示同一张挂单。挂单成交后原对象转入持仓，改价只改对象里的字段。
type Lot = Entry & { bar: number; price: number }
type Protection = Exit & { covered: Set<Lot>; reduced: Set<Lot>; fresh: boolean }
type Fill = [string, number, number, number, string | null, number | null, number | null]

function reference(steps: Step[], onClose: boolean) {
  let pending: (Lot | Protection | Close)[] = []
  const open: Lot[] = []
  const closed: Fill[] = []
  const active = () => [...open, ...pending.filter((o) => o.kind === 'entry')]

  function submit(action: Action) {
    if (action.kind === 'cancel') {
      pending = pending.filter((o) => o.id !== action.id)
      return
    }
    const old = pending.find(
      (o) =>
        o.kind === action.kind &&
        o.id === action.id &&
        (o.kind !== 'exit' || (action.kind === 'exit' && action.from === o.from)),
    )
    pending = pending.filter((o) => o !== old)
    if (action.kind === 'exit') {
      const covered = new Set(active().filter((lot) => !action.from || lot.id === action.from))
      pending.push({ ...action, covered, reduced: old?.kind === 'exit' ? old.reduced : new Set(), fresh: true })
    } else if (action.kind === 'entry') {
      const lot = old?.kind === 'entry' ? old : { ...action, bar: -1, price: 0 }
      pending.push(Object.assign(lot, action))
    } else pending.push(action)
  }

  function match(bar: number, price: number, prior?: number) {
    // 记录本批每笔开仓时还持有的前序仓位。成交只记事实，不在这里改变出场指令。
    const additions = new Map<Lot, Lot[]>()
    function covers(exit: Protection, lot: Lot): boolean {
      if (exit.covered.has(lot)) return true
      const priorLots = additions.get(lot)
      return !exit.from && !!priorLots && (exit.fresh || priorLots.some((held) => covers(exit, held)))
    }
    function enter(lot: Lot) {
      additions.set(lot, open.slice())
      lot.bar = bar
      lot.price = price
      open.push(lot)
    }
    function sell(lot: Lot, id: string, qty: number) {
      closed.push([lot.id, lot.bar, lot.price, qty, id, bar, price])
      lot.qty -= qty
      if (!lot.qty) open.splice(open.indexOf(lot), 1)
    }
    const market = pending.filter((o) => o.kind === 'close' || (o.kind === 'entry' && o.limit === null))
    for (const order of market) {
      pending.splice(pending.indexOf(order), 1)
      if (order.kind === 'entry') enter(order)
      else {
        const selected = open.filter((lot) => !order.id || lot.id === order.id)
        for (const lot of selected)
          sell(lot, order.id ? `Close entry(s) order ${order.id}` : 'Close position order', lot.qty)
      }
    }
    // 每根只有一个价格。按提交顺序执行第一张可成交单，再从头找，直到本批没有可成交单。
    fill: for (;;) {
      for (const order of pending) {
        if (order.kind === 'entry' && order.limit !== null && price <= order.limit) {
          pending.splice(pending.indexOf(order), 1)
          enter(order)
          continue fill
        }
        if (order.kind !== 'exit') continue
        const lot = open.find(
          (l) =>
            covers(order, l) &&
            !order.reduced.has(l) &&
            (price <= order.stop || (prior !== undefined && l.bar < bar && prior <= order.stop)),
        )
        if (lot) {
          order.reduced.add(lot)
          sell(lot, order.id, (lot.qty * order.percent) / 100)
          continue fill
        }
      }
      break
    }
    const live = active()
    pending = pending.filter((order) => {
      if (order.kind !== 'exit') return true
      order.covered = new Set(live.filter((lot) => covers(order, lot)))
      order.fresh = false
      return order.covered.size > 0
    })
  }

  return steps.map(({ price, actions }, bar) => {
    match(bar, price, steps[bar - 1]?.price)
    actions.forEach(submit)
    if (onClose) match(bar, price)
    return [...closed, ...open.map((l): Fill => [l.id, l.bar, l.price, l.qty, null, null, null])]
  })
}

const wasm = readFileSync(new URL('../../../packages/pine-wasm/wasm/pine.wasm', import.meta.url))
for (const onClose of [false, true]) {
  it(`随机逐根核对持仓与有序成交，收盘撮合=${onClose}`, async () => {
    const pine = await loadPine(wasm)
    for (const exits of [false, true]) {
      for (let seed = 1; seed <= 48; seed++) {
        const steps = scenario(seed, exits)
        const source = script(steps, onClose)
        const bars: PineBar[] = []
        reference(steps, onClose).forEach((expected, i) => {
          const p = steps[i]!.price
          bars.push([1.7e12 + i * 60_000, p, p, p, p, 10])
          const run = pine.run({ source, bars, intervalMs: 60_000, ticker: 'T', tick: 0.01 })
          if (!run.ok || !run.strategy) throw new Error(JSON.stringify(run))
          const actual = run.strategy.trades.map((t) => [
            t.entry_id,
            t.entry_bar,
            t.entry_price,
            t.quantity,
            t.exit_id,
            t.exit_bar,
            t.exit_price,
          ])
          expect(actual, `seed=${seed}, exits=${exits}, bar=${i}`).toEqual(expected)
        })
      }
    }
  }, 30_000)
}
