// SPDX-License-Identifier: AGPL-3.0-only
// 涨停四池（#627）：解析（单位、时间、代码 → ref、各池的列）、取不到的几种原因，以及整个连接器打在假上游上取一次。不连外网。
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { CN_POOLS } from '@katanaview/market/wire/cn/pools'
import { WireError } from '@katanaview/market/wire/protocol'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { type DatasetRow, type DatasetTable } from '@katanaview/market/wire/dataset'
import { startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { createProvider, UpstreamError } from '../http.ts'
import { createArchive } from './archive.ts'
import { ashareAdapter, ashareInfo } from './index.ts'
import { closeOf, createPools, parsePool, sealTime, stockRef, tradeDate } from './pools.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00。 */
const EVENING = utc('2026-10-22T12:00:00')
const signal = new AbortController().signal
const clock: ServiceClock = { now: () => EVENING, every: () => () => {} }

let fake: FakeAshare | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
})

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

/** 连接器用一个假 fetch：每个请求都回 body，记下请求的地址。 */
function stubbed(body: unknown, at = EVENING) {
  const urls: string[] = []
  const fetch = (async (input: string | URL) => {
    urls.push(input.toString())
    return json(body)
  }) as typeof globalThis.fetch
  return { urls, source: ashareAdapter({ fetch, now: () => at }).open(clock) }
}

async function reasonOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  )
  expect(error).toBeInstanceOf(WireError)
  return { code: (error as WireError).code, reason: (error as WireError).reason }
}

const ZT_ROW = {
  c: '600519',
  m: 1,
  n: '贵州茅台',
  p: 1_650_000,
  zdp: 10.0,
  amount: 1_234_567_890,
  ltsz: 98_765_432_100,
  tshare: 123_456_789_000,
  hs: 3.21,
  lbc: 2,
  fbt: 93_000,
  lbt: 101_502,
  fund: 500_000_000,
  zbc: 1,
  hybk: '酿酒行业',
  zttj: { days: 3, ct: 2 },
}

describe('解析', () => {
  it('涨停池：价格除以 1000，金额是元，首封 / 末封是那天北京时间的时刻，「N 天 M 板」拆成两列，代码换成 ref', () => {
    const result = parsePool('cn.limitUp', '2026-10-22', { rc: 0, data: { qdate: 20261022, pool: [ZT_ROW] } })
    expect(result).toEqual({
      kind: 'rows',
      rows: [
        {
          symbol: '600519.XSHG',
          name: '贵州茅台',
          price: 1650,
          changePercent: 10,
          amount: 1_234_567_890,
          floatMarketCap: 98_765_432_100,
          marketCap: 123_456_789_000,
          turnoverRate: 3.21,
          industry: '酿酒行业',
          streak: 2,
          firstSealedAt: utc('2026-10-22T01:30:00'),
          lastSealedAt: utc('2026-10-22T02:15:02'),
          sealAmount: 500_000_000,
          breaks: 1,
          statDays: 3,
          statCount: 2,
        },
      ],
    })
  })

  it('每个池的列和标准定义的字段一一对上（不多不少）', () => {
    const raw = { ...ZT_ROW, ztp: 1_650_000, zf: 8, zs: 0.2, days: 2, oc: 0, ylbc: 1, yfbt: 145_701 }
    for (const definition of CN_POOLS) {
      const result = parsePool(definition.id as never, '2026-10-22', {
        rc: 0,
        data: { qdate: '20261022', pool: [raw] },
      })
      if (result.kind !== 'rows') throw new Error('应当有行')
      expect(Object.keys(result.rows[0]).sort()).toEqual(definition.fields.map((field) => field.name).sort())
    }
  })

  it('不写日子取最近一个有数据的交易日：周末、节假日落到上一个交易日，交易日 09:25 前也是上一个；写了的照核对', () => {
    expect(tradeDate(undefined, utc('2026-10-24T04:00:00'))).toBe('2026-10-23')
    expect(tradeDate(undefined, utc('2026-10-07T04:00:00'))).toBe('2026-09-30')
    expect(tradeDate(undefined, utc('2026-10-22T01:00:00'))).toBe('2026-10-21')
    expect(tradeDate(undefined, utc('2026-10-22T01:30:00'))).toBe('2026-10-22')
    expect(() => tradeDate('2026-10-24', utc('2026-10-24T04:00:00'))).toThrow('不是交易日')
  })

  it('跌停池的连续跌停与开板次数；昨日涨停的封板时刻落在上一个交易日（国庆后第一天落到节前）', () => {
    const down = parsePool('cn.limitDown', '2026-10-22', {
      rc: 0,
      data: { qdate: 20261022, pool: [{ ...ZT_ROW, c: '000004', days: 2, oc: 1, lbt: 140_501 }] },
    })
    expect(down.kind === 'rows' && down.rows[0]).toMatchObject({ symbol: '000004.XSHE', streak: 2, opens: 1 })
    const prev = parsePool('cn.prevLimitUp', '2026-10-08', {
      rc: 0,
      data: { qdate: 20261008, pool: [{ ...ZT_ROW, c: '920992', ylbc: 1, yfbt: 145_701 }] },
    })
    expect(prev.kind === 'rows' && prev.rows[0]).toMatchObject({
      symbol: '920992.BJSE',
      prevStreak: 1,
      prevSealedAt: utc('2026-09-30T06:57:01'),
    })
  })

  it('时间补零（92500 是 09:25:00），0、空、认不得的是 null；代码按板块认交易所，认不出是 null', () => {
    expect(sealTime('2026-10-22', 92_500)).toBe(utc('2026-10-22T01:25:00'))
    expect(sealTime('2026-10-22', 0)).toBeNull()
    expect(sealTime('2026-10-22', null)).toBeNull()
    expect(sealTime('2026-10-22', 996_000)).toBeNull()
    expect([stockRef('688981'), stockRef('300750'), stockRef('920992'), stockRef('204001')]).toEqual([
      '688981.XSHG',
      '300750.XSHE',
      '920992.BJSE',
      null,
    ])
  })

  it('空数组才是空表；qdate 对不上是「上游回了别的日子」；rc 不是 0、没有 data、行认不出都是失败', () => {
    expect(parsePool('cn.limitUp', '2026-10-22', { rc: 0, data: { qdate: 20261022, pool: [] } })).toEqual({
      kind: 'rows',
      rows: [],
    })
    expect(parsePool('cn.limitUp', '2026-10-22', { rc: 0, data: { qdate: 20261021, pool: [ZT_ROW] } })).toEqual({
      kind: 'otherDay',
      qdate: '20261021',
    })
    // qdate 是上游最近一个有池子的交易日，不是数据的日子（2026-11-14 实测）：保留期里的往日带着 qdate 回来，行就是那天的。
    expect(parsePool('cn.limitUp', '2026-11-12', { rc: 0, data: { qdate: 20261113, pool: [ZT_ROW] } }).kind).toBe(
      'rows',
    )
    expect(parsePool('cn.limitUp', '2026-11-12', { rc: 0, data: { qdate: 20261113, pool: [] } })).toEqual({
      kind: 'rows',
      rows: [],
    })
    // 超出保留期（最近一个交易日往前 14 个交易日是 10-26，10-23 已经没有；14 个交易日是单次实测，待核对）回空池子：没有这一天的数据，不是「没有涨停」。
    expect(parsePool('cn.limitUp', '2026-10-26', { rc: 0, data: { qdate: 20261113, pool: [] } }).kind).toBe('rows')
    expect(parsePool('cn.limitUp', '2026-10-23', { rc: 0, data: { qdate: 20261113, pool: [] } })).toEqual({
      kind: 'otherDay',
      qdate: '20261113',
    })
    const failure = (payload: unknown) => {
      try {
        parsePool('cn.limitUp', '2026-10-22', payload)
      } catch (error) {
        expect(error).toBeInstanceOf(UpstreamError)
        return (error as UpstreamError).failure
      }
      throw new Error('应当失败')
    }
    expect(failure({ rc: 102, data: null })).toBe('error')
    expect(failure({ rc: 0, data: null })).toBe('format_changed')
    expect(failure({ rc: 0, data: { qdate: 20261022, pool: 'x' } })).toBe('format_changed')
    expect(failure({ rc: 0, data: { qdate: 20261022, pool: [{ ...ZT_ROW, c: '204001' }] } })).toBe('format_changed')
  })
})

describe('连接器', () => {
  it('能力声明列出四个池和由它算的连板梯队、市场情绪，能力 query 打开', () => {
    const info = ashareInfo()
    expect(info.capabilities.query?.ok).toBe(true)
    expect(info.datasets?.map((spec) => spec.id)).toEqual(
      expect.arrayContaining([
        'cn.limitUp',
        'cn.broken',
        'cn.limitDown',
        'cn.prevLimitUp',
        'cn.ladder',
        'cn.sentiment',
      ]),
    )
    expect(info.datasets?.[0].origin.official).toBe(false)
  })

  it('打在假上游上：每个池取一次，行认得、日期写在请求里；收盘后的表描述那天 15:00', async () => {
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const table = await source.query!('cn.limitUp', { date: '2026-10-22' }, signal)
    expect(table.rows.map((row) => row.symbol)).toEqual(['600519.XSHG', '300750.XSHE'])
    expect(table.asOf).toBe(utc('2026-10-22T07:00:00'))
    expect(table.source).toEqual({ provider: 'eastmoney', fallback: false })
    for (const pool of ['cn.broken', 'cn.limitDown', 'cn.prevLimitUp'])
      expect((await source.query!(pool, {}, signal)).rows).toHaveLength(1)
    expect(fake.requests.filter((path) => path.startsWith('/emtopic/getTopicZTPool'))).toEqual([
      expect.stringContaining('date=20261022'),
    ])
  })

  it('连板梯队与市场情绪：四个池都取一次再算；一个池取不到就报那个池的原因', async () => {
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const ladder = await source.query!('cn.ladder', {}, signal)
    // 假上游：涨停 600519（2 板）、300750（首板）；昨日涨停 920992（1 板，今天没涨停）。
    expect(ladder.rows.map((row) => [row.tier, row.symbol, row.status])).toEqual([
      [2, '600519.XSHG', 'sealed'],
      [2, '920992.BJSE', 'missed'],
      [1, '300750.XSHE', 'sealed'],
    ])
    expect(fake.requests.filter((path) => path.startsWith('/emtopic/'))).toHaveLength(4)
    const sentiment = await source.query!('cn.sentiment', { date: '2026-10-22' }, signal)
    expect(sentiment.rows).toEqual([
      expect.objectContaining({ date: '2026-10-22', limitUp: 2, limitDown: 1, broken: 1 }),
    ])
    fake.fail('emtopic', 403)
    // 当天收盘后已经定了：再取读存档，不再问上游；没存过的那天才问，上游拒绝就报原因。
    expect((await source.query!('cn.ladder', {}, signal)).rows).toEqual(ladder.rows)
    expect((await reasonOf(source.query!('cn.ladder', { date: '2026-10-21' }, signal))).reason?.code).toBe('error')
  }, 30_000) // 东方财富的请求口两次之间至少 1.2 秒：四个池要五六秒

  it('盘中同一张池子在刷新间隔（60 秒）里共用一次：看板一开十几格同时要，四个池各问一次上游；下一轮再各问一次', async () => {
    // #1801：2026-11-12 真上游下「综合看盘」一开，cn.sentiment 约 12 次、外加连板梯队、炸板、跌停，原先每次都各自问上游，
    // push2ex 的请求口串行，排了约 50 个请求，连板梯队、炸板、跌停 96 秒还没轮到。
    let at = utc('2026-10-22T02:30:00') // 北京时间 10:30，盘中：当天没定，不经存档
    fake = await startFakeAshare({ now: () => at })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => at }).open(clock)
    const board = () =>
      Promise.all([
        ...Array.from({ length: 12 }, () => source.query!('cn.sentiment', {}, signal)),
        source.query!('cn.ladder', {}, signal),
        source.query!('cn.broken', {}, signal),
        source.query!('cn.limitDown', {}, signal),
        source.query!('cn.limitUp', {}, signal),
      ])
    const pools = () =>
      fake!.requests.filter((path) => path.startsWith('/emtopic/getTopic') || path.startsWith('/emtopic/getYesterday'))
    const first = await board()
    expect(first.at(-4)!.rows.length).toBeGreaterThan(0)
    expect(first[12].rows.length).toBeGreaterThan(0)
    expect(pools()).toHaveLength(4)
    at += 59_000
    await board()
    expect(pools()).toHaveLength(4)
    at += 2_000
    await board()
    expect(pools()).toHaveLength(8)
  }, 30_000) // 东方财富的请求口两次之间至少 1.2 秒：两轮八个请求要十来秒

  it('周末不写日期取连板梯队与情绪：跟四个池一样落在上一个交易日，不报「不是交易日」', async () => {
    // 真上游验证 2026-11-14（周六）：看板的涨停梯队格报「2026-11-14 不是交易日」，因为派生的两个数据集用日历日当默认。
    const saturday = utc('2026-11-14T04:00:00') // 北京时间 12:00
    fake = await startFakeAshare({ now: () => saturday })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => saturday }).open(clock)
    const ladder = await source.query!('cn.ladder', {}, signal)
    expect(ladder.rows.length).toBeGreaterThan(0)
    expect(ladder.asOf).toBe(Date.parse('2026-11-13T15:00:00+08:00'))
    // 往日（保留期里）：上游 qdate 写最近一个交易日，池子是那天的，不能当成「别的日子」。
    expect((await source.query!('cn.ladder', { date: '2026-11-12' }, signal)).rows.length).toBeGreaterThan(0)
  }, 30_000)

  it('上游回了别的日子：non_trading_day，不拿别的日子的池冒充', async () => {
    // 真上游：超出保留期的日子回空池子、qdate 照旧是最近一个交易日。
    const { source } = stubbed({ rc: 0, data: { qdate: 20260918, pool: [] } }, utc('2026-09-18T12:00:00'))
    const { code, reason } = await reasonOf(source.query!('cn.limitUp', { date: '2026-08-20' }, signal))
    expect(code).toBe('source_error')
    expect(reason?.code).toBe('non_trading_day')
    expect(reason?.text).toContain('20260918')
  })

  it('上游回的几只各写两遍、另外几只不见了：再问并起来；一直不齐就写明缺几只，不出重复行', async () => {
    const row = (code: string) => ({ ...ZT_ROW, c: code })
    const answer = (codes: string[]) => json({ rc: 0, data: { qdate: 20261022, pool: codes.map(row) } })
    const bad = ['600519', '600519', '000001']
    const make = (answers: string[][]) => {
      let asked = 0
      const fetch = (async () => answer(answers[Math.min(asked++, answers.length - 1)])) as typeof globalThis.fetch
      return { asked: () => asked, source: ashareAdapter({ fetch, now: () => EVENING }).open(clock) }
    }
    const healed = make([bad, ['600519', '000002', '000001']])
    const table = await healed.source.query!('cn.limitUp', {}, signal)
    expect(table.rows.map((item) => item.symbol)).toEqual(['600519.XSHG', '000001.XSHE', '000002.XSHE'])
    expect(table.source.incomplete).toBeUndefined()
    expect(healed.asked()).toBe(2)

    const stuck = make([bad])
    const part = await stuck.source.query!('cn.limitUp', {}, signal)
    expect(part.rows).toHaveLength(2)
    expect(part.source.incomplete).toContain('2 of 3')
    expect(stuck.asked()).toBe(3)
  }, 30_000) // 东方财富的请求口两次之间至少 1.2 秒

  it('不全的一份不存；旧存档里有重复行的：上游还有就重取，过了保留期就去掉重复照给、写明', async () => {
    const day = '2026-10-15'
    const row = (symbol: string): DatasetRow => ({ symbol, name: symbol })
    const stored: DatasetTable = {
      dataset: 'cn.limitUp',
      asOf: closeOf(day),
      availableAt: closeOf(day),
      source: { provider: 'eastmoney', fallback: false },
      rows: [row('600519.XSHG'), row('600519.XSHG'), row('000001.XSHE')],
    }
    const make = async (answer: { qdate: number; pool: unknown[] }, old: DatasetTable | null) => {
      const archive = createArchive({ now: () => EVENING })
      if (old) await archive.write(day, 'cn.limitUp', old)
      const fetch = (async () => json({ rc: 0, data: answer })) as typeof globalThis.fetch
      const provider = createProvider({ name: 'test', gapMs: 0, fetch, now: () => EVENING, sleep: async () => {} })
      return { archive, pools: createPools(provider, { now: () => EVENING, archive }) }
    }
    const gone = await make({ qdate: 20261022, pool: [] }, stored)
    const table = await gone.pools.query('cn.limitUp', day)
    expect(table.rows.map((item) => item.symbol)).toEqual(['600519.XSHG', '000001.XSHE'])
    expect(table.source.incomplete).toMatch(/^2 of 3 stocks/)
    expect(await gone.archive.read(day, 'cn.limitUp')).toEqual(stored)
    // 由四池算出来的表也写着是哪个池子不全。
    for (const id of ['cn.broken', 'cn.limitDown', 'cn.prevLimitUp'])
      await gone.archive.write(day, id, { ...stored, dataset: id, rows: [] })
    expect((await gone.pools.derived('cn.sentiment', day)).source.incomplete).toMatch(/cn\.limitUp: 2 of 3 stocks/)
    expect((await gone.pools.derived('cn.ladder', day)).source.incomplete).toMatch(/cn\.limitUp: 2 of 3 stocks/)

    const twice = (code: string) => ({ ...ZT_ROW, c: code })
    const part = await make({ qdate: 20261015, pool: ['600519', '600519', '000001'].map(twice) }, null)
    expect((await part.pools.query('cn.limitUp', day)).source.incomplete).toMatch(/^2 of 3 stocks/)
    expect(await part.archive.read(day, 'cn.limitUp')).toBeNull()

    const back = await make({ qdate: 20261015, pool: ['600519', '000001', '000002'].map(twice) }, stored)
    expect((await back.pools.query('cn.limitUp', day)).rows).toHaveLength(3)
    expect((await back.archive.read(day, 'cn.limitUp'))!.rows).toHaveLength(3)
  })

  it('写了周末、还没到的日子、当天 09:25 之前：不发请求，直接说原因', async () => {
    const early = stubbed({ rc: 0, data: { qdate: 20261022, pool: [] } }, utc('2026-10-22T01:20:00'))
    expect((await reasonOf(early.source.query!('cn.limitUp', { date: '2026-10-22' }, signal))).reason?.code).toBe(
      'not_ready',
    )
    expect((await reasonOf(early.source.query!('cn.limitUp', { date: '2026-10-23' }, signal))).reason?.code).toBe(
      'not_ready',
    )
    expect((await reasonOf(early.source.query!('cn.limitUp', { date: '2026-10-18' }, signal))).reason?.code).toBe(
      'non_trading_day',
    )
    expect(early.urls).toEqual([])
  })

  it('rc 不是 0 是失败（原因码 error），格式不对是 format_changed；都不是空表', async () => {
    const rc = stubbed({ rc: 102, data: null })
    expect((await reasonOf(rc.source.query!('cn.limitUp', {}, signal))).reason?.code).toBe('error')
    const odd = stubbed({ rc: 0, data: { qdate: 20261022, pool: {} } })
    expect((await reasonOf(odd.source.query!('cn.broken', {}, signal))).reason?.code).toBe('format_changed')
  })

  it('没有的数据集回 not_found，参数不对回 invalid_request', async () => {
    const { source } = stubbed({})
    expect((await reasonOf(source.query!('cn.noSuchDataset', {}, signal))).code).toBe('not_found')
    expect((await reasonOf(source.query!('cn.limitUp', { date: '20261022' }, signal))).code).toBe('invalid_request')
  })
})
