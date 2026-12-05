// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_HOT_STOCKS, CN_NEWS } from '../wire/cn/attention'
import { CN_FUND_FLOW, CN_STOCK_FLOW } from '../wire/cn/flows'
import { WireError } from '../wire/protocol'
import { querySimCnBoards, SIM_SINA_BOARDS } from './cn-boards'
import { isSimCnAttention, querySimCnAttention, simCnAttentionSpecs } from './cn-attention'
import { querySimCnPool } from './cn-pools'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00，交易日已收盘。 */
const clock = { now: () => utc('2026-10-22T12:00:00') }

const reasonOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof WireError ? (error.reason?.code ?? error.code) : 'other'),
  )

const fieldNames = (definition: { fields: readonly { name: string }[] }) =>
  definition.fields.map((field) => field.name).sort()

describe('模拟资金流向、人气榜与财经快讯（#2204）', () => {
  it('能力声明四项，编号与真实源一样', () => {
    expect(simCnAttentionSpecs().map((spec) => spec.id)).toEqual(
      [CN_FUND_FLOW, CN_STOCK_FLOW, CN_HOT_STOCKS, CN_NEWS].map((definition) => definition.id),
    )
    expect(isSimCnAttention('cn.news')).toBe(true)
    expect(isSimCnAttention('cn.breadth')).toBe(false)
  })

  it('板块资金流向：行业与概念各三个，列和标准定义一一对上，净流入从多到少、rank 从 1 起；板块名字、涨跌幅跟板块排行一致', async () => {
    for (const type of ['industry', 'concept']) {
      const flow = await querySimCnAttention(clock, 'cn.fundFlow', { type })
      expect(await querySimCnAttention(clock, 'cn.fundFlow', { type })).toEqual(flow)
      expect(flow.rows).toHaveLength(3)
      expect(flow.rows.map((row) => row.rank)).toEqual([1, 2, 3])
      const nets = flow.rows.map((row) => row.netInflow as number)
      expect([...nets].sort((a, b) => b - a)).toEqual(nets)
      for (const row of flow.rows) {
        expect(Object.keys(row).sort()).toEqual(fieldNames(CN_FUND_FLOW))
        expect(row.inflow as number).toBeGreaterThan(0)
        expect((row.inflow as number) - (row.outflow as number)).toBe(row.netInflow)
        expect(row.leaderSymbol).toMatch(/\.(XSHG|XSHE)$/)
      }
      // 资金流向是模拟新浪板块（#2692，跟东方财富的名字故意不全一样）：有对应东方财富板块的，涨跌幅跟它一样。
      const boards = (await querySimCnBoards(clock, 'cn.boards', { type })).rows
      for (const sina of SIM_SINA_BOARDS[type as 'industry' | 'concept'].filter((board) => board.em)) {
        const twin = boards.find((row) => row.code === sina.em)
        expect(flow.rows.find((row) => row.code === sina.code)?.changePercent).toBe(twin?.changePercent)
      }
    }
    expect(await reasonOf(querySimCnAttention(clock, 'cn.fundFlow', {}))).toBe('invalid_request')
    expect(await reasonOf(querySimCnAttention(clock, 'cn.fundFlow', { type: 'industry', date: '2026-10-21' }))).toBe(
      'source_unsupported',
    )
    expect(await reasonOf(querySimCnAttention(clock, 'cn.fundFlow', { type: 'industry', date: '2026-10-23' }))).toBe(
      'not_ready',
    )
  })

  it('个股资金流向：净流入一侧都是正的、净流出一侧都是负的，各按金额排；品种是涨停池里的模拟 A 股，价格涨跌幅跟涨停池一致', async () => {
    const inflow = (await querySimCnAttention(clock, 'cn.stockFlow', {})).rows
    const outflow = (await querySimCnAttention(clock, 'cn.stockFlow', { side: 'outflow' })).rows
    expect(inflow.length).toBeGreaterThan(0)
    expect(outflow.length).toBeGreaterThan(0)
    expect(inflow.every((row) => (row.mainNetInflow as number) > 0)).toBe(true)
    expect(outflow.every((row) => (row.mainNetInflow as number) < 0)).toBe(true)
    expect(inflow.map((row) => row.mainNetInflow)).toEqual(
      inflow.map((row) => row.mainNetInflow as number).sort((a, b) => b - a),
    )
    expect(outflow.map((row) => row.mainNetInflow)).toEqual(
      outflow.map((row) => row.mainNetInflow as number).sort((a, b) => a - b),
    )
    for (const row of [...inflow, ...outflow]) expect(Object.keys(row).sort()).toEqual(fieldNames(CN_STOCK_FLOW))
    const limitUp = (await querySimCnPool(clock, 'cn.limitUp', {})).rows
    for (const pooled of limitUp) {
      const row = inflow.find((item) => item.symbol === pooled.symbol)
      expect(row?.changePercent, String(pooled.symbol)).toBe(pooled.changePercent)
    }
  })

  it('人气榜与飙升榜：热度从高到低、名次从 1 起；涨停池里的票带几天几板标签，别的写持续上榜；概念来自涨停原因', async () => {
    const popularity = (await querySimCnAttention(clock, 'cn.hotStocks', { list: 'popularity' })).rows
    const soaring = (await querySimCnAttention(clock, 'cn.hotStocks', { list: 'soaring' })).rows
    for (const rows of [popularity, soaring]) {
      expect(rows.length).toBeGreaterThan(1)
      expect(rows.map((row) => row.rank)).toEqual(rows.map((_, index) => index + 1))
      const heats = rows.map((row) => row.heat as number)
      expect([...heats].sort((a, b) => b - a)).toEqual(heats)
      for (const row of rows) expect(Object.keys(row).sort()).toEqual(fieldNames(CN_HOT_STOCKS))
    }
    const bySymbol = (a: unknown, b: unknown) => String(a).localeCompare(String(b))
    expect(popularity.map((row) => row.symbol).sort(bySymbol)).toEqual(soaring.map((row) => row.symbol).sort(bySymbol))
    expect(popularity.map((row) => row.symbol)).not.toEqual(soaring.map((row) => row.symbol))
    const sealed = popularity.find((row) => row.symbol === '605990.XSHG')!
    // 2026-10-22 的连板数：1 +（天数 20748 % 3 = 0）= 1，首板涨停。
    expect(sealed.tag).toBe('首板涨停')
    expect(sealed.concepts).toBe('模拟题材 A、模拟题材 B')
    expect(popularity.find((row) => row.symbol === '689990.XSHG')!.tag).toBe('持续上榜')
    expect(await reasonOf(querySimCnAttention(clock, 'cn.hotStocks', {}))).toBe('invalid_request')
  })

  it('财经快讯：新的在前，只给已经到了时刻的；收盘后全天八条，盘中只到现在；有重点、有关联品种', async () => {
    const full = (await querySimCnAttention(clock, 'cn.news', {})).rows
    expect(full).toHaveLength(8)
    const times = full.map((row) => row.time as number)
    expect([...times].sort((a, b) => b - a)).toEqual(times)
    expect(new Set(full.map((row) => row.id)).size).toBe(8)
    for (const row of full) expect(Object.keys(row).sort()).toEqual(fieldNames(CN_NEWS))
    expect(full.some((row) => row.important === true)).toBe(true)
    expect(full.some((row) => String(row.symbols).includes('.XSHG'))).toBe(true)
    // 北京时间 10:00：07:30、08:45、09:20、09:32 四条（10:05 的还没到）。
    const morning = (await querySimCnAttention({ now: () => utc('2026-10-22T02:00:00') }, 'cn.news', {})).rows
    expect(morning).toHaveLength(4)
    expect(morning[0]!.time).toBe(utc('2026-10-22T01:32:00'))
  })
})
