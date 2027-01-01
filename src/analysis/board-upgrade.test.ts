// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { BUILT_IN_BOARDS, boardText, layoutKey, parseBoard, syncPages, type Board } from './board'
import { boardAge, freshBoard, keepBoard, updateBanner, upgradeBoard } from './board-upgrade'

const latest = BUILT_IN_BOARDS.find((item) => item.id === 'cn-review')!.board
/** 存下来再读回来：跟真的存着的看板走同一条路。 */
const stored = (board: Board): Board => parseBoard(boardText(board))!
/** 少一格的版面，记成它自己那一版：当作「以前发过、没改过」的旧版。 */
const older = (): Board => {
  const pages = latest.pages!.map((page) => ({ ...page, tiles: page.tiles.slice(1) }))
  const board: Board = { ...latest, pages, page: 0, tiles: pages[0].tiles }
  return { ...board, base: layoutKey(board) }
}
/** 去掉一格：用户自己改过。 */
const edited = (board: Board): Board => syncPages({ ...board, tiles: board.tiles.slice(1) })

describe('存着的「盘前盘中盘后」跟不跟新版面（#3124）', () => {
  it('新建的是当前版；换页、切页签不算改版面', () => {
    expect(boardAge(stored(latest))).toBe('current')
    const switched = { ...latest, page: 1, tiles: latest.pages![1].tiles.map((tile) => ({ ...tile, active: 1 })) }
    expect(layoutKey(switched)).toBe(layoutKey(latest))
  })

  it('没改过的旧版读出来就是新版面，停在原来那一页', () => {
    const old = stored({ ...older(), page: 2, tiles: older().pages![2].tiles, pagePicked: '2026-12-25' })
    expect(boardAge(old)).toBe('fresh')
    const next = freshBoard(old)
    expect(layoutKey(next)).toBe(latest.base)
    expect([next.page, next.pagePicked]).toEqual([2, '2026-12-25'])
    expect(next.tiles).toBe(next.pages![2].tiles)
  })

  it('改过的不动，只提示；换了是新版面，留着就不再提示', () => {
    const mine = stored(edited(older()))
    expect(boardAge(mine)).toBe('custom')
    expect(freshBoard(mine)).toBe(mine)
    expect(boardAge(stored(upgradeBoard(mine)))).toBe('current')
    const kept = stored(keepBoard(mine))
    expect(boardAge(kept)).toBe('current')
    expect(layoutKey(kept)).toBe(layoutKey(mine))
  })

  it('换完能撤销，换页不影响；又改过布局、点过「知道了」、存的那份坏了就不能', () => {
    const mine = stored(edited(older()))
    const before = boardText(mine)
    expect(updateBanner(mine, '')).toBe('offer')
    const next = stored(upgradeBoard(mine))
    expect(updateBanner(next, before)).toBe('done')
    expect(layoutKey(parseBoard(before)!)).toBe(layoutKey(mine))
    expect(updateBanner({ ...next, page: 1, tiles: next.pages![1].tiles }, before)).toBe('done')
    expect(updateBanner(stored(edited(next)), before)).toBeNull()
    expect(updateBanner(next, '')).toBeNull()
    expect(updateBanner(next, '{')).toBeNull()
    // 撤销放回去的又是改过的旧版：接着提示有新版面。
    expect(updateBanner(parseBoard(before)!, '')).toBe('offer')
  })

  it('当前版上改的不提示；没有记版本又对不上任何发过的版面的当作改过', () => {
    expect(boardAge(stored(edited(latest)))).toBe('current')
    const { base: _, ...unknown } = edited(latest)
    expect(boardAge(stored(unknown))).toBe('custom')
  })

  it('别的内置看板不管', () => {
    const other = BUILT_IN_BOARDS.find((item) => item.id === 'cn-xunlong')!.board
    expect(boardAge(edited(other))).toBe('current')
  })
})
