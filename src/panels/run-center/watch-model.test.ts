// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineInstance, EngineInstanceRecord, EngineSnapshot } from '@katanaview/market/wire/engine'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { symbolRef } from '../kit/engine-symbol'
import { instanceRows } from './run-center-model'
import { instanceAlerts } from './instance-alerts'
import { drawdownText, heldBack, keepOrder, rejectPoint, stopGapText, usedPct, watchRows } from './watch-model'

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
const line = (stop: string | null, used: string | null, tripped = false): EngineInstance['drawdown'] =>
  stop === null
    ? null
    : { stop, currency: 'USDT', peakPnl: '0', pnl: used === null ? null : `-${used}`, tripped, reason: null }
/** 给快照里点名的实例换上回撤线。 */
const withLines = (snapshot: EngineSnapshot, lines: Record<string, EngineInstance['drawdown']>): EngineSnapshot => ({
  ...snapshot,
  instances: snapshot.instances.map((item) => (item.id in lines ? { ...item, drawdown: lines[item.id]! } : item)),
})
const feeds = (id: string, ok: boolean) => ({ strategyId: id, dataFeeds: [{ waitingFor: 'BTC 1m', ok }] })
const order = (snapshot: EngineSnapshot, records: Record<string, EngineInstanceRecord> = {}) =>
  watchRows(instanceRows(snapshot), snapshot, records, NOW).map((row) => row.row.instance.id)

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
    const lines = {
      near: line('100', '85'),
      ok: line('100', '10'),
      paused: line('100', '120', true),
    }
    expect(order(withLines(snapshot, lines))).toEqual(['error', 'silent', 'unknown', 'paused', 'near', 'ok'])
  })

  const LOOSE: EngineInstanceRecord = {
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

  it('没挂保护止损：行上写引擎给的原因，不再并排写面板自己看出来的那句', () => {
    const snapshot = {
      ...snap([instance('a', { noStop: [{ instrumentId: 'BTC-USDT-SWAP.OKX', reason: '原因甲', byDesign: false }] })]),
      positions: [held('a', NOW)],
    } as unknown as EngineSnapshot
    const [item] = watchRows(instanceRows(snapshot), snapshot, {}, NOW)
    const alerts = instanceAlerts(item!, snapshot, undefined, NOW)
    expect(alerts.filter((alert) => /stop/.test(alert.key)).map((alert) => alert.full)).toEqual([
      'BTC-USDT-SWAP.OKX：没挂场上保护止损，原因甲',
    ])
  })

  it('引擎只列了一个品种时，另一个持仓按订单看出来的提醒还在', () => {
    const snapshot = {
      ...snap([instance('a', { noStop: [{ instrumentId: 'BTC-USDT-SWAP.OKX', reason: '原因甲', byDesign: false }] })]),
      positions: [held('a', NOW), { ...held('a', NOW), instrumentId: 'ETH-USDT-SWAP.OKX' }],
    } as unknown as EngineSnapshot
    const [item] = watchRows(instanceRows(snapshot), snapshot, {}, NOW)
    const keys = instanceAlerts(item!, snapshot, undefined, NOW).map((alert) => alert.key)
    expect(keys).toEqual(expect.arrayContaining(['no-stop:BTC-USDT-SWAP.OKX', 'stop']))
  })

  it('本来就不设的止损只是知会，排在要处理的后面，也不再另报策略没有止损', () => {
    const noStop = [{ instrumentId: 'BTC-USDT-SWAP.OKX', reason: '原因甲', byDesign: true }]
    const snapshot = {
      ...snap(
        [instance('a', { note: '说明', noStop })],
        [{ strategyId: 'a', placesStop: false, errors: [], dataFeeds: [] }],
      ),
      positions: [held('a', NOW)],
    } as unknown as EngineSnapshot
    const [item] = watchRows(instanceRows(snapshot), snapshot, {}, NOW)
    expect(instanceAlerts(item!, snapshot, undefined, NOW).map((alert) => alert.key)).toEqual([
      'note',
      'no-stop-design:BTC-USDT-SWAP.OKX',
    ])
  })

  it('停了而引擎仍报本实例有仓：写出剩下的，不当成平完；仓空了不写', () => {
    const own = [{ instrumentId: 'BTC-USDT-SWAP.OKX', side: 'SHORT' as const, quantity: '2' }]
    const snapshot = snap([
      instance('left', { state: 'stopped', ownPositions: own }),
      instance('flat', { state: 'stopped', ownPositions: [] }),
    ])
    const alerts = Object.fromEntries(
      watchRows(instanceRows(snapshot), snapshot, {}, NOW).map((row) => [
        row.row.instance.id,
        instanceAlerts(row, snapshot, undefined, NOW),
      ]),
    )
    expect(alerts.left?.find((alert) => alert.key === 'left')?.full).toContain('还有仓位：')
    expect(alerts.left?.find((alert) => alert.key === 'left')?.full).toContain(' 2')
    expect(alerts.flat?.some((alert) => alert.key === 'left')).toBe(false)
  })

  it('余量算不准的排在正常的前面；停掉的不算', () => {
    const snapshot = snap([instance('ok'), instance('off', { state: 'stopped' }), instance('blind')])
    const lines = { ok: line('100', '50'), blind: line('100', null), off: line('100', null) }
    expect(order(withLines(snapshot, lines))).toEqual(['blind', 'ok', 'off'])
  })

  it('余量算不准的不进快到线：价格旧了的 99 排在新鲜的 85 后面、正常的前面', () => {
    const position = held('a', NOW - 100_000)
    const base = {
      ...snap([instance('ok'), instance('a'), instance('b')]),
      positions: [position],
    } as unknown as EngineSnapshot
    const snapshot = withLines(base, { a: line('100', '99'), b: line('100', '85'), ok: line('100', '10') })
    expect(order(snapshot)).toEqual(['b', 'a', 'ok'])
    expect(watchRows(instanceRows(snapshot), snapshot, {}, NOW).map((row) => row.watch)).toEqual([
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
    expect(order(withLines(snapshot, { far: line('100', '10'), close: line('100', '50') }))).toEqual([
      'close',
      'far',
      'none',
    ])
  })

  it('排序稳定：距离在同一小格里抖动，行不换位；不同类不受影响', () => {
    const instances = [instance('a'), instance('b')]
    const first = order(withLines(snap(instances), { a: line('100', '20.1'), b: line('100', '20.4') }))
    const second = order(withLines(snap(instances), { a: line('100', '20.4'), b: line('100', '20.1') }))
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
  const row = (patch: Partial<EngineInstance>, positions: unknown[] = [], record?: EngineInstanceRecord) => {
    const snapshot = { ...snap([instance('x', patch)]), positions } as unknown as EngineSnapshot
    return watchRows(instanceRows(snapshot), snapshot, record ? { x: record } : {}, NOW)[0]!
  }
  const say = (...args: Parameters<typeof row>) => stopGapText(row(...args).ruler, 'USDT')

  it('写还差多少钱、已用掉多少', () => {
    expect(say({ drawdown: line('200', '50') })).toBe('离停手还差 150 USDT，已用 25%')
    expect(drawdownText(instance('x', { drawdown: line('200', '50') }), 'USDT')).toEqual({
      text: '已用 50 / 200 USDT（25%）',
      set: true,
    })
  })
  it('没有回撤线、引擎版本旧分开写', () => {
    expect(say({ drawdown: null })).toBe('没有回撤线')
    const none = { stop: null, currency: null, peakPnl: null, pnl: null, tripped: false, reason: null }
    expect(say({ drawdown: none })).toBe('没有回撤线')
    expect(say({ drawdown: undefined })).toBe('引擎版本旧，不支持回撤线')
    expect(drawdownText(instance('x', { drawdown: undefined }), 'USDT').set).toBe(false)
  })
  it('碰过线：只许减仓，暂停着也一样；价格旧了照样说', () => {
    expect(say({ drawdown: line('100', '10', true) })).toBe('已碰回撤线，只许减仓')
    expect(say({ drawdown: line('100', '120', true), state: 'paused' })).toBe('已碰回撤线，只许减仓')
    expect(say({ drawdown: line('100', '120') }, [held('x', NOW - 100_000)])).toBe('已碰回撤线，只许减仓')
  })
  it('价格过期、缺价、盈亏没给：写余量算不准和原因，不写确定的数', () => {
    const patch = { drawdown: line('100', '10') }
    expect(say(patch, [held('x', NOW - 100_000)])).toBe('余量算不准：价格 100 秒没更新')
    expect(say(patch, [{ ...held('x', NOW), unrealizedPnl: null }])).toContain('BTC-USDT-SWAP 没有价格')
    expect(say(patch, [held('x', null)])).toContain('余量算不准：不知道')
    expect(say({ drawdown: line('100', null) })).toContain('余量算不准')
    // 没设线的没有余量可说
    expect(say({ drawdown: null }, [held('x', NOW - 100_000)])).toContain('没有回撤线')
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
