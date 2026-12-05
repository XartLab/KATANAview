// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_HISTORY_DATASETS } from '../wire/cn/history'
import { WireError } from '../wire/protocol'
import { querySimCnAttention } from './cn-attention'
import { isSimCnHistory, querySimCnHistory, simCnHistorySpecs } from './cn-history'

const utc = (text: string) => Date.parse(`${text}Z`)
/** 2026-10-22（周四）北京时间 20:00，交易日已收盘。 */
const clock = { now: () => utc('2026-10-22T12:00:00') }

const codeOf = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: unknown) => (error instanceof WireError ? (error.reason?.code ?? error.code) : 'other'),
  )

describe('模拟盘面补齐（#2167）', () => {
  it('能力声明只有盘面补齐的几项：板块资金流向 cn.fundFlow 归 cn-attention.ts（#2205），这里不再登记一份', () => {
    expect(simCnHistorySpecs().map((spec) => spec.id)).toEqual(CN_HISTORY_DATASETS.map((definition) => definition.id))
    expect(isSimCnHistory('cn.fundFlow')).toBe(false)
  })

  it('板块成分认模拟新浪板块（资金流向 cn.fundFlow）里的每一个板块，名字与代码都认；同一类里相邻两个板块的票不一样', async () => {
    for (const type of ['industry', 'concept'] as const) {
      const boards = (await querySimCnAttention(clock, 'cn.fundFlow', { type })).rows
      expect(boards.length).toBeGreaterThan(1)
      const members: string[][] = []
      for (const board of boards) {
        const byName = (await querySimCnHistory(clock, 'cn.boardMembers', { board: String(board.name) })).rows
        const byCode = (await querySimCnHistory(clock, 'cn.boardMembers', { board: String(board.code) })).rows
        expect(byName.length).toBeGreaterThan(0)
        expect(byCode).toEqual(byName)
        members.push(byName.map((row) => String(row.symbol)))
      }
      expect(new Set(members.map((list) => list.join())).size).toBeGreaterThan(1)
    }
  })

  it('板块成分：不认识的板块是请求不对（invalid_request），同真实源；还没选板块回空表', async () => {
    expect(await codeOf(querySimCnHistory(clock, 'cn.boardMembers', { board: 'nope' }))).toBe('invalid_request')
    expect((await querySimCnHistory(clock, 'cn.boardMembers', { board: '' })).rows).toEqual([])
  })
})

describe('模拟近一年牛股（#2724）', () => {
  const query = (params: Record<string, unknown>) => querySimCnHistory(clock, 'cn.bullHistory', params)

  it('由合成存档经真的纯函数算：每档前 50 只，按涨幅从高到低；同一天取两次一样；最坏形状都在', async () => {
    const table = await query({ window: '20' })
    expect(table.rows).toHaveLength(50)
    const changes = table.rows.map((row) => Number(row.changePercent))
    expect(changes).toEqual([...changes].sort((a, b) => b - a))
    expect(table.rows.map((row) => row.rank)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1))
    expect((await query({ window: '20' })).rows).toEqual(table.rows)
    // 天天 20% 涨停的那只：上千个百分点；戴了 *ST 的超长名字照今天的名字写；北交所默认不进；早于涨停原因存档的写 early。
    expect(changes[0]).toBeGreaterThan(1000)
    expect(table.rows.some((row) => String(row.name).startsWith('*ST'))).toBe(true)
    expect(table.rows.some((row) => String(row.symbol).endsWith('.BJSE'))).toBe(false)
    expect(new Set(table.rows.map((row) => row.reasonState))).toEqual(new Set(['found', 'early']))
    expect(table.rows[0]).toMatchObject({ archiveDays: 259, archiveWanted: 260 })
  })

  it('回放：只用那天以前的；存档凑不齐窗口写原因（not_ready），不回空表', async () => {
    const full = await query({ window: '10' })
    const head = String(full.rows[0]!.archiveFrom)
    const early = await query({ window: '10', date: '2026-03-02' })
    expect(early.rows.every((row) => String(row.lastDate) <= '2026-03-02')).toBe(true)
    expect(await codeOf(query({ window: '60', date: head }))).toBe('not_ready')
    expect(await codeOf(query({ window: '15' }))).toBe('invalid_request')
  })
})
