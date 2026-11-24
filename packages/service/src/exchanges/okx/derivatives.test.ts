// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { CRYPTO_FUNDING, CRYPTO_OPEN_INTEREST } from '@katanaview/market/wire/crypto'
import { FAKE_NOW, fakeFundingRate, fakeFundingTime, fakeOpenInterestCcy } from '../../dev/fake-okx-data.ts'
import { startFakeOkx, type FakeOkx } from '../../dev/fake-okx.ts'
import { createDerivativesStore } from '../derivatives-store.ts'
import { createOkxDerivatives } from './derivatives.ts'
import type { OkxMeta } from './mapping.ts'
import { createOkxRest } from './rest.ts'

// OKX 的资金费率与持仓量历史（#1995）：假 OKX 回真接口上读到的形状（derivatives.ts 文件头），时间固定。

const HOUR = 3_600_000
const PERP: OkxMeta = {
  instId: 'BTC-USDT-SWAP',
  ref: 'BTCUSDT-PERP.OKX',
  product: 'perp',
  base: 'BTC',
  quote: 'USDT',
  ctVal: 0.01,
  inverse: false,
}
const SPOT: OkxMeta = {
  instId: 'BTC-USDT',
  ref: 'BTCUSDT.OKX',
  product: 'spot',
  base: 'BTC',
  quote: 'USDT',
  ctVal: 1,
  inverse: false,
}
const signal = () => new AbortController().signal

let fake: FakeOkx
afterEach(async () => {
  await (fake as FakeOkx | undefined)?.close()
})

async function setup() {
  fake = await startFakeOkx()
  const store = createDerivativesStore(undefined)
  const rest = createOkxRest({ baseUrl: fake.url, rateLimit: false })
  const query = createOkxDerivatives({
    rest,
    store,
    now: () => FAKE_NOW,
    metaFor: async (ref) => {
      const meta = [PERP, SPOT].find((item) => item.ref === ref)
      if (!meta) throw new Error('没有')
      return meta
    },
  })
  return { query, store }
}

describe('crypto.funding（OKX）', () => {
  it('一百多期要翻页：升序、费率换成百分数（realizedRate），最后一行是下一期', async () => {
    const { query } = await setup()
    const from = fakeFundingTime(150)
    const table = await query(CRYPTO_FUNDING.id, { symbol: PERP.ref, from, to: FAKE_NOW }, signal())
    const settled = table.rows.filter((row) => row.settled === true)
    expect(settled).toHaveLength(151)
    expect(settled[0]).toEqual({ time: from, fundingRate: fakeFundingRate(from) * 100, settled: true })
    expect(settled.at(-1)!.time).toBe(fakeFundingTime(0))
    expect(settled.map((row) => Number(row.time))).toEqual(settled.map((row) => Number(row.time)).sort((a, b) => a - b))
    expect(fake.requests.filter((r) => r.path === '/api/v5/public/funding-rate-history').length).toBeGreaterThanOrEqual(
      2,
    )
    // 费率有正有负，图上两种颜色都会出现
    expect(settled.some((row) => (row.fundingRate as number) > 0)).toBe(true)
    expect(settled.some((row) => (row.fundingRate as number) < 0)).toBe(true)
    // to 在现在之前或等于现在：现在才带下一期；FAKE_NOW 就是 now，所以有
    expect(table.rows.at(-1)!.settled).toBe(false)
    expect(table.rows.at(-1)!.time).toBe(fakeFundingTime(0) + 8 * HOUR)
  })

  it('查的是过去的一段（to 早于现在）不带下一期', async () => {
    const { query } = await setup()
    const table = await query(
      CRYPTO_FUNDING.id,
      { symbol: PERP.ref, from: fakeFundingTime(5), to: fakeFundingTime(2) },
      signal(),
    )
    expect(table.rows.every((row) => row.settled === true)).toBe(true)
    expect(table.rows.at(-1)!.time).toBe(fakeFundingTime(2))
  })

  it('现货是 invalid_request', async () => {
    const { query } = await setup()
    await expect(query(CRYPTO_FUNDING.id, { symbol: SPOT.ref }, signal())).rejects.toMatchObject({
      code: 'invalid_request',
    })
  })
})

describe('crypto.openInterest（OKX）', () => {
  it('按 period 翻页往回取，基础币与美元各一格，升序', async () => {
    const { query } = await setup()
    const step = HOUR
    const latest = Math.floor(FAKE_NOW / step) * step
    const from = latest - 250 * step
    const table = await query(CRYPTO_OPEN_INTEREST.id, { symbol: PERP.ref, period: 'H1', from, to: FAKE_NOW }, signal())
    expect(table.rows).toHaveLength(251)
    expect(table.rows[0]).toEqual({
      time: from,
      openInterest: fakeOpenInterestCcy(from),
      openInterestValue: fakeOpenInterestCcy(from) * 65_000,
    })
    expect(table.rows.at(-1)!.time).toBe(latest)
    const requests = fake.requests.filter((r) => r.path === '/api/v5/rubik/stat/contracts/open-interest-history')
    expect(requests.length).toBeGreaterThanOrEqual(3)
    expect(requests[0]!.query.period).toBe('1H')
    // 不同取样点的值不一样（曲线不是平线）
    expect(new Set(table.rows.map((row) => row.openInterest)).size).toBeGreaterThan(50)
  })

  it('取过的并进存档，下一次只补比存档最后一条新的', async () => {
    const { query, store } = await setup()
    const latest = Math.floor(FAKE_NOW / HOUR) * HOUR
    await query(
      CRYPTO_OPEN_INTEREST.id,
      { symbol: PERP.ref, period: 'H1', from: latest - 20 * HOUR, to: FAKE_NOW },
      signal(),
    )
    // 存档留下取到的整页（100 条），不只请求的那 21 条
    expect((await store.read('oi-H1', PERP.ref)).length).toBe(100)
    const before = fake.requests.length
    await query(
      CRYPTO_OPEN_INTEREST.id,
      { symbol: PERP.ref, period: 'H1', from: latest - 20 * HOUR, to: FAKE_NOW },
      signal(),
    )
    // 存档已盖住起点：只翻到存档最后一条为止，仍要问一页最新的，但不会再翻第二页
    expect(fake.requests.length - before).toBe(1)
  })

  it('交易所最早一行记下来：起点比它还早的请求，第二次不再往回翻满页', async () => {
    const { query } = await setup()
    const from = FAKE_NOW - 400 * 24 * HOUR
    await query(CRYPTO_OPEN_INTEREST.id, { symbol: PERP.ref, period: 'H1', from, to: FAKE_NOW }, signal())
    const first = fake.requests.length
    expect(first).toBeGreaterThanOrEqual(15)
    await query(CRYPTO_OPEN_INTEREST.id, { symbol: PERP.ref, period: 'H1', from, to: FAKE_NOW }, signal())
    expect(fake.requests.length - first).toBe(1)
  })
})

describe('crypto.funding 只要下一期（OKX）', () => {
  it('upcomingOnly 只打 funding-rate，不翻 funding-rate-history', async () => {
    const { query } = await setup()
    const table = await query(CRYPTO_FUNDING.id, { symbol: PERP.ref, upcomingOnly: true }, signal())
    expect(table.rows).toEqual([
      { time: fakeFundingTime(0) + 8 * HOUR, fundingRate: expect.any(Number), settled: false },
    ])
    expect(fake.requests.filter((r) => r.path.endsWith('funding-rate-history'))).toHaveLength(0)
  })
})
