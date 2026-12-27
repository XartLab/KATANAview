// SPDX-License-Identifier: AGPL-3.0-only
// 涨跌分布（#629）：解析（十一档的分法、三个综指相加）、取不到的几种原因，
// 以及整个连接器打在假上游上取一次。不连外网。
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { CN_BREADTH } from '@katanaview/market/wire/cn/boards'
import { WireError } from '@katanaview/market/wire/protocol'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { startFakeAshare, type FakeAshare } from '../../dev/fake-ashare.ts'
import { UpstreamError } from '../http.ts'
import { parseFenbu, parseUlist, recountBreadth } from './breadth.ts'
import { ashareAdapter } from './index.ts'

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

async function reasonOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  )
  expect(error).toBeInstanceOf(WireError)
  return { code: (error as WireError).code, reason: (error as WireError).reason?.code }
}

/** 2026-10-26 17:50（北京时间）真接口取到的分布（getTopicZDFenBu 的 data.fenbu 原样）。 */
const FENBU_20261026 = [
  { '-1': 878 },
  { '-10': 51 },
  { '-11': 26 },
  { '-2': 713 },
  { '-3': 491 },
  { '-4': 355 },
  { '-5': 214 },
  { '-6': 135 },
  { '-7': 85 },
  { '-8': 70 },
  { '-9': 32 },
  { '0': 145 },
  { '1': 846 },
  { '10': 22 },
  { '11': 55 },
  { '2': 623 },
  { '3': 310 },
  { '4': 153 },
  { '5': 69 },
  { '6': 46 },
  { '7': 25 },
  { '8': 19 },
  { '9': 12 },
]

describe('解析', () => {
  it('涨跌分布：二十三个键并成十一档（±11 涨跌停，±8–10 是 7% 以上，±6–7、±4–5、±1–3，0 平盘）', () => {
    expect(parseFenbu('2026-10-26', { rc: 0, data: { qdate: 20261026, fenbu: FENBU_20261026 } })).toEqual({
      kind: 'bins',
      bins: {
        limitUp: 55,
        upOver7: 19 + 12 + 22,
        up5To7: 46 + 25,
        up3To5: 153 + 69,
        up0To3: 846 + 623 + 310,
        flat: 145,
        down0To3: 878 + 713 + 491,
        down3To5: 355 + 214,
        down5To7: 135 + 85,
        downOver7: 70 + 32 + 51,
        limitDown: 26,
      },
    })
  })

  it('涨跌分布：qdate 对不上是别的日子；rc 不是 0、键认不出是失败', () => {
    expect(parseFenbu('2026-10-26', { rc: 0, data: { qdate: 20261023, fenbu: FENBU_20261026 } })).toEqual({
      kind: 'otherDay',
      qdate: '20261023',
    })
    expect(() => parseFenbu('2026-10-26', { rc: 205, data: null })).toThrow(UpstreamError)
    expect(() => parseFenbu('2026-10-26', { rc: 0, data: { qdate: 20261026, fenbu: [{ '12': 3 }] } })).toThrow(
      expect.objectContaining({ failure: 'format_changed' }),
    )
  })

  it('涨跌家数：三个综指相加；少一个或缺数是失败，不拿两个交易所的数冒充全市场', () => {
    const diff = [
      { f104: 1, f105: 2, f106: 3, f6: 10 },
      { f104: 4, f105: 5, f106: 6, f6: 20 },
      { f104: 7, f105: 8, f106: 9, f6: 30 },
    ]
    expect(parseUlist({ rc: 0, data: { total: 3, diff } })).toEqual({
      rising: 12,
      unchanged: 18,
      falling: 15,
      amount: 60,
    })
    expect(() => parseUlist({ rc: 0, data: { total: 2, diff: diff.slice(0, 2) } })).toThrow(UpstreamError)
    expect(() => parseUlist({ rc: 0, data: { total: 3, diff: [...diff.slice(0, 2), { f104: '-' }] } })).toThrow(
      UpstreamError,
    )
  })
})

describe('存档重算', () => {
  it('涨平跌家数按十一档重加；十一档不全的行不动', () => {
    const table = {
      dataset: 'cn.breadth',
      asOf: 1,
      availableAt: 1,
      source: { provider: 'eastmoney', fallback: false as const },
      rows: [
        {
          limitUp: 1,
          upOver7: 1,
          up5To7: 1,
          up3To5: 1,
          up0To3: 1,
          flat: 7,
          down0To3: 2,
          down3To5: 2,
          down5To7: 2,
          downOver7: 2,
          limitDown: 2,
          rising: 99,
          unchanged: 99,
          falling: 99,
        },
        { rising: 99, unchanged: 99, falling: 99 },
      ],
    }
    const { rows } = recountBreadth(table as never)
    expect(rows[0]).toMatchObject({ rising: 5, unchanged: 7, falling: 10 })
    expect(rows[1]).toEqual({ rising: 99, unchanged: 99, falling: 99 })
  })
})

describe('取数', () => {
  it('涨跌分布只有最近一个交易日：往日是 source_unsupported，没到的是 not_ready，周末写了日期是 non_trading_day，09:25 前写了当天是 not_ready', async () => {
    const at = (time: number) => ashareAdapter({ now: () => time, fetch: undefined }).open(clock)
    expect(await reasonOf(at(EVENING).query!('cn.breadth', { date: '2026-10-21' }, signal))).toEqual({
      code: 'source_error',
      reason: 'source_unsupported',
    })
    expect(await reasonOf(at(EVENING).query!('cn.breadth', { date: '2026-10-23' }, signal))).toEqual({
      code: 'source_error',
      reason: 'not_ready',
    })
    // 2026-10-24 是周六。
    expect(await reasonOf(at(utc('2026-10-24T04:00:00')).query!('cn.breadth', { date: '2026-10-24' }, signal))).toEqual(
      {
        code: 'source_error',
        reason: 'non_trading_day',
      },
    )
    expect(await reasonOf(at(utc('2026-10-22T01:00:00')).query!('cn.breadth', { date: '2026-10-22' }, signal))).toEqual(
      {
        code: 'source_error',
        reason: 'not_ready',
      },
    )
  })

  it('周末不写日期：取上一个交易日（周五）收盘的涨跌分布，不报「不是交易日」', async () => {
    // 真上游验证 2026-11-14（周六）：看板状态条的涨跌家数与成交额报「不是交易日」，而上游回的就是周五的分布。
    const saturday = utc('2026-10-24T04:00:00') // 2026-10-24 周六，北京时间 12:00
    fake = await startFakeAshare({ now: () => saturday })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => saturday }).open(clock)
    const breadth = await source.query!('cn.breadth', {}, signal)
    expect(breadth.rows[0].date).toBe('2026-10-23')
    expect(breadth.asOf).toBe(utc('2026-10-23T07:00:00'))
    expect(await reasonOf(source.query!('cn.breadth', { date: '2026-10-22' }, signal))).toEqual({
      code: 'source_error',
      reason: 'source_unsupported',
    })
  })

  it('连接器打在假上游上：涨跌分布一行，十一档与加出来的家数，成交额取自三个综指', async () => {
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const breadth = await source.query!('cn.breadth', {}, signal)
    expect(breadth.asOf).toBe(utc('2026-10-22T07:00:00'))
    expect(breadth.rows).toEqual([
      {
        date: '2026-10-22',
        // 假上游第 i 个键是 k = i − 11，只数是 k + 21。
        limitUp: 32,
        upOver7: 29 + 30 + 31,
        up5To7: 27 + 28,
        up3To5: 25 + 26,
        up0To3: 22 + 23 + 24,
        flat: 21,
        down0To3: 20 + 19 + 18,
        down3To5: 17 + 16,
        down5To7: 15 + 14,
        downOver7: 13 + 12 + 11,
        limitDown: 10,
        // 家数是十一档加出来的（涨 297、平 21、跌 165），不用三个综指的成分只数（假上游给的 2850、150、2200）：同屏的分布柱与往日存档是同一个口径。
        rising: 32 + 90 + 55 + 51 + 69,
        unchanged: 21,
        falling: 10 + 36 + 29 + 33 + 57,
        amount: 1_220_000_000_000,
      },
    ])
    expect(Object.keys(breadth.rows[0]).sort()).toEqual(CN_BREADTH.fields.map((field) => field.name).sort())
  })

  it('涨跌分布在刷新间隔（60 秒）里共用一次：几格同时要只问一次上游；失败的不留，下一次重取', async () => {
    // #1801：2026-11-12 真上游下「综合看盘」一开，市场广度与情绪格同时取了 7 次，每次都占 push2ex 一个请求。
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    const fenbu = () => fake!.requests.filter((path) => path.startsWith('/emtopic/getTopicZDFenBu'))
    const tables = await Promise.all(Array.from({ length: 7 }, () => source.query!('cn.breadth', {}, signal)))
    expect(new Set(tables).size).toBe(1)
    expect(fenbu()).toHaveLength(1)
    await source.query!('cn.breadth', {}, signal)
    expect(fenbu()).toHaveLength(1)
  })

  it('三个综指取不到：家数照样由分布加出来，只是成交额空着并写明不全；格式变了一样', async () => {
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    fake.fail('emulist', 500)
    const table = await source.query!('cn.breadth', {}, signal)
    const row = table.rows[0]!
    const sum = (...bins: string[]) => bins.reduce((total, bin) => total + Number(row[bin]), 0)
    expect(row.rising).toBe(sum('limitUp', 'upOver7', 'up5To7', 'up3To5', 'up0To3'))
    expect(row.falling).toBe(sum('limitDown', 'downOver7', 'down5To7', 'down3To5', 'down0To3'))
    expect(row.unchanged).toBe(row.flat)
    expect(row.amount).toBeNull()
    expect(table.source.incomplete).toContain('没有成交额')
  })

  it('分布那一半取不到就是失败；失败的不留，下一次重取', async () => {
    fake = await startFakeAshare({ now: () => EVENING })
    const source = ashareAdapter({ endpoints: fake.endpoints, now: () => EVENING }).open(clock)
    fake.fail('emtopic', 500)
    expect((await reasonOf(source.query!('cn.breadth', {}, signal))).code).toBe('source_error')
    fake.fail('emtopic', null)
    expect((await source.query!('cn.breadth', {}, signal)).rows).toHaveLength(1)
  })
})
