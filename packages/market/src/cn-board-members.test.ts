// SPDX-License-Identifier: AGPL-3.0-only
// 板块成分的状态、龙头与汇总（#2692）：cn-board-members.vectors.json 由 packages/market/scripts/cn_board_members_reference.py（照口径另写的 Python 参考实现）
// 从 cn-board-members-scenario.json 跑出，这里逐位对上。重跑：在仓库根目录 `python3 packages/market/scripts/cn_board_members_reference.py`，
// 再 `pnpm exec vp check --fix` 那个 JSON（格式化只改换行），再跑这个测试。
import { describe, expect, it } from 'vite-plus/test'
import {
  cnBoardLeader,
  cnBoardMember,
  cnBoardSummary,
  compareCnMembers,
  type CnBoardMember,
  type CnMemberQuote,
} from './cn-board-members'
import vectors from './cn-board-members.vectors.json'

type Case = {
  name: string
  open: boolean
  pool: Record<string, number> | null
  quotes: CnMemberQuote[]
  members: CnBoardMember[]
  summary: unknown
}
const brief = (leader: ReturnType<typeof cnBoardLeader>) => leader && { symbol: leader.member.symbol, by: leader.by }

describe('板块成分的金样例', () => {
  it.each(vectors.cases as unknown as Case[])('$name', ({ open, pool, quotes, members, summary }) => {
    const held = pool && new Map(Object.entries(pool))
    const rows = quotes.map((quote) => cnBoardMember(quote, held, open)).sort(compareCnMembers)
    expect(rows).toEqual(members)
    const got = cnBoardSummary(rows)
    expect({ ...got, leader: brief(got.leader) }).toEqual(summary)
    expect(got.rising + got.flat + got.falling + got.suspended + got.unquoted).toBe(got.count)
  })

  it.each(vectors.leaders as { name: string; members: CnBoardMember[]; leader: unknown }[])(
    '龙头：$name',
    ({ members, leader }) => {
      expect(brief(cnBoardLeader(members))).toEqual(leader)
      expect(brief(cnBoardLeader([...members].reverse()))).toEqual(leader)
    },
  )
})
