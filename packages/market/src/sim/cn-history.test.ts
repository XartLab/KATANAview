// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { CN_BOARD_MEMBERS, CN_HISTORY_DATASETS } from '../wire/cn/history'
import type { DatasetRow } from '../wire/dataset'
import { WireError } from '../wire/protocol'
import { querySimCnAttention } from './cn-attention'
import { querySimCnBoards } from './cn-boards'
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
    expect(simCnHistorySpecs().map((spec) => spec.id)).toEqual(
      CN_HISTORY_DATASETS.map((definition) => definition.id).filter((id) => id !== 'cn.emotionStocks'),
    )
    expect(isSimCnHistory('cn.fundFlow')).toBe(false)
    // 情绪曲线明细由本机服务的模拟源在 Rust 上算（service/dev/sim-ashare-emotion.ts）。
    expect(isSimCnHistory('cn.emotionStocks')).toBe(false)
  })

  it('板块成分认模拟新浪板块（资金流向 cn.fundFlow）里的每一个板块，名字与代码都认；同一类里相邻两个板块的票不一样', async () => {
    for (const type of ['industry', 'concept'] as const) {
      const boards = (await querySimCnAttention(clock, 'cn.fundFlow', { type })).rows
      expect(boards.length).toBeGreaterThan(1)
      const members: string[][] = []
      for (const board of boards) {
        if (board.name === 'B股') continue
        const byName = (await querySimCnHistory(clock, 'cn.boardMembers', { board: String(board.name) })).rows
        const byCode = (await querySimCnHistory(clock, 'cn.boardMembers', { board: String(board.code) })).rows
        expect(byName.length).toBeGreaterThan(0)
        expect(byCode).toEqual(byName)
        members.push(byName.map((row) => String(row.symbol)))
        const fields = CN_BOARD_MEMBERS.fields.map((field) => field.name).sort()
        for (const row of byName) expect(Object.keys(row).sort()).toEqual(fields)
        // 板块行情里的涨跌家数跟点开的成分数出来的一样。
        const change = (row: DatasetRow) => Number(row.changePercent)
        const listed = (await querySimCnBoards(clock, 'cn.boards', { type })).rows.find(
          (row) => row.code === board.code,
        )!
        expect(listed.rising).toBe(byName.filter((row) => change(row) > 0).length)
        expect(listed.falling).toBe(byName.filter((row) => change(row) < 0).length)
      }
      expect(new Set(members.map((list) => list.join())).size).toBeGreaterThan(1)
    }
  })

  it('板块成分压得出排版问题：几百只、停牌、没有行情、不知道几板的涨停、超长简称；全跌的板块没有龙头，B 股板块写原因', async () => {
    const rowsOf = async (board: string) => (await querySimCnHistory(clock, 'cn.boardMembers', { board })).rows
    const wide = await rowsOf('融资融券')
    expect(wide.length).toBeGreaterThan(600)
    expect(new Set(wide.map((row) => row.symbol)).size).toBe(wide.length)
    expect(wide.some((row) => row.suspended)).toBe(true)
    expect(wide.some((row) => row.last === null)).toBe(true)
    expect(wide.some((row) => row.limitUp && row.streak === null)).toBe(true)
    expect(wide.some((row) => String(row.name).startsWith('*ST') && String(row.name).length > 12)).toBe(true)
    expect(wide.filter((row) => row.leader)).toHaveLength(1)
    expect((await rowsOf('全跌概念')).some((row) => row.leader)).toBe(false)
    expect(await codeOf(rowsOf('B股'))).toBe('source_unsupported')
  })

  it('板块成分：不认识的板块是请求不对（invalid_request），同真实源；还没选板块回空表', async () => {
    expect(await codeOf(querySimCnHistory(clock, 'cn.boardMembers', { board: 'nope' }))).toBe('invalid_request')
    expect((await querySimCnHistory(clock, 'cn.boardMembers', { board: '' })).rows).toEqual([])
  })
})
