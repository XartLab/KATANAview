// SPDX-License-Identifier: AGPL-3.0-only
// 假的 Nasdaq 经济日历上游（HTTP，本地起）：给 Nasdaq 连接器的测试和浏览器测试用，不连真上游。
// 只在 dev/ 里（依赖规则 no-sim-in-product：正式入口摸不到这里）。响应的形状照 exchanges/nasdaq/calendar.ts 头注释里 2026-10-26 对真接口核对的事实：
// {data:{rows:[{gmt,country,eventName,actual,consensus,previous,description}]},status:{rCode}}，gmt 是 UTC−4 的钟（全年不变），没有值写 "&nbsp;" 或 " "。
// 数据是确定性的算出来的，不是真日历：每个工作日同一组事件（高、中、低三档都有），数值随日期的序号变；
// 已经过去的事件（相对 now）有实际值，实际值比一致预期高、低、相等轮着来；周末只有一条全天假日；每天另有一条 All Day 和一条 24H（连接器该跳过）。

import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { nasdaqToUtc } from '../exchanges/nasdaq/calendar.ts'

const DAY = 86_400_000

type Template = {
  gmt: string
  country: string
  eventName: string
  /** 一致预期的基数；null 是这类事件没有数（讲话、决议要点）。 */
  base: number | null
  unit: '%' | 'K' | 'M' | ''
  /** 没有一致预期（拍卖）。 */
  noForecast?: boolean
}

export const FAKE_EVENTS: readonly Template[] = [
  { gmt: '02:00', country: 'Euro Zone', eventName: "ECB's Elderson Speaks", base: null, unit: '' },
  { gmt: '03:30', country: 'Switzerland', eventName: 'SNB Interest Rate Decision', base: 0.5, unit: '%' },
  { gmt: '05:00', country: 'Germany', eventName: 'German Ifo Business Climate Index', base: 90, unit: '' },
  { gmt: '08:30', country: 'United States', eventName: 'CPI', base: 2.8, unit: '%' },
  { gmt: '08:30', country: 'United States', eventName: 'Initial Jobless Claims', base: 200, unit: 'K' },
  { gmt: '09:00', country: 'France', eventName: 'French 3-Month BTF Auction', base: 2.7, unit: '%', noForecast: true },
  { gmt: '10:00', country: 'United States', eventName: 'ISM Manufacturing PMI', base: 49.5, unit: '' },
  { gmt: '10:30', country: 'United States', eventName: 'Crude Oil Inventories', base: 1.2, unit: 'M' },
  { gmt: '11:30', country: 'United States', eventName: '4-Week Bill Auction', base: 4, unit: '%', noForecast: true },
  { gmt: '19:30', country: 'Japan', eventName: 'National CPI', base: 2.1, unit: '%' },
  { gmt: '20:30', country: 'Japan', eventName: 'S&P Global Manufacturing PMI', base: 52, unit: '' },
]

const text = (value: number, unit: Template['unit']) => `${value.toFixed(unit === 'K' ? 0 : 1)}${unit}`

/** 某个日期的响应。now 之前的事件有实际值。 */
export function fakeCalendarDay(date: string, now: number): unknown {
  const index = Date.parse(`${date}T00:00:00Z`) / DAY
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
  const rows: Record<string, string>[] = []
  if (weekday === 0 || weekday === 6) {
    rows.push(row('All Day', 'Russia', 'Russia - Non Trading Day', ' ', ' ', ' '))
  } else {
    FAKE_EVENTS.forEach((event, at) => {
      const [hour, minute] = event.gmt.split(':').map(Number)
      const released = nasdaqToUtc(date, hour, minute) <= now
      const previous = event.base === null ? ' ' : text(event.base + ((index + at) % 4) * 0.1, event.unit)
      const forecast =
        event.base === null || event.noForecast ? ' ' : text(event.base + ((index + at) % 4) * 0.1 + 0.1, event.unit)
      const step = ((index + at) % 3) - 1
      const actual =
        !released || event.base === null
          ? '&nbsp;'
          : text(event.base + ((index + at) % 4) * 0.1 + 0.1 + (event.noForecast ? 0 : step * 0.2), event.unit)
      rows.push(row(event.gmt, event.country, event.eventName, actual, forecast, previous))
    })
    rows.push(row('24H', 'Germany', 'German Car Registration', '9.0%', ' ', '2.6%'))
    rows.push(row('All Day', 'Japan', 'Japan - Culture Day', ' ', ' ', ' '))
  }
  return {
    data: { asOf: date, headers: { gmt: 'Time' }, rows },
    message: null,
    status: { rCode: 200, bCodeMessage: null, developerMessage: null },
  }
}

const row = (gmt: string, country: string, eventName: string, actual: string, consensus: string, previous: string) => ({
  gmt,
  country,
  eventName,
  actual,
  consensus,
  previous,
  description: '',
})

export type FakeNasdaqOptions = {
  /** 「现在」：之前的事件有实际值（默认墙钟）。 */
  now?: () => number
}

export type FakeNasdaq = {
  /** 日历接口的地址（给 nasdaqAdapter 的 url）。 */
  url: string
  /** 收到的请求（路径加查询）。 */
  requests: string[]
  /** 让上游回这个状态码；null 恢复。 */
  fail(status: number | null): void
  close(): Promise<void>
}

export async function startFakeNasdaq(options: FakeNasdaqOptions = {}): Promise<FakeNasdaq> {
  const now = options.now ?? Date.now
  const requests: string[] = []
  let failing: number | null = null
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    requests.push(`${url.pathname}${url.search}`)
    const date = url.searchParams.get('date') ?? ''
    if (failing !== null || url.pathname !== '/api/calendar/economicevents' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      response.writeHead(failing ?? 404, { 'content-type': 'application/json' })
      return response.end('{}')
    }
    response.writeHead(200, { 'content-type': 'application/json' })
    response.end(JSON.stringify(fakeCalendarDay(date, now())))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/calendar/economicevents`,
    requests,
    fail: (status) => {
      failing = status
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}
