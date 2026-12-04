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
  it('能力声明只有盘面补齐的几项加偏离异动：板块资金流向 cn.fundFlow 归 cn-attention.ts（#2205），这里不再登记一份', () => {
    expect(simCnHistorySpecs().map((spec) => spec.id)).toEqual([
      ...CN_HISTORY_DATASETS.map((definition) => definition.id),
      'cn.deviation',
    ])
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

  it('偏离异动由真实源同一个算法算：同一天取两次相等，有已触发的票，每行带明日所需', async () => {
    const day = { now: () => Date.parse('2026-12-04T09:00:00Z') }
    const first = await querySimCnHistory(day, 'cn.deviation', { date: '2026-12-04' })
    const again = await querySimCnHistory(day, 'cn.deviation', { date: '2026-12-04' })
    expect(again.rows).toEqual(first.rows)
    expect(first.rows.some((row) => row.status === 'triggered')).toBe(true)
    for (const row of first.rows.filter((item) => item.status !== 'na'))
      expect(row.nextUp === null && row.nextDown === null).toBe(false)
    // 换一天档位跟着变（往日回算，不是同一张表）。
    const before = await querySimCnHistory(day, 'cn.deviation', { date: '2026-11-30' })
    expect(before.rows).not.toEqual(first.rows)
  })
})
