// SPDX-License-Identifier: AGPL-3.0-only
import {
  createLedger,
  createMemoryPort,
  type Account,
  type InstrumentInput,
  type LedgerPort,
  type Order,
} from '@katanaview/ledger'
import { why } from '@katanaview/ledger/testing'
import { createGateway } from '../gateway.ts'
import { createFakeReplayPort } from '../test-port.ts'
import type { OrderRequest, Venue, VenueOrderIn, VenueUpdate } from '../types.ts'

export const SPOT = 'C1USDT'
const SPEC: InstrumentInput = {
  ref: SPOT,
  kind: 'spot',
  base: 'C1',
  quote: 'USDT',
  tickSize: '0.1',
  contractSize: '1',
  qtyStep: '0',
}
export const T0 = Date.UTC(2026, 11, 18, 2)
const IDENTITY = { provider: 'okx', ref: 'okx:1:demo', env: 'demo', name: 'OKX 1', currency: 'USDT' } as const
export type World = { port: LedgerPort; counter: number; now: number }
export async function boot(
  world: World = { port: createMemoryPort(), counter: 0, now: T0 },
  { id = 'stub', ...limits }: { id?: string } & Pick<InstrumentInput, 'minQty' | 'qtyStep'> = {},
) {
  const spec = { ...SPEC, ...limits }
  const sent: VenueOrderIn[] = []
  let online = true
  let listener: ((update: VenueUpdate) => void) | null = null
  const ledger = createLedger({
    open: () => Promise.resolve(world.port),
    now: () => world.now,
    newId: () => `l${(world.counter += 1)}`,
  })
  await ledger.ready
  const venue = {
    id,
    source: 'sim',
    nativeBracket: true,
    check: () =>
      online ? { ok: true } : { ok: false, code: 'venue', message: { id: 'test.off', message: 'Offline' } },
    now: () => world.now,
    configure: () => {},
    submit: (input: VenueOrderIn) => {
      sent.push(input)
      return { ok: true, pending: true }
    },
    amend: () => ({ ok: true, pending: true }),
    cancel: () => ({ ok: true, pending: true }),
    restore: () => ({ ok: true }),
    knows: () => true,
    lastTime: () => world.now,
    watch: () => {},
    lastPrice: () => '100',
    dispose: () => {},
    onUpdate: (next: (update: VenueUpdate) => void) => {
      listener = next
      return () => {}
    },
  } as unknown as Venue
  const gateway = createGateway({
    ledger,
    storage: { getItem: () => null, setItem: () => {} },
    replay: createFakeReplayPort().port,
    specFor: (ref) => (ref === SPOT ? spec : ref === 'C1BTC' ? { ...spec, ref, quote: 'BTC' } : null),
    wallNow: () => world.now,
    riskPollMs: 0,
    venues: [() => venue],
  })
  const snapshot = (available?: string) =>
    gateway.reports.snapshot(IDENTITY, {
      orders: [],
      fills: [],
      positions: [],
      balances:
        available === undefined
          ? null
          : { equityUsd: '100', items: [{ ccy: 'C1', equity: '1', available, frozen: '0', equityUsd: '100' }] },
      hedge: false,
      at: world.now,
    })
  snapshot()
  const account = () => (ledger.queryAll({ kind: 'accounts' }) as Account[])[0]!.id
  const orders = () => ledger.queryAll({ kind: 'orders' }) as Order[]
  const end = (id: string, state: 'filled' | 'canceled' | 'rejected', confirmed = true, partial = '0') => {
    world.now += 100
    const { qty, side, instrument } = orders().find((order) => order.id === id)!
    const filledQty = state === 'filled' ? qty : partial
    const filled = filledQty !== '0'
    listener!({
      fills: filled
        ? [
            {
              orderId: id,
              accountId: account(),
              instrument,
              side,
              qty: filledQty,
              price: '100',
              time: world.now,
              execId: id,
              fees: [],
            },
          ]
        : [],
      orders: [{ orderId: id, state, filledQty, avgPrice: filled ? '100' : null, endedAt: world.now }],
      ...(state === 'canceled' && confirmed ? { cancelConfirmed: [id] } : {}),
    } as unknown as VenueUpdate)
  }
  const place = (request: Pick<OrderRequest, 'side'> & Partial<OrderRequest>) => {
    const placed = gateway.place({ account: account(), instrument: SPOT, type: 'market', qty: '1', ...request }, 'ui')
    if (!placed.ok) throw new Error(why(placed))
    return placed.id!
  }
  const hung = () => orders().filter((order) => order.type === 'stop' && order.state === 'working')
  const setOnline = (next: boolean) => void (online = next)
  const report = (update: VenueUpdate) => listener!(update)
  return { gateway, ledger, sent, end, place, account, orders, hung, snapshot, setOnline, report }
}
