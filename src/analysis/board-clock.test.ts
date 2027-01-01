// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { applyBoardAction, boardText, BUILT_IN_BOARDS, parseBoard, type Board } from './board'
import { clockPageId, latestDataDay, onClockPage } from './board-clock'

const at = (time: string) => Date.parse(`${time}+08:00`)
const board = () => parseBoard(boardText(BUILT_IN_BOARDS.find((item) => item.id === 'cn-review')!.board))!
const pageOf = (item: Board) => item.pages![item.page ?? 0].id

describe('不选交易日时看的那一天（#3124）', () => {
  it.each([
    ['2026-12-25T09:24:59', '2026-12-24'],
    ['2026-12-25T09:25:00', '2026-12-25'],
    ['2026-12-26T10:00:00', '2026-12-25'],
  ])('%s 是 %s', (time, day) => {
    expect(latestDataDay(at(time))).toBe(day)
  })
})

describe('「盘前盘中盘后」按北京时间落页（#3124）', () => {
  it.each([
    ['2026-12-25T09:29:59', 'pre'],
    ['2026-12-25T09:30:00', 'main'],
    ['2026-12-25T12:00:00', 'main'],
    ['2026-12-25T14:59:59', 'main'],
    ['2026-12-25T15:00:00', 'after'],
    // 周六休市。
    ['2026-12-26T10:00:00', 'after'],
  ])('%s 是 %s', (time, page) => {
    expect(clockPageId(at(time), '')).toBe(page)
  })

  it('看往日是盘后；看的就是今天照时间算', () => {
    expect(clockPageId(at('2026-12-25T10:00:00'), '2026-12-24')).toBe('after')
    expect(clockPageId(at('2026-12-25T10:00:00'), '2026-12-25')).toBe('main')
  })

  it('没手动换过页的跟着时间翻，格子也是那一页的；手动换过的不再翻，存一遍读回来还是', () => {
    const live = onClockPage(board(), at('2026-12-25T10:00:00'), '')
    expect(pageOf(live)).toBe('main')
    expect(live.tiles).toEqual(live.pages![1].tiles)
    expect(pageOf(onClockPage(live, at('2026-12-25T15:30:00'), ''))).toBe('after')

    const picked = parseBoard(boardText(applyBoardAction(live, { type: 'page', index: 0 })))!
    expect(pageOf(picked)).toBe('pre')
    expect(onClockPage(picked, at('2026-12-25T15:30:00'), '')).toBe(picked)
  })

  it('翻页不丢这一页刚改的布局；改格子不算手动换页', () => {
    const pre = onClockPage(board(), at('2026-12-25T08:30:00'), '')
    const tile = pre.tiles.find((item) => item.tools.length > 1)!.id
    const changed = applyBoardAction(pre, { type: 'activate', tile, index: 1 })
    const after = onClockPage(changed, at('2026-12-25T15:30:00'), '')
    expect(pageOf(after)).toBe('after')
    expect(after.pages![0].tiles.find((item) => item.id === tile)!.active).toBe(1)
  })

  it('不分页的看板、没有这几页的看板原样返回', () => {
    const single = BUILT_IN_BOARDS.find((item) => item.id === 'cn-overview')!.board
    expect(onClockPage(single, at('2026-12-25T10:00:00'), '')).toBe(single)
    const other: Board = { tiles: [], pages: [{ id: 'one', tiles: [] }], page: 0 }
    expect(onClockPage(other, at('2026-12-25T10:00:00'), '')).toBe(other)
  })
})
