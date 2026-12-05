// SPDX-License-Identifier: AGPL-3.0-only
// 两家板块名对齐（#2692）的金样例：cn-board-match.sample.json 是 2026-12-05 从本机取的东方财富 1063 个、新浪 229 个真实板块（出处写在文件的 source 里），
// cn-board-match.vectors.json 是逐项人工核对过的结果：列着的每一个东方财富板块对到哪个新浪板块、怎么对上的，没列的都是「新浪没有对应」。
import { describe, expect, it } from 'vite-plus/test'
import {
  boardMatchRow,
  jaccard,
  matchBoard,
  matchBoards,
  nameNeighbours,
  normalizeBoardName,
  OVERLAP_MIN,
  pickBoardLeader,
  type BoardRef,
} from './cn-board-match'
import sample from './cn-board-match.sample.json'
import vectors from './cn-board-match.vectors.json'

type Sampled = BoardRef & { members?: string[] }
const strip = ({ code, name, type }: Sampled): BoardRef => ({ code, name, type })
const eastmoney = (sample.eastmoney as Sampled[]).map(strip)
const sina = (sample.sina as Sampled[]).map(strip)
const sets = new Map(
  [...(sample.eastmoney as Sampled[]), ...(sample.sina as Sampled[])].flatMap((board) =>
    board.members ? [[board.code, new Set(board.members)] as const] : [],
  ),
)
const membersOf = (board: BoardRef) => sets.get(board.code)

describe('板块名归一', () => {
  it.each([
    ['鸿蒙概念', '鸿蒙'],
    ['酿酒行业', '酿酒'],
    ['IT服务Ⅱ', 'it服务'],
    ['白酒Ⅲ', '白酒'],
    ['智算中心（AIDC）', '智算中心'],
    ['共封装光学(CPO)', '共封装光学'],
    ['模拟概念 A', '模拟概念a'],
    ['ＣＰＯ概念', 'cpo'],
    ['CPO', 'cpo'],
    ['上证180_', '上证180'],
    ['锂电池概念股', '锂电池'],
    // 去完不足两个字的不去：「猪肉」不变成「猪」，「概念」本身不变成空键。
    ['猪肉', '猪肉'],
    ['概念', '概念'],
  ])('%s → %s', (name, key) => expect(normalizeBoardName(name)).toBe(key))
})

describe('两家真实板块的金样例', () => {
  it('每一个东方财富板块的结果都跟人工核对的一致：列着的对上、方式对；没列的是「新浪没有对应」', () => {
    const got = matchBoards(eastmoney, sina, membersOf)
    const expected = new Map(vectors.matches.map((item) => [item.eastmoney, item]))
    for (const match of got) {
      const want = expected.get(match.from.name)
      if (!want) {
        expect({ from: match.from.name, method: match.method, to: match.to }).toEqual({
          from: match.from.name,
          method: 'none',
          to: null,
        })
        continue
      }
      expect({ from: match.from.name, method: match.method, to: match.to?.name ?? null }).toEqual({
        from: want.eastmoney,
        method: want.method,
        to: want.sina,
      })
      if (want.method === 'overlap') expect(Math.round(match.overlap! * 100) / 100).toBe(want.overlap)
    }
    expect(got.filter((match) => match.method !== 'none')).toHaveLength(vectors.matches.length)
  })

  it('匹配率（写进 PR）：东方财富 1063 个里对上 124 个，新浪 229 个里被对上 110 个；几种方式各有', () => {
    const got = matchBoards(eastmoney, sina, membersOf)
    const by = (method: string) => got.filter((match) => match.method === method).length
    expect({
      exact: by('exact'),
      normalized: by('normalized'),
      synonym: by('synonym'),
      overlap: by('overlap'),
    }).toEqual({
      exact: 85,
      normalized: 27,
      synonym: 9,
      overlap: 3,
    })
    expect(new Set(got.flatMap((match) => (match.to ? [match.to.code] : []))).size).toBe(110)
  })

  it('成分兜底不猜：最像的不到门槛（养殖业→鸡肉 0.47）、或领先第二名不到一截（渔业→水产品 0.60 对 水域改革 0.55）都算没有对应', () => {
    const find = (name: string) => eastmoney.find((board) => board.name === name)!
    const raise = matchBoard(find('养殖业'), sina, membersOf)
    expect(raise).toMatchObject({ method: 'none', to: null, confidence: 0 })
    const fish = matchBoard(find('渔业'), sina, membersOf)
    expect(fish.method).toBe('none')
    const best = Math.max(
      ...sina.flatMap((board) => (membersOf(board) ? [jaccard(membersOf(find('渔业'))!, membersOf(board)!)] : [])),
    )
    expect(best).toBeGreaterThan(OVERLAP_MIN)
  })

  it('名字对上的不看成分；成分不知道时只按名字，名字对不上就是没有', () => {
    const ab = eastmoney.find((board) => board.name === 'AB股')!
    expect(matchBoard(ab, sina).method).toBe('none')
    expect(matchBoard(ab, sina, membersOf)).toMatchObject({ method: 'overlap', to: { name: '含B股' } })
  })

  it('新浪归一后撞名两个时不挑；同类型只有一个就要它', () => {
    const targets = [
      { code: 'a', name: '黄金行业', type: 'industry' as const },
      { code: 'b', name: '黄金概念', type: 'concept' as const },
    ]
    expect(matchBoard({ code: 'x', name: '黄金' }, targets).method).toBe('none')
    expect(matchBoard({ code: 'x', name: '黄金', type: 'concept' }, targets)).toMatchObject({
      method: 'normalized',
      to: { code: 'b' },
    })
  })

  it('名字最像的候选：按两字片段挑，没有共同片段的不给', () => {
    expect(nameNeighbours({ code: 'x', name: '高速公路' }, sina, 3).map((board) => board.name)).toContain('公路桥梁')
    expect(nameNeighbours({ code: 'x', name: '龘' }, sina, 3)).toEqual([])
  })
})

describe('cn.boardMatch 的行与龙头', () => {
  it('行：比例换成 0–100；给的就是新浪板块写 direct', () => {
    const from = { code: 'BK1', name: '旅游酒店', type: 'concept' as const }
    expect(
      boardMatchRow('eastmoney', {
        from,
        to: { code: 'new_jdly', name: '酒店旅游' },
        method: 'overlap',
        confidence: 0.5123,
        overlap: 0.5123,
      }),
    ).toMatchObject({ toName: '酒店旅游', method: 'overlap', confidence: 51.2, overlap: 51.2, toType: null })
    expect(boardMatchRow('sina', { from: { code: 'gn_a', name: 'A' }, direct: true })).toMatchObject({
      method: 'direct',
      toCode: 'gn_a',
      confidence: 100,
    })
  })

  it('龙头：先比连板，再比封没封住、涨幅、成交额；全没有涨跌幅不挑', () => {
    const row = (
      symbol: string,
      streak: number | null,
      limitUp: boolean | null,
      changePercent: number | null,
      amount = 1,
    ) => ({
      symbol,
      streak,
      limitUp,
      changePercent,
      amount,
    })
    expect(pickBoardLeader([row('a', null, false, 9.9), row('b', 2, true, 10), row('c', 3, true, 5)])).toBe('c')
    expect(pickBoardLeader([row('a', 1, true, 10, 1), row('b', 1, true, 10, 5)])).toBe('b')
    expect(pickBoardLeader([row('a', null, false, 3), row('b', null, null, 7)])).toBe('b')
    expect(pickBoardLeader([row('a', null, null, null)])).toBeNull()
    expect(pickBoardLeader([])).toBeNull()
  })
})
