// SPDX-License-Identifier: AGPL-3.0-only
// 分钟线的长历史（#3031）：整个连接器打在本机的假上游上（dev/fake-ashare.ts，分钟线往回 FAKE_MINUTE_DAYS 个交易日），不连外网。
// 腾讯窗口之外的向东方财富按段取、拼接去重；完整的交易日块进历史块缓存、第二次不问上游；残缺的不进；到了东方财富的尽头回空、当天不再问。
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { ServedSource } from '@katanaview/market/wire/source'
import { createHistoryCache } from '@katanaview/market/history-cache'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { FAKE_MINUTE_DAYS, startFakeAshare, type FakeAshare, type FakeAshareOptions } from '../../dev/fake-ashare.ts'
import { ashareAdapter, type AshareOptions } from './index.ts'
import { MINUTE_SEGMENT_DAYS, touchesSession } from './minute-history.ts'

let fake: FakeAshare | undefined
afterEach(async () => {
  await fake?.close()
  fake = undefined
})

const beijing = (text: string) => Date.parse(`${text}+08:00`)
/** 2026-10-22（周四）北京时间 20:00：当天已收盘。 */
const EVENING = beijing('2026-10-22T20:00:00')
const signal = new AbortController().signal
const MINUTE = 60_000

/** 墙钟可拨（段的记忆留 10 分钟，测「第二次不问上游」时要拨过它，证明是历史块缓存而不是记忆省掉的请求）。 */
function clockAt(start: number) {
  let at = start
  return { now: () => at, advance: (ms: number) => (at += ms) }
}

async function connect(
  options: Omit<AshareOptions, 'endpoints' | 'now'> = {},
  fakeOptions: FakeAshareOptions = {},
  wall = clockAt(EVENING),
): Promise<ServedSource> {
  fake = await startFakeAshare({ now: wall.now, ...fakeOptions })
  const clock: ServiceClock = { now: wall.now, every: () => () => {} }
  return ashareAdapter({ endpoints: fake.endpoints, now: wall.now, ...options }).open(clock)
}

const paths = (prefix: string) => fake!.requests.filter((path) => path.startsWith(prefix))
const eastmoneyMinutes = () => paths('/eastmoney/').filter((path) => /klt=(1|5|15|30|60)&/.test(path))
const day = (time: number) => new Date(time + 8 * 3_600_000).toISOString().slice(0, 10)
const ascendingUnique = (times: readonly number[]) =>
  times.every((time, index) => index === 0 || time > times[index - 1])

describe('分钟线超出腾讯 320 根的窗口', () => {
  it('一次要 500 根 5 分钟线：腾讯给最近 320 根，更早的 180 根向东方财富取，拼起来不重不漏', async () => {
    const source = await connect()
    const bars = await source.feed!.getBars({ symbol: '300750.XSHE', interval: 'M5', limit: 500, signal })
    expect(bars).toHaveLength(500)
    expect(ascendingUnique(bars.map((bar) => bar.time))).toBe(true)
    expect(bars.at(-1)!.time).toBe(beijing('2026-10-22T14:55:00'))
    // 每天 48 根、柱的开盘时间都在交易时段里
    expect(bars.filter((bar) => day(bar.time) === '2026-10-21')).toHaveLength(48)
    expect(paths('/tencent/appstock/app/kline/mkline')).toEqual([
      '/tencent/appstock/app/kline/mkline?param=sz300750,m5,,320',
    ])
    // 东方财富一段：往回多要约一个月（20 个交易日），不用 beg=0（那时不管 lmt、回全部）
    expect(eastmoneyMinutes()).toHaveLength(1)
    const query = new URL(eastmoneyMinutes()[0], 'http://x').searchParams
    expect(query.get('klt')).toBe('5')
    expect(query.get('beg')).not.toBe('0')
    expect(Number(query.get('lmt'))).toBe(48 * MINUTE_SEGMENT_DAYS)
  })

  it('往回翻（给 end）：窗口之前的从东方财富那段里取，同一段里再翻不再问上游', async () => {
    const source = await connect()
    const end = beijing('2026-10-13T15:00:00')
    const first = await source.feed!.getBars({ symbol: '300750.XSHE', interval: 'M5', end, limit: 100, signal })
    expect(first).toHaveLength(100)
    expect(first.at(-1)!.time).toBe(beijing('2026-10-13T14:55:00'))
    const asked = eastmoneyMinutes().length
    expect(asked).toBe(1)
    const older = await source.feed!.getBars({
      symbol: '300750.XSHE',
      interval: 'M5',
      end: first[0].time - 1,
      limit: 100,
      signal,
    })
    expect(older).toHaveLength(100)
    expect(older.at(-1)!.time).toBeLessThan(first[0].time)
    expect(eastmoneyMinutes()).toHaveLength(asked)
  })

  it('腾讯窗口取到了、往回向东方财富取更早的失败：照样回腾讯的 320 根；再往回问时报原因（不是空、不当到头），东方财富好了能接着取', async () => {
    const source = await connect()
    fake!.fail('eastmoney', 504)
    const bars = await source.feed!.getBars({ symbol: '300750.XSHE', interval: 'M5', limit: 500, signal })
    expect(bars).toHaveLength(320)
    expect(bars.at(-1)!.time).toBe(beijing('2026-10-22T14:55:00'))
    expect(paths('/tencent/appstock/app/kline/mkline')).toHaveLength(1)
    const older = { symbol: '300750.XSHE', interval: 'M5', end: bars[0].time - 1, limit: 100, signal }
    await expect(source.feed!.getBars(older)).rejects.toThrow(/东方财富/)
    // 不记成到头：东方财富恢复后，同一段照样取得到。
    fake!.fail('eastmoney', null)
    expect(await source.feed!.getBars(older)).toHaveLength(100)
  })

  it('北交所本来就只走东方财富：往回一段一段取', async () => {
    const source = await connect()
    const bars = await source.feed!.getBars({ symbol: '920992.BJSE', interval: 'M15', limit: 200, signal })
    expect(bars).toHaveLength(200)
    expect(ascendingUnique(bars.map((bar) => bar.time))).toBe(true)
    expect(paths('/tencent/')).toEqual([])
    expect(eastmoneyMinutes().length).toBeGreaterThan(0)
  })

  it('到了东方财富的尽头：回空（图表当到头了），不补假柱；当天再问更早的不再问上游', async () => {
    const source = await connect()
    const all = await source.feed!.getBars({
      symbol: '300750.XSHE',
      interval: 'M5',
      end: EVENING,
      limit: 48 * (FAKE_MINUTE_DAYS + 10),
      signal,
    })
    expect(all).toHaveLength(48 * FAKE_MINUTE_DAYS)
    const before = eastmoneyMinutes().length
    const earliest = all[0].time
    const nothing = await source.feed!.getBars({
      symbol: '300750.XSHE',
      interval: 'M5',
      end: earliest - 1,
      limit: 100,
      signal,
    })
    expect(nothing).toEqual([])
    expect(eastmoneyMinutes()).toHaveLength(before)
  })

  it('周末、长假的一段一个交易时段都没有：不问上游', async () => {
    expect(touchesSession({ start: beijing('2026-10-17T00:00:00'), end: beijing('2026-10-18T23:59:59') })).toBe(false)
    expect(touchesSession({ start: beijing('2026-10-01T00:00:00'), end: beijing('2026-10-07T23:59:59') })).toBe(false)
    expect(touchesSession({ start: beijing('2026-10-16T14:59:00'), end: beijing('2026-10-18T00:00:00') })).toBe(true)
    expect(touchesSession({ start: beijing('2026-10-16T15:00:00'), end: beijing('2026-10-19T09:29:00') })).toBe(false)
    const source = await connect()
    const bars = await source.feed!.getBars({
      symbol: '300750.XSHE',
      interval: 'M5',
      start: beijing('2026-10-17T00:00:00'),
      end: beijing('2026-10-18T23:59:59'),
      limit: 100,
      signal,
    })
    expect(bars).toEqual([])
    expect(fake!.requests).toEqual([])
  })
})

describe('完整的交易日分钟块进历史块缓存', () => {
  const oneDay = (date: string) => ({
    symbol: '300750.XSHE',
    interval: 'M5',
    start: beijing(`${date}T00:00:00`),
    end: beijing(`${date}T23:59:59`),
    limit: 1000,
    signal,
  })

  it('已收盘、48 根对上模板的那天写进缓存：过了段的记忆（10 分钟）再问，一个上游请求都不发', async () => {
    const wall = clockAt(EVENING)
    const historyCache = createHistoryCache({ wall: wall.now })
    const source = await connect({ historyCache }, {}, wall)
    const first = await source.feed!.getBars(oneDay('2026-10-12'))
    expect(first).toHaveLength(48)
    expect(eastmoneyMinutes().length).toBeGreaterThan(0)
    wall.advance(11 * MINUTE)
    const asked = fake!.requests.length
    expect(await source.feed!.getBars(oneDay('2026-10-12'))).toEqual(first)
    expect(fake!.requests).toHaveLength(asked)
  })

  it('上游残缺的那天（少一根）不进缓存、记原因：再问还是问上游', async () => {
    const wall = clockAt(EVENING)
    const logs: string[] = []
    const historyCache = createHistoryCache({ wall: wall.now, log: (message) => logs.push(message) })
    const source = await connect({ historyCache }, { partialMinuteDays: ['2026-10-12'] }, wall)
    const first = await source.feed!.getBars(oneDay('2026-10-12'))
    expect(first).toHaveLength(47)
    expect(logs.some((message) => message.includes('不收') && message.includes('2026-10-12 少 1 根'))).toBe(true)
    wall.advance(11 * MINUTE)
    const asked = eastmoneyMinutes().length
    expect(await source.feed!.getBars(oneDay('2026-10-12'))).toEqual(first)
    expect(eastmoneyMinutes().length).toBeGreaterThan(asked)
  })

  it('今天还没收盘的那块不进缓存（盘中的不是定稿）', async () => {
    const wall = clockAt(beijing('2026-10-22T11:00:00'))
    const historyCache = createHistoryCache({ wall: wall.now })
    const source = await connect({ historyCache }, {}, wall)
    const today = await source.feed!.getBars(oneDay('2026-10-22'))
    expect(today.length).toBeGreaterThan(0)
    expect(today.length).toBeLessThan(48)
    // 拨过腾讯窗口的共用时间（60 秒）：再问还是问上游，说明今天的块没进缓存。
    wall.advance(61_000)
    const asked = fake!.requests.length
    await source.feed!.getBars(oneDay('2026-10-22'))
    expect(fake!.requests.length).toBeGreaterThan(asked)
  })

  it('图表往回翻（只给 end）也读缓存：上游断了，看过的那几天照样翻得回', async () => {
    const wall = clockAt(EVENING)
    const historyCache = createHistoryCache({ wall: wall.now })
    const source = await connect({ historyCache }, {}, wall)
    const end = beijing('2026-10-13T15:00:00')
    const page = { symbol: '300750.XSHE', interval: 'M5', end, limit: 96, signal }
    const online = await source.feed!.getBars(page)
    expect(online).toHaveLength(96)
    expect(new Set(online.map((bar) => day(bar.time)))).toEqual(new Set(['2026-10-12', '2026-10-13']))
    wall.advance(11 * MINUTE)
    fake!.fail('eastmoney', 503)
    fake!.fail('tencent', 503)
    expect(await source.feed!.getBars(page)).toEqual(online)
  })

  it('30 分钟一页 100 根（往回 16 块凑不够）：补了起点，也读缓存，断网照样翻得回', async () => {
    const wall = clockAt(EVENING)
    const historyCache = createHistoryCache({ wall: wall.now })
    const source = await connect({ historyCache }, {}, wall)
    const page = { symbol: '300750.XSHE', interval: 'M30', end: beijing('2026-10-13T15:00:00'), limit: 100, signal }
    const online = await source.feed!.getBars(page)
    expect(online).toHaveLength(100)
    wall.advance(11 * MINUTE)
    fake!.fail('eastmoney', 503)
    fake!.fail('tencent', 503)
    expect(await source.feed!.getBars(page)).toEqual(online)
  })

  it('60 分钟的块是 7 天：里面每个交易日 4 根都对上才存', async () => {
    const wall = clockAt(EVENING)
    const historyCache = createHistoryCache({ wall: wall.now })
    const source = await connect({ historyCache }, {}, wall)
    // 2026-10-08（周四，UTC 0 点）起的那块：10-08、09、12、13、14 五个交易日，2026-10-15 00:00Z 止。
    const week = {
      symbol: '300750.XSHE',
      interval: 'H1',
      start: Date.parse('2026-10-08T00:00:00Z'),
      end: Date.parse('2026-10-15T00:00:00Z') - 1,
      limit: 100,
      signal,
    }
    const first = await source.feed!.getBars(week)
    expect(first).toHaveLength(20)
    expect(first.slice(0, 4).map((bar) => new Date(bar.time + 8 * 3_600_000).toISOString().slice(11, 16))).toEqual([
      '09:30',
      '10:30',
      '13:00',
      '14:00',
    ])
    wall.advance(11 * MINUTE)
    const asked = fake!.requests.length
    expect(await source.feed!.getBars(week)).toEqual(first)
    expect(fake!.requests).toHaveLength(asked)
  })
})
