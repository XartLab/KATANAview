// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineSnapshot } from '@katanaview/market/wire/engine'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { EngineState, EngineStore } from '../../connections/service/engine'
import {
  engineProcessPhase,
  requestEngineProcess,
  resetEngineProcess,
  type EngineProcessPhase,
} from '../../connections/service/engine-process'
import { activateLocale, i18n } from '../../i18n/i18n'
import { docHeadings } from '../../ui/Markdown'
import { CATALOG_ITEMS } from '../catalog'
import { parseHelpAddress } from '../help/help-address'
import { loadHelpDoc } from '../help/help-docs'
import type { PanelContext } from '../kit/types'
import { isBuilt, specFor } from '../registry'
import { engineConfigHelp, engineStartHelp } from './engine-guide'
import { EngineProcessView } from './EngineProcessControl'
import { RunCenterBody } from './RunCenterBody'
import {
  catalogRows,
  engineIdle,
  planRows,
  recentFills,
  recentInterventions,
  subtract,
  workingOrders,
} from './run-center-model'

import { runCenterSpec } from './spec'

// 运行中心（#409）的结构：没有引擎时的空态、计划卡上的止损与「已上移」、挂单只列没完结的、停止没确认时写明。
// 真引擎经服务推到浏览器里的那一遍在 PR 的端到端证据里（k-atana 回放引擎）。

const NOW = Date.now()

const SNAPSHOT: EngineSnapshot = {
  engine: { node: 'katana-engine', exec: 'replay', venue: 'OKX', state: 'running', halted: null, ts: NOW },
  account: { accountId: 'OKX-001', balances: [{ currency: 'USDT', total: '10034.1', free: '10034.1', locked: '0' }] },
  strategies: [
    {
      strategyId: 'Plan-demo',
      planId: 'demo',
      instrumentId: 'BTC-USDT-SWAP.OKX',
      side: 'long',
      state: 'RUNNING',
      done: false,
      entryPrice: '68000.0',
      stopPrice: '70721.2',
      extreme: '71321.2',
      errors: [],
      catalogId: null,
      catalogVersion: null,
      canOpen: true,
    },
  ],
  catalog: [],
  orders: [
    order({ clientOrderId: 'O-1', role: 'entry', orderType: 'MARKET', orderStatus: 'FILLED', tsLast: NOW - 5000 }),
    order({
      clientOrderId: 'O-2',
      role: 'stop',
      orderType: 'STOP_MARKET',
      triggerPrice: '70721.2',
      tsLast: NOW - 1000,
    }),
  ],
  fillsTotal: null,
  fillsTruncated: false,
  fills: [
    {
      tradeId: 'T-1',
      clientOrderId: 'O-1',
      venueOrderId: null,
      strategyId: 'Plan-demo',
      instrumentId: 'BTC-USDT-SWAP.OKX',
      orderSide: 'BUY',
      lastQty: '0.010',
      lastPx: '68000.0',
      commission: '0.34',
      commissionCurrency: 'USDT',
      tsEvent: NOW - 5000,
    },
  ],
  positions: [
    {
      instrumentId: 'BTC-USDT-SWAP.OKX',
      strategyId: 'Plan-demo',
      positionSide: 'LONG',
      quantity: '0.010',
      avgPxOpen: '68000.0',
      realizedPnl: '-0.34',
      unrealizedPnl: '33.21',
      tsOpened: NOW - 5000,
    },
  ],
  instances: [],
  instruments: [],
  interventions: null,
}

function order(patch: Partial<EngineSnapshot['orders'][number]>): EngineSnapshot['orders'][number] {
  return {
    clientOrderId: 'O',
    venueOrderId: null,
    strategyId: 'Plan-demo',
    instrumentId: 'BTC-USDT-SWAP.OKX',
    orderSide: 'BUY',
    orderType: 'MARKET',
    orderStatus: 'ACCEPTED',
    quantity: '0.010',
    filledQty: '0',
    price: null,
    triggerPrice: null,
    avgPx: null,
    reduceOnly: false,
    planId: 'demo',
    role: null,
    tsLast: null,
    ...patch,
  }
}

const fixed = (state: EngineState): EngineStore => ({
  get: () => state,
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

const render = (state: EngineState) =>
  renderToString(
    <I18nProvider i18n={i18n}>
      <RunCenterBody ctx={{} as PanelContext} store={fixed(state)} />
    </I18nProvider>,
  )

// 在线夹具表示刚收到一帧。用例共用的事件时间 NOW 可能已早于引擎的过期时间。
const connected = (snapshot: EngineSnapshot = SNAPSHOT): EngineState => ({
  view: { link: 'connected', url: 'ws://127.0.0.1:47710', snapshot, receivedAt: Date.now(), records: {} },
  stop: { status: 'idle' },
})

describe('运行中心', () => {
  afterEach(() => resetEngineProcess())
  it('快照过期或断开：页头写明下面是最后一次读到的', () => {
    const stale = '引擎数据过期或连接断了'
    expect(render(connected())).not.toContain(stale)
    const old = connected()
    expect(render({ ...old, view: { ...old.view!, receivedAt: NOW - 3_600_000 } })).toContain(stale)
    expect(render({ ...old, view: { ...old.view!, link: 'connecting' } })).toContain(stale)
  })

  it('引擎在线、一个实例都没有：时间带还在，能回看以前的', () => {
    expect(render(connected())).toContain('正在读运行记录')
  })

  it('引擎还在说桥协议 v1：明说要升级到 v2，不是通用的错误或空视图', () => {
    const html = render({
      view: {
        link: 'connected',
        url: 'ws://127.0.0.1:47710',
        snapshot: null,
        receivedAt: null,
        records: {},
        message: 'the engine speaks bridge protocol v1; v2 is required, upgrade the engine',
        protocolMismatch: { engine: 1, required: 2 },
      },
      stop: { status: 'idle' },
    })
    expect(html).toContain('协议不匹配')
    expect(html).toContain('桥协议 v1')
    expect(html).toContain('升级到 v2')
  })

  it('目录「量化」组里我们自己的入口，已实装，注册表里是这一份规格', () => {
    const items = CATALOG_ITEMS.filter((item) => item.kind === 'runCenter')
    expect(items).toHaveLength(1)
    expect(items[0]!.source).toBe('KATANA')
    expect(isBuilt('runCenter')).toBe(true)
    expect(specFor('runCenter')).toBe(runCenterSpec)
  })

  it('没有引擎：空态写怎么起引擎，不画假数据，头上不摆停止钮（#2355）', () => {
    const html = render({ view: null, message: '本机服务已断开', stop: { status: 'idle' } })
    expect(html).toContain('没有引擎的数据')
    expect(html).toContain('katana.py engine')
    expect(html).not.toContain('kc-run-plan')
    expect(html).not.toContain('停止引擎')
  })

  it('没有引擎的四种情况各写各的字，不混成「引擎没在运行」（#2358 审查）：服务没连上、服务没配引擎、引擎没起、正在连', () => {
    const view = (over: object) => ({
      link: 'connecting' as const,
      url: 'ws://127.0.0.1:47710',
      snapshot: null,
      receivedAt: null,
      records: {},
      ...over,
    })
    const head = (html: string) => html.slice(html.indexOf('kc-run-head'), html.indexOf('</header>'))
    // 按钮（打开应用内帮助），不是外链：桌面版的外链交给系统浏览器，点了界面里没有任何变化（#3324）
    const docLink = /<button [^>]*class="[^"]*k-btn lnk[^"]*"[^>]*>/

    // 本机服务没连上：没有视图，也不是服务说没配
    const down = head(render({ view: null, message: '本机服务已断开', code: 'disconnected', stop: { status: 'idle' } }))
    expect(down).toMatch(/kc-run-light is-idle/)
    expect(down).toContain('本机服务没连上')
    expect(down).not.toContain('引擎没在运行')
    expect(down).not.toMatch(docLink)

    // 服务没配外部引擎：两种来源（订阅被拒 unavailable、视图里 link=off）
    for (const state of [
      { view: null, message: '本机服务没有配外部引擎', code: 'unavailable', stop: { status: 'idle' as const } },
      { view: view({ link: 'off' }), stop: { status: 'idle' as const } },
    ]) {
      const off = head(render(state))
      expect(off).toContain('本机服务没配外部引擎')
      expect(off).not.toContain('引擎没在运行')
      expect(off).toMatch(new RegExp(`${docLink.source}怎么配</button>`))
      expect(off).not.toContain('停止引擎')
    }

    // 引擎没起：服务在连、桥那头没人应
    const stopped = head(render({ view: view({ message: 'connect ECONNREFUSED' }), stop: { status: 'idle' } }))
    expect(stopped).toMatch(/引擎没在运行(<!-- -->|\s)*·/)
    expect(stopped).toMatch(new RegExp(`${docLink.source}怎么启动</button>`))
    expect(stopped).not.toMatch(/<strong>[^<]*<\/strong>/)
    expect(stopped).not.toContain('<a ')

    // 正在连：没回音也没报错，不写成「没在运行」
    const connecting = head(render({ view: view({}), stop: { status: 'idle' } }))
    expect(connecting).toContain('正在连引擎')
    expect(connecting).not.toContain('引擎没在运行')
    expect(connecting).not.toMatch(docLink)
  })

  it('「怎么启动」「怎么配」指到打包帮助里真有的标题，英文界面读到英文内容（#3324）', async () => {
    try {
      for (const locale of ['zh-CN', 'en'] as const) {
        await activateLocale(locale)
        const text = await loadHelpDoc('engine')
        const anchors = docHeadings(text).map((heading) => heading.anchor)
        for (const address of [engineStartHelp(), engineConfigHelp()]) {
          const target = parseHelpAddress(address)
          expect(target?.doc).toBe('engine')
          expect(anchors).toContain(target?.anchor)
        }
        expect(/[\u4e00-\u9fff]/.test(text)).toBe(locale === 'zh-CN')
      }
    } finally {
      await activateLocale('zh-CN')
    }
  })

  it('引擎起不来的原因（看护层的 stderr 尾巴）写在头上的灯旁（#3198 判据 5）', async () => {
    const view = (over: object) => ({
      link: 'connecting' as const,
      url: 'ws://127.0.0.1:47710',
      snapshot: null,
      receivedAt: null,
      records: {},
      ...over,
    })
    await requestEngineProcess({ url: 'http://127.0.0.1:1', token: 't' }, () =>
      Promise.resolve(
        Response.json({ connections: [{ id: 'e', provider: 'engine', link: 'failed', reason: '找不到 uta: …' }] }),
      ),
    )
    const html = render({ view: view({ message: 'connect ECONNREFUSED' }), stop: { status: 'idle' } })
    expect(html).toContain('kc-run-detail')
    expect(html).toContain('找不到 uta')
  })

  it('引擎进程：关着给「启动引擎」，起不来给「重试」，在跑给「关闭引擎进程」（#3198 判据 5）', () => {
    expect(engineProcessPhase(true, null)).toBe('starting')
    expect(engineProcessPhase(true, { link: 'stopped' })).toBe('starting')
    const view = (phase: EngineProcessPhase) =>
      renderToString(
        <I18nProvider i18n={i18n}>
          <EngineProcessView phase={phase} failure="" onStart={() => {}} onStop={() => {}} onRetry={() => {}} />
        </I18nProvider>,
      )
    for (const link of ['running', 'worker', 'unknown']) {
      const html = view(engineProcessPhase(false, { link }))
      expect(html).not.toContain('进程已关')
      expect(html).toContain(link === 'worker' ? '工作进程仍在运行' : '状态不明，请核对')
    }
    expect(view('off')).toContain('启动引擎')
    expect(view('off')).not.toContain('关闭引擎进程')
    expect(view('failed')).toContain('重试')
    expect(view('running')).toContain('关闭引擎进程')
    expect(view('running')).not.toContain('启动引擎')
    expect(view('unknown')).toContain('启动引擎')
    expect(view('worker')).not.toContain('启动引擎')
  })

  it('引擎进程：启动中写走到哪一步，起不来写原因（#3198）', () => {
    const view = (phase: EngineProcessPhase, more: { step?: string; reason?: string }) =>
      renderToString(
        <I18nProvider i18n={i18n}>
          <EngineProcessView
            phase={phase}
            failure=""
            {...more}
            onStart={() => {}}
            onStop={() => {}}
            onRetry={() => {}}
          />
        </I18nProvider>,
      )
    expect(view('starting', { step: '正在启动网关' })).toContain('正在启动网关')
    expect(view('starting', {})).toContain('进程启动中')
    expect(view('running', { step: '正在启动网关' })).toContain('进程在跑')
    expect(view('failed', { reason: 'exec-connect timeout' })).toContain('进程起不来：exec-connect timeout')
  })

  it('四种情况的纯判断：有快照、协议不匹配不算没引擎', () => {
    const view = (over: object) =>
      ({ link: 'connected', url: '', snapshot: null, receivedAt: null, records: {}, ...over }) as never
    expect(engineIdle({ view: null })).toBe('service-down')
    expect(engineIdle({ view: null, code: 'disconnected' })).toBe('service-down')
    expect(engineIdle({ view: null, code: 'unavailable' })).toBe('not-configured')
    expect(engineIdle({ view: view({ link: 'off' }) })).toBe('not-configured')
    expect(engineIdle({ view: view({ link: 'connecting', message: 'x' }) })).toBe('not-running')
    expect(engineIdle({ view: view({ link: 'connecting' }) })).toBe('connecting')
    expect(engineIdle({ view: view({ link: 'connected' }) })).toBe('connecting')
    expect(engineIdle({ view: view({ protocolMismatch: { engine: 1, required: 2 } }) })).toBeNull()
    expect(engineIdle(connected())).toBeNull()
  })

  it('协议不匹配是真故障：照旧用危险灯写原因，不收成灰字', () => {
    const html = render({
      view: {
        link: 'connected',
        url: 'ws://127.0.0.1:47710',
        snapshot: null,
        receivedAt: null,
        records: {},
        protocolMismatch: { engine: 1, required: 2 },
      },
      stop: { status: 'idle' },
    })
    expect(html).not.toContain('is-idle')
    expect(html).toContain('协议不匹配')
  })

  it('引擎桥连不上：写「引擎没在运行」、给「重试」，原始报错只在折起的「详情」里，不进灯旁的说明', () => {
    const raw = 'cannot reach the engine: connect ECONNREFUSED 127.0.0.1:47710'
    const html = render({
      view: {
        link: 'connecting',
        url: 'ws://127.0.0.1:47710',
        snapshot: null,
        receivedAt: null,
        records: {},
        message: raw,
      },
      stop: { status: 'idle' },
    })
    expect(html).toContain('引擎没在运行')
    expect(html).toMatch(/<button[^>]*>重试<\/button>/)
    expect(html).toContain('katana.py engine')
    expect(html).toMatch(/<details[^>]*><summary>详情<\/summary><pre>cannot reach the engine: connect ECONNREFUSED/)
    // 灯旁的说明不带原始报错。
    expect(html).not.toMatch(/kc-run-detail">[^<]*ECONNREFUSED/)
  })

  it('连着引擎：计划卡写止损和已上移的距离，标明执行端，挂单只列没完结的', () => {
    const html = render(connected())
    expect(html).toContain('回放（本地价格，模拟撮合）')
    expect(html).toContain('70721.2')
    expect(html).toContain('2721.2')
    expect(html).toContain('止损')
    expect(html).not.toMatch(/<button[^>]*\sdisabled(?=[\s=>])[^>]*>停止引擎/)
    const rows = planRows(SNAPSHOT)
    expect(rows[0]).toMatchObject({ locked: '2721.2', working: 1 })
    expect(rows[0]!.stopOrder?.clientOrderId).toBe('O-2')
    expect(workingOrders(SNAPSHOT).map((item) => item.clientOrderId)).toEqual(['O-2'])
    expect(recentFills(SNAPSHOT)).toHaveLength(1)
  })

  it('价差精确相减，不经浮点', () => {
    expect(subtract('1.0000000000000001', '1.0000000000000000')).toBe('0.0000000000000001')
    expect(subtract('68000', '70721.2')).toBe('-2721.2')
    expect(subtract('5', '3')).toBe('2')
    expect(subtract('-0.5', '0.25')).toBe('-0.75')
  })

  it('空头的已上移按入场减止损算', () => {
    const short = {
      ...SNAPSHOT,
      strategies: [{ ...SNAPSHOT.strategies[0]!, side: 'short' as const, entryPrice: '70000', stopPrice: '69500.5' }],
    }
    expect(planRows(short)[0]!.locked).toBe('499.5')
  })

  it('本机服务断线但最后一帧还没超时，头部也不能继续报正常', () => {
    const header = render({ ...connected(), code: 'disconnected', message: '本机服务已断开' }).split('</header>')[0]
    expect(header).toContain('本机服务已断开')
    expect(header).toContain('策略状态待核实')
    expect(header).not.toContain('运行中')
    expect(header).toContain('停止引擎')
    expect(header).not.toContain('启动策略')
  })

  it('实盘：执行端标签写「OKX 实盘（真钱）」并标红', () => {
    const live = { ...SNAPSHOT, engine: { ...SNAPSHOT.engine, exec: 'okx-live' } }
    const html = render(connected(live))
    expect(html).toContain('OKX 实盘（真钱）')
    expect(html).toContain('kc-run-exec is-live')
  })

  it('停止没确认：写「引擎未确认停止」和原因', () => {
    const html = render({ ...connected(), stop: { status: 'failed', at: NOW, message: '引擎桥没有连上' } })
    expect(html).toContain('引擎未确认停止')
    expect(html).toContain('引擎桥没有连上')
  })

  it('干预记录（#708）：引擎没带写「引擎未提供」，不在面板里造；带了空的写「还没有干预」', () => {
    const missing = render(connected())
    expect(missing).toContain('干预记录')
    expect(missing).toContain('引擎未提供')
    expect(recentInterventions(SNAPSHOT)).toBeNull()
    const none = render(connected({ ...SNAPSHOT, interventions: [] }))
    expect(none).toContain('还没有干预')
    expect(none).not.toContain('引擎未提供')
  })

  it('干预记录：一行一条，时间 / 动作 / 来源 / 原因，最近的在前；认不得的动作原样写', () => {
    const snapshot: EngineSnapshot = {
      ...SNAPSHOT,
      interventions: [
        { recordedAt: NOW - 60_000, action: 'stop', source: 'panel', reason: '核对仓位', outcome: 'requested' },
        { recordedAt: NOW - 30_000, action: 'resume', source: 'cli', reason: '核对完成', outcome: 'succeeded' },
        {
          recordedAt: null,
          action: 'something_new',
          source: 'panel',
          reason: 'panel stop (未填)',
          outcome: 'succeeded',
        },
      ],
    }
    expect(recentInterventions(snapshot)?.map((row) => row.reason)).toEqual([
      'panel stop (未填)',
      '核对完成',
      '核对仓位',
    ])
    const html = render(connected(snapshot))
    for (const head of ['时间', '动作', '来源', '结果', '原因'])
      // 表头的字多包了一层（列头可以带小字副标题，KatanaUI#58 所在的版本）。
      expect(html).toContain(
        `<span class="k-grid-head-text"><span class="k-grid-head-name"><span>${head}</span></span></span>`,
      )
    const cells = (needle: string) => html.match(new RegExp(`role="cell"[^>]*>${needle}</div>`, 'g'))?.length ?? 0
    expect(html).toMatch(
      />停止<\/div><div[^>]*>面板<\/div><div[^>]*><span[^>]*>已请求<\/span><\/div><div[^>]*>核对仓位<\/div>/,
    )
    expect(html).toMatch(
      />解除停止<\/div><div[^>]*>命令行<\/div><div[^>]*><span[^>]*>成功<\/span><\/div><div[^>]*>核对完成<\/div>/,
    )
    expect(cells('something_new')).toBe(1)
    expect(html).not.toContain('引擎未提供')
  })

  it('干预记录的结果（#1261）：成功写「成功」、已请求写「已请求」，失败的写「失败」并用失败色（类名 is-failed）', () => {
    const snapshot: EngineSnapshot = {
      ...SNAPSHOT,
      interventions: [
        { recordedAt: NOW - 90_000, action: 'resume', source: 'cli', reason: '核对完成', outcome: 'succeeded' },
        { recordedAt: NOW - 60_000, action: 'stop', source: 'panel', reason: '收工', outcome: 'requested' },
        { recordedAt: NOW - 30_000, action: 'stop', source: 'panel', reason: '桥断了', outcome: 'failed' },
      ],
    }
    const html = render(connected(snapshot))
    expect(html).toContain('<span class="kc-run-outcome is-failed">失败</span>')
    expect(html).toContain('<span class="kc-run-outcome">已请求</span>')
    expect(html).toContain('<span class="kc-run-outcome">成功</span>')
    expect(html.match(/is-failed/g)).toHaveLength(1)
  })

  it('等信号的策略：写「等信号」和「平」，不认领没打计划标签的单', () => {
    const idle = {
      ...SNAPSHOT.strategies[0]!,
      strategyId: 'Trend-btc',
      planId: null,
      side: 'flat' as const,
      entryPrice: null,
      stopPrice: null,
      extreme: null,
    }
    const snapshot = { ...SNAPSHOT, strategies: [idle], orders: [order({ planId: null, role: null })] }
    const html = render(connected(snapshot))
    expect(html).toContain('等信号')
    expect(html).toContain('平')
    expect(planRows(snapshot)[0]).toMatchObject({ working: 0, stopOrder: null, locked: null })
  })

  it('策略库：一行一个策略，写版本、状态、市场，标出正在跑的实例，点开有参数、出处和代码目录', () => {
    const trend = {
      ...SNAPSHOT.strategies[0]!,
      strategyId: 'Trend-trend_donchian',
      planId: null,
      side: 'flat' as const,
      catalogId: 'trend_donchian',
      catalogVersion: '1.0.0',
    }
    const entry = (id: string, status: string) => ({
      id,
      name: id === 'trend_donchian' ? '唐奇安突破趋势跟随' : '资金费套利',
      version: '1.0.0',
      status,
      markets: ['crypto'],
      summary: '收盘突破前 N 根通道入场',
      sources: ['Curtis Faith, Way of the Turtle'],
      params: { risk: '30', entry_period: 20 },
      paramsSchema: { type: 'object' as const, properties: {} },
      path: `backend/app/execution/strategies/${id}`,
    })
    const snapshot = {
      ...SNAPSHOT,
      strategies: [SNAPSHOT.strategies[0]!, trend],
      catalog: [entry('funding_arb', 'retired'), entry('trend_donchian', 'live')],
    }
    const html = render(connected(snapshot))
    expect(html).toContain('2 个策略')
    expect(html).toContain('唐奇安突破趋势跟随')
    expect(html).toContain('trend_donchian · 1.0.0')
    expect(html).toMatch(/data-status="live"[^>]*>实盘/)
    expect(html).toMatch(/data-status="retired"[^>]*>退役/)
    expect(html).toContain('运行中 · BTC-USDT-SWAP.OKX')
    expect(html).toContain('未运行')
    expect(html).toContain('entry_period')
    expect(html).toContain('Curtis Faith, Way of the Turtle')
    expect(html).toContain('backend/app/execution/strategies/trend_donchian')
    const rows = catalogRows(snapshot)
    expect(rows.map((row) => row.running.map((s) => s.strategyId))).toEqual([[], ['Trend-trend_donchian']])
  })

  it('引擎没发策略库：写明要新版引擎，不画假的', () => {
    const html = render(connected())
    expect(html).toContain('引擎没有发来策略库')
    expect(html).not.toContain('kc-run-strategy')
  })

  it('策略报错：计划卡标红并列出错误', () => {
    const broken = { ...SNAPSHOT, strategies: [{ ...SNAPSHOT.strategies[0]!, errors: ['modify_order 被拒'] }] }
    const html = render(connected(broken))
    expect(html).toContain('is-error')
    expect(html).toContain('modify_order 被拒')
  })

  it('要处理紧跟引擎状态行，在回撤尺和实例列表之前；没有要处理的不占地方', () => {
    const instance = (id: string, state: 'running' | 'error'): EngineSnapshot['instances'][number] => ({
      id,
      catalogId: 'trend',
      catalogVersion: '1',
      account: 'OKX-001',
      symbols: ['BTC-USDT-SWAP.OKX'],
      params: {},
      state,
      fillsToday: null,
      pnlToday: null,
      drawdown: { stop: '100', currency: 'USDT', peakPnl: '0', pnl: '-10', tripped: false, reason: null },
    })
    const broken = render(
      connected({ ...SNAPSHOT, instances: [instance('ok-btc', 'running'), instance('bad-ada', 'error')] }),
    )
    const at = (text: string) => broken.indexOf(text)
    expect(at('引擎：')).toBeGreaterThan(-1)
    expect(at('要处理 · ')).toBeGreaterThan(at('引擎：'))
    expect(at('要处理 · ')).toBeLessThan(at('离回撤线还有多远'))
    expect(at('离回撤线还有多远')).toBeLessThan(at('aria-label="实例"'))
    expect(broken.match(/要处理 · /g)).toHaveLength(1)
    const quiet = render(connected({ ...SNAPSHOT, instances: [instance('ok-btc', 'running')] }))
    expect(quiet).not.toContain('kc-attention')
  })

  it('切到英文：标题、执行端、停止按钮都是英文', async () => {
    await activateLocale('en')
    try {
      const html = render(connected())
      expect(html).toContain('Replay (local prices, simulated fills)')
      expect(html).toContain('Stop engine')
      expect(html).toContain('Stop trailed by')
      expect(html).not.toContain('停止引擎')
    } finally {
      await activateLocale('zh-CN')
    }
  })
})
