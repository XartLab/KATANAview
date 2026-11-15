// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { applyWhiteboard, type Board } from '../kit/whiteboard-model'
import { createDebouncedWriter } from './debounced-writer'
import { removalMarks } from './whiteboard-scene'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const rect = (id: string) => ({ id, type: 'rectangle', x: 0, y: 0, width: 10, height: 10 })
const context = { by: '人', at: 'now', newId: () => 'pr-1' }

describe('画布写档的防抖', () => {
  it('连续改动合成一次，用最后一份', () => {
    const emit = vi.fn()
    const writer = createDebouncedWriter(emit, 250)
    writer.schedule(1)
    writer.schedule(2)
    vi.advanceTimersByTime(249)
    expect(emit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(emit).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('flush 立刻写，之后不会再有旧快照被写出', () => {
    const emit = vi.fn()
    const writer = createDebouncedWriter(emit, 250)
    writer.schedule(1)
    writer.flush()
    expect(emit).toHaveBeenCalledExactlyOnceWith(1)
    vi.advanceTimersByTime(1000)
    expect(emit).toHaveBeenCalledTimes(1)
  })

  it('复现：接受建议之后到点的旧快照会把刚接受的元素覆盖掉；接受前先 flush 就不会', () => {
    const proposed = applyWhiteboard({ elements: [], proposals: [] }, { op: 'propose', elements: [rect('p')] }, context)
    if (!proposed.ok) throw new Error(proposed.message)
    const run = (flushFirst: boolean) => {
      let board: Board = proposed.board
      const writer = createDebouncedWriter<ReturnType<typeof rect>[]>((elements) => {
        const result = applyWhiteboard(board, { op: 'set', elements }, context)
        if (result.ok) board = result.board
      }, 250)
      writer.schedule([rect('mine')]) // 人刚在画布上画了一个
      if (flushFirst) writer.flush()
      const accepted = applyWhiteboard(board, { op: 'accept', id: 'pr-1', elements: [rect('new')] }, context)
      if (!accepted.ok) throw new Error(accepted.message)
      board = accepted.board
      vi.advanceTimersByTime(300)
      return board.elements.map((element) => element.id)
    }
    expect(run(false)).toEqual(['mine']) // 刚接受的 new 丢了
    expect(run(true)).toEqual(['mine', 'new'])
  })
})

describe('贴品种便签', () => {
  it('复现：便签追加之后到点的旧快照会把它覆盖掉；追加前先 flush 就不会', () => {
    const run = (flushFirst: boolean) => {
      let board: Board = { elements: [], proposals: [] }
      const writer = createDebouncedWriter<ReturnType<typeof rect>[]>((elements) => {
        const result = applyWhiteboard(board, { op: 'set', elements }, context)
        if (result.ok) board = result.board
      }, 250)
      writer.schedule([rect('mine')]) // 人刚在画布上画了一个，还没写进存档
      if (flushFirst) writer.flush()
      const appended = applyWhiteboard(board, { op: 'append', elements: [rect('note')] }, context)
      if (!appended.ok) throw new Error(appended.message)
      board = appended.board
      vi.advanceTimersByTime(300)
      return board.elements.map((element) => element.id)
    }
    expect(run(false)).toEqual(['mine']) // 便签丢了
    expect(run(true)).toEqual(['mine', 'note'])
  })

  it('append 拒收不合规的元素，存档不动', () => {
    const start: Board = { elements: [rect('a')], proposals: [] }
    expect(applyWhiteboard(start, { op: 'append', elements: [{ id: 'i', type: 'image' }] }, context).ok).toBe(false)
  })
})

describe('建议删除的标记', () => {
  it('每个要删的正式元素外面一个红色虚线框；不在白板上的 id 不画', () => {
    const marks = removalMarks({ id: 'pr-1', by: 'a', at: 'now', remove: ['a', 'gone'] }, [
      { id: 'a', type: 'rectangle', x: 100, y: 50, width: 40, height: 20 },
      rect('b'),
    ])
    expect(marks).toHaveLength(1)
    expect(marks[0]).toMatchObject({ x: 92, y: 42, width: 56, height: 36, strokeStyle: 'dashed', locked: true })
  })
})
