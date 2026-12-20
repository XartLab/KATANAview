// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { fitColumns } from './fit-columns'

// 连板梯队的列形状（#2878）：名称 99、板块 65、涨跌幅 103、……、状态 65（1600×900 看板里量的宽）。
const widths = [99, 65, 103, 86, 74, 48, 60, 39, 62, 65]
// 名称 1、涨跌幅 2、状态标了 pin 是 3，其余按声明顺序。
const priorities = [1, 4, 2, 5, 6, 7, 8, 9, 10, 3]
const pinned = new Set([9])
// 名称列：floor 放得下「*ST」加 4 个字，min 是 2 个字。
const name = { floor: 90, min: 62 }
const sum = (fit: ReturnType<typeof fitColumns>) =>
  fit.widths.reduce((total, width, i) => (fit.hidden.has(i) ? total : total + width), 0)
const sorted = (set: ReadonlySet<number>) => [...set].sort((a, b) => a - b)

describe('表比格子宽时各列怎么让（#2878）', () => {
  it('放得下、或还没量到宽度时原样', () => {
    expect(fitColumns(widths, priorities, pinned, name, 2000, true)).toEqual({ widths, hidden: new Set() })
    expect(fitColumns(widths, priorities, pinned, name, 0, true)).toEqual({ widths, hidden: new Set() })
  })

  it('差的宽名称列在 floor 以内让得出来：只缩名称列，别的列一列不收', () => {
    const fit = fitColumns(widths, priorities, pinned, name, 695, true)
    expect(fit.hidden.size).toBe(0)
    expect(fit.widths[0]).toBe(99 - 6)
    expect(fit.widths.slice(1)).toEqual(widths.slice(1))
    expect(sum(fit)).toBe(695)
  })

  it('名称列缩到 floor 还放不下：从优先级低的收起，pin 的状态留着；收完余下的宽还给名称列', () => {
    const fit = fitColumns(widths, priorities, pinned, name, 672, true)
    expect(sorted(fit.hidden)).toEqual([8])
    expect(fit.widths[0]).toBe(99)
    expect(sum(fit)).toBeLessThanOrEqual(672)
  })

  it('收完次要列还放不下：名称列缩到 floor 以下（省略号），状态仍留着', () => {
    // 名称、涨跌幅、状态：90 + 103 + 65 = 258；给 240，名称再让 18。
    const fit = fitColumns(widths, priorities, pinned, name, 240, true)
    expect(sorted(fit.hidden)).toEqual([1, 3, 4, 5, 6, 7, 8])
    expect(fit.widths[0]).toBe(72)
    expect(sum(fit)).toBe(240)
  })

  it('名称列缩到 min 也放不下：才收 pin 的列；至少留名称与主数，数字列不缩', () => {
    const fit = fitColumns(widths, priorities, pinned, name, 200, true)
    expect(sorted(fit.hidden)).toEqual([1, 3, 4, 5, 6, 7, 8, 9])
    expect(fit.widths[2]).toBe(103)
    expect(fit.widths[0]).toBe(97)
    const tiny = fitColumns(widths, priorities, pinned, name, 100, true)
    expect(widths.length - tiny.hidden.size).toBe(2)
    expect(tiny.widths[0]).toBe(62)
  })

  it('DataGrid 自己收列的表：这里只把名称列缩到 floor，不收、不省略', () => {
    const fit = fitColumns(widths, priorities, pinned, name, 300, false)
    expect(fit.hidden.size).toBe(0)
    expect(fit.widths[0]).toBe(90)
    expect(fit.widths.slice(1)).toEqual(widths.slice(1))
  })

  it('名称列不能缩（null）或本来就比 floor 窄：名称列不动', () => {
    expect(fitColumns(widths, priorities, pinned, null, 695, false).widths[0]).toBe(99)
    expect(fitColumns([60, 100], [1, 2], new Set(), name, 120, false).widths[0]).toBe(60)
  })
})
