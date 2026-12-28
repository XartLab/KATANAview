// SPDX-License-Identifier: AGPL-3.0-only
import { WireError } from '@katanaview/market/wire/protocol'
import { describe, expect, it } from 'vite-plus/test'
import { createDatasets, indexDaySource } from './datasets.ts'
import { UpstreamError } from '../http.ts'
import type { Tencent } from './tencent.ts'

// 指数写了交易日是那天的日 K（#2755）：收盘点位、对前一根的涨跌幅；腾讯日 K 没有成交额，空着；没到、休市、没有日 K 的说清楚。

const now = Date.parse('2026-11-14T04:00:00Z')
const unusedTencent = {} as Tencent
const latestPackage = () => Promise.reject(new Error('不该取盘后包'))

describe('cn.indices 按交易日取日 K', () => {
  it('那天的收盘与涨跌幅；那天没有日 K 的指数占一行、各列空着', async () => {
    const asked: string[] = []
    const datasets = createDatasets({
      tencent: unusedTencent,
      latestPackage,
      now: () => now,
      indexBars: (symbol, date) => {
        asked.push(`${symbol}@${date}`)
        const bars =
          symbol === '000001.XSHG'
            ? [
                { date: '2026-11-12', close: 3600, amount: null },
                { date: '2026-11-13', close: 3629.52, amount: null },
              ]
            : symbol === '399006.XSHE'
              ? [{ date: '2026-11-12', close: 2700, amount: null }]
              : []
        // 北证 50 照真实源只有东方财富；创业板指假装腾讯没取到、转用东方财富。
        const provider = symbol.endsWith('.BJSE') || symbol === '399006.XSHE' ? 'eastmoney' : 'tencent'
        return Promise.resolve({ bars, provider, fallback: symbol === '399006.XSHE' })
      },
    })
    const table = await datasets.query('cn.indices', { date: '2026-11-13' })
    expect(asked).toHaveLength(9)
    expect(asked[0]).toBe('000001.XSHG@2026-11-13')
    expect(table.rows[0]).toEqual({
      symbol: '000001.XSHG',
      name: null,
      last: 3629.52,
      changePercent: 0.82,
      amount: null,
    })
    expect(table.rows[2]).toEqual({ symbol: '399006.XSHE', name: null, last: null, changePercent: null, amount: null })
    expect(table.asOf).toBe(Date.parse('2026-11-13T15:00:00+08:00'))
    // 来源照实写（#2757 审）：不是全由腾讯给的，写两家、标备用来源，口径差写出哪几只是东方财富给的。
    expect(table.source.provider).toBe('tencent+eastmoney')
    expect(table.source.fallback).toBe(true)
    const difference = table.source.fallback ? table.source.difference : ''
    expect(difference).toContain('399006.XSHE（eastmoney，腾讯没取到转用）')
    expect(difference).toContain('899050.BJSE（eastmoney）')
    expect(difference).not.toContain('000001.XSHG')
  })

  it('九只都由腾讯首选给：来源是腾讯、不是备用', () => {
    expect(
      indexDaySource([
        { symbol: '000001.XSHG', provider: 'tencent', fallback: false },
        { symbol: '399001.XSHE', provider: 'tencent', fallback: false },
      ]),
    ).toEqual({ provider: 'tencent', fallback: false })
  })

  it('一只没取到：那只各列空着、写进来源，别的照给；全都没取到才算失败', async () => {
    const down = new Set(['899050.BJSE'])
    const datasets = createDatasets({
      tencent: unusedTencent,
      latestPackage,
      now: () => now,
      indexBars: (symbol) =>
        down.has(symbol) || down.has('*')
          ? Promise.reject(new UpstreamError('连不上'))
          : Promise.resolve({
              bars: [
                { date: '2026-11-12', close: 100, amount: null },
                { date: '2026-11-13', close: 101, amount: null },
              ],
              provider: 'tencent',
              fallback: false,
            }),
    })
    const table = await datasets.query('cn.indices', { date: '2026-11-13' })
    expect(table.rows).toHaveLength(9)
    expect(table.rows.filter((row) => row.last === 101)).toHaveLength(8)
    expect(table.rows.find((row) => row.symbol === '899050.BJSE')).toMatchObject({ last: null, changePercent: null })
    expect(table.source.incomplete).toBe('899050.BJSE 的日 K 没取到：连不上')
    // 往日的收盘不会变：同一天再问用取过的，不重问九只（腾讯按频率限流）。
    down.add('*')
    expect(await datasets.query('cn.indices', { date: '2026-11-13' })).toBe(table)
    await expect(datasets.query('cn.indices', { date: '2026-11-12' })).rejects.toThrow('连不上')
  })

  it('往日的名字从现价快照补；快照没取到就空着', async () => {
    const datasets = createDatasets({
      tencent: {
        quotes: () => Promise.resolve(new Map([['sh000001', { name: '上证指数', stamp: '20261113150000' }]])),
      } as unknown as Tencent,
      latestPackage,
      now: () => now,
      indexBars: () => Promise.resolve({ bars: [], provider: 'tencent', fallback: false }),
    })
    const { rows } = await datasets.query('cn.indices', { date: '2026-11-13' })
    expect(rows[0]).toMatchObject({ name: '上证指数', last: null })
    expect(rows[1]!.name).toBeNull()
  })

  it('没到的日子、休市日说原因，不回空表', async () => {
    const datasets = createDatasets({
      tencent: unusedTencent,
      latestPackage,
      now: () => now,
      indexBars: () => Promise.resolve({ bars: [], provider: 'tencent', fallback: false }),
    })
    const reasonOf = (date: string) =>
      datasets.query('cn.indices', { date }).then(
        () => null,
        (error: unknown) => (error instanceof WireError ? error.reason?.code : 'other'),
      )
    expect(await reasonOf('2026-11-16')).toBe('not_ready')
    expect(await reasonOf('2026-11-08')).toBe('non_trading_day')
  })
})
