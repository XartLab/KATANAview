import { createStore } from '@tanstack/react-store'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vite-plus/test'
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
import { LossLimitsBody } from './LossLimitsBody'
import { lossLimitsSpec } from './spec'

// 亏损限额面板的结构：限额、使用度条（role=meter）、估算标、触发状态、待生效的放宽、不经网关的标注。
// 点击与确认流程在 e2e/loss-limits.spec.ts 里测；检查与下锁在 execution/risk-gateway.test.ts 里测。

// 实时行情的订阅（useSyncExternalStore，没有服务端快照）在这里用不上：测试里的账户都是回放账户，价由场所给
vi.mock('../ledger-tables/use-ledger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ledger-tables/use-ledger')>()),
  usePrices: () => new Map<string, string>(),
}))

const PERP = 'PERP@t'
const SPECS: Record<string, InstrumentInput> = {
  [PERP]: { ref: PERP, kind: 'linear', base: 'P', quote: 'USDT', tickSize: '1', contractSize: '1', qtyStep: '0' },
}
const START = T0 + 1000

async function mount() {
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
  } as unknown as PanelHost
  const ctx = { settings: {}, instance: { config: {} }, dispatch: () => ({ ok: true }) } as unknown as PanelContext
  const html = () =>
    renderToStaticMarkup(
      <PanelHostContext value={host}>
        <LossLimitsBody ctx={ctx} />
      </PanelHostContext>,
    )
  const set = (limit: Omit<Limit, 'accountId' | 'lossThreshold'> & { lossThreshold?: string | null }) =>
    gateway.risk.action({
      type: 'limit.set',
      limit: { ...limit, accountId: account, lossThreshold: limit.lossThreshold ?? null },
      confirmed: true,
    })
  return { ledger, gateway, fake, account, html, set }
}

describe('亏损限额面板', () => {
  it('规格：目录「表格」组的「风险管理」，已实装，没有设置页', async () => {
    expect(lossLimitsSpec.kind).toBe('riskManager')
    expect(lossLimitsSpec.tabs).toEqual([])
  })

  it('没设限额的账户：写「还没有限额」，今日盈亏与笔数照样给，标估算', async () => {
    const { html } = await mount()
    const out = html()
    expect(out).toContain('这个账户还没有限额')
    expect(out).toContain('今日 0.00 USDT（估算）· 开仓 0 笔')
    expect(out).toContain('添加限额…')
    expect(out).not.toContain('role="meter"')
  })

  it('越限的日亏：使用度条 100%（红），状态写「已触发」与动作，当前值标估算，账户标题行写锁', async () => {
    const env = await mount()
    env.set({ kind: 'dailyLoss', value: '50', action: 'reduceOnly' })
    env.gateway.place({ account: env.account, instrument: PERP, side: 'buy', type: 'market', qty: '10' }, 'ui')
    env.fake.feed(PERP, [rawPrint(START + 10, 100, 10)])
    env.fake.feed(PERP, [rawPrint(START + 20, 94, 1)])
    env.gateway.risk.sync(env.account)
    const out = env.html()
    expect(out).toContain('日亏限额')
    expect(out).toContain('50.00 USDT')
    expect(out).toContain('60.00 USDT')
    expect(out).toContain('估算')
    expect(out).toMatch(/aria-valuenow="100"/)
    expect(out).toContain('kc-ll-bar is-breached')
    expect(out).toContain('已触发')
    expect(out).toContain('只许减仓')
    expect(out).toContain('账户被限额锁住')
  })

  it('接近：使用度 80% 琥珀，状态写「接近」，没有锁', async () => {
    const env = await mount()
    env.set({ kind: 'dailyLoss', value: '50', action: 'lock' })
    env.gateway.place({ account: env.account, instrument: PERP, side: 'buy', type: 'market', qty: '10' }, 'ui')
    env.fake.feed(PERP, [rawPrint(START + 10, 100, 10)])
    env.fake.feed(PERP, [rawPrint(START + 20, 96, 1)])
    const out = env.html()
    expect(out).toContain('kc-ll-bar is-near')
    expect(out).toMatch(/aria-valuenow="80"/)
    expect(out).toContain('>接近<')
    expect(out).not.toContain('账户被限额锁住')
  })

  it('放宽待生效：写「放宽待生效」「旧限额继续管用」和倒计时，确认按钮在冷却里是灰的；旧值照常显示', async () => {
    const env = await mount()
    env.set({ kind: 'maxTrades', value: '5', action: 'reduceOnly' })
    const loosened = env.set({ kind: 'maxTrades', value: '10', action: 'reduceOnly' })
    expect(loosened).toMatchObject({ ok: true, effect: 'pending' })
    const out = env.html()
    expect(out).toContain('放宽待生效')
    expect(out).toContain('拟放宽至 10 笔')
    expect(out).toContain('旧限额继续管用')
    expect(out).toMatch(/剩 \d\d:\d\d:\d\d/)
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>确认放宽生效/)
    expect(out).toContain('>5 笔<')
  })

  it('不经网关的账户（手工）：写「仅提示 · 不经网关」，不装作能拦', async () => {
    const env = await mount()
    const created = env.ledger.action(
      { type: 'account.create', name: '手工B', source: 'manual', currency: 'USDT' } as never,
      'ui',
    )
    expect(created.ok).toBe(true)
    expect(env.html()).toContain('仅提示 · 不经网关')
  })
})
