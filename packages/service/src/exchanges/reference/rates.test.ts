// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { cnYields, fxRates, usYields } from './rates.ts'

// 单测夹具按 2026-12-22 的官方 XML / JSON 字段裁剪，刻意打乱日期、留下空白和缺项。
const signal = new AbortController().signal
const respond = (body: string) => {
  const fetch = vi.fn(async () => new Response(body))
  vi.stubGlobal('fetch', fetch)
  return fetch
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const entry = (date: string, value: number, extra = '') =>
  `<entry><d:NEW_DATE m:type="Edm.DateTime">${date}T00:00:00</d:NEW_DATE>
    <d:BC_10YEAR m:type="Edm.Double">${value}</d:BC_10YEAR>${extra}</entry>`

it('美债按最新两个公布日算涨跌幅，收益率不除以 100，空值和展示列不冒充其他期限', async () => {
  const request = respond(
    entry(
      '2026-12-21',
      5.02,
      '<d:BC_1_5MONTH>4.38</d:BC_1_5MONTH><d:BC_30YEAR m:null="true"/><d:BC_30YEARDISPLAY>5.41</d:BC_30YEARDISPLAY>',
    ) +
      entry('2026-12-18', 4.98, '<d:BC_1_5MONTH>4.35</d:BC_1_5MONTH><d:BC_30YEAR>5.38</d:BC_30YEAR>') +
      entry('2026-12-17', 4.9),
  )
  const { instruments, quotes } = await usYields(signal)
  expect(request).toHaveBeenCalledWith(
    expect.stringContaining('home.treasury.gov/'),
    expect.objectContaining({ signal }),
  )
  expect(instruments).toHaveLength(14)
  expect(instruments.find((row) => row.code === 'US10Y')).toMatchObject({
    category: 'bonds',
    quote: '%',
    name: expect.stringContaining('2026-12-21'),
  })
  expect(quotes.get('US10Y.UST')).toMatchObject({ last: 5.02, prevClose: 4.98 })
  expect(quotes.get('US10Y.UST')?.changePercent).toBeCloseTo((5.02 / 4.98 - 1) * 100)
  expect(quotes.get('US6W.UST')?.last).toBe(4.38)
  expect(quotes.has('US30Y.UST')).toBe(false)
})

it('年初只公布一天时用上年末做比较', async () => {
  vi.setSystemTime(new Date('2026-01-03T12:00:00Z'))
  vi.stubGlobal(
    'fetch',
    async (url: string) => new Response(url.endsWith('2026') ? entry('2026-01-02', 4.2) : entry('2025-12-31', 4)),
  )
  const { quotes } = await usYields(signal)
  expect(quotes.get('US10Y.UST')).toMatchObject({ last: 4.2, prevClose: 4 })
})

it('中债只取国债曲线和官方关键期限，按北京时间对齐，保留四位小数', async () => {
  const points = [
    [Date.parse('2026-12-21T16:00:00Z'), 1.5207],
    [Date.parse('2026-12-20T16:00:00Z'), 1.515],
  ]
  const line = { ycDefId: '2c9081e50a2f9606010a3068cae70001', dcq: 10, seriesData: points }
  const request = respond(
    JSON.stringify([
      line,
      { ...line, dcq: 0.25 },
      { ...line, dcq: 5, ycDefId: 'other' },
      { ...line, dcq: 7, seriesData: [points[0]] },
    ]),
  )
  const { instruments, quotes } = await cnYields(signal)
  expect(request).toHaveBeenCalledWith(
    expect.stringContaining('startTime=2026-11-01&endTime=2026-12-22'),
    expect.anything(),
  )
  expect(instruments).toHaveLength(9)
  expect(instruments.find((row) => row.code === 'CN10Y')?.name).toContain('2026-12-22')
  expect(quotes.get('CN10Y.CGB')).toMatchObject({ last: 1.5207, prevClose: 1.515 })
  expect([...quotes.keys()]).toEqual(['CN3M.CGB', 'CN10Y.CGB'])
})

it('外汇按欧元基准折算同一日的两条汇率，分子分母缺一个就不给报价', async () => {
  respond(`<Cube time="2026-12-21"><Cube currency="USD" rate="1.0707"/><Cube currency="JPY" rate="173.05"/>
      <Cube currency="CNY" rate="7.1782"/><Cube currency="GBP" rate="0.83743"/><Cube currency="CAD" rate="0"/></Cube>
    <Cube time='2026-12-18'><Cube currency='USD' rate='1.0704'/><Cube currency='JPY' rate='172.87'/>
      <Cube currency='CNY' rate='7.1757'/><Cube currency='GBP' rate='0.839'/><Cube currency="AUD" rate="1.65"/><Cube currency="CAD" rate="1.54"/></Cube>`)
  const { instruments, quotes } = await fxRates(signal)
  expect(instruments.find((row) => row.code === 'USDJPY')).toMatchObject({
    base: 'USD',
    quote: 'JPY',
    category: 'forex',
    name: expect.stringContaining('2026-12-21'),
  })
  expect(quotes.get('EURUSD.FX')?.last).toBe(1.0707)
  expect(quotes.get('USDCNY.FX')?.last).toBeCloseTo(7.1782 / 1.0707, 8)
  expect(quotes.get('USDJPY.FX')?.prevClose).toBeCloseTo(172.87 / 1.0704, 8)
  expect(quotes.get('GBPUSD.FX')?.last).toBeCloseTo(1.0707 / 0.83743, 8)
  expect(quotes.has('AUDUSD.FX')).toBe(false)
  expect(quotes.has('USDCAD.FX')).toBe(false)
})

it.each([usYields, cnYields, fxRates])('上游不可用或返回错误页时 %s 保留目录，报价为空', async (read) => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response('<html>unavailable</html>')),
  )
  for (const result of [await read(signal), await read(signal)]) {
    expect(result.instruments.length).toBeGreaterThan(0)
    expect(result.quotes.size).toBe(0)
  }
})
