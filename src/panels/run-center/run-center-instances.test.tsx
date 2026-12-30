// SPDX-License-Identifier: AGPL-3.0-only
import type {
  EngineInstanceRecord,
  EngineInstance,
  EngineLock,
  EngineSnapshot,
  EngineView,
} from '@katanaview/market/wire/engine'
import type { ParamsSchema } from '@katanaview/market/wire/engine-params'
import { I18nProvider } from '@lingui/react'
import { createStore } from '@tanstack/react-store'
import type { LaunchRecord } from '@katanaview/market/wire/engine-launch'
import { TEST_BACKTEST } from '@katanaview/market/wire/engine-launch-test-support'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import type { EngineStore } from '../../connections/service/engine'
import { activateLocale, i18n } from '../../i18n/i18n'
import { PanelHostContext, type PanelHost } from '../kit/host'
import type { PanelContext } from '../kit/types'
import { CloseStopNote, CloseStopPositions, InstancesView } from './InstancesView'
import { InstanceParamsForm } from './InstanceParamsForm'
import { RunCenterBody } from './RunCenterBody'
import {
  changedParams,
  canCloseStop,
  closeStopOffer,
  initialDraft,
  instanceActions,
  instanceLed,
  instanceRows,
  instanceStateName,
  onTick,
  paramErrors,
  sameLock,
  pnlTone,
  scopedTo,
} from './run-center-model'

// 运行中心的实例列表与参数表单（#1478）：状态文字、只给当下合法的按钮、交易锁锁着时恢复是灰的、表单照 schema 生成且不在暂停时只读。
// 点击后的整条路径（经假引擎的暂停 → 改参数 → 恢复 → 只停开仓 → 停止）在 e2e/run-center.spec.ts。

beforeAll(() => activateLocale('zh-CN'))

// 按钮、输入框的类名里有 Tailwind 的 disabled: 变体，只认 disabled 属性（#1795）。
const DISABLED_ATTR = /\sdisabled(?=[\s=>])/

const SCHEMA: ParamsSchema = {
  type: 'object',
  properties: {
    risk: { type: 'string', title: '每笔风险', default: '30' },
    entry_period: { type: 'integer', title: '入场周期', minimum: 2, maximum: 200, description: '突破前多少根' },
    mode: { type: 'string', enum: ['fast', 'slow'], title: '模式' },
    flip: { type: 'boolean', title: '反向' },
  },
}

const instance = (patch: Partial<EngineInstance>): EngineInstance => ({
  id: 'trend-btc',
  catalogId: 'trend_donchian',
  catalogVersion: '1.0.0',
  account: 'OKX-001',
  symbols: ['BTC-USDT-SWAP.OKX'],
  params: { risk: '30', entry_period: 20, mode: 'fast', flip: false },
  state: 'running',
  fillsToday: null,
  pnlToday: null,
  ...patch,
})

const snapshot = (instances: EngineInstance[], exec = 'sandbox'): EngineSnapshot => ({
  engine: { node: 'katana-engine', exec, venue: 'OKX', state: 'running', halted: null, ts: Date.now() },
  account: { accountId: 'OKX-001', balances: [] },
  strategies: [],
  catalog: [
    {
      id: 'trend_donchian',
      name: '唐奇安突破',
      version: '1.0.0',
      status: 'research',
      markets: ['crypto'],
      summary: '',
      sources: [],
      params: {},
      paramsSchema: SCHEMA,
      path: 'p',
    },
  ],
  instances,
  instruments: [],
  orders: [],
  fills: [],
  fillsTotal: null,
  fillsTruncated: false,
  positions: [],
  interventions: null,
})

const store = (
  snap: EngineSnapshot,
  records: Record<string, EngineInstanceRecord> = {},
  extra: Partial<EngineView> = {},
): EngineStore => ({
  get: () => ({
    view: { link: 'connected', url: 'ws://127.0.0.1:1', snapshot: snap, receivedAt: Date.now(), records, ...extra },
    stop: { status: 'idle' },
  }),
  subscribe: () => () => {},
  stop: async () => ({ ok: true }),
  retry: () => {},
  instance: async () => ({ ok: true }),
  claim: async () => ({ ok: true }),
  history: () => new Promise(() => {}),
  setParams: async () => ({ ok: true }),
  preview: async () => ({ ok: false as const, message: 'no preview' }),
  setPlanLevels: async () => ({ ok: true }),
  volumes: async () => ({ ok: false as const, message: 'no volumes' }),
  setLimits: async () => ({ ok: true }),
  confirmLimits: async () => ({ ok: true }),
  cancelLimits: async () => ({ ok: true }),
  release: async () => ({ ok: true }),
  resolve: async () => ({ ok: true }),
  setDrawdownGate: async () => ({ ok: true }),
  catalog: async () => ({ ok: false as const, message: 'no catalog' }),
  backtest: () => () => {},
  backtestRead: () => () => {},
  create: async () => ({ ok: false as const, message: 'no create' }),
})

// 急停常驻（#2358 审查），按台账里有没有挂单与仓位定颜色：台账给一个空的就绪实例。
const emptyLedger = { store: createStore({ status: 'ready', version: 0 }), query: () => [], queryAll: () => [] }
const host = (locked: boolean) =>
  ({
    execution: { store: createStore({ locked }) },
    ledger: emptyLedger,
    store: createStore({ prefs: { connections: [] } }),
  }) as unknown as PanelHost

vi.mock('../../ui/ConsoleDialog', () => ({
  ConsoleDialog: ({ open, children }: { open: boolean; children: React.ReactNode }) => (open ? children : null),
}))

const render = (
  snap: EngineSnapshot,
  locked = false,
  records: Record<string, EngineInstanceRecord> = {},
  extra: Partial<EngineView> = {},
) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <PanelHostContext.Provider value={host(locked)}>
        <RunCenterBody ctx={{} as PanelContext} store={store(snap, records, extra)} />
      </PanelHostContext.Provider>
    </I18nProvider>,
  )

/** 实例那一行里的按钮名字（aria-label 是「动作 实例号」）。 */
const buttons = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`aria-label="([^"]+) ${id}"`, 'g'))].map((match) => match[1]!)

describe('改止损、止盈价的入口', () => {
  const levels = { stop: '68000', takeProfit: null }
  it('引擎报了计划价：仓位格写出来并给「改」', () => {
    const row = {
      strategyId: 'trend-btc',
      planLevels: levels,
      errors: [] as string[],
    } as EngineSnapshot['strategies'][number]
    const html = render({ ...snapshot([instance({})]), strategies: [row] })
    expect(html).toContain('止损 68000')
    expect(html).toContain('止盈 无')
    expect(html).toContain('aria-label="改 trend-btc 的止损、止盈价"')
  })
  it('旧引擎或没有计划持仓：什么都不显示', () => {
    const html = render(snapshot([instance({})]))
    expect(html).not.toContain('止损、止盈价')
    expect(html).not.toContain('kc-ins-levels')
  })
})

describe('启动策略的入口', () => {
  // 「功能不在就会失败」：去掉头上的「启动策略」或删除动作，这两条红。
  it('引擎运行中头上有「启动策略」；停了、停止记号在时没有', () => {
    expect(render(snapshot([]))).toContain('>启动策略</button>')
    const stopped = snapshot([])
    expect(render({ ...stopped, engine: { ...stopped.engine, state: 'stopped' } })).not.toContain('>启动策略</button>')
    expect(render({ ...stopped, engine: { ...stopped.engine, halted: '面板发来停止' } })).not.toContain(
      '>启动策略</button>',
    )
  })

  it('停了的实例行上只有删除（加参数）', () => {
    expect(buttons(render(snapshot([instance({ state: 'stopped' })])), 'trend-btc')).toEqual(['删除', '参数'])
  })
})

describe('实例列表', () => {
  it('头部区分引擎、执行端与运行实例，暂停、只停开仓和停止都不算运行中', () => {
    const stopped = instance({ state: 'stopped' })
    const header = render(snapshot([stopped])).split('</header>')[0]
    expect(header).toContain('>引擎：运行中<')
    expect(header).toContain('模拟撮合（实时行情）')
    expect(header).toContain('策略运行 0/1')
    expect(header).toContain('停止引擎')
    const mixed = snapshot(
      [
        stopped,
        instance({ id: 'eth' }),
        instance({ id: 'dot', state: 'paused' }),
        instance({ id: 'sol', state: 'entries_stopped' }),
      ],
      'okx-demo',
    )
    const active = render(mixed).split('</header>')[0]
    expect(active).toContain('策略运行 1/4')
    expect(active).toContain('OKX 模拟盘')
    const stale = render(mixed, false, {}, { receivedAt: null }).split('</header>')[0]
    expect(stale).toContain('策略状态待核实')
    expect(stale).not.toContain('策略运行 1/4')
    expect(stale).not.toContain('引擎：运行中')
  })

  it('明细直接沿用实例和执行账户，快照过时不显示实例数据、不开放挂载或复盘', () => {
    const source = snapshot([instance({ id: 'trend-btc' }), instance({ id: 'trend-eth' })])
    const html = render(source)
    expect(html).toContain('实例明细')
    const partial = render(
      { ...source, fillsTruncated: true },
      false,
      {},
      {
        orderRejects: [
          {
            at: 1703430010000,
            instance: 'trend-btc',
            clientOrderId: 'KT-trend-btc-20231224-000218',
            reason: '交易锁',
            check: 'lock',
          },
        ],
      },
    )
    // 时间带要问服务才有数，单测里问不到：先写「正在读」。
    expect(partial).toContain('正在读运行记录')
    expect(partial).toContain('时间带')
    expect(partial).toContain('最近事件')
    expect(partial).toContain('仅返回部分成交')
    expect(partial).not.toContain('event-timeline-now')
    expect(html).toMatch(/kc-run-context[^>]*><span>trend-btc/)
    expect(html).toContain('成交与成本')
    expect(html).toContain('审计')
    const stale = render(source, false, {}, { receivedAt: null })
    expect(stale).toContain('引擎快照已过时')
    expect(stale).not.toContain('实例明细')
    expect(stale).not.toContain('启动策略')
    expect(stale).toMatch(/<button[^>]*disabled[^>]*>实例复盘<\/button>/)
  })
  it('一行一个实例：策略名加版本、状态旁不重复账户类型、品种、状态文字', () => {
    const html = render(
      snapshot([instance({}), instance({ id: 'trend-eth', state: 'risk_paused', symbols: ['ETH-USDT-SWAP.OKX'] })]),
    )
    expect(html).toContain('2 个实例')
    expect(html).toContain('唐奇安突破')
    expect(html).toContain('OKX-001')
    expect(html).toContain('ETH-USDT-SWAP.OKX')
    expect(html).toContain('>运行中<')
    expect(html).toContain('>风控暂停<')
    expect(html).not.toContain('>模拟<')
    expect(html).not.toContain('>实盘<')
  })

  it('执行端是实盘时账户旁边写「实盘」', () => {
    expect(render(snapshot([instance({})], 'okx-live'))).toContain('>实盘<')
  })

  it('状态文字和灯：六个状态各一个说法', () => {
    expect(
      (['running', 'paused', 'entries_stopped', 'risk_paused', 'stopped', 'error'] as const).map(instanceStateName),
    ).toEqual(['运行中', '暂停', '只停开仓', '风控暂停', '已停止', '出错'])
    expect((['running', 'paused', 'stopped', 'error'] as const).map(instanceLed)).toEqual([
      'ok',
      'warn',
      'off',
      'danger',
    ])
  })

  it('按钮只给当下合法的那几个（迁移表）', () => {
    expect(instanceActions('running')).toEqual(['pause', 'stop_entries', 'stop'])
    expect(instanceActions('paused')).toEqual(['resume', 'stop'])
    expect(instanceActions('entries_stopped')).toEqual(['pause', 'resume', 'stop'])
    expect(instanceActions('risk_paused')).toEqual(['resume', 'stop'])
    expect(instanceActions('stopped')).toEqual(['remove'])
    expect(instanceActions('error')).toEqual(['stop', 'remove'])
    const html = render(
      snapshot([
        instance({ id: 'a', state: 'running' }),
        instance({ id: 'b', state: 'paused' }),
        instance({ id: 'c', state: 'stopped' }),
      ]),
    )
    expect(buttons(html, 'a')).toEqual(['暂停', '只停开仓', '停止', '参数', '限额'])
    expect(buttons(html, 'b')).toEqual(['恢复', '停止', '参数', '限额'])
    expect(buttons(html, 'c')).toEqual(['删除', '参数'])
  })

  it('待设置的实例：写「待设置」和缺什么，只给停止，限额表单直接展开', () => {
    const html = render(
      snapshot([
        instance({
          id: 'w',
          state: 'needs_setup',
          setupMissing: [
            {
              code: 'max_notional_missing',
              message: '没设单笔额度 max_notional',
              param: 'max_notional',
              shortfall: null,
            },
          ],
        }),
      ]),
    )
    expect(html).toContain('待设置')
    expect(html).toContain('没设单笔额度 max_notional')
    expect(html).toContain('aria-label="w 的限额"')
    expect(buttons(html, 'w')).toEqual(['停止', '参数', '限额'])
  })

  it('交易锁锁着：恢复灰着，悬停说明写「交易锁锁着」；没锁时可点', () => {
    const snap = snapshot([instance({ id: 'b', state: 'paused' })])
    const locked = render(snap, true)
    const resume = /<span title="交易锁锁着"[^>]*><button[^>]*aria-label="恢复 b"[^>]*>/.exec(locked)
    expect(resume?.[0]).toMatch(DISABLED_ATTR)
    const free = /<button[^>]*aria-label="恢复 b"[^>]*>/.exec(render(snap, false))
    expect(free?.[0]).not.toMatch(DISABLED_ATTR)
    expect(render(snap, false)).not.toContain('交易锁锁着')
    // 暂停、停止这些减风险的，锁着也照样能发
    const stop = /<button[^>]*aria-label="停止 b"[^>]*>/.exec(locked)
    expect(stop?.[0]).not.toMatch(DISABLED_ATTR)
  })

  it('引擎里没有实例：写明', () => {
    expect(render(snapshot([]))).toContain('引擎里没有实例')
  })

  it('实例经 catalogId 加版本对上策略库条目；版本对不上照样取名字，但不给参数 schema', () => {
    const rows = instanceRows(snapshot([instance({}), instance({ id: 'x', catalogVersion: '9.9.9' })]))
    expect(rows.map((row) => [row.name, row.schema !== null])).toEqual([
      ['唐奇安突破', true],
      ['唐奇安突破', false],
    ])
  })
})

describe('启动时的回测', () => {
  const state = (launch?: LaunchRecord | null): Record<string, EngineInstanceRecord> => ({
    'trend-btc': launch === undefined ? {} : { launch },
  })
  const text = (launch?: LaunchRecord | null) => render(snapshot([instance({})]), false, state(launch))
  const LAUNCH = {
    strategyId: 'trend_donchian',
    version: instance({}).catalogVersion,
    instrument: 'BTC-USDT-SWAP.OKX',
    symbol: 'BTCUSDT-PERP.OKX',
    params: {},
    changed: {},
    backtest: TEST_BACKTEST,
    backtestRead: () => () => {},
  }
  it('引擎报的参数跟启动时不同就写明，没报就说没核对，写法不同的同一个数不算改', () => {
    const at = (params: Record<string, unknown>, launch: Partial<LaunchRecord> = {}) =>
      render(
        snapshot([instance({ params })]),
        false,
        state({ ...LAUNCH, params: { risk: '30', entry_period: 20 }, ...launch }),
      )
    const CHANGED = '参数改过，跟启动时不同'
    const same = at({ instrument_id: 'BTC-USDT-SWAP.OKX', risk: '30.0', entry_period: 20 })
    expect(same).not.toContain(CHANGED)
    expect(same).not.toContain('启动后没核对参数')
    expect(at({ risk: '30', entry_period: 25 })).toContain(CHANGED)
    expect(at({ risk: '30', entry_period: 25 }, { changed: { entry_period: 25 } })).not.toContain(CHANGED)
    // 启动时没有的参数：改离了默认值算改过，不知道默认值就说没核对
    expect(at({ risk: '40', entry_period: 20 }, { params: { entry_period: 20 } })).toContain(CHANGED)
    expect(at({ risk: '30', entry_period: 20, mode: 'slow' })).toContain('启动后没核对参数')
    // 引擎只报跟默认不同的：没报的按默认比
    expect(at({ risk: '30' })).not.toContain(CHANGED)
    expect(at({})).toContain('启动后没核对参数')
  })
  it('策略版本跟启动时不同就写明；启动时没记下版本的说没核对', () => {
    const CHANGED = '策略版本变了，跟启动时不同'
    expect(text(LAUNCH)).not.toContain('策略版本变了')
    expect(text(LAUNCH)).not.toContain('版本没核对')
    expect(text({ ...LAUNCH, version: 'older' })).toContain(CHANGED)
    expect(text({ ...LAUNCH, version: undefined })).toContain('版本没核对')
  })
  it('引擎还没报账户：写在等账户，不说没有记录', () => {
    const waiting = { ...state()['trend-btc']!, unknown: 'account' as const }
    const html = render(snapshot([instance({})]), false, { 'trend-btc': waiting })
    expect(html).toContain('启动时的回测：等引擎报账户')
    expect(html).not.toContain('没有回测记录')
  })
  it('有的写收益和回撤、能点；不是从回测启动的写明没有；存档读不出来不说成没有', () => {
    expect(text(LAUNCH)).toContain('aria-label="启动时的回测：收益 1.20%，最大回撤 0.80%"')
    expect(text(null)).toContain('启动时的回测：没有回测记录')
    expect(text()).toContain('启动时的回测：记录暂时读不出来')
  })
})

describe('参数只读', () => {
  it('照 schema 列出标签和当前值，没有输入框和保存按钮，写明为什么', () => {
    const snap = snapshot([instance({ state: 'paused' })], 'sandbox')
    const html = renderToString(
      <I18nProvider i18n={i18n}>
        <InstanceParamsForm row={instanceRows(snap)[0]!} />
      </I18nProvider>,
    )
    expect(html).toContain('入场周期')
    expect(html).toContain('<dd>20</dd>')
    expect(html).toContain('引擎还不支持运行中改参数')
    expect(html).not.toContain('<input')
    expect(html).not.toContain('保存参数')
  })

  it('没改的不发，改了的才进 changedParams；不是数的当场报错', () => {
    const params = { risk: '30', entry_period: 20, mode: 'fast', flip: false }
    const draft = initialDraft(SCHEMA, params)
    expect(changedParams(SCHEMA, params, draft)).toEqual({ values: {}, errors: {} })
    expect(changedParams(SCHEMA, params, { ...draft, entry_period: '300', flip: true })).toEqual({
      values: { entry_period: 300, flip: true },
      errors: {},
    })
    expect(changedParams(SCHEMA, params, { ...draft, entry_period: 'abc' }).errors).toEqual({
      entry_period: '要填一个数',
    })
  })

  it('服务的拒绝原因拆回每个字段，翻成界面的话', () => {
    expect(paramErrors('entry_period: must be <= 200; risk: must be a string; leverage: unknown parameter')).toEqual({
      entry_period: '不能大于 200',
      risk: '要是文字',
      leverage: '这个策略没有这项参数',
    })
  })
})

const line = (patch: Partial<NonNullable<EngineInstance['drawdown']>> = {}) => ({
  stop: '100',
  currency: 'USDT',
  peakPnl: '0',
  pnl: '-12',
  tripped: false,
  reason: null,
  ...patch,
})

describe('实例的回撤线', () => {
  it('每行写已用掉多少、还差多少；没设过写没有回撤线；旧引擎写不支持', () => {
    const html = render(snapshot([instance({ drawdown: line() }), instance({ id: 'trend-eth', drawdown: null })]))
    expect(html).toContain('还差 88 USDT')
    expect(html).toContain('已用 12%')
    expect(html).toContain('没有回撤线')
    expect(render(snapshot([instance({})]))).toContain('引擎版本旧，不支持回撤线')
  })

  it('账户经网关的不写「下单前拦」，账户专用的写「事后守」；被拒的引擎单列出拦在哪一道和原因', () => {
    const html = render(
      snapshot([instance({})]),
      false,
      {},
      {
        accountGuards: { 'OKX-001': 'before' },
        orderRejects: [
          { at: 1, instance: 'trend-btc', clientOrderId: 'c-1', check: 'max_position', reason: '超过实例的最大仓位 1' },
        ],
      },
    )
    expect(html).not.toContain('超额的单进不了网关')
    expect(html).not.toContain('事后守')
    expect(html).toContain('被拒的下单')
    expect(html).toContain('超过实例的最大仓位 1')
    expect(render(snapshot([instance({})]))).not.toContain('被拒的下单')
  })

  it('引擎说碰了线：行里写只许减仓', () => {
    const html = render(snapshot([instance({ drawdown: line({ pnl: '-120', tripped: true }) })]))
    expect(html).toContain('已碰回撤线，只许减仓')
  })
})

describe('实例的今日盈亏、成交笔数与选中一个实例', () => {
  it('今日盈亏按正负上涨跌色，成交笔数照引擎给的；旧引擎不带写横线', () => {
    const html = render(
      snapshot([
        instance({ pnlToday: '-2.14', fillsToday: 11 }),
        instance({ id: 'trend-eth', pnlToday: '3.5', fillsToday: 2 }),
        instance({ id: 'old' }),
      ]),
    )
    expect(html).toMatch(/kc-run-pnl is-down[^>]*>-2.14</)
    expect(html).toMatch(/kc-run-pnl is-up[^>]*>3.5</)
    expect(html).toMatch(/kc-run-fills[^>]*>11</)
    expect(html).toContain('今日盈亏')
    expect(html).toContain('今日成交')
    expect([pnlTone('0'), pnlTone(null)]).toEqual([null, null])
  })

  it('跨本地午夜仍标出引擎统计的 UTC 日期，缺快照时间不猜日期', () => {
    const data = snapshot([instance({ pnlToday: '2.30', fillsToday: 4 })])
    data.engine.ts = Date.UTC(2026, 11, 24, 16, 3)
    expect(render(data)).toContain('2026-12-24 UTC')
    data.engine.ts = null
    expect(render(data)).not.toMatch(/\d{4}-\d{2}-\d{2} UTC/)
  })

  it('选中一个实例：计划、订单、成交、仓位只留它的（按 strategy_id）；没选是全部', () => {
    const base = snapshot([instance({ id: 'A' }), instance({ id: 'B' })])
    const order = (strategyId: string, id: string) => ({
      clientOrderId: id,
      venueOrderId: null,
      strategyId,
      instrumentId: 'BTC-USDT-SWAP.OKX',
      orderSide: 'BUY',
      orderType: 'MARKET',
      orderStatus: 'FILLED',
      quantity: '1',
      filledQty: '1',
      price: null,
      triggerPrice: null,
      avgPx: '100',
      reduceOnly: false,
      planId: null,
      role: null,
      tsLast: 1,
    })
    const fill = (strategyId: string, id: string) => ({
      tradeId: id,
      clientOrderId: id,
      venueOrderId: null,
      strategyId,
      instrumentId: 'BTC-USDT-SWAP.OKX',
      orderSide: 'BUY',
      lastQty: '1',
      lastPx: '100',
      commission: null,
      commissionCurrency: null,
      tsEvent: 1,
    })
    const snap = {
      ...base,
      orders: [order('A', 'o1'), order('B', 'o2')],
      fills: [fill('A', 'f1'), fill('B', 'f2'), fill('B', 'f3')],
    }
    const scoped = scopedTo(snap, 'B')
    expect(scoped.orders.map((item) => item.clientOrderId)).toEqual(['o2'])
    expect(scoped.fills.map((item) => item.tradeId)).toEqual(['f2', 'f3'])
    expect(scoped.instances).toHaveLength(2)
    expect(scopedTo(snap, null)).toBe(snap)
  })

  it('均价按最小变动价的小数位显示', () => {
    expect(onTick('1435.712918660', '0.01')).toBe('1435.71')
    expect(onTick('1435.7', null)).toBe('1435.7')
  })
})

describe('引擎锁 (engine.locks)', () => {
  const lock: EngineLock = {
    lock: 'drawdown',
    id: 'trend-btc',
    why: '回撤 12.50 超过线 10',
    effect: '峰值重置为当前盈亏 -12.50',
    since: null,
    token: 't1',
    releasable: true,
  }
  const withLocks = (locks?: EngineLock[]) => {
    const snap = snapshot([instance({})])
    return { ...snap, engine: { ...snap.engine, ...(locks ? { locks } : {}) } }
  }
  const button = (html: string) => html.match(/<button[^>]*>解锁…/)?.[0]

  it('原因和后果照引擎原话写；能解的锁按钮可点', () => {
    const html = render(withLocks([lock]))
    for (const piece of ['实例回撤锁', '回撤 12.50 超过线 10', '峰值重置为当前盈亏 -12.50'])
      expect(html).toContain(piece)
    expect(button(html)).toBeDefined()
    expect(button(html)).not.toMatch(DISABLED_ATTR)
  })

  it('引擎说解不了、或快照过期时按钮是灰的', () => {
    expect(button(render(withLocks([{ ...lock, releasable: false }])))).toMatch(DISABLED_ATTR)
    expect(button(render(withLocks([lock]), false, {}, { receivedAt: 0 }))).toMatch(DISABLED_ATTR)
  })

  it('交易锁锁着时按钮是灰的，旁边写明先解开哪把锁', () => {
    const html = render(withLocks([lock]), true)
    expect(button(html)).toMatch(DISABLED_ATTR)
    expect(html).toContain('先解开顶栏的交易锁')
    expect(render(withLocks([lock]))).not.toContain('先解开顶栏的交易锁')
  })

  it('老引擎不报锁：什么都不画', () => {
    expect(button(render(withLocks()))).toBeUndefined()
    expect(button(render(withLocks([])))).toBeUndefined()
  })

  it('回撤线锁只是现价盈亏变了：还是同一把；token、句子变了算变了', () => {
    const seen = { ...lock, lock: 'drawdown' as const, effect: '峰值重置为当前盈亏 -3.00, 回撤从 0 重新计' }
    const next = { ...seen, effect: '峰值重置为当前盈亏 1.25, 回撤从 0 重新计' }
    expect(sameLock(seen, [next])).toBe(next)
    expect(sameLock(seen, [{ ...next, token: 't2' }])).toBeNull()
    expect(sameLock(seen, [{ ...next, releasable: false }])).toBeNull()
    expect(sameLock(seen, [{ ...next, effect: '现在解不了: 盈亏或状态读不出' }])).toBeNull()
  })

  it('日亏锁的后果逐字对：线改了 token 不换', () => {
    const seen = { ...lock, lock: 'daily_loss' as const, effect: '日亏线 500, 解除后再亏满这个数会再锁' }
    expect(sameLock(seen, [{ ...seen, effect: seen.effect.replace('500', '900') }])).toBeNull()
  })

  it('token、原因、后果有一个变了就不是人看到的那把锁', () => {
    expect(sameLock(lock, [{ ...lock }])).not.toBeNull()
    for (const patch of [{ token: 't2' }, { why: '又亏了' }, { effect: '现在解不了' }, { id: 'other' }])
      expect(sameLock(lock, [{ ...lock, ...patch }])).toBeNull()
    expect(sameLock(lock, [])).toBeNull()
    expect(sameLock(lock, undefined)).toBeNull()
  })
})

describe('平仓并停止', () => {
  const own = [{ instrumentId: 'BTC-USDT-SWAP.OKX', side: 'LONG' as const, quantity: '0.02' }]

  it.each([
    ['gateway', true, true],
    ['gateway', undefined, true],
    ['okx-live', false, false],
  ] as const)('确认框按引擎真钱标记提示 %s / %s', (exec, realMoney, warn) => {
    const snap = snapshot([instance({ ownPositions: own })], exec)
    snap.instruments = [
      { instrumentId: own[0]!.instrumentId, multiplier: '0.1', priceIncrement: '1', sizeIncrement: '1' },
    ]
    if (realMoney !== undefined) snap.engine.realMoney = realMoney
    const html = renderToString(
      <I18nProvider i18n={i18n}>
        <PanelHostContext.Provider value={host(false)}>
          <InstancesView
            snapshot={snap}
            store={store(snap)}
            locked={false}
            records={{}}
            rejects={[]}
            now={Date.now()}
            selected={null}
            onSelect={() => {}}
            linkId={null}
            closeAsk="trend-btc"
          />
        </PanelHostContext.Provider>
      </I18nProvider>,
    )
    expect(html).toContain(exec === 'gateway' ? '现在要平 0.02 BTC' : '现在要平 0.002 BTC')
    expect(html.includes('确认后会真的平仓')).toBe(warn)
  })

  it('列得出要平什么、快照是眼下的才给', () => {
    expect(closeStopOffer(instance({ ownPositions: own }), true)).toEqual({ kind: 'ready', positions: own })
    expect(closeStopOffer(instance({ ownPositions: own }), false)).toEqual({ kind: 'stale' })
    expect(closeStopOffer(instance({ ownPositions: [] }), true)).toEqual({ kind: 'none' })
    expect(closeStopOffer(instance({}), true)).toEqual({ kind: 'unsupported' })
    expect(closeStopOffer(instance({ state: 'stopped', ownPositions: own }), true)).toBeNull()
    expect(closeStopOffer(instance({ state: 'unknown', ownPositions: own }), true)).toBeNull()
    expect(closeStopOffer(instance({ state: 'risk_paused', ownPositions: own }), true)).toBeNull()
    expect(closeStopOffer(undefined, true)).toBeNull()
  })

  it('部分平掉后确认框写眼下要平的量，不是开仓时的量', () => {
    const left = closeStopOffer(instance({ ownPositions: [{ ...own[0]!, quantity: '0.005' }] }), true)
    if (left?.kind !== 'ready') throw new Error('expected ready')
    const out = renderToString(
      <I18nProvider i18n={i18n}>
        <CloseStopPositions
          positions={left.positions}
          instruments={[
            { instrumentId: own[0]!.instrumentId, multiplier: '0.01', priceIncrement: '0.1', sizeIncrement: '0.001' },
          ]}
        />
      </I18nProvider>,
    )
    expect(out).toContain('现在要平 0.00005 BTC')
    expect(out).toContain('title="0.005 张"')
    expect(out).not.toContain('0.02')
  })

  it('读不到要平什么：照实说，不给数量，不能确认', () => {
    const offer = closeStopOffer(instance({}), true)
    const out = renderToString(
      <I18nProvider i18n={i18n}>
        <CloseStopNote offer={offer} instruments={[]} />
      </I18nProvider>,
    )
    expect(out).toContain('引擎没有报告本实例要平哪些仓位')
    expect(out).not.toContain('现在要平')
    expect(canCloseStop(offer, true)).toBe(false)
  })

  it('清单有坏行时说明数量问题，未平完也不能重试', () => {
    const offer = closeStopOffer(instance({ invalidClosePositions: true }), true)
    const out = renderToString(
      <I18nProvider i18n={i18n}>
        <CloseStopNote offer={offer} instruments={[]} />
      </I18nProvider>,
    )
    expect(canCloseStop(offer, true)).toBe(false)
    expect(out).toContain('数量')
  })

  it('上次没平完、仓已经没了：仍能确认，好让引擎撤单停下', () => {
    const none = closeStopOffer(instance({ ownPositions: [] }), true)
    expect(canCloseStop(none, true)).toBe(true)
    expect(canCloseStop(none, undefined)).toBe(false)
    expect(canCloseStop(closeStopOffer(instance({ ownPositions: [] }), false), true)).toBe(false)
    expect(canCloseStop(closeStopOffer(instance({}), true), true)).toBe(false)
  })

  it('有归属未确认或待认领的仓：不给按钮，也不说没有要平的', () => {
    const unconfirmed = [{ instrumentId: 'BTC-USDT-SWAP.OKX', side: 'LONG' as const, quantity: '1' }]
    const unclaimed = [{ instrumentId: 'ETH-USDT-SWAP.OKX', quantity: '-2', avgPrice: '1' }]
    expect(closeStopOffer(instance({ ownPositions: [], unconfirmedPositions: unconfirmed }), true)).toEqual({
      kind: 'unconfirmed',
      unconfirmed,
      unclaimed: [],
    })
    expect(closeStopOffer(instance({ ownPositions: own, unclaimed }), true)).toMatchObject({ kind: 'unconfirmed' })
  })

  it('只从停止框进，实例行不多一个按钮', () => {
    expect(instanceActions('running')).not.toContain('close_stop')
  })
})
