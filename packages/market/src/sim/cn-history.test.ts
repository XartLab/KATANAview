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

describe('模拟市场环境走势', () => {
  it('120 个交易日从早到晚，列与标准定义一一对上；倒数第二天没存日线，各数是空、写了原因', async () => {
    const { rows } = await querySimCnHistory(clock, 'cn.regimeHistory', {})
    const definition = CN_HISTORY_DATASETS.find((item) => item.id === 'cn.regimeHistory')!
    expect(rows).toHaveLength(120)
    expect(rows.at(-1)!.date).toBe('2026-10-22')
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(definition.fields.map((field) => field.name).sort())
    const gap = rows.at(-2)!
    expect([gap.score, gap.state, gap.phase, gap.limitUp]).toEqual([null, null, null, null])
    expect(gap.missing).toMatch(/No daily bars/)
    expect(rows.at(-1)!.score).not.toBeNull()
    // 缺数那天不进阶段序列，天数跳过它接着数：最后一天与倒数第三天同一阶段时，天数接着加一。
    if (rows.at(-1)!.phase === rows.at(-3)!.phase)
      expect(rows.at(-1)!.phaseDays).toBe((rows.at(-3)!.phaseDays as number) + 1)
  })

  it('档位与阶段都在起落：至少 3 种档位、4 种阶段；阶段的「第几天」逐日加一', async () => {
    const { rows } = await querySimCnHistory(clock, 'cn.regimeHistory', { days: 120 })
    const filled = rows.filter((row) => row.phase !== null)
    expect(new Set(filled.map((row) => row.state)).size).toBeGreaterThanOrEqual(3)
    expect(new Set(filled.map((row) => row.phase)).size).toBeGreaterThanOrEqual(4)
    for (let i = 1; i < filled.length; i++)
      if (filled[i]!.phase === filled[i - 1]!.phase)
        expect(filled[i]!.phaseDays).toBe((filled[i - 1]!.phaseDays as number) + 1)
  })
})
