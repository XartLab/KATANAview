import { createStore } from '@tanstack/react-store'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createGateway } from '../../execution/gateway'
import { createFakeReplayPort, rawPrint } from '../../execution/test-port'
import type { InstrumentInput } from '../../ledger/actions'
import { utcClock } from '../../ledger/journal-clock'
import { createLedger } from '../../ledger/ledger-store'
import { createMemoryPort } from '../../ledger/port'
import { T0 } from '../../ledger/test-data'
import type { Limit } from '../../risk'
import { PanelHostContext, type PanelHost, type Prefs } from '../kit/host'
import type { PanelContext } from '../kit/types'

// 风险限额的两个面板（亏损限额、风险看板）的单测共用的测试环境：真台账 + 真 Gateway + 测试来源的回放，一个回放账户；
// 不是产品代码，只被 .test.tsx 引入。渲染成字符串，按钮点击的流程在 e2e 里测。

export const PERP = 'PERP@t'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
}
export const START = T0 + 1000

export async function mountRisk(render: (ctx: PanelContext) => ReactElement) {
  const ledger = createLedger({ open: () => Promise.resolve(createMemoryPort()), now: () => T0 + 86_400_000 })
  await ledger.ready
  const memory = new Map<string, string>()
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
  }
  const fake = createFakeReplayPort()
  let ids = 0
  const gateway = createGateway({
    ledger,
    storage,
    replay: fake.port,
    specFor: (ref) => SPECS[ref] ?? null,
    newId: () => `g${++ids}`,
    clock: utcClock,
    wallNow: () => Date.now(),
    riskPollMs: 0,
  })
  fake.start(1, START)
  const opened = gateway.openReplayAccount({ name: '回放A', currency: 'USDT', instrument: PERP, initialCash: '10000' })
  if (!opened.ok) throw new Error(opened.message)
  const account = (opened as { id: string }).id
  const host = {
    store: createStore({ prefs: { connections: [] } as unknown as Prefs, workspace: { workspaces: [] } }),
    ledger,
    execution: gateway,
    riskAction: gateway.risk.action,
    showPanel: () => ({ ok: true }),
  } as unknown as PanelHost
  const ctx = { settings: {}, instance: { config: {} }, dispatch: () => ({ ok: true }) } as unknown as PanelContext
  const html = () => renderToStaticMarkup(<PanelHostContext value={host}>{render(ctx)}</PanelHostContext>)
  const set = (limit: Omit<Limit, 'accountId' | 'lossThreshold'> & { lossThreshold?: string | null }) =>
    gateway.risk.action({
      type: 'limit.set',
      limit: { ...limit, accountId: account, lossThreshold: limit.lossThreshold ?? null },
      confirmed: true,
    })
  /** 买 10 张，成交在 100，再掉到 down：浮亏 (100 − down) × 10。 */
  const loseTo = (down: number) => {
    // 记过资金的永续账户下单要按最新价算保证金（决策记录 0026）：先放一笔逐笔，市价单才有价可算
    fake.feed(PERP, [rawPrint(START + 1, 100, 1)])
    gateway.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '10' }, 'ui')
    fake.feed(PERP, [rawPrint(START + 10, 100, 10)])
    fake.feed(PERP, [rawPrint(START + 20, down, 1)])
  }
  return { ledger, gateway, fake, account, html, set, loseTo }
}
