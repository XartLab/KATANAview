// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'

// 数据接上以后那一项自动回到格子（#2271 第 1 条第 4 点）：把待接清单换成空（相当于都接上了、编号从 CN_PENDING 里消失），
// 重新载入看板模型，模板里写的原位置就是实际布局，「还没接上」那一行是空的；不用改布局。
describe('待接清单空了以后', () => {
  afterEach(() => {
    vi.doUnmock('./cn-pending')
    vi.resetModules()
  })

  it('没接上的块回到模板原来的格子与页签里，整份没接上的看板也出现', async () => {
    vi.resetModules()
    vi.doMock('./cn-pending', () => ({ CN_PENDING: [] }))
    const board = await import('./board')
    const byId = (id: string) => board.BUILT_IN_BOARDS.find((item) => item.id === id)!
    expect(byId('cn-fear-greed-desk').board.tiles.map((item) => [item.tools[0], item.x, item.w])).toEqual([
      ['cn-fear-greed', 0, 20],
      ['cn-market-breadth', 20, 20],
      ['cn-sentiment-history', 20, 20],
    ])
    expect(byId('cn-screen').board.tiles[1].tools).toEqual(['cn-bull-history', 'cn-new-high'])
    const pre = board.pageView(byId('cn-review').board, 'pre')!
    expect(pre.tiles.find((item) => item.id === 'pre-overseas')!.tools).toEqual([
      'cn-overseas',
      'cn-us-themes',
      'cn-indices',
      'cn-fear-greed',
    ])
    expect(board.BUILT_IN_BOARDS.map((item) => item.id)).toContain('cn-funds')
    for (const item of board.AUTHORED_BOARDS) expect(item.waiting).toEqual([])
    expect(board.boardWaiting(byId('cn-review').board)).toEqual([])
  })
})
