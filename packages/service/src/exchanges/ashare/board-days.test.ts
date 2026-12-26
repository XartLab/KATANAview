// SPDX-License-Identifier: AGPL-3.0-only
// 板块涨幅轮动的真数据（#3124）：日线解析、缺一根日线的那两天怎么算、第一次补往日的、盘中接当天、收盘后只取排行表、
// 取到一半断了接着取，以及整个连接器打在假上游上。不连外网。
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { previousTradingDay } from '@katanaview/market/rules'
import { type CnBoardType } from '@katanaview/market/wire/cn/boards'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { type DatasetTable } from '@katanaview/market/wire/dataset'
import { startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { UpstreamError } from '../http.ts'
import { createArchive } from './archive.ts'
import { createBoardDays, dayTables, parseBoardBars } from './board-days.ts'
import { ashareAdapter, ashareInfo } from './index.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00，收盘了。 */
const EVENING = utc('2026-10-22T12:00:00')
/** 2026-10-23（周五）北京时间 10:00，盘中。 */
const MORNING = utc('2026-10-23T02:00:00')
const signal = new AbortController().signal

let fake: FakeAshare | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
})

/** 到 end 为止的 count 个交易日，从早到晚。 */
function daysTo(end: string, count: number): string[] {
  const days = [end]
  while (days.length < count) days.unshift(previousTradingDay(days[0], 'cn'))
  return days
}

describe('解析', () => {
  it('真实响应（2026-12-26 取 pt01801120 食品饮料的最后两根）：收盘是第三个数，算出来的涨跌幅跟排行表的 0.10% 一致', () => {
    const day = [
      ['2026-12-24', '15471.85', '15415.17', '15497.49', '15359.33', '14094900.00', {}, '1.52', '2265879.00'],
      ['2026-12-25', '15376.91', '15430.67', '15481.86', '15359.15', '13823400.00', {}, '1.49', '2257194.00'],
    ]
    const bars = parseBoardBars('pt01801120', { code: 0, msg: '', data: { pt01801120: { day } } })
    expect(bars).toEqual([
      ['2026-12-24', 15415.17],
      ['2026-12-25', 15430.67],
    ])
    const table = dayTables([{ code: 'pt01801120', name: '食品饮料' }], new Map([['pt01801120', bars]]), '2026-12-25')
    expect(table.get('2026-12-25')!.rows[0].change * 100).toBeCloseTo(0.1, 2)
  })

  it('没有日线的板块是空的；错误码、别的板块的响应、价不是数都是失败', () => {
    expect(parseBoardBars('pt1', { code: 0, data: { pt1: { day: [] } } })).toEqual([])
    expect(() => parseBoardBars('pt1', { code: 1, msg: 'busy', data: {} })).toThrow(/错误码 1/)
    // 日线那一项整个没有，是格式变了，不是「这个板块没有日线」。
    expect(() => parseBoardBars('pt1', { code: 0, data: { pt1: { qt: {} } } })).toThrow(/格式不对/)
    expect(parseBoardBars('pt1', { code: 0, data: { pt1: { qfqday: [] } } })).toEqual([])
    expect(() => parseBoardBars('pt1', { code: 0, data: { pt2: { day: [] } } })).toThrow(UpstreamError)
    expect(() => parseBoardBars('pt1', { code: 0, data: { pt1: { day: [['2026-12-25', '1', '-']] } } })).toThrow(
      UpstreamError,
    )
  })

  it('缺一根日线：那天和后一天都没有这个板块（不拿更早的收盘顶），写明缺几个；新板块开头没有不算缺', () => {
    const days = daysTo('2026-10-22', 5)
    const line = (skip: string[]) =>
      days.filter((date) => !skip.includes(date)).map((date, i) => [date, 100 + i] as const)
    const tables = dayTables(
      ['full', 'hole', 'new'].map((code) => ({ code, name: code })),
      new Map([
        ['full', line([])],
        ['hole', line([days[2]])],
        ['new', line(days.slice(0, 3))],
      ]),
      '2026-10-22',
    )
    expect([...tables.keys()]).toEqual(days.slice(1))
    const codes = (date: string) => tables.get(date)!.rows.map((row) => row.code)
    expect(codes(days[1])).toEqual(['full', 'hole'])
    expect(codes(days[2])).toEqual(['full'])
    expect(codes(days[3])).toEqual(['full'])
    expect(codes(days[4])).toEqual(['full', 'hole', 'new'])
    expect(days.slice(1).map((date) => tables.get(date)!.holes)).toEqual([0, 1, 1, 0])
  })

  it('排行里有涨跌幅、日线却是空的，或者这一遍没取到的，每天都算缺；排行里也没有涨跌幅的不算', () => {
    const line = daysTo('2026-10-22', 4).map((date) => [date, 100] as const)
    const boards = [
      { code: 'a', name: 'A', priced: true },
      { code: 'empty', name: 'B', priced: true },
      { code: 'lost', name: 'C', priced: true },
      { code: 'idle', name: 'D', priced: false },
    ]
    const bars = new Map<string, readonly (readonly [string, number])[]>([
      ['a', line],
      ['empty', []],
      ['idle', []],
    ])
    expect([...dayTables(boards, bars, '2026-10-22').values()].map((day) => day.holes)).toEqual([2, 2, 2])
  })

  it('没定的那天（日线里有盘中的一根）不收', () => {
    const bars = daysTo('2026-10-23', 3).map((date) => [date, 100] as const)
    expect([...dayTables([{ code: 'a', name: 'A' }], new Map([['a', bars]]), '2026-10-22').keys()]).toEqual([
      '2026-10-22',
    ])
  })
})

/** 三个板块 A、B、C：每天各涨 1%、2%、3%；排行表此刻的涨跌幅由 live 给。 */
function setup(start: number) {
  let at = start
  const live = { asOf: utc('2026-10-22T07:03:00'), changes: [1, 2, 3] as (number | null)[], incomplete: '' }
  const asked: string[] = []
  const broken = new Map<string, number>()
  /** 这几个板块回空的日线。 */
  const empty = new Set<string>()
  const archive = createArchive({ now: () => at })
  const boards = async (_type: CnBoardType): Promise<DatasetTable> => ({
    dataset: 'cn.boards',
    asOf: live.asOf,
    availableAt: at,
    source: { provider: 'tencent', fallback: false, ...(live.incomplete ? { incomplete: live.incomplete } : {}) },
    rows: ['A', 'B', 'C'].map((code, index) => ({ code, name: `板块${code}`, changePercent: live.changes[index] })),
  })
  const fetch = (async (input: string | URL) => {
    const code = new URL(input.toString()).searchParams.get('param')!.split(',')[0]
    asked.push(code)
    const left = broken.get(code) ?? 0
    if (left > 0) {
      broken.set(code, left - 1)
      return new Response('', { status: 502 })
    }
    if (empty.has(code)) return new Response(JSON.stringify({ code: 0, data: { [code]: { day: [] } } }))
    const rate = 1 + (code.charCodeAt(0) - 64) / 100
    const day = daysTo('2026-10-22', 65).map((date, index) => [date, '1', String(100 * rate ** index)])
    return new Response(JSON.stringify({ code: 0, data: { [code]: { day } } }))
  }) as typeof globalThis.fetch
  const days = createBoardDays({ archive, boards, fetch, now: () => at, sleep: async () => {} })
  return { days, archive, live, asked, broken, empty, set: (time: number) => (at = time) }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
const list = (value: unknown) => JSON.parse(String(value)) as (number | null)[]

describe('取数', () => {
  it('第一次：说正在取、取了几个，每个板块只问一次；取完有数，再问不再取', async () => {
    const run = setup(EVENING)
    await expect(run.days.query({})).rejects.toMatchObject({
      reason: { code: 'preparing', progress: { done: expect.any(Number) } },
      message: expect.stringMatching(/正在取板块往日的日线.*个/),
    })
    await settle()
    const table = await run.days.query({})
    expect(run.asked).toEqual(['A', 'B', 'C'])
    expect(table).toMatchObject({ asOf: utc('2026-10-22T07:00:00'), source: { provider: 'tencent', fallback: false } })
    expect(table.source.incomplete).toBeUndefined()
    expect(table.rows.map((row) => [row.member, row.latestRank])).toEqual([
      ['板块C', 1],
      ['板块B', 2],
      ['板块A', 3],
    ])
    expect(list(table.rows[0].pcts)).toHaveLength(12)
    expect(table.rows[0].latestChange).toBeCloseTo(0.03, 6)
    expect(list((await run.days.query({ days: 30 })).rows[0].ranks)).toEqual(Array.from({ length: 30 }, () => 1))
    // 往日按那天算：最后一天是所选的交易日。
    expect((await run.days.query({ date: '2026-10-15', days: 7 })).asOf).toBe(utc('2026-10-15T07:00:00'))
    expect(run.asked).toHaveLength(3)
  })

  it('盘中：排行表此刻的涨跌幅接在最后一天，不存；排行表还停在昨天就只给到昨天', async () => {
    const run = setup(EVENING)
    await run.days.query({}).catch(() => {})
    await settle()
    run.set(MORNING)
    const before = await run.days.query({ days: 7 })
    expect(before.asOf).toBe(utc('2026-10-22T07:00:00'))
    run.live.asOf = MORNING
    run.live.changes = [5, -1, null]
    const table = await run.days.query({ days: 7 })
    expect(table.asOf).toBe(MORNING)
    const row = (name: string) => table.rows.find((item) => item.member === name)!
    expect(list(row('板块A').pcts).at(-1)).toBeCloseTo(0.05, 6)
    expect(list(row('板块A').pcts)).toHaveLength(7)
    expect(list(row('板块A').pcts).at(-2)).toBeCloseTo(0.01, 6)
    // 今天没数的板块不当成 0：名次记 999。
    expect(row('板块C').latestRank).toBe(999)
    expect(await run.archive.read('2026-10-23', 'cn.boardDays.concept')).toBeNull()
    expect(run.asked).toHaveLength(3)
  })

  it('收盘后的那天从排行表存，不再逐个板块问；漏了一天才重取日线补上', async () => {
    const run = setup(EVENING)
    await run.days.query({}).catch(() => {})
    await settle()
    run.set(utc('2026-10-23T08:00:00'))
    run.live.asOf = utc('2026-10-23T07:03:00')
    run.live.changes = [9, 0, 0]
    const table = await run.days.query({})
    expect(table.asOf).toBe(utc('2026-10-23T07:00:00'))
    expect(table.rows[0]).toMatchObject({ member: '板块A', latestRank: 1 })
    expect(run.asked).toHaveLength(3)
    // 服务停了一天：周一的没存，周二来问，日线再取一遍。
    run.set(utc('2026-10-27T08:00:00'))
    run.live.asOf = utc('2026-10-27T07:03:00')
    await expect(run.days.query({})).rejects.toMatchObject({ reason: { code: 'preparing' } })
    await settle()
    expect(run.asked).toHaveLength(6)
  })

  it('一个板块一直取不到：跳过它接着取别的，缺几个写进表里；过半小时只补它一个，补全就不写了', async () => {
    const run = setup(EVENING)
    run.broken.set('B', 2)
    await run.days.query({}).catch(() => {})
    await settle()
    const table = await run.days.query({})
    expect(run.asked).toEqual(['A', 'B', 'B', 'C'])
    // 最后一天从排行表来，三个都有；往日的缺 B。
    const ranked = (rows: DatasetTable['rows']) =>
      list(rows.find((row) => row.member === '板块B')!.ranks).filter((rank) => rank !== 999)
    expect(ranked(table.rows)).toHaveLength(1)
    expect(table.source.incomplete).toMatch(/1 boards have no bar on 2026-10-21/)
    run.set(EVENING + 30 * 60_000)
    await run.days.query({})
    await settle()
    expect(run.asked).toEqual(['A', 'B', 'B', 'C', 'B'])
    const mended = await run.days.query({ days: 30 })
    expect(mended.source.incomplete).toBeUndefined()
    expect(ranked(mended.rows)).toHaveLength(30)
  })

  it('连着两个板块都取不到是上游断了：停下写原因；过 5 分钟接着取，取过的不重取，没轮到的先取', async () => {
    const run = setup(EVENING)
    run.broken.set('A', 2)
    run.broken.set('B', 1)
    await run.days.query({}).catch(() => {})
    await settle()
    // 请求口连败 3 次就停一分钟：第四次没有发出去。
    expect(run.asked).toEqual(['A', 'A', 'B'])
    await expect(run.days.query({})).rejects.toThrow(/腾讯板块日线/)
    run.set(EVENING + 5 * 60_000)
    await run.days.query({}).catch(() => {})
    await settle()
    expect(run.asked).toEqual(['A', 'A', 'B', 'C', 'A', 'B'])
    expect((await run.days.query({})).rows).toHaveLength(3)
  })

  it('上游说成功、日线却是空的：写明缺一个；最多再补三次，每次隔半小时、只问缺的，补不上就不再问', async () => {
    const run = setup(EVENING)
    run.empty.add('B')
    await run.days.query({}).catch(() => {})
    await settle()
    expect((await run.archive.read('2026-10-21', 'cn.boardDays.concept'))!.source.incomplete).toBe(
      '1 boards have no bar on 2026-10-21',
    )
    for (let round = 0; round < 6; round++) {
      await run.days.query({})
      await settle()
      await run.days.query({})
      await settle()
      expect(run.asked.slice(3)).toEqual(Array.from({ length: Math.min(round, 3) }, () => 'B'))
      run.set(EVENING + (round + 1) * 30 * 60_000)
    }
  })

  it('补缺时上游断了：停下，不算一次；下次先问还没问到的，断多少次都不耗掉那三次', async () => {
    const run = setup(EVENING)
    run.empty.add('B')
    run.empty.add('C')
    await run.days.query({}).catch(() => {})
    await settle()
    run.empty.clear()
    const round = async (index: number) => {
      run.asked.length = 0
      run.set(EVENING + index * 30 * 60_000)
      await run.days.query({})
      await settle()
      return [...run.asked]
    }
    for (const code of ['A', 'B', 'C']) run.broken.set(code, Infinity)
    // 问 B 失败两次，再问一个早就取到过的 A：也不通，就是上游断了，不接着问 C。
    expect(await round(1)).toEqual(['B', 'B', 'A'])
    // 请求口停过一次以后，再失败一次就又停：第二次没发出去。
    expect(await round(2)).toEqual(['C'])
    for (const index of [3, 4, 5]) expect(await round(index)).toHaveLength(1)
    run.broken.clear()
    expect((await round(6)).toSorted()).toEqual(['B', 'C'])
    expect((await run.days.query({ days: 30 })).source.incomplete).toBeUndefined()
  })

  it('补缺时只是那几个板块坏了、上游是通的：接着问完，算一次，三次以后不再问', async () => {
    const run = setup(EVENING)
    run.empty.add('B')
    run.empty.add('C')
    await run.days.query({}).catch(() => {})
    await settle()
    run.empty.clear()
    for (const code of ['B', 'C']) run.broken.set(code, Infinity)
    const counts: number[] = []
    for (let index = 1; index <= 5; index++) {
      run.asked.length = 0
      run.set(EVENING + index * 30 * 60_000)
      await run.days.query({})
      await settle()
      counts.push(run.asked.filter((code) => code !== 'A').length)
    }
    expect(counts).toEqual([4, 4, 4, 0, 0])
  })

  it('当天的排行没取全、或者还没到收盘那一刻：不存成那天的', async () => {
    const run = setup(EVENING)
    await run.days.query({}).catch(() => {})
    await settle()
    run.set(utc('2026-10-23T08:00:00'))
    const stored = () => run.archive.read('2026-10-23', 'cn.boardDays.concept')
    run.live.asOf = utc('2026-10-23T07:03:00')
    run.live.incomplete = '2 of 3 boards'
    await run.days.query({}).catch(() => {})
    expect(await stored()).toBeNull()
    run.live.incomplete = ''
    run.live.asOf = utc('2026-10-23T06:59:00')
    await run.days.query({}).catch(() => {})
    expect(await stored()).toBeNull()
    run.live.asOf = utc('2026-10-23T07:03:00')
    await run.days.query({}).catch(() => {})
    expect((await stored())!.rows).toHaveLength(3)
  })

  it('存档中间缺一天：只给缺口之后连着的，写明几天，不跳过去接更早的', async () => {
    const run = setup(EVENING)
    await run.days.query({}).catch(() => {})
    await settle()
    const gap = daysTo('2026-10-22', 9)[0]
    const read = run.archive.read
    run.archive.read = async (date, key) => (date === gap ? null : read(date, key))
    const table = await run.days.query({})
    expect(table.source.incomplete).toBe('8 of 12 days')
    expect(list(table.rows[0].pcts)).toHaveLength(8)
  })

  it('比存档还早的日子说补不回来', async () => {
    const run = setup(EVENING)
    await run.days.query({}).catch(() => {})
    await settle()
    await expect(run.days.query({ date: '2026-03-02' })).rejects.toMatchObject({
      reason: { code: 'source_unsupported' },
    })
  })

  it('定时：没用过的不取；用过的收盘后存下当天', async () => {
    const run = setup(EVENING)
    const ticks: (() => void)[] = []
    const clock: ServiceClock = { now: () => EVENING, every: (_ms, tick) => (ticks.push(tick), () => {}) }
    run.days.schedule(clock)
    await settle()
    expect(run.asked).toEqual([])
    await run.days.query({}).catch(() => {})
    await settle()
    run.set(utc('2026-10-23T08:00:00'))
    run.live.asOf = utc('2026-10-23T07:03:00')
    ticks[0]()
    await settle()
    expect((await run.archive.read('2026-10-23', 'cn.boardDays.concept'))!.rows).toHaveLength(3)
    expect(run.asked).toHaveLength(3)
  })
})

describe('连接器', () => {
  it('打在假上游上：说明里写口径与来源，补完有数，行业与概念各排各的', async () => {
    const spec = ashareInfo().datasets!.find((item) => item.id === 'cn.boardRankRotation')!
    expect(spec.origin).toMatchObject({ provider: 'tencent', official: false })
    expect(spec.origin.note).toMatch(/not the average of constituents/)
    fake = await startFakeAshare({ now: () => EVENING })
    const clock: ServiceClock = { now: () => EVENING, every: () => () => {} }
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const ask = () => source.query!('cn.boardRankRotation', { kind: 'industry' }, signal)
    await expect(ask()).rejects.toMatchObject({ code: 'source_error', reason: { code: 'preparing' } })
    await expect.poll(async () => (await ask().catch(() => null))?.rows.length, { timeout: 5_000 }).toBe(3)
    expect((await ask()).rows.map((row) => row.member)).toEqual([
      'Fake board pt01800003',
      'Fake board pt01800002',
      'Fake board pt01800001',
    ])
    await expect(source.query!('cn.boardRankRotation', { days: 3 }, signal)).rejects.toMatchObject({
      code: 'invalid_request',
    })
  })
})
