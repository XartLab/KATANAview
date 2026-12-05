// SPDX-License-Identifier: AGPL-3.0-only
// 宽表多出来的宽度给末尾的文字列（#2666 主会话评审：竞价榜 1600 宽时列间大空洞）。
import { describe, expect, it } from 'vite-plus/test'
import { fillLast } from './DataTable'

const columns = [
  { key: 'name', label: 'Name', item: 'symbol' as const },
  { key: 'change', label: 'Change', format: 'percent' as const, item: 'centerBar' as const },
  { key: 'themes', label: 'Themes', format: 'text' as const },
]

describe('fillLast', () => {
  it('末尾是文字列：多出来的宽度（留 24px 余量）都给它，其余列按内容宽', () => {
    expect(fillLast(columns, [120, 140, 100], 1000)).toEqual([120, 140, 1000 - 360 - 24 + 100])
  })

  it('放不下、量不了宽、末尾不是文字列：照旧', () => {
    expect(fillLast(columns, [500, 400, 300], 1000)).toEqual([500, 400, 300])
    expect(fillLast(columns, [120, 140, 100], null)).toEqual([120, 140, 100])
    expect(fillLast(columns.slice(0, 2), [120, 140], 1000)).toEqual([120, 140])
  })
})
