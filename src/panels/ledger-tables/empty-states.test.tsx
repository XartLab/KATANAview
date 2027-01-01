// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { rawPrint } from '@katanaview/execution/testing'
import { T0 } from '@katanaview/ledger/testing'
import { newConnection, type Connection } from '../../connections/connect/connection'
import { requestEngineProcess, resetEngineProcess } from '../../connections/service/engine-process'
import { localService } from '../../connections/service/local-service'
import { i18n } from '../../i18n/i18n'
import { PERP, START, tradingEnv, type TradingEnv } from '../../execution/test-env'
import { AccountsBody } from '../accounts/AccountsBody'
import { BacktestSetup } from '../backtest/BacktestSetup'
import { SymbolState } from '../kit/symbol/SymbolState'
import { JournalBody } from '../journal/JournalBody'
import { PanelHostContext, type PanelHost, type Prefs } from '../kit/host'
import { resolveSettings } from '../kit/config'
import type { PanelContext } from '../kit/types'
import { LossLimitsBody } from '../loss-limits/LossLimitsBody'
import { OrderTicketBody } from '../order-ticket/OrderTicketBody'
import { OrdersBody } from '../orders/OrdersBody'
import { PositionsBody } from '../positions/PositionsBody'
import { RebalanceBody } from '../rebalance/RebalanceBody'
import { RiskBoardBody } from '../risk-board/RiskBoardBody'
import { specFor } from '../registry'
import { TradesBody } from '../trades/TradesBody'
import { rememberAccounts } from './use-ledger'

// 台账面板的空态（#1076）：没有账户时只有账户面板放补录 / 导入入口，其余面板写一行提示、不放按钮；
// 有账户但没有数据时各写各的。渲染成字符串，点击在 e2e 里测。

vi.mock('./use-ledger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./use-ledger')>()),
  usePrices: () => new Map<string, string>(),
}))

// 实时行情与品种目录的订阅（useSyncExternalStore，没有服务端快照）在这里用不上：测试里没有数据源
vi.mock('../../connections/sources/data-sources', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../connections/sources/data-sources')>()),
  useDirectory: () => null,
  useLiveQuotes: () => new Map(),
  useReplay: () => null,
}))

const envs: TradingEnv[] = []
afterEach(() => {
  for (const env of envs.splice(0)) env.dispose()
})

async function mount(
  kind: Parameters<typeof specFor>[0],
  body: (ctx: PanelContext) => ReactElement,
  account: boolean,
  prepare?: (env: TradingEnv) => void | Promise<void>,
  connections: readonly Connection[] = [],
  tradeAccount?: string,
) {
  const env = await tradingEnv({ now: () => Date.now() })
  envs.push(env)
  await env.settle()
  await prepare?.(env)
  if (account) await env.openReplay({ name: '回放A', initialCash: '10000' })
  const host = {
    store: createStore({
      prefs: { connections, targets: [], tradeAccount } as unknown as Prefs,
      workspace: { workspaces: [] },
    }),
    ledger: env.ledger,
    execution: env.client,
    riskAction: env.client.risk.action,
    showPanel: () => ({ ok: true }),
  } as unknown as PanelHost
  const ctx = {
    spec: specFor(kind),
    settings: resolveSettings(specFor(kind)!, {}),
    instance: { config: {} },
    dispatch: () => ({ ok: true }),
    openPanelDialog: () => {},
  } as unknown as PanelContext
  return renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <PanelHostContext value={host}>{body(ctx)}</PanelHostContext>
    </I18nProvider>,
  )
}

const NO_ACCOUNT = '还没有账户'
const HINT = '还没有账户'

const OTHERS = [
  ['positions', (ctx: PanelContext) => <PositionsBody ctx={ctx} />, '现在没有仓位'],
  ['orders', (ctx: PanelContext) => <OrdersBody ctx={ctx} />, '还没有订单'],
  ['trades', (ctx: PanelContext) => <TradesBody ctx={ctx} />, '还没有成交'],
  ['journal', (ctx: PanelContext) => <JournalBody ctx={ctx} />, '还没有交易'],
  ['rebalanceDesk', (ctx: PanelContext) => <RebalanceBody ctx={ctx} />, '还没有目标组合'],
  ['riskBoard', (ctx: PanelContext) => <RiskBoardBody ctx={ctx} />, '还没有限额'],
  ['riskManager', (ctx: PanelContext) => <LossLimitsBody ctx={ctx} />, '这个账户还没有限额'],
] as const

describe('台账面板的空态：没有账户', () => {
  it('账户面板：只有「连接交易账户」一个按钮，不放回放、补录、导入和说明', async () => {
    const html = await mount('accounts', (ctx) => <AccountsBody ctx={ctx} />, false)
    expect(html).toContain('还没有连接交易账户')
    const primary = html.match(/<button[^>]*k-btn pri[^>]*>([^<]*)<\/button>/)
    expect(primary?.[1]).toBe('连接交易账户')
    expect(html).not.toContain('用回放练习')
    expect(html).not.toContain('补录成交…')
    expect(html).not.toContain('导入 CSV…')
  })

  it.each(OTHERS)('%s：只写一行提示，指到账户面板，不放按钮', async (kind, body) => {
    const html = await mount(kind, body, false)
    expect(html).toContain(HINT)
    // 面板自己的工具条可以有按钮（风险管理的「触发历史」），空态那一块里没有
    const state = html.match(/<div class="[^"]*kc-panel-state"[\s\S]*?<\/div>/)?.[0] ?? ''
    expect(state).toContain(HINT)
    expect(state).not.toContain('<button')
    expect(html).not.toContain('补录成交…')
    expect(html).not.toContain('导入 CSV…')
  })
})

describe('台账面板的空态：有账户但没有数据', () => {
  it.each(OTHERS)('%s：各写各的，不再说「还没有账户」', async (kind, body, text) => {
    const html = await mount(kind, body, true)
    expect(html).toContain(text)
    expect(html).not.toContain(NO_ACCOUNT)
  })

  it('账户面板：默认收起权益，首行包含明细页签与账户选择，空仓不造数据', async () => {
    const html = await mount('accounts', (ctx) => <AccountsBody ctx={ctx} />, true)
    expect(html).not.toContain(NO_ACCOUNT)
    expect(html).toContain('回放A · 跟随交易账户')
    expect(html).toContain('当前委托')
    expect(html).toContain('全部委托')
    expect(html).toContain('切换账户')
    expect(html).not.toContain('data-slot="account-equity"')
    expect(html).toContain('没有持仓')
    expect(html).not.toContain('NaN')
  })

  it('账户面板：手选查看后固定该账户，清掉固定值才恢复跟随', async () => {
    const html = await mount(
      'accounts',
      (ctx) => {
        const [account] = envs[0].ledger.queryAll({ kind: 'accounts' }) as { id: string }[]
        return <AccountsBody ctx={{ ...ctx, settings: { ...ctx.settings, account: account.id } }} />
      },
      true,
    )
    expect(html).toContain('回放A')
    expect(html).not.toContain('跟随交易账户')
  })

  it('当前回放账户的持仓行同时提供平仓和止盈止损', async () => {
    const html = await mount(
      'accounts',
      (ctx) => <AccountsBody ctx={ctx} />,
      false,
      async (env) => {
        const account = await env.openReplay({ instrument: PERP })
        expect((await env.client.place({ account, instrument: PERP, side: 'buy', type: 'market', qty: '3' })).ok).toBe(
          true,
        )
        env.fake.feed(PERP, [rawPrint(START + 10, 100, 9)])
        await env.settle()
      },
    )
    expect(html).toContain('data-action="close"')
    expect(html).toContain('data-action="tpsl"')
    expect(html).toContain('止盈止损')
  })

  // BIT 账户只写场所快照，通用台账里没有持仓、委托或成交。
  async function mountBit(accountTab: string, securities: boolean, orderHistory = false, privacy = false) {
    let account = ''
    return mount(
      'accounts',
      (ctx) => (
        <AccountsBody
          ctx={{
            ...ctx,
            settings: { ...ctx.settings, accountTab, orderHistory, privacy, account, equityExpanded: true },
          }}
        />
      ),
      false,
      (env) => {
        const write = env.ledger.claimAdapter('bit')
        const created = write({
          type: 'account.create',
          source: 'live',
          currency: 'USD',
          name: 'BIT',
          external: { provider: 'bit', ref: 'bit:test:live' },
        })
        if (!created.ok || !created.id) throw new Error('创建测试账户失败')
        account = created.id
        const symbol = 'AAPL.BIT'
        const order = {
          symbol,
          side: 'buy' as const,
          qty: '42',
          filledQty: '0',
          price: null,
          avgPrice: null,
          type: null,
        }
        const bit = {
          at: T0,
          cash: '1678.90',
          available: '900.12',
          equityUsd: '2001.45',
          positions: [{ symbol, qty: '42', available: '37', avgPrice: '120.40' }],
          orders: [
            { ...order, id: 'active', state: 'working' as const },
            { ...order, id: 'past', state: 'expired' as const },
          ],
          ...(securities
            ? {
                fills: [
                  { id: 'trade1', symbol, orderId: null, qty: '3', price: '155.25', side: 'sell' as const, time: T0 },
                ],
              }
            : {}),
        }
        const updated = write({
          type: 'account.update',
          account,
          patch: { venue: { bit, link: 'connected', linkAt: T0, hedge: false, baselined: true, mismatch: [] } },
        })
        if (!updated.ok) throw new Error('写入 BIT 测试快照失败')
      },
    )
  }

  it('BIT 账户明细展示现金、权益、可用和快照持仓，隐私模式不泄露明细', async () => {
    const html = await mountBit('positions', true)
    for (const text of ['BIT 只读', '1,678.90', '2,001.45', '900.12', 'AAPL', '42 / 37', '今日委托', '今日成交'])
      expect(html).toContain(text)
    expect(html).not.toMatch(/NaN|平仓 AAPL|data-action="close"|data-action="tpsl"/)
    const hidden = await mountBit('positions', true, false, true)
    expect(hidden).not.toMatch(/AAPL|1,678.90|2,001.45|900.12/)
  })

  it('BIT 当前委托只列在途，不提供撤单，不替未报的类型和时间填值', async () => {
    const html = await mountBit('orders', false)
    expect(html).toContain('AAPL')
    expect(html).toContain('挂单')
    expect(html).not.toMatch(/撤单|已过期|市价|1970-|NaN/)
    const history = await mountBit('orders', false, true)
    expect(history).toContain('已过期')
    expect(history).toContain('近 24 小时委托')
    expect(history).toContain('历史委托可能不全')
  })

  it('证券逐笔成交与 UTA 不提供逐笔的状态分开', async () => {
    const html = await mountBit('fills', true)
    expect(html).toContain('AAPL')
    expect(html).toContain('155.25')
    const uta = await mountBit('fills', false)
    expect(uta).toContain('UTA 股票 API 不提供独立逐笔成交')
    expect(uta).not.toContain('还没有成交')
  })

  it('账户面板：展开权益保留完整卡片，旧存档的全部委托直接进入历史页', async () => {
    const html = await mount(
      'accounts',
      (ctx) => (
        <AccountsBody
          ctx={{
            ...ctx,
            settings: { ...ctx.settings, equityExpanded: true, accountTab: 'orders', orderHistory: true },
          }}
        />
      ),
      true,
    )
    expect(html).toContain('data-slot="account-equity"')
    expect(html).toContain('还没有订单')
    expect(html).not.toContain('订单范围')
  })

  it.each([false, true])('资产页只画一份当前账户权益，原展开设置为 %s', async (equityExpanded) => {
    const html = await mount(
      'accounts',
      (ctx) => <AccountsBody ctx={{ ...ctx, settings: { ...ctx.settings, accountTab: 'assets', equityExpanded } }} />,
      true,
    )
    expect(html.match(/data-slot="account-equity"/g)).toHaveLength(1)
    expect(html).not.toContain('展开账户权益')
    expect(html).not.toContain('收起账户权益')
  })

  it.each(['journal', 'risk'])('账户面板：只挂选中账户的 %s，隐私模式不挂明细', async (accountTab) => {
    const renderView = vi.fn((id: string) => <span>{id}</span>)
    const body = (privacy: boolean) => (ctx: PanelContext) => (
      <AccountsBody
        ctx={{ ...ctx, settings: { ...ctx.settings, accountTab, equityExpanded: true, privacy } }}
        journal={accountTab === 'journal' ? renderView : undefined}
        risk={accountTab === 'risk' ? renderView : undefined}
      />
    )
    const html = await mount('accounts', body(false), true)
    const [account] = envs[0].ledger.queryAll({ kind: 'accounts' }) as { id: string }[]
    expect(renderView).toHaveBeenCalledWith(account.id)
    expect(html).toContain(`<span>${account.id}</span>`)
    renderView.mockClear()
    const hidden = await mount('accounts', body(true), true)
    expect(renderView).not.toHaveBeenCalled()
    expect(hidden).toContain('••••')
    expect(hidden).not.toContain('data-slot="account-equity"')
    expect(hidden).not.toContain('data-slot="positions-table"')
  })
})

describe('下单面板的空态：没有能下单的账户（#1667）', () => {
  const primary = /<button(?![^>]*disabled=)[^>]*k-btn pri[^>]*>开本机模拟账户<\/button>/
  it('服务装配了模拟盘场所：「开本机模拟账户」是主按钮、可点；「开始回放」是次按钮', async () => {
    const html = await mount(
      'orderTicket',
      (ctx) => <OrderTicketBody ctx={ctx} />,
      false,
      (env) =>
        env.client.store.setState((state) => ({
          ...state,
          venues: [...state.venues, { id: 'paper', source: 'paper', amend: true, tifs: ['GTC'], state: 'ready' }],
        })),
    )
    expect(html).toContain('没有能下单的账户')
    expect(html).toMatch(primary)
    expect(html).toContain('连接交易账户')
    expect(html).toMatch(/<button[^>]*>开始回放<\/button>/)
    expect(html).not.toMatch(/<button[^>]*k-btn pri[^>]*>开始回放<\/button>/)
    expect(html).not.toContain('下单在回放交易里')
  })
  it('服务只有回放场所：「连接交易账户」禁用，写原因（不放一个走不通的入口）', async () => {
    const html = await mount('orderTicket', (ctx) => <OrderTicketBody ctx={ctx} />, false)
    expect(html).not.toMatch(primary)
    expect(html).toMatch(/<button[^>]*disabled=[^>]*>连接交易账户<\/button>/)
    expect(html).toContain('没有装配可下单的账户')
  })
})

describe('账户面板空态的本机模拟引导（#3324）', () => {
  const view = () => mount('accounts', (ctx) => <AccountsBody ctx={ctx} />, false)
  afterEach(() => vi.restoreAllMocks())

  it('本机服务连着：多一个不用密钥的入口；网页版没有', async () => {
    expect(await view()).not.toContain('用本机模拟试跑')
    vi.spyOn(localService, 'get').mockReturnValue({ status: 'connected', version: '1', latencyMs: 1 })
    const html = await view()
    expect(html).toContain('用本机模拟试跑')
    expect(html).toContain('不用密钥')
    expect(html).toContain('连接交易账户')
  })

  it('有引擎连接而它没在跑：写它的状态、原因和下一步，不说「还没有连接交易账户」', async () => {
    vi.spyOn(localService, 'get').mockReturnValue({ status: 'connected', version: '1', latencyMs: 1 })
    const engine = newConnection({ id: 'e1', provider: 'engine' })
    const withEngine = (on: boolean) =>
      mount('accounts', (ctx) => <AccountsBody ctx={ctx} />, false, undefined, [{ ...engine, on }])
    const answer = async (row: object) => {
      resetEngineProcess()
      await requestEngineProcess({ url: 'http://x', token: 't' } as Parameters<typeof requestEngineProcess>[0], () =>
        Promise.resolve(Response.json({ connections: [{ provider: 'engine', ...row }] })),
      )
    }
    await answer({ link: 'failed', reason: 'uta not found' })
    const failed = await withEngine(true)
    expect(failed).toContain('策略引擎没有起来')
    expect(failed).toContain('uta not found')
    expect(failed).toContain('重新启动')
    expect(failed).toContain('改开本机模拟账户')
    expect(failed).not.toContain('还没有连接交易账户')
    await answer({ link: 'starting', stage: 'node' })
    expect(await withEngine(true)).toContain('正在连接交易所')
    expect(await withEngine(false)).toContain('策略引擎已断开')
    await answer({ link: 'running' })
    expect(await withEngine(true)).toContain('还没有连接交易账户')
    resetEngineProcess()
  })
})

describe('本机服务断开重连态（#3881）', () => {
  afterEach(() => {
    rememberAccounts(0)
    vi.restoreAllMocks()
  })

  const disconnect = () =>
    vi.spyOn(localService, 'get').mockReturnValue({
      status: 'disconnected',
      message: '连不上本机服务',
      wasConnected: true,
    })

  it('本机服务断了：账户面板、下单面板、回测和品种空态统一说「本机服务断了」，不叫人去连行情或账户', async () => {
    disconnect()
    const accounts = await mount('accounts', (ctx) => <AccountsBody ctx={ctx} />, false)
    expect(accounts).toContain('本机服务断了')
    expect(accounts).not.toContain('还没有连接交易账户')
    expect(accounts).not.toContain('连接交易账户')

    const ticket = await mount('orderTicket', (ctx) => <OrderTicketBody ctx={ctx} />, false)
    expect(ticket).toContain('本机服务断了')
    expect(ticket).not.toContain('没有能下单的账户')
    expect(ticket).not.toContain('连接交易账户')

    const symbol = await mount(
      'accounts',
      (ctx) => (
        <SymbolState
          ctx={ctx}
          resolved={{ state: 'serviceDown', symbol: 'BTCUSDT-PERP.OKX' }}
          idle="选择品种"
          offline="不显示"
        />
      ),
      false,
    )
    expect(symbol).toContain('本机服务断了')
    expect(symbol).not.toContain('没有行情')
    expect(symbol).not.toContain('连接行情')

    const chart = {
      id: 'c1',
      kind: 'chart',
      symbol: 'BTCUSDT-PERP.OKX',
      config: { settings: {}, layers: [] },
    }
    const backtest = await mount(
      'accounts',
      (ctx) => <BacktestSetup ctx={ctx} charts={[chart as never]} onRun={() => {}} />,
      false,
    )
    expect(backtest).toContain('本机服务断了，正在重连，连上后自动恢复。')
    expect(backtest).not.toContain('连接 OKX 行情')
  })

  it('有账户的用户重连期间显示「正在同步账户…」，不说「还没有连接交易账户」', async () => {
    const fresh = await mount(
      'accounts',
      (ctx) => <AccountsBody ctx={ctx} />,
      false,
      (env) => {
        env.client.store.setState((state) => ({ ...state, connected: false, ledgerSynced: false }))
      },
    )
    expect(fresh).toContain('还没有连接交易账户')

    const syncing = await mount(
      'accounts',
      (ctx) => <AccountsBody ctx={ctx} />,
      false,
      (env) => {
        env.client.store.setState((state) => ({ ...state, connected: false, ledgerSynced: false }))
      },
      [],
      'acc-1',
    )
    expect(syncing).toContain('正在同步账户…')
    expect(syncing).not.toContain('还没有连接交易账户')

    disconnect()
    const downKnown = await mount('accounts', (ctx) => <AccountsBody ctx={ctx} />, false, undefined, [], 'acc-1')
    expect(downKnown).toContain('本机服务断了')
    expect(downKnown).toContain('正在重连并同步账户…')
    expect(downKnown).not.toContain('还没有连接交易账户')
  })

  it('已有账户加载后本机服务断开：保留账户内容并挂出断线状态条', async () => {
    disconnect()
    const html = await mount('accounts', (ctx) => <AccountsBody ctx={ctx} />, true)
    expect(html).toContain('本机服务断了，正在重连，数据暂不更新')
    expect(html).toContain('回放A')
  })
})
