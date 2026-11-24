// SPDX-License-Identifier: AGPL-3.0-only
// 情绪分的全市场行情输入：后台取、取到才给、按快照的缓存时长重取、别的日子与失败照实说；以及它接进 cn.sentiment 之后的样子。不连外网。
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetTable } from '@katanaview/market/wire/dataset'
import { createProvider } from '../http.ts'
import { createMarketInput, type MarketTables } from './market-input.ts'
import { createPools } from './pools.ts'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 10:00，盘中。 */
const MORNING = utc('2026-10-22T02:00:00')

const table = (dataset: string, rows: DatasetTable['rows'], asOf = MORNING): DatasetTable => ({
  dataset,
  asOf,
  availableAt: asOf,
  source: { provider: 'test', fallback: false },
  rows,
})

const TABLES: MarketTables = {
  snapshot: table('cn.snapshot', [
    { symbol: '600519.XSHG', changePercent: 6, volume: 100, volumeRatio: 2 },
    { symbol: '000001.XSHE', changePercent: -4, volume: 100, volumeRatio: 0.8 },
  ]),
  indices: table('cn.indices', [{ symbol: '000001.XSHG', changePercent: 1 }]),
  concepts: table('cn.boards', [{ name: 'AI', changePercent: 4, rising: 1, falling: 1 }]),
  industries: table('cn.boards', [{ name: 'Bank', changePercent: 2, rising: 1, falling: 0 }]),
}

/** 让挂起的 then / finally 跑完。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('全市场行情输入', () => {
  it('第一次问：还没有，照实说还在取，同时在后台开始取；取到之后才给', async () => {
    let loads = 0
    const input = createMarketInput({
      now: () => MORNING,
      load: async () => {
        loads += 1
        return TABLES
      },
    })
    const first = input('2026-10-22')
    expect('missing' in first && first.missing).toContain('还在取')
    expect(loads).toBe(1)
    await settle()
    const second = input('2026-10-22')
    expect('market' in second && second.market.snapshot).toHaveLength(2)
    // 还在缓存时长里：不再取。
    expect(loads).toBe(1)
  })

  it('过了快照的缓存时长（盘中 60 秒）再问：给旧的，同时重取', async () => {
    let at = MORNING
    let loads = 0
    const input = createMarketInput({
      now: () => at,
      load: async () => {
        loads += 1
        return TABLES
      },
    })
    input('2026-10-22')
    await settle()
    at += 59_000
    input('2026-10-22')
    expect(loads).toBe(1)
    at += 1_000
    expect('market' in input('2026-10-22')).toBe(true)
    expect(loads).toBe(2)
  })

  it('过了缓存时长、重取又失败：不再把旧行情当成完整的，照实说没取到和为什么（#1761 独立审）', async () => {
    let at = MORNING
    let fail = false
    const input = createMarketInput({
      now: () => at,
      load: async () => {
        if (fail) throw new Error('upstream down')
        return TABLES
      },
    })
    input('2026-10-22')
    await settle()
    fail = true
    at += 60_000
    // 刚过期、重取还在路上：先给旧的（同上一条）。
    expect('market' in input('2026-10-22')).toBe(true)
    await settle()
    const stale = input('2026-10-22')
    expect('missing' in stale && stale.missing).toContain('upstream down')
    // 问往日：过期又重取失败时，原因是上游只有最近一个交易日的，不是「重取失败」。
    const past = input('2026-10-21')
    expect('missing' in past && past.missing).toContain('上游只有最近一个交易日的')
    expect('missing' in past && past.missing).not.toContain('重取失败')
    // 恢复以后：等上一次失败的重取收尾，再问一次触发重取，成功后又给行情。
    fail = false
    await settle()
    expect('missing' in input('2026-10-22')).toBe(true)
    await settle()
    expect('market' in input('2026-10-22')).toBe(true)
  })

  it('问的不是这份行情的那一天：说明行情是哪天的，不拿来顶', async () => {
    const input = createMarketInput({ now: () => MORNING, load: async () => TABLES })
    input('2026-10-21')
    await settle()
    const other = input('2026-10-21')
    expect('missing' in other && other.missing).toContain('2026-10-22')
    expect('missing' in other && other.missing).toContain('2026-10-21')
  })

  it('取失败：原因原样带出来，下一次问会再试', async () => {
    let loads = 0
    const input = createMarketInput({
      now: () => MORNING,
      load: async () => {
        loads += 1
        throw new Error('upstream down')
      },
    })
    input('2026-10-22')
    await settle()
    const failed = input('2026-10-22')
    expect('missing' in failed && failed.missing).toContain('upstream down')
    expect(loads).toBe(2)
  })
})

describe('接进 cn.sentiment', () => {
  /** 四个池都回同一只 2 连板的票（东方财富涨停池的形状）。 */
  const POOL = {
    rc: 0,
    data: {
      qdate: 20261022,
      pool: [{ c: '600519', n: 'X', p: 1_650_000, zdp: 10, lbc: 2, fbt: 93_000, lbt: 93_000, zbc: 0, ylbc: 1 }],
    },
  }
  const fetch = (async () => new Response(JSON.stringify(POOL))) as typeof globalThis.fetch
  const provider = () => createProvider({ name: 'test', gapMs: 0, fetch })

  it('行情没到：只有投机一维，总分为空，来源里写着为什么；行情到了：六维与总分都有，来源里不再写不全', async () => {
    const input = createMarketInput({ now: () => MORNING, load: async () => TABLES })
    const pools = createPools(provider(), { now: () => MORNING, market: input })
    const before = await pools.derived('cn.sentiment', '2026-10-22')
    expect(before.rows[0]).toMatchObject({ emotionScore: null, indexScore: null })
    expect(before.rows[0].speculationScore).not.toBeNull()
    expect(before.source.incomplete).toContain('还在取')
    await settle()
    const after = await pools.derived('cn.sentiment', '2026-10-22')
    expect(after.source.incomplete).toBeUndefined()
    for (const key of ['indexScore', 'profitScore', 'moneyScore', 'resilienceScore', 'mainlineScore', 'emotionScore'])
      expect(after.rows[0][key], key).toEqual(expect.any(Number))
    expect(after.rows[0].emotionLabel).toEqual(expect.any(String))
  })

  it('不给行情输入（按配置接的源、测试）：和原来一样只有投机一维，来源里不写不全；梯队不受影响', async () => {
    const pools = createPools(provider(), { now: () => MORNING })
    const sentiment = await pools.derived('cn.sentiment', '2026-10-22')
    expect(sentiment.rows[0].emotionScore).toBeNull()
    expect(sentiment.source.incomplete).toBeUndefined()
    expect((await pools.derived('cn.ladder', '2026-10-22')).source.incomplete).toBeUndefined()
  })
})
