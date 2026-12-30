// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { roomFor } from './use-table-room'

describe('看板格子里的长表能占多高', () => {
  it('格子看得见的高减去表上面、下面的内容', () => {
    expect(roomFor(360, 60, 4)).toBe(296)
  })

  it('放不下表头加六行就不收，照旧由格子滚', () => {
    expect(roomFor(260, 130, 0)).toBeNull()
    expect(roomFor(260, 116, 0)).toBe(144)
  })
})
