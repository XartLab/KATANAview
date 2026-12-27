// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineBudgetState } from '@katanaview/market/wire/engine-budget'
import type { EngineInstance, EngineSnapshot } from '@katanaview/market/wire/engine'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { symbolRef } from '../kit/engine-symbol'
import { instanceRows } from './run-center-model'
import { instanceAlerts } from './instance-alerts'
import { drawdownLines, heldBack, keepOrder, rejectPoint, stopGapText, usedPct, watchRows } from './watch-model'

beforeAll(() => activateLocale('zh-CN'))

const NOW = 1_000_000
const instance = (id: string, patch: Partial<EngineInstance> = {}): EngineInstance => ({
  id,
  catalogId: 'trend',
  catalogVersion: '1',
  account: 'OKX-001',
  symbols: ['BTC-USDT-SWAP.OKX'],
  params: {},
  state: 'running',
  fillsToday: null,
  pnlToday: null,
  drawdown: null,
  ...patch,
})
const snap = (instances: EngineInstance[], strategies: unknown[] = []) =>
  ({
    engine: { ts: NOW },
    instances,
    strategies,
    catalog: [],
    positions: [],
    orders: [],
    instruments: [],
  }) as unknown as EngineSnapshot
const budget = (stop: string | null, drawdown: string | null): EngineBudgetState => ({
  budget: stop ? { drawdownStop: stop } : null,
  pending: null,
  drawdown,
  riskPaused: null,
  unpriced: [],
})
const feeds = (id: string, ok: boolean) => ({ strategyId: id, dataFeeds: [{ waitingFor: 'BTC 1m', ok }] })
const order = (snapshot: EngineSnapshot, budgets: Record<string, EngineBudgetState> = {}) =>
  watchRows(instanceRows(snapshot), snapshot, budgets, NOW).map((row) => row.row.instance.id)

const held = (strategyId: string, priceTs: number | null) => ({
  instrumentId: 'BTC-USDT-SWAP.OKX',
  strategyId,
  positionSide: 'LONG',
  quantity: '2',
  avgPxOpen: '60000',
  unrealizedPnl: '40',
  priceTs,
})

describe('盯着：要人处理的排最前', () => {
  it('出错、没回音、状态不明、风控暂停、快到线依次排前，正常的在后', () => {
    const snapshot = snap(
      [
        instance('ok'),
        instance('near'),
        instance('paused', { state: 'paused' }),
        instance('unknown', { state: 'unknown' }),
        instance('silent'),
        instance('error', { state: 'error' }),
      ],
      [feeds('silent', false), feeds('ok', true)],
    )
    const budgets = {
      near: budget('100', '85'),
      ok: budget('100', '10'),
      paused: { ...budget('100', '120'), riskPaused: { at: 1, drawdown: '120', line: '100' } },
    }
    expect(order(snapshot, budgets)).toEqual(['error', 'silent', 'unknown', 'paused', 'near', 'ok'])
  })

  const LOOSE: EngineBudgetState = {
    ...budget(null, null),
    limitsMissing: [{ field: 'maxNotional', required: '500', actual: null }],
  }
  it('限额没落实又没停下的排最前；停住了的不往前排', () => {
    const snapshot = snap([
      instance('held', { state: 'paused' }),
      instance('ok'),
      instance('error', { state: 'error' }),
      instance('loose'),
    ])
    expect(order(snapshot, { loose: LOOSE, held: LOOSE })).toEqual(['loose', 'error', 'held', 'ok'])
    const [first, , held] = watchRows(instanceRows(snapshot), snapshot, { loose: LOOSE, held: LOOSE }, NOW)
    expect(instanceAlerts(first!, snapshot, LOOSE, NOW)[0]).toEqual({
      key: 'limits',
      text: '限额没落实，还没停下',
      full: '限额没落实，还没停下：单笔名义上限没设上（要 500）',
    })
    expect(instanceAlerts(held!, snapshot, LOOSE, NOW)[0]?.text).toBe('限额没落实，已暂停')
  })

  it('余量算不准的排在正常的前面；停掉的不算', () => {
    const snapshot = snap([instance('ok'), instance('off', { state: 'stopped' }), instance('blind')])
    const budgets = { ok: budget('100', '50'), blind: budget('100', null), off: budget('100', null) }
    expect(order(snapshot, budgets)).toEqual(['blind', 'ok', 'off'])
  })

  it('余量算不准的不进快到线：价格旧了的 99 排在新鲜的 85 后面、正常的前面', () => {
    const position = held('a', NOW - 100_000)
    const snapshot = { ...snap([instance('ok'), instance('a'), instance('b')]), positions: [position] } as never
    const budgets = { a: budget('100', '99'), b: budget('100', '85'), ok: budget('100', '10') }
    expect(order(snapshot, budgets)).toEqual(['b', 'a', 'ok'])
    expect(watchRows(instanceRows(snapshot), snapshot, budgets, NOW).map((row) => row.watch)).toEqual([
      'near',
      'blind',
      'ok',
    ])
  })

  it('出错的实例没回音也写出来', () => {
    const snapshot = snap([instance('x', { state: 'error' })], [feeds('x', false)])
    const [row] = watchRows(instanceRows(snapshot), snapshot, {}, NOW)
    expect(row).toMatchObject({ watch: 'error', silentFor: 'BTC 1m' })
  })

  it('列表冻着：冻住以后才变成要处理、又会往前挪的才数', () => {
    const rows = (patch: Partial<EngineInstance>) => {
      const snapshot = snap([instance('a'), instance('b'), instance('c', patch)])
      return watchRows(instanceRows(snapshot), snapshot, {}, NOW)
    }
    const held = { order: ['a', 'b', 'c'], urgent: new Set<string>() }
    expect(heldBack(rows({}), held)).toBe(0)
    expect(heldBack(rows({ state: 'error' }), held)).toBe(1)
    expect(heldBack(rows({ state: 'unknown' }), held)).toBe(1)
    expect(heldBack(rows({ state: 'error' }), { ...held, urgent: new Set(['c']) })).toBe(0)
    expect(heldBack(rows({ state: 'error' }), { ...held, order: ['c', 'a', 'b'] })).toBe(0)
    expect(heldBack(rows({ state: 'error' }), null)).toBe(0)
  })

  it('同类按离停手线的远近排；没设线的排在有线的后面', () => {
    const snapshot = snap([instance('none'), instance('far'), instance('close')])
    const budgets = { far: budget('100', '10'), close: budget('100', '50') }
    expect(order(snapshot, budgets)).toEqual(['close', 'far', 'none'])
  })

  it('排序稳定：距离在同一小格里抖动，行不换位；不同类不受影响', () => {
    const instances = [instance('a'), instance('b')]
    const first = order(snap(instances), { a: budget('100', '20.1'), b: budget('100', '20.4') })
    const second = order(snap(instances), { a: budget('100', '20.4'), b: budget('100', '20.1') })
    expect(first).toEqual(['a', 'b'])
    expect(second).toEqual(first)
  })

  it('不修改传入的行数组', () => {
    const snapshot = snap([instance('b'), instance('a', { state: 'error' })])
    const rows = instanceRows(snapshot)
    watchRows(rows, snapshot, {}, NOW)
    expect(rows.map((row) => row.instance.id)).toEqual(['b', 'a'])
  })
})

describe('离停手还差多少', () => {
  const gap = (patch: Partial<EngineInstance>, state?: EngineBudgetState) => {
    const snapshot = snap([instance('x', patch)])
    return stopGapText(watchRows(instanceRows(snapshot), snapshot, state ? { x: state } : {}, NOW)[0]!.ruler, 'USDT')
  }
  it('写还差多少钱、已用掉多少', () => {
    expect(gap({}, budget('200', '50'))).toBe('离停手还差 150 USDT，已用 25%')
  })
  it('没设回撤线就这么写', () => {
    expect(
      gap({ drawdown: { stop: null, currency: null, peakPnl: null, pnl: null, tripped: false, reason: null } }),
    ).toBe('没设回撤线')
  })
  const engineLine = (stop: string, pnl: string | null, tripped = false) => ({
    drawdown: { stop, currency: 'USDT', peakPnl: '0', pnl, tripped, reason: null },
  })
  it('已碰线写清停成了什么样：引擎的线只许减仓，本机服务的线暂停；还在跑的不说成停了', () => {
    const hit = { ...budget('100', '120'), riskPaused: { at: 1, drawdown: '120', line: '100' } }
    expect(gap({ state: 'paused' }, hit)).toBe('已碰回撤线，已暂停')
    expect(gap({}, budget('100', '120'))).toBe('已碰回撤线，还没停下，仍可能下单')
    expect(gap(engineLine('100', '-120', true))).toBe('已碰回撤线，只许减仓')
  })
  it('两条线都有：行上只写先碰到的那条，细节里各写各的', () => {
    const patch = engineLine('500', '-120')
    expect(gap(patch, budget('200', '20'))).toBe('离停手还差 180 USDT，已用 10%')
    expect(gap(patch, budget('900', '20'))).toBe('离停手还差 380 USDT，已用 24%')
    expect(drawdownLines(instance('x', patch), budget('200', '20'), 'USDT').map(({ by, text }) => [by, text])).toEqual([
      ['engine', '已用 120 / 500 USDT（24%）'],
      ['panel', '已用 20 / 200 USDT（10%）'],
    ])
  })
  const ruler = (state: EngineBudgetState | undefined, patch: Partial<EngineInstance>, positions: unknown[] = []) => {
    const snapshot = { ...snap([instance('x', patch)]), positions } as unknown as EngineSnapshot
    return watchRows(instanceRows(snapshot), snapshot, state ? { x: state } : {}, NOW)[0]!
  }
  const say = (...args: Parameters<typeof ruler>) => stopGapText(ruler(...args).ruler, 'USDT')
  it('价格过期、缺价、盈亏没给：写余量算不准和原因，不写确定的数', () => {
    expect(say(budget('100', '10'), {}, [held('x', NOW - 100_000)])).toBe('余量算不准：价格 100 秒没更新')
    expect(say(budget('100', '10'), {}, [{ ...held('x', NOW), unrealizedPnl: null }])).toContain(
      'BTC-USDT-SWAP 没有价格',
    )
    expect(say(budget('100', '10'), {}, [held('x', null)])).toContain('余量算不准：不知道')
    expect(say({ ...budget('100', '10'), unpriced: ['BTC-USDT-SWAP.OKX'] }, {})).toContain('余量算不准')
    expect(say(undefined, engineLine('100', null))).toContain('余量算不准')
    // 数已经到线的照样说到线了
    expect(say(budget('100', '120'), {}, [held('x', NOW - 100_000)])).toContain('已碰回撤线')
    // 没设线的没有余量可说
    expect(say(budget(null, null), {}, [held('x', NOW - 100_000)])).toContain('没设回撤线')
  })
  it('两条线一条算不准，另一条的数不单独当结论', () => {
    expect(say(budget('200', '20'), engineLine('500', null))).toContain('余量算不准')
    expect(say(budget('200', null), engineLine('500', '-10'))).toContain('余量算不准')
  })
  it('引擎还没报账户：写在等账户，不说没设；引擎自己那条线在也一样', () => {
    const waiting: EngineBudgetState = { ...budget(null, null), unknown: 'account' }
    expect(say(waiting, {})).toBe('余量算不准：等引擎报账户')
    expect(say(waiting, engineLine('500', '-10'))).toBe('余量算不准：等引擎报账户')
    expect(drawdownLines(instance('x'), waiting, 'USDT')[1]).toMatchObject({ text: '等引擎报账户' })
  })
  it('已暂停的到了线也不说还没停下', () => {
    expect(say(budget('100', '120'), { state: 'paused' })).toBe('已碰回撤线，已暂停')
    expect(say(undefined, { ...engineLine('100', '-120'), state: 'paused' })).toBe('已碰回撤线，已暂停')
  })
  it('没碰线不四舍五入成 100%', () => {
    expect(usedPct({ stop: '1000', used: '999.9' })).toBe(99.9)
  })
})

describe('人正指着列表时行不挪位', () => {
  const id = (row: string) => row
  it('没指着照最新的排；指着时照旧的先后，新来的接在后面，没了的去掉', () => {
    expect(keepOrder(['b', 'a', 'c'], id, null)).toEqual(['b', 'a', 'c'])
    expect(keepOrder(['new', 'c', 'a'], id, ['a', 'b', 'c'])).toEqual(['a', 'c', 'new'])
  })
})

describe('悬停一次拒单，图上对准哪里', () => {
  const reject = { at: 5000, instance: 'x', clientOrderId: 'c', check: 'max_position', reason: 'r' } as const
  it('带品种和价位：时间、品种、价位都给图', () => {
    expect(rejectPoint({ ...reject, instrumentId: 'BTC-USDT-SWAP.OKX', price: '60500.5' })).toEqual({
      time: 5000,
      symbol: symbolRef('BTC-USDT-SWAP.OKX'),
      price: 60500.5,
    })
  })
  it('市价单没有价位、老记录没有品种：只对准那一刻，不编价位', () => {
    expect(rejectPoint({ ...reject, instrumentId: 'BTC-USDT-SWAP.OKX' })).toEqual({
      time: 5000,
      symbol: symbolRef('BTC-USDT-SWAP.OKX'),
      price: null,
    })
    expect(rejectPoint(reject)).toEqual({ time: 5000, symbol: null, price: null })
  })
})
