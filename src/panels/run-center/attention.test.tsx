// SPDX-License-Identifier: AGPL-3.0-only
import {
  checkSetParams,
  type EngineInstance,
  type EnginePosition,
  type EngineSnapshot,
  type EngineView,
} from '@katanaview/market/wire/engine'
import { I18nProvider } from '@lingui/react'
import { renderToString } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { EngineStore } from '../../connections/service/engine'
import { activateLocale, i18n } from '../../i18n/i18n'
import { attentionItems, heldPositions } from './attention-model'
import { InstancesView } from './InstancesView'
import { instanceRows, versionLabel } from './run-center-model'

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

describe('引擎给实例的说明', () => {
  it('原样列进要处理；没有这一项就不列', () => {
    const note = '停止已发，2 张入场单 30 秒没撤干净'
    const rows = (item: EngineInstance) => attentionItems(snapshot({ instances: [item] }), {}, [])
    expect(rows(instance({ id: 'a', note })).map((row) => row.text)).toEqual([`a：${note}`])
    expect(rows(instance({ id: 'a' }))).toEqual([])
  })
})

describe('策略版本', () => {
  it('有日期写日期加指纹前 7 位，没有照原样', () => {
    expect(versionLabel('0123456789ab', '2026-12-25')).toBe('2026-12-25 · 0123456')
    expect(versionLabel('1.0.0')).toBe('1.0.0')
  })
})

describe('旧版代码的实例', () => {
  const entry = {
    id: 'trend',
    name: '趋势',
    version: 'bbbbbbbbbbbb',
    status: 'paper',
    markets: [],
    summary: '',
    sources: [],
    params: {},
    paramsSchema: { type: 'object' as const, properties: {} },
    path: '',
  }
  const old = instance({ id: 'a', catalogId: 'trend', catalogVersion: 'aaaaaaaaaaaa', state: 'paused' })
  const snap = snapshot({ instances: [old], catalog: [entry] })

  it('名字照取，参数 schema 不套，并标成旧版', () => {
    expect(instanceRows(snap)[0]).toMatchObject({ name: '趋势', schema: null, outdated: true })
    expect(instanceRows(snapshot({ instances: [old] }))[0]).toMatchObject({ name: 'trend', outdated: false })
  })

  it('服务拒绝改参数时给出旧版这个原因', () => {
    expect(checkSetParams(snap, 'a', {})).toMatchObject({ ok: false, error: 'old_code' })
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

const render = (shot: EngineSnapshot, receivedAt: number) => {
  const now = Date.now()
  const view: EngineView = { link: 'connected', url: 'ws://x', snapshot: shot, budgets: {}, receivedAt }
  const state = { view }
  const store = { subscribe: () => () => {}, get: () => state } as unknown as EngineStore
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

describe('停止没做完的说明（引擎的 note）', () => {
  const NOTE = '撤开仓单超时，仍按停开仓跑着'
  const stopping = snapshot({ instances: [instance({ state: 'entries_stopped', note: NOTE })] })

  it('进要处理，原样带引擎的话；没有就不进', () => {
    expect(attentionItems(stopping, {}, []).map((item) => [item.text, item.instanceId])).toEqual([
      [`${instance({}).id}：${NOTE}`, instance({}).id],
    ])
    expect(attentionItems(snapshot({ instances: [instance({})] }), {}, [])).toEqual([])
  })

  it('这一行整段显示，不按三行折叠', () => {
    expect(render(stopping, Date.now())).toContain('kc-attention-text is-full')
  })

  it('实例行上也看得到', () => {
    expect(render(stopping, Date.now()).split(NOTE).length - 1).toBeGreaterThanOrEqual(2)
  })
})
