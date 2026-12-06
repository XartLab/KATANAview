// SPDX-License-Identifier: AGPL-3.0-only
// 封板盘口（#2768）：手动时钟、假的涨跌停池与五档，不连外网。连续竞价时段才取、集合竞价不取；真封 / 假封 / 骤减 / 炸板带时刻；
// 五档源取不到、往日、还没取到各写原因。
import { describe, expect, it } from 'vite-plus/test'
import type { SealQuote } from '@katanaview/market/cn-seal'
import type { DatasetRow, DatasetTable } from '@katanaview/market/wire/dataset'
import type { ServedSource } from '@katanaview/market/wire/source'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { SourceAdapter } from '../../sources.ts'
import type { SealDepth } from './router.ts'
import { withSealBook } from './seal-book.ts'

const at = (text: string) => Date.parse(`${text}+08:00`)
const signal = new AbortController().signal
/** 2026-12-07 星期一。 */
const MON = '2026-12-07'

function manualClock(start: number) {
  let now = start
  const ticks: (() => unknown)[] = []
  const clock: ServiceClock = {
    now: () => now,
    every: (_ms, tick: () => unknown) => {
      ticks.push(tick)
      return () => {}
    },
  }
  return { clock, set: (time: number) => (now = time), tick: () => Promise.all(ticks.map((tick) => tick())) }
}

const instrument = (ref: string) => ({ ref, code: ref.slice(0, 6), venue: ref.slice(7), board: 'main', tickSize: 0.01 })

/** 涨停池两只（前收 10，涨停 11）、跌停池一只（前收 10，跌停 9）。 */
function fakeSource(clock: ServiceClock) {
  const calls: string[] = []
  const pools: Record<string, DatasetRow[]> = {
    'cn.limitUp': [
      { symbol: '600001.XSHG', name: '甲', streak: 2, sealAmount: 3e8 },
      { symbol: '600002.XSHG', name: '乙', streak: 1, sealAmount: 1e7 },
    ],
    'cn.limitDown': [{ symbol: '600003.XSHG', name: '丙', streak: 1, sealAmount: 5e6 }],
  }
  const source: ServedSource = {
    directory: async () => ({
      instruments: ['600001.XSHG', '600002.XSHG', '600003.XSHG'].map(instrument) as never,
      quotes: new Map(),
    }),
    query: async (dataset, params) => {
      calls.push(`${dataset}:${String(params.date)}`)
      const table: DatasetTable = {
        dataset,
        asOf: clock.now(),
        availableAt: clock.now(),
        source: { provider: 'fake', fallback: false },
        rows: pools[dataset] ?? [],
      }
      return table
    },
  }
  const adapter: SourceAdapter = {
    info: () => ({ datasets: [{ id: 'cn.limitUp' }, { id: 'cn.limitDown' }] }) as never,
    open: () => source,
  }
  return { adapter, calls }
}

const quote = (last: number, bids: [number, number][], asks: [number, number][]): SealQuote => ({
  time: 0,
  last,
  prevClose: 10,
  halted: false,
  bids: bids.map(([price, qty]) => ({ price, qty })),
  asks: asks.map(([price, qty]) => ({ price, qty })),
})

function setup(start: string) {
  const time = manualClock(at(start))
  const { adapter, calls } = fakeSource(time.clock)
  const book = new Map<string, SealQuote>()
  let batches = 0
  const state: { depth: 'ok' | 'off' } = { depth: 'ok' }
  const depth: SealDepth = () =>
    state.depth === 'ok'
      ? {
          ok: true,
          batch: async (refs) => {
            batches += 1
            return new Map(refs.flatMap((ref) => (book.has(ref) ? [[ref, book.get(ref)!] as const] : [])))
          },
        }
      : { ok: false, unsupported: true, reason: { code: 'source_unsupported', text: '选定的源不提供五档盘口' } }
  const wrapped = withSealBook(adapter, { depth })
  const source = wrapped.open(time.clock)
  const read = async (params: Record<string, unknown> = {}) => source.query!('cn.seals', params, signal)
  return { ...time, calls, book, state, wrapped, source, read, batches: () => batches }
}

const bySymbol = (table: DatasetTable) => new Map(table.rows.map((row) => [String(row.symbol), row]))

describe('封板盘口', () => {
  it('源有涨停池才加 cn.seals 的声明', () => {
    const { wrapped } = setup(`${MON}T10:00:00`)
    expect(wrapped.info().datasets?.map((spec) => spec.id)).toContain('cn.seals')
  })

  it('连续竞价时段取：真封、假封、跌停封死，封单额按板价', async () => {
    const run = setup(`${MON}T10:00:00`)
    run.book.set('600001.XSHG', quote(11, [[11, 1_000_000]], []))
    run.book.set('600002.XSHG', quote(11, [[11, 50_000]], [[11, 2_000]]))
    run.book.set('600003.XSHG', quote(9, [], [[9, 3_000_000]]))
    await run.tick()
    const rows = bySymbol(await run.read())
    expect(rows.get('600001.XSHG')).toMatchObject({
      side: 'up',
      status: 'real',
      qty: 1_000_000,
      amount: 11_000_000,
      limitPrice: 11,
      lastEvent: 'seal',
      poolSealAmount: 3e8,
    })
    expect(rows.get('600002.XSHG')).toMatchObject({ status: 'fake', against: 2_000 })
    expect(rows.get('600003.XSHG')).toMatchObject({ side: 'down', status: 'real', amount: 27_000_000 })
  })

  it('骤减、炸板带时刻；集合竞价时段不取', async () => {
    const run = setup(`${MON}T10:00:00`)
    run.book.set('600001.XSHG', quote(11, [[11, 1_000_000]], []))
    await run.tick()
    run.set(at(`${MON}T10:00:10`))
    run.book.set('600001.XSHG', quote(11, [[11, 400_000]], []))
    await run.tick()
    run.set(at(`${MON}T10:00:20`))
    run.book.set('600001.XSHG', quote(10.98, [[10.98, 100]], [[10.99, 300]]))
    await run.tick()
    const row = bySymbol(await run.read()).get('600001.XSHG')!
    expect(row).toMatchObject({
      status: 'none',
      lastEvent: 'open',
      lastEventAt: at(`${MON}T10:00:20`),
      opens: 1,
      drops: 1,
    })
    expect(JSON.parse(String(row.events)).map((event: unknown[]) => event[1])).toEqual(['seal', 'drop', 'open'])
    // 14:58 是收盘集合竞价：不取。
    const before = run.batches()
    run.set(at(`${MON}T14:58:00`))
    await run.tick()
    expect(run.batches()).toBe(before)
  })

  it('停牌写原因；没取到的写「还没取到」', async () => {
    const run = setup(`${MON}T10:00:00`)
    run.book.set('600001.XSHG', { ...quote(11, [], []), halted: true })
    await run.tick()
    const rows = bySymbol(await run.read())
    expect(rows.get('600001.XSHG')).toMatchObject({ status: 'pending', reason: 'suspended' })
    expect(rows.get('600002.XSHG')).toMatchObject({ status: 'pending', reason: 'not_fetched' })
  })

  it('五档源取不到：整张表 pending（no_depth），原因写进 incomplete', async () => {
    const run = setup(`${MON}T10:00:00`)
    run.state.depth = 'off'
    await run.tick()
    const table = await run.read()
    expect(table.rows.every((row) => row.status === 'pending' && row.reason === 'no_depth')).toBe(true)
    expect(table.source.incomplete).toContain('选定的源不提供五档盘口')
  })

  it('往日：pending（historical），说补不回来；开盘前不写日期给上一个交易日', async () => {
    const run = setup(`${MON}T09:10:00`)
    const table = await run.read()
    expect(run.calls).toContain('cn.limitUp:2026-12-04')
    expect(table.rows.every((row) => row.reason === 'historical')).toBe(true)
    expect(table.source.incomplete).toContain('cannot be filled in')
  })

  it('今天还没取到一轮：写明什么时候取', async () => {
    // 09:29 开盘集合竞价时打开：那一轮不取；09:31 读。
    const run = setup(`${MON}T09:29:00`)
    await run.tick()
    run.set(at(`${MON}T09:31:00`))
    const table = await run.read()
    expect(run.batches()).toBe(0)
    expect(table.rows.every((row) => row.reason === 'not_fetched')).toBe(true)
    expect(table.source.incomplete).toContain('every 10 s')
  })
})
