// SPDX-License-Identifier: AGPL-3.0-only
// 分钟线的长历史（#3031）：整个连接器打在本机的假上游上（dev/fake-ashare.ts，分钟线往回 FAKE_MINUTE_DAYS 个交易日），不连外网。
// 腾讯窗口之外的向东方财富按段取、拼接去重；到了东方财富的尽头回空、当天不再问。
import type { ServiceClock } from '@katanaview/market/wire/clock'
import type { ServedSource } from '@katanaview/market/wire/source'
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
