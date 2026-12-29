// SPDX-License-Identifier: AGPL-3.0-only
import { createGateway, type GatewayResult, type RawPrint } from '@katanaview/execution'
import * as ledgerApi from '@katanaview/ledger'
import { createLedger, createMemoryPort, dec, type Dec, type Order, type InstrumentInput } from '@katanaview/ledger'
import { createPaper } from '../packages/service/src/trading/paper.ts'
import { loadSpecs, type ReplayScope } from '../packages/service/src/trading/venues.ts'
import { ashareSpecFor } from '../packages/service/src/exchanges/qmt/spec.ts'
import { fill, type Book, type Market, type Rest } from '../packages/execution/src/testing/order-book-model.ts'

export type Seed = Market & Book
export const live = (r: { state: string }) => r.state === 'working' || r.state === 'partial'
export const guard = (o: Order) => !!o.exit || !!o.parentId || /^(oco|bracket):/.test(o.exchangeOrderId ?? '')
export const day = 86400000
const start = Date.UTC(2025, 2, 10, 2)
const specs = new Map<string, InstrumentInput>()

// knows() 也认识终态单。只在同步提交时旁观 slots 的第一次写入，后续直接读取同一张表（含事务回滚）。
type Slot = {
  state: string
  session: number
  order: { id: string; qty: Dec; filled: Dec; limit: Dec | null; stop: Dec | null; seq: number; activeFrom: number }
}
function observe<T>(run: () => T, capture: (slots: ReadonlyMap<string, Slot>) => void) {
  const original = Map.prototype.set
  Map.prototype.set = function (key, value) {
    const result = original.call(this, key, value)
    if (value?.order?.id === key && value?.session === 1 && value.order.seq !== undefined) capture(this)
    return result
  }
  try {
    return run()
  } finally {
    Map.prototype.set = original
  }
}
export async function lab(seed: Seed) {
  const { ref, kind, hedge } = seed
  const stock = kind === 'stock'
  let now = start,
    serial = 0,
    fail = 0,
    failures = 0
  const newId = () => `r${++serial}`
  const clock = () => now
  const scope = {
    clock: { now: clock },
    sources: { list: () => [{ id: 't', venues: [ref.split('.').at(-1)] }] },
    resolve: () => ({
      directory: () => ({
        instruments: [
          {
            ref,
            base: 'BTC',
            quote: 'USDT',
            product: kind === 'linear' ? 'perp' : 'spot',
            tickSize: 0.01,
            qtyStep: seed.step,
            minQty: seed.min,
          },
        ],
      }),
      subscribeQuotes: (_: string[], push: (quotes: Map<string, unknown>) => void) => {
        push(new Map([[ref, { prevClose: 10, last: 10 }]]))
        return () => {}
      },
    }),
  } as unknown as ReplayScope
  const { rules, feed } = createPaper(scope, ['t'], (id) => id === ref)
  const unquote = feed.tape(ref, () => {})
  if (!specs.has(ref)) {
    const value = stock ? ashareSpecFor(ref) : (await loadSpecs(scope, ['t'])).get(ref)
    if (!value) throw Error(`missing spec ${ref}`)
    specs.set(ref, value)
  }
  const spec = specs.get(ref)!
  const ledger = createLedger({ open: async () => createMemoryPort(), now: clock, newId })
  await ledger.ready
  const write = ledger.claimAdapter('order-lab')
  const data = ledger.snapshot()
  let send: (prints: RawPrint[]) => void = () => {
    throw Error('no subscription')
  }
  let slots: ReadonlyMap<string, Slot> | undefined
  let submitOnly = false
  const refuse = () => {
    if (fail <= 0 || --fail !== 0) return
    failures++
    return { ok: false, code: 'venue', message: { id: 'test.reject', message: 'injected' } } as const
  }
  const gateway = createGateway({
    ledger,
    newId,
    wallNow: clock,
    riskPollMs: 0,
    specFor: () => spec,
    storage: { getItem: () => null, setItem: () => {} },
    replay: {
      current: () => null,
      subscribe: () => () => {},
      tape: () => () => {},
      bars: () => () => {},
      fidelity: () => 'tick',
    },
    paper: {
      rules,
      feed: {
        now: clock,
        tape: (_, push) => {
          send = push
          return () => {}
        },
      },
    },
    decorateVenue: (v) =>
      v.source !== 'paper'
        ? v
        : {
            ...v,
            submit: (o, a) =>
              refuse() ??
              (slots
                ? v.submit(o, a)
                : observe(
                    () => v.submit(o, a),
                    (map) => {
                      slots = map
                    },
                  )),
            amend: (id, p) => (!submitOnly && refuse()) || v.amend(id, p),
          },
  })
  const opened = gateway.openPaperAccount({
    name: 'rules',
    market: stock ? 'ashare' : 'crypto',
    initialCash: '100000000',
  })
  if (!opened.ok || !opened.id) throw Error(JSON.stringify(opened))
  const account = opened.id
  if (hedge) {
    const changed = write({ type: 'account.update', account, patch: { positionMode: 'hedge' } })
    if (!changed.ok) throw Error(JSON.stringify(changed))
  }
  const inserted = write({ type: 'instrument.upsert', spec })
  if (!inserted.ok) throw Error(JSON.stringify(inserted))
  for (const [qty, side, time] of [
    [seed.long - seed.today, 'buy', now - 3 * day],
    [seed.today, 'buy', now - 1000],
    [seed.short, 'sell', now - 3 * day],
  ] as const) {
    if (!qty) continue
    const r = write({
      type: 'trade.add',
      account,
      trades: [
        {
          instrument: ref,
          side,
          qty: String(qty),
          price: '10',
          time,
          ...(hedge ? { positionSide: side === 'buy' ? 'long' : 'short', effectHint: 'open' } : {}),
        },
      ],
    })
    if (!r.ok) throw Error(JSON.stringify(r))
  }
  gateway.check({ account, instrument: ref, type: 'limit', side: 'buy', price: '10', qty: String(seed.min) })
  send([{ id: 'open', price: 10, amount: 1000, time: now, side: 'unknown' }])
  now += 100
  const orders = () => [...data.orders.values()].filter(live)
  const venue = () =>
    [...(slots?.values() ?? [])]
      .filter(live)
      .map(({ state, order: o }) => [
        o.id,
        state,
        String(o.qty),
        String(o.filled),
        String(o.limit),
        String(o.stop),
        o.seq,
        o.activeFrom,
      ])
  const rows = (): Rest[] =>
    orders().map((o) => ({
      id: o.id,
      side: o.side,
      qty: +o.qty,
      filled: +o.filledQty,
      price: o.price === null ? undefined : +o.price,
      stop: o.stopPrice === null ? undefined : +o.stopPrice,
      reduce: o.reduceOnly,
      protection: guard(o),
      group: o.exchangeOrderId?.startsWith('oco:') ? o.exchangeOrderId.slice(4) : (o.parentId ?? undefined),
      parent: o.parentId && ledger.orderById(o.parentId)?.side !== o.side ? o.parentId : undefined,
    }))
  const book: Book = { long: seed.long, short: seed.short, today: seed.today }
  let processed = data.trades.size
  function settle() {
    const trades = [...data.trades.values()].slice(processed)
    processed += trades.length
    for (const t of trades) {
      const o = t.orderId ? ledger.orderById(t.orderId) : undefined
      fill(seed, book, t.side, +t.qty, !!o?.reduceOnly)
    }
    return trades
  }
  let last = 10
  return {
    gateway,
    ledger,
    data,
    account,
    orders,
    rows,
    book,
    venue,
    settle,
    panelBalance() {
      const api = ledgerApi as typeof ledgerApi & {
        liveSellBalance?: (held: Dec, orders: Order[], id: string, ref: string) => Dec
      }
      return api.liveSellBalance?.(dec(String(book.long)), orders(), account, ref).toFixed()
    },
    get last() {
      return last
    },
    print(price: number, amount: number, side: RawPrint['side']) {
      now += 100
      last = price
      send([{ id: String(now), time: now, price, amount, side }])
    },
    next() {
      do {
        now += day
      } while ([0, 6].includes(new Date(now).getUTCDay()))
      book.today = 0
    },
    run(index: number, action: () => GatewayResult, onlySubmit = false) {
      submitOnly = onlySubmit
      fail = index
      const n = failures
      const result = action()
      fail = 0
      return { result, injected: n !== failures }
    },
    dispose() {
      gateway.dispose()
      ledger.close()
      unquote()
    },
  }
}
export type Lab = Awaited<ReturnType<typeof lab>>
