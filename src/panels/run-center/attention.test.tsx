// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EnginePosition, EngineSnapshot, EngineView } from '@katanaview/market/wire/engine'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { EngineStore } from '../../connections/service/engine'
import { activateLocale, i18n } from '../../i18n/i18n'
import { attentionItems, claimsFor, heldPositions } from './attention-model'
import { InstancesView } from './InstancesView'

// 运行中心的「要处理」与实例行的持仓：只摆引擎给的事实，不相加、不把过期的当现状。

beforeAll(() => activateLocale('zh-CN'))

const instance = (patch: Partial<EngineInstance>): EngineInstance => ({
  id: 'trend-btc',
  catalogId: 'trend_donchian',
  catalogVersion: '1.0.0',
  account: 'OKX-001',
  symbols: ['BTC-USDT-SWAP.OKX'],
  params: {},
  state: 'running',
  fillsToday: null,
  pnlToday: null,
  ...patch,
})

const position = (strategyId: string, instrumentId: string, unrealizedPnl: string): EnginePosition => ({
  instrumentId,
  strategyId,
  positionSide: 'LONG',
  quantity: '3',
  avgPxOpen: '100',
  realizedPnl: '0',
  unrealizedPnl,
  tsOpened: null,
})

const snapshot = (patch: Partial<EngineSnapshot> = {}): EngineSnapshot => ({
  engine: { node: 'n', exec: 'sandbox', venue: 'OKX', state: 'running', halted: null, ts: Date.now() },
  account: { accountId: 'OKX-001', balances: [] },
  strategies: [],
  catalog: [],
  instances: [instance({})],
  instruments: [],
  orders: [],
  fills: [],
  fillsTotal: null,
  fillsTruncated: false,
  positions: [],
  interventions: null,
  ...patch,
})

const plan = (strategyId: string, errors: string[]): EngineSnapshot['strategies'][number] => ({
  strategyId,
  catalogId: null,
  catalogVersion: null,
  planId: null,
  instrumentId: 'BTC-USDT-SWAP.OKX',
  side: 'flat',
  state: 'armed',
  done: false,
  entryPrice: null,
  stopPrice: null,
  extreme: null,
  errors,
})

const reject = (at: number, reason: string) => ({
  at,
  instance: 'trend-btc',
  account: 'OKX-001',
  clientOrderId: `o-${at}`,
  instrumentId: 'BTC-USDT-SWAP.OKX',
  side: 'BUY' as const,
  quantity: '1',
  check: 'max_position' as const,
  reason,
})

const failedStop = (recordedAt: number) => ({
  recordedAt,
  action: 'instance.stop',
  source: 'panel',
  reason: '收盘前清掉',
  outcome: 'failed',
})

describe('要处理', () => {
  it('没有事是空的', () => {
    expect(attentionItems(snapshot(), {}, [])).toEqual([])
  })

  it('停机、实例出错与风控暂停、计划报错、拒单、失败干预各成一行，能定位的带实例', () => {
    const items = attentionItems(
      snapshot({
        engine: { ...snapshot().engine, halted: '停止记号在' },
        instances: [instance({}), instance({ id: 'a', state: 'error' }), instance({ id: 'b', state: 'paused' })],
        strategies: [plan('trend-btc', ['旧的', '下单价不合精度']), plan('manual', ['没有行情'])],
        interventions: [failedStop(1), failedStop(2), { ...failedStop(3), outcome: 'succeeded' }],
      }),
      { b: { riskPaused: { drawdown: '40', line: '30' } } as never },
      [reject(20, '超过最大仓位'), reject(10, '更早的')],
    )
    expect(items.map((item) => [item.text, item.instanceId])).toEqual([
      ['引擎停住了：停止记号在', null],
      ['a 出错了', 'a'],
      ['b 回撤到线，已暂停', 'b'],
      ['trend-btc 的计划报错 2 条：下单价不合精度', 'trend-btc'],
      ['manual 的计划报错 1 条：没有行情', null],
      ['trend-btc 有 2 笔下单被网关拒，最近拦在最大仓位：超过最大仓位', 'trend-btc'],
      ['面板发的「停止实例」失败 2 次，见干预记录', null],
    ])
    expect(items.at(-1)!.at).toBe(2)
  })
})

describe('回撤闸进要处理', () => {
  it('警戒和停止进列表，正常和判不出不进', () => {
    const rows = (status: 'ok' | 'warn' | 'stopped' | 'unknown') => {
      const base = snapshot()
      const drawdownGate = {
        warnPct: '5',
        stopPct: '10',
        missing: [],
        status,
        drawdownPct: '12.00',
        peakEquity: null,
        equity: null,
        currency: null,
        at: 1,
      }
      return attentionItems({ ...base, engine: { ...base.engine, drawdownGate } }, {}, []).map((row) => row.text)
    }
    expect(rows('stopped')).toEqual(['账户回撤到停止线，已停止加仓；减仓和止损照常（当前回撤 12.00%）'])
    expect(rows('warn')).toEqual(['账户回撤到警戒线（当前回撤 12.00%）'])
    expect(rows('ok')).toEqual([])
    expect(rows('unknown')).toEqual([])
  })
})

describe('实例的持仓', () => {
  it('按实例取；同品种多条持仓时浮盈标成品种合计', () => {
    const held = heldPositions(
      snapshot({
        positions: [
          position('trend-btc', 'BTC-USDT-SWAP.OKX', '7'),
          position('other', 'BTC-USDT-SWAP.OKX', '7'),
          position('trend-btc', 'ETH-USDT-SWAP.OKX', '2'),
        ],
      }),
      'trend-btc',
    )
    expect(held.map((row) => [row.position.instrumentId, row.sharedInstrument])).toEqual([
      ['BTC-USDT-SWAP.OKX', true],
      ['ETH-USDT-SWAP.OKX', false],
    ])
  })
})

const fakeStore = (shot: EngineSnapshot, receivedAt: number, instanceCall?: EngineStore['instance']) => {
  const view: EngineView = { link: 'connected', url: 'ws://x', snapshot: shot, budgets: {}, receivedAt }
  const state = { view }
  return { subscribe: () => () => {}, get: () => state, instance: instanceCall } as unknown as EngineStore
}

const render = (shot: EngineSnapshot, receivedAt: number, store = fakeStore(shot, receivedAt)) => {
  const now = Date.now()
  return renderToString(
    <I18nProvider i18n={i18n}>
      <InstancesView
        snapshot={shot}
        store={store}
        locked={false}
        budgets={{}}
        guards={{}}
        rejects={[]}
        now={now}
        selected={null}
        onSelect={() => {}}
      />
    </I18nProvider>,
  ).replaceAll('<!-- -->', '')
}

describe('实例列表上的要处理与持仓', () => {
  it('仓位记在 EXTERNAL 名下时不写空仓', () => {
    const html = render(snapshot({ positions: [position('EXTERNAL', 'BTC-USDT-SWAP.OKX', '7')] }), Date.now())
    expect(html).toContain('有仓位，没记在本实例名下')
    expect(html).not.toContain('空仓')
    const other = render(snapshot({ positions: [position('EXTERNAL', 'ETH-USDT-SWAP.OKX', '7')] }), Date.now())
    expect(other).toContain('空仓')
  })

  const broken = snapshot({ instances: [instance({ state: 'error' })] })

  it('有事才画，带查看按钮；行里没有持仓写空仓，今日盈亏写口径', () => {
    const html = render(broken, Date.now())
    expect(html).toContain('要处理 · 1 件')
    expect(html).toContain('>查看<')
    expect(html).toContain('空仓')
    expect(html).toContain('今天成交，不含隔夜仓')
    expect(render(snapshot(), Date.now())).not.toContain('kc-attention')
  })

  it('快照过期不列旧事实，持仓标过期前', () => {
    const html = render(broken, 0)
    expect(html).not.toContain('要处理 · ')
    expect(html).toContain('快照过期，现在有没有要处理的事不知道')
    expect(html).toContain('过期前的持仓')
  })
})

describe('认不出来源的仓', () => {
  const unclaimed = [
    { instrumentId: 'BTC-USDT-SWAP.OKX', quantity: '-0.50', avgPrice: '45720.1' },
    { instrumentId: 'ETH-USDT-SWAP.OKX', quantity: '3', avgPrice: '2500' },
  ]
  const shot = snapshot({ instances: [instance({ unclaimed })] })

  it('每个实例一组，列全部条目和两个选择，不抢焦点；空数组和不带这个键不画', () => {
    const html = render(shot, Date.now())
    expect(html).toContain('要处理 · 1 件')
    expect(html).toContain('BTC-USDT-SWAP.OKX · 空 · 数量 0.50 · 均价 45720.1')
    expect(html).toContain('ETH-USDT-SWAP.OKX · 多 · 数量 3 · 均价 2500')
    expect(html).toContain('是策略的，接管')
    expect(html).toContain('是我自己的，别动')
    expect(html.toLowerCase()).not.toContain('autofocus')
    expect(render(snapshot({ instances: [instance({ unclaimed: [] })] }), Date.now())).not.toContain('kc-attention')
  })

  it('引擎不答应：条目还在，原因原样写出；快照过期也不藏原因', async () => {
    const calls: unknown[] = []
    const refuse: EngineStore['instance'] = async (command, id) => {
      calls.push([command, id])
      return { ok: false, message: 'ack timeout: engine did not answer' }
    }
    for (const receivedAt of [Date.now(), 0]) {
      const store = fakeStore(shot, receivedAt, refuse)
      await claimsFor(store).answer('leave_position', shot.instances[0])
      const html = render(shot, receivedAt, store)
      expect(html).toContain('trend-btc 的认领没成功：ack timeout: engine did not answer')
      expect(html.includes('是我自己的，别动')).toBe(receivedAt !== 0)
    }
    expect(calls[0]).toEqual(['leave_position', 'trend-btc'])
  })

  it('引擎答应了也不当处理完：下一帧还带着就还列着', async () => {
    const store = fakeStore(shot, Date.now(), async () => ({ ok: true }))
    await claimsFor(store).answer('adopt_position', shot.instances[0])
    const html = render(shot, Date.now(), store)
    expect(html).toContain('是策略的，接管')
    expect(html).not.toContain('认领没成功')
  })
})
