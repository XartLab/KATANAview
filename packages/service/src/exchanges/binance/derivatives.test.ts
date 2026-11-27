// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { FakeBinance } from '../../dev/fake-binance.ts'
import { marketsOn, sampleExchange } from '../../dev/binance-test-support.ts'
import { CRYPTO_FUNDING, CRYPTO_OPEN_INTEREST } from '@katanaview/market/wire/crypto'
import { WireError } from '@katanaview/market/wire/protocol'
import { createDerivativesStore } from '../derivatives-store.ts'
import { createDerivatives } from './derivatives.ts'

// 资金费率与持仓量历史（#1995）：假币安回「按文档形状」的响应（云端连不上真接口，形状出处见 derivatives.ts）。
// 时间用固定的，翻页、存档、限条数都在这里证明。

const HOUR = 3_600_000
const NOW = Date.UTC(2026, 10, 15, 4)
const PERP = 'BTCUSDT-PERP.BINANCE'
const signal = () => new AbortController().signal

let fake: FakeBinance
afterEach(async () => {
  await (fake as FakeBinance | undefined)?.close()
  fake = undefined as unknown as FakeBinance
})

/** 每 8 小时一期，第 n 期（从 0 起）的费率是 (n % 5 - 2) × 0.0001。 */
const fundingAt = (index: number) => ({
  symbol: 'BTCUSDT',
  fundingRate: String(((index % 5) - 2) * 0.0001),
  fundingTime: Date.UTC(2026, 9, 1) + index * 8 * HOUR,
  markPrice: '80000.1',
})

async function setup() {
  fake = await sampleExchange()
  const store = createDerivativesStore(undefined)
  const query = createDerivatives(marketsOn(fake), store, () => NOW)
  return { query, store }
}

describe('币安 derivatives queue telemetry', () => {
  it('reports both history limiter queues', async () => {
    const { query } = await setup()

    expect(query.queuedRequests()).toEqual([
      { scope: 'funding-history', queued: 0 },
      { scope: 'oi-history', queued: 0 },
    ])
  })
})

describe('crypto.funding（币安）', () => {
  it('历史升序、费率换成百分数、最后一行是下一期（settled 为假）', async () => {
    const { query } = await setup()
    fake.on('perp', '/fapi/v1/fundingRate', ({ query: q }) => ({
      body: Array.from({ length: 6 }, (_, index) => fundingAt(index)).filter(
        (row) => row.fundingTime >= Number(q.startTime) && row.fundingTime <= Number(q.endTime),
      ),
    }))
    fake.on('perp', '/fapi/v1/premiumIndex', {
      body: { symbol: 'BTCUSDT', lastFundingRate: '0.00012', nextFundingTime: NOW + 4 * HOUR },
    })
    const table = await query(CRYPTO_FUNDING.id, { symbol: PERP, from: Date.UTC(2026, 9, 1), to: NOW }, signal())
    expect(table.source).toEqual({ provider: 'binance', fallback: false })
    const settled = table.rows.filter((row) => row.settled === true)
    expect(settled.map((row) => row.fundingRate)).toEqual([-0.02, -0.01, 0, 0.01, 0.02, -0.02])
    expect(settled.map((row) => row.time)).toEqual(
      Array.from({ length: 6 }, (_, index) => fundingAt(index).fundingTime),
    )
    expect(table.rows.at(-1)).toEqual({ time: NOW + 4 * HOUR, fundingRate: 0.012, settled: false })
  })

  it('一页取满（1000 条）就从最后一条之后接着翻；翻满页数上限在来源里写明 incomplete', async () => {
    const { query } = await setup()
    let calls = 0
    fake.on('perp', '/fapi/v1/fundingRate', ({ query: q }) => {
      calls += 1
      const start = Number(q.startTime)
      return {
        body: Array.from({ length: 1000 }, (_, index) => ({
          ...fundingAt(0),
          fundingTime: start + index * 8 * HOUR,
        })),
      }
    })
    fake.on('perp', '/fapi/v1/premiumIndex', {
      body: { symbol: 'BTCUSDT', lastFundingRate: '0.0001', nextFundingTime: NOW },
    })
    const table = await query(CRYPTO_FUNDING.id, { symbol: PERP, from: 0, to: Number.MAX_SAFE_INTEGER }, signal())
    expect(calls).toBe(5)
    expect(table.source).toMatchObject({ incomplete: expect.any(String) })
    expect(Number(fake.requests.filter((r) => r.path === '/fapi/v1/fundingRate')[1]!.query.startTime)).toBe(
      999 * 8 * HOUR + 1,
    )
  })

  it('取过的并进存档：再问时存档盖住起点，只补最后一条之后的', async () => {
    const { query, store } = await setup()
    const all = Array.from({ length: 4 }, (_, index) => fundingAt(index))
    fake.on('perp', '/fapi/v1/fundingRate', ({ query: q }) => ({
      body: all.filter((row) => row.fundingTime >= Number(q.startTime) && row.fundingTime <= Number(q.endTime)),
    }))
    fake.on('perp', '/fapi/v1/premiumIndex', {
      body: { symbol: 'BTCUSDT', lastFundingRate: '0.0001', nextFundingTime: NOW },
    })
    const from = fundingAt(0).fundingTime
    await query(CRYPTO_FUNDING.id, { symbol: PERP, from, to: fundingAt(3).fundingTime }, signal())
    expect((await store.read('funding', PERP)).map((row) => row.time)).toEqual(all.map((row) => row.fundingTime))
    all.push(fundingAt(4))
    const second = await query(CRYPTO_FUNDING.id, { symbol: PERP, from, to: fundingAt(4).fundingTime }, signal())
    const requests = fake.requests.filter((r) => r.path === '/fapi/v1/fundingRate')
    expect(Number(requests[1]!.query.startTime)).toBe(fundingAt(3).fundingTime + 1)
    expect(second.rows.filter((row) => row.settled === true)).toHaveLength(5)
  })

  it('只要下一期（盘口梯用）只打 premiumIndex，不碰 fundingRate；存档已盖住且下一期还没到时历史接口也不再问', async () => {
    const { query, store } = await setup()
    fake.on('perp', '/fapi/v1/fundingRate', { body: [] })
    fake.on('perp', '/fapi/v1/premiumIndex', {
      body: { symbol: 'BTCUSDT', lastFundingRate: '0.0002', nextFundingTime: NOW + HOUR },
    })
    const only = await query(CRYPTO_FUNDING.id, { symbol: PERP, upcomingOnly: true }, signal())
    expect(only.rows).toEqual([{ time: NOW + HOUR, fundingRate: 0.02, settled: false }])
    expect(fake.requests.filter((r) => r.path === '/fapi/v1/fundingRate')).toHaveLength(0)
    const last = NOW - 7 * HOUR
    await store.merge('funding', PERP, [
      { time: last - 8 * HOUR, rate: 0.01 },
      { time: last, rate: 0.01 },
    ])
    await query(CRYPTO_FUNDING.id, { symbol: PERP, from: last - 8 * HOUR, to: NOW }, signal())
    expect(fake.requests.filter((r) => r.path === '/fapi/v1/fundingRate')).toHaveLength(0)
  })

  it('现货品种是 invalid_request，不回空表冒充；不是币安的品种是 not_found', async () => {
    const { query } = await setup()
    await expect(query(CRYPTO_FUNDING.id, { symbol: 'BTCUSDT.BINANCE' }, signal())).rejects.toMatchObject({
      code: 'invalid_request',
    })
    await expect(query(CRYPTO_FUNDING.id, { symbol: 'BTCUSDT-PERP.OKX' }, signal())).rejects.toBeInstanceOf(WireError)
  })
})

describe('crypto.openInterest（币安）', () => {
  it('取 period 对应的周期，sumOpenInterest 是基础币、sumOpenInterestValue 是美元，timestamp 是时间', async () => {
    const { query } = await setup()
    fake.on('perp', '/futures/data/openInterestHist', ({ query: q }) => ({
      body: [
        { symbol: 'BTCUSDT', sumOpenInterest: '9000.5', sumOpenInterestValue: '720040000', timestamp: NOW - 2 * HOUR },
        { symbol: 'BTCUSDT', sumOpenInterest: '9100.25', sumOpenInterestValue: '728020000', timestamp: NOW - HOUR },
      ].filter((row) => row.timestamp >= Number(q.startTime)),
    }))
    const table = await query(
      CRYPTO_OPEN_INTEREST.id,
      { symbol: PERP, period: 'H1', from: NOW - 3 * HOUR, to: NOW },
      signal(),
    )
    expect(table.rows).toEqual([
      { time: NOW - 2 * HOUR, openInterest: 9000.5, openInterestValue: 720040000 },
      { time: NOW - HOUR, openInterest: 9100.25, openInterestValue: 728020000 },
    ])
    const request = fake.requests.find((r) => r.path === '/futures/data/openInterestHist')!
    expect(request.query).toMatchObject({ symbol: 'BTCUSDT', period: '1h', limit: '500' })
  })

  it('接口只有最近一个月：起点早于它的请求夹到可取的范围，更早的只靠存档', async () => {
    const { query } = await setup()
    fake.on('perp', '/futures/data/openInterestHist', { body: [] })
    await query(CRYPTO_OPEN_INTEREST.id, { symbol: PERP, period: 'M5', from: NOW - 90 * 24 * HOUR, to: NOW }, signal())
    const start = Number(fake.requests.find((r) => r.path === '/futures/data/openInterestHist')!.query.startTime)
    expect(NOW - start).toBe(29 * 24 * HOUR)
  })

  it('取不到（上游报错）时抛带原因的 source_error，不回空表', async () => {
    const { query } = await setup()
    fake.on('perp', '/futures/data/openInterestHist', { status: 451, body: { code: 0, msg: 'restricted' } })
    await expect(
      query(CRYPTO_OPEN_INTEREST.id, { symbol: PERP, period: 'M5', from: NOW - HOUR, to: NOW }, signal()),
    ).rejects.toMatchObject({ code: 'source_error' })
  })
})
