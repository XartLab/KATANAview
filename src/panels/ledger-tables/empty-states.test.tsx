// SPDX-License-Identifier: AGPL-3.0-only
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { i18n } from '../../i18n/i18n'
import { tradingEnv, type TradingEnv } from '../../execution/test-env'
import { AccountsBody } from '../accounts/AccountsBody'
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
  prepare?: (env: TradingEnv) => void,
) {
  const env = await tradingEnv({ now: () => Date.now() })
  envs.push(env)
  await env.settle()
  prepare?.(env)
  if (account) await env.openReplay({ name: '回放A', initialCash: '10000' })
  const host = {
    store: createStore({ prefs: { connections: [], targets: [] } as unknown as Prefs, workspace: { workspaces: [] } }),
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
  ['journal', (ctx: PanelContext) => <JournalBody ctx={ctx} />, '还没有平仓的成交'],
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
    expect(html).toContain('回放A')
    expect(html).toContain('当前委托')
    expect(html).toContain('全部委托')
    expect(html).toContain('切换账户')
    expect(html).not.toContain('data-slot="account-equity"')
    expect(html).toContain('没有持仓')
    expect(html).not.toContain('NaN')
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
  const primary = /<button(?![^>]*disabled=)[^>]*k-btn pri[^>]*>连接交易账户<\/button>/
  it('服务装配了模拟盘场所：「连接交易账户」是主按钮、可点；「开始回放」是次按钮', async () => {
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
