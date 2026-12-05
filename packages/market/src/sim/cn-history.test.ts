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

  it('两家板块对应（#2692）：模拟东方财富的六个板块，原样、归一、成分重合、对不上各有；对上的成分跟新浪那个一样，对不上的回空成分表', async () => {
    const match = async (board: string) => (await querySimCnHistory(clock, 'cn.boardMatch', { board })).rows[0]
    expect(await match('机器人')).toMatchObject({ fromProvider: 'sina', method: 'direct', toCode: 'new_sim_jqr' })
    expect(await match('BK9102')).toMatchObject({
      fromProvider: 'eastmoney',
      method: 'normalized',
      toName: '半导体行业',
    })
    expect(await match('模拟概念 A')).toMatchObject({ method: 'normalized', toName: '模拟概念A', confidence: 95 })
    expect(await match('模拟概念 C')).toMatchObject({
      method: 'overlap',
      toName: '模拟题材丙',
      confidence: 100,
      overlap: 100,
    })
    expect(await match('模拟概念 B')).toMatchObject({ method: 'none', toCode: null, confidence: 0 })
    expect((await querySimCnHistory(clock, 'cn.boardMatch', { board: '' })).rows).toEqual([])
    expect(await codeOf(querySimCnHistory(clock, 'cn.boardMatch', { board: 'nope' }))).toBe('invalid_request')
    const members = async (board: string) => (await querySimCnHistory(clock, 'cn.boardMembers', { board })).rows
    expect(await members('模拟概念 C')).toEqual(await members('模拟题材丙'))
    expect(await members('模拟概念 B')).toEqual([])
  })

  it('板块成分带连板数与龙头：涨停池里的票有连板数，一个板块一个龙头，是连板最高的那只', async () => {
    for (const board of ['机器人', '半导体行业', '模拟行业C', '模拟概念A', '模拟题材丙', '模拟题材丁']) {
      const rows = (await querySimCnHistory(clock, 'cn.boardMembers', { board })).rows
      expect(rows.filter((row) => row.leader)).toHaveLength(1)
      for (const row of rows) expect(row.streak === null).toBe(row.limitUp === false)
      const top = Math.max(...rows.map((row) => (row.streak as number | null) ?? 0))
      expect((rows.find((row) => row.leader)!.streak as number | null) ?? 0).toBe(top)
    }
  })
})
