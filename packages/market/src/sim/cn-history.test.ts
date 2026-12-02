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

  it('情绪走势分市场（#2368）：每行带 market 与新字段；小市场的投机分是 null 并写样本太少，全 A 不受影响', async () => {
    const fields = CN_HISTORY_DATASETS.find((item) => item.id === 'cn.sentimentHistory')!.fields.map((f) => f.name)
    const rows = async (market?: string) =>
      (await querySimCnHistory(clock, 'cn.sentimentHistory', { days: 5, ...(market ? { market } : {}) })).rows
    const all = await rows()
    const bse = await rows('bse')
    const chinext = await rows('chinext')
    for (const row of [...all, ...bse]) expect(Object.keys(row).sort()).toEqual([...fields].sort())
    expect(all.every((row) => row.market === 'all')).toBe(true)
    expect(bse.every((row) => row.market === 'bse')).toBe(true)
    const day = (list: typeof all) => list.find((row) => row.limitUp !== null)!
    expect(Number(day(bse).limitUp)).toBeLessThan(Number(day(chinext).limitUp))
    expect(Number(day(chinext).limitUp)).toBeLessThan(Number(day(all).limitUp))
    const small = bse.find((row) => row.speculationScore === null && row.limitUp !== null)
    expect(String(small?.missing)).toContain('too few samples')
    expect(all.find((row) => row.limitUp !== null)!.speculationScore).toEqual(expect.any(Number))
    expect(await codeOf(querySimCnHistory(clock, 'cn.sentimentHistory', { market: 'xx' }))).toBe('invalid_request')
  })

  it('情绪走势同一行里最高板与板位家数不矛盾（#2376 审查）：最高板由板位家数派生，各市场、各天都成立', async () => {
    const derivedStreak = (row: Record<string, unknown>) =>
      Number(row.tier4Plus) > 0
        ? 4
        : Number(row.tier3) > 0
          ? 3
          : Number(row.tier2) > 0
            ? 2
            : Number(row.tier1) > 0
              ? 1
              : 0
    // 审查给的复现：北京时间 2026-11-03 20:00、默认全 A、days=1，原来是 maxStreak=2、tier4Plus=2。
    const repro = await querySimCnHistory({ now: () => utc('2026-11-03T12:00:00') }, 'cn.sentimentHistory', { days: 1 })
    expect(repro.rows).toHaveLength(1)
    for (const market of ['all', 'main', 'chinext', 'star', 'bse', 'sh', 'sz']) {
      const rows = (await querySimCnHistory(clock, 'cn.sentimentHistory', { days: 60, market })).rows
      for (const row of [...rows, ...repro.rows]) {
        if (row.limitUp === null) continue
        expect(Number(row.tier1) + Number(row.tier2) + Number(row.tier3) + Number(row.tier4Plus)).toBe(row.limitUp)
        expect(Number(row.tier2) + Number(row.tier3) + Number(row.tier4Plus)).toBe(row.tier2Plus)
        // 最高板至少是板位家数里最高非空档的下限；4 板及以上那一档才可以更高。
        const lowest = derivedStreak(row)
        expect(Number(row.maxStreak)).toBeGreaterThanOrEqual(lowest)
        if (lowest < 4) expect(row.maxStreak).toBe(lowest)
      }
    }
  })
})
