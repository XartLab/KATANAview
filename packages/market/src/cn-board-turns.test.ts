// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { boardTurns } from './cn-board-turns'
import vectors from './cn-board-turns.vectors.json'

describe('板块盘中的转折（#3117）', () => {
  it.each(vectors)('$name', ({ points, turns }) => {
    expect(boardTurns(points.map(([time, value]) => ({ time: time!, value: value! })))).toEqual(turns)
  })
})
