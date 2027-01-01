// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { applyBoardAction, boardText, BUILT_IN_BOARDS, parseBoard, type Board } from './board'
import { latestDataDay, onClockPage } from './board-clock'
import { clockPageId, cnMoment } from './cn-phase'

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
    ['2026-12-25T09:24:59', 'pre'],
    ['2026-12-25T09:25:00', 'main'],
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

  afterEach(() => vi.useRealTimers())

  it('没手动换过页的跟着时间翻，格子也是那一页的；手动换过的当天不再翻，第二天又跟着走', () => {
    vi.useFakeTimers({ now: at('2026-12-25T10:00:00') })
    const live = onClockPage(board(), at('2026-12-25T10:00:00'), '')
    expect(pageOf(live)).toBe('main')
    expect(live.tiles).toEqual(live.pages![1].tiles)
    expect(pageOf(onClockPage(live, at('2026-12-25T15:30:00'), ''))).toBe('after')

    const picked = parseBoard(boardText(applyBoardAction(live, { type: 'page', index: 0 })))!
    expect(pageOf(picked)).toBe('pre')
    expect(onClockPage(picked, at('2026-12-25T15:30:00'), '')).toBe(picked)
    expect(pageOf(onClockPage(picked, at('2026-12-28T10:00:00'), ''))).toBe('main')
  })

  it('点回此刻该看的那页，当天接着跟时间翻', () => {
    vi.useFakeTimers({ now: at('2026-12-25T10:00:00') })
    const live = onClockPage(board(), at('2026-12-25T10:00:00'), '')
    const away = applyBoardAction(live, { type: 'page', index: 0 })
    const back = applyBoardAction(away, { type: 'page', index: 1, follow: true })
    expect(pageOf(onClockPage(back, at('2026-12-25T15:30:00'), ''))).toBe('after')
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

describe('A 股这一刻走到哪一段', () => {
  it.each([
    ['2026-12-25T08:30:00', 'before', 45],
    ['2026-12-25T09:15:00', 'auction', 5],
    ['2026-12-25T09:20:00', 'locked', 5],
    ['2026-12-25T09:25:00', 'priced', 5],
    ['2026-12-25T11:29:30', 'morning', 1],
    ['2026-12-25T11:30:00', 'noon', 90],
    ['2026-12-25T13:00:00', 'afternoon', 117],
    ['2026-12-25T14:57:00', 'closing', 3],
  ] as const)('%s 是 %s，还有 %i 分', (time, phase, left) => {
    expect(cnMoment(at(time))).toMatchObject({ phase, left, next: null })
  })
  it('收盘、休市写下一个交易日', () => {
    expect(cnMoment(at('2026-12-25T15:00:00'))).toMatchObject({ phase: 'closed', left: null, next: '2026-12-28' })
    expect(cnMoment(at('2026-12-26T10:00:00'))).toMatchObject({ phase: 'off', left: null, next: '2026-12-28' })
  })
})
