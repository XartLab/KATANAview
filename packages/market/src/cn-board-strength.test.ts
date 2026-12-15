// SPDX-License-Identifier: AGPL-3.0-only
// 板块强度和 TSP 原实现逐位一致（#2856）。cn-board-strength.vectors.json 是把 tick-stock-panel 提交 039b859 的
// frontend/src/custom/concept-analysis/Page.tsx 里 leaderScore、calcConceptStat、statSort 原样放进 Node 跑出来的（出数的脚本不进仓库）；
// 有缺数的样例我们有意不同（缺项不进分），那几个样例另有 ours 与 why，ours 是照规格另写一遍算的。
import { describe, expect, it } from 'vite-plus/test'
import {
  BOARD_SORTS,
  boardStat,
  isSt,
  leaderScore,
  pulseLists,
  sortBoards,
  type BoardMemberInput,
  type BoardStat,
} from './cn-board-strength'
import vectors from './cn-board-strength.vectors.json'

type Expected = {
  members: { symbol: string; score: number | null; parts: (number | null)[]; used?: number }[]
  count: number
  priced?: number
  coverage?: number | null
  avgChange: number | null
  medianChange: number | null
  up: number
  down: number
  flat: number
  upRate: number | null
  strong: number
  weak: number
  totalAmount: number | null
  leader: string | null
  strength: number | null
  risk: number | null
}

type Board = { name: string; members: BoardMemberInput[]; tsp: Expected; ours?: Expected; why?: string }
const boards = vectors.boards as Board[]

/** 我们的结果摆成金样例的样子，逐位比。 */
function shape(stat: BoardStat, withOurs: boolean): Expected {
  return {
    members: stat.members.map((member) => ({
      symbol: member.symbol,
      score: member.leader.score,
      parts: member.leader.parts.map((part) => part.value),
      ...(withOurs ? { used: member.leader.used } : {}),
    })),
    count: stat.count,
    ...(withOurs ? { priced: stat.priced, coverage: stat.coverage } : {}),
    avgChange: stat.avgChange,
    medianChange: stat.medianChange,
    up: stat.up,
    down: stat.down,
    flat: stat.flat,
    upRate: stat.upRate,
    strong: stat.strong,
    weak: stat.weak,
    totalAmount: stat.totalAmount,
    leader: stat.leader?.symbol ?? null,
    strength: stat.strength.score,
    risk: stat.risk.score,
  }
}

describe('板块强度（照 TSP 的 leaderScore、calcConceptStat、statSort）', () => {
  it('样例够数：15 个以上，含缺值、全空、单只、ST、涨停、负涨幅', () => {
    expect(boards.length).toBeGreaterThanOrEqual(15)
    const all = boards.flatMap((board) => board.members)
    expect(boards.some((board) => board.members.length === 1)).toBe(true)
    expect(
      boards.some((board) => board.members.length > 0 && board.members.every((m) => m.changePercent === null)),
    ).toBe(true)
    expect(all.some((m) => isSt(m.name))).toBe(true)
    expect(all.some((m) => (m.streak ?? 0) > 0)).toBe(true)
    expect(all.some((m) => (m.changePercent ?? 0) < 0)).toBe(true)
    expect(all.some((m) => m.volumeRatio === null)).toBe(true)
  })

  it.each(boards.filter((board) => !board.ours))('数据完整的和 TSP 逐位一致：$name', (board) => {
    expect(shape(boardStat(board.name, board.members), false)).toEqual(board.tsp)
  })

  it.each(boards.filter((board) => board.ours))('有缺数的照我们的口径（$name），并且确实跟 TSP 不同', (board) => {
    const ours = shape(boardStat(board.name, board.members), true)
    expect(ours).toEqual(board.ours)
    expect(board.why).toBeTruthy()
    const { priced: _priced, coverage: _coverage, ...comparable } = ours
    const tspLike = { ...comparable, members: comparable.members.map(({ used: _used, ...rest }) => rest) }
    expect(tspLike).not.toEqual(board.tsp)
  })

  it('5 种排序：完整数据的板块与 TSP 同序；含缺数的照我们的规则，缺的排最后', () => {
    const byName = new Map(boards.map((board) => [board.name, boardStat(board.name, board.members)]))
    const pick = (names: readonly string[]) => names.map((name) => byName.get(name)!)
    const tsp = vectors.sorts.tsp as Record<string, string[]>
    const ours = vectors.sorts.ours as Record<string, string[]>
    for (const sort of BOARD_SORTS) {
      expect(
        sortBoards(pick(vectors.sorts.boards), sort).map((stat) => stat.name),
        sort,
      ).toEqual(tsp[sort])
      expect(
        sortBoards(pick(ours.boards), sort).map((stat) => stat.name),
        sort,
      ).toEqual(ours[sort])
    }
  })

  it('领涨主线与TSP 同；领跌方向不收领涨主线里已有的板块', () => {
    const stats = vectors.sorts.boards.map((name) => {
      const board = boards.find((item) => item.name === name)!
      return boardStat(board.name, board.members)
    })
    const { leading, falling } = pulseLists(stats, vectors.sorts.pulse.size)
    expect(leading.map((stat) => stat.name)).toEqual(vectors.sorts.pulse.tsp.leading)
    expect(falling.map((stat) => stat.name)).toEqual(vectors.sorts.pulse.ours.falling)
    expect(falling.map((stat) => stat.name)).not.toEqual(vectors.sorts.pulse.tsp.falling)
  })

  it('板块少的时候两榜平分：领涨主线取一半（向上取整），剩下的按跌幅归领跌方向', () => {
    const three = ['常规八只', '全跌', '单只'].map((name) => {
      const board = boards.find((item) => item.name === name)!
      return boardStat(board.name, board.members)
    })
    const { leading, falling } = pulseLists(three, 6)
    expect(leading.map((stat) => stat.name)).toEqual(['常规八只', '单只'])
    expect(falling.map((stat) => stat.name)).toEqual(['全跌'])
  })

  it('缺项写出来：缺哪几项、按几项算；各段贡献加起来是总分', () => {
    const member: BoardMemberInput = {
      symbol: '600001.XSHG',
      name: '甲',
      changePercent: 6.6,
      turnoverRate: 12.1,
      amount: 15e8,
      floatMarketCap: 100e8,
      marketCap: 120e8,
      volumeRatio: null,
      streak: null,
    }
    const score = leaderScore(member)
    expect(score.missing).toEqual(['volume', 'boards'])
    expect(score.used).toBe(4)
    const sum = score.parts.reduce((total, part) => total + (part.contribution ?? 0), 0)
    expect(sum).toBeCloseTo(score.score!, 10)
    expect(score.parts.find((part) => part.factor === 'volume')).toMatchObject({
      raw: null,
      value: null,
      contribution: null,
    })
    // 没有涨跌幅就没有分，别的因子在也一样。
    expect(leaderScore({ ...member, changePercent: null }).score).toBeNull()
  })

  it('覆盖率：有行情的成分 ÷ 全部成分；板块缺项是成分里出现过的', () => {
    const board = boards.find((item) => item.name === '一只停牌')!
    const stat = boardStat(board.name, board.members)
    expect(stat.coverage).toBe(0.75)
    // 停牌那只缺的几项记在覆盖率里，不算缺项；其余三只六项都有。
    expect(stat.missing).toEqual([])
    const noVolume = boards.find((item) => item.name === '量比整列缺')!
    expect(boardStat(noVolume.name, noVolume.members).missing).toEqual(['volume'])
    expect(boardStat('空', []).coverage).toBeNull()
    expect(boardStat('空', []).strength.score).toBeNull()
  })

  it('ST 认 ST、*ST 开头的名字', () => {
    expect(['ST 明星', '*ST 退市', '＊ST海航', 'st中天'].map(isSt)).toEqual([true, true, true, true])
    expect(['平安银行', '中国石化', '宁德时代'].map(isSt)).toEqual([false, false, false])
  })
})
