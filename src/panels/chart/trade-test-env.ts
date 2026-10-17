// SPDX-License-Identifier: AGPL-3.0-only
import { createGateway, type ExecutionGateway } from '../../execution'
import { createFakeReplayPort } from '../../execution/test-port'
import type { InstrumentInput } from '../../ledger/actions'
import { createLedger, type Ledger } from '../../ledger/ledger-store'
import { createMemoryPort } from '../../ledger/port'
import { T0 } from '../../ledger/test-data'
import type { Order, Trade } from '../../ledger/types'

// 图上交易的测试环境（#253）：真的台账与 Gateway，回放来源是测试自己放的逐笔成交（execution/test-port）。只给测试用。

export const PERP = 'PERP@t'
const SPEC: InstrumentInput = {
  ref: PERP,
  kind: 'linear',
  base: 'P',
  quote: 'USDT',
  tickSize: '1',
  contractSize: '1',
  qtyStep: '0',
}
export const START = T0 + 1000
export const t = (ms: number) => START + ms

export async function tradeEnv() {
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * 3600_000,
  })
  await ledger.ready
  const memory = new Map<string, string>()
  const fake = createFakeReplayPort()
  const gateway = createGateway({
    ledger,
    storage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => void memory.set(key, value) },
    replay: fake.port,
    specFor: (ref) => (ref === PERP ? SPEC : null),
  })
  fake.start(1, START)
  const opened = gateway.openReplayAccount({ name: '回放', currency: 'USDT', instrument: PERP })
  if (!opened.ok) throw new Error(opened.message)
  return { ledger, gateway, fake, account: opened.id! }
}

export const ordersOf = (ledger: Ledger) => ledger.queryAll({ kind: 'orders' }) as Order[]
export const tradesOf = (ledger: Ledger) => ledger.queryAll({ kind: 'trades' }) as Trade[]
export const place = (gateway: ExecutionGateway, account: string, request: Record<string, string>) =>
  gateway.place({ account, instrument: PERP, ...request } as Parameters<ExecutionGateway['place']>[0], 'ui')
