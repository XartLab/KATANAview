// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { fitColumns } from './fit-columns'

// 连板梯队的列形状（#2878）：名称 99、涨跌幅 103、……、状态 65（1600×900 看板里量的宽）。
const widths = [99, 65, 103, 86, 74, 48, 60, 39, 62, 65]
// 名称 1、涨跌幅 2、状态标了 pin 是 3，其余按声明顺序。
const priorities = [1, 4, 2, 5, 6, 7, 8, 9, 10, 3]
const sum = (fit: ReturnType<typeof fitColumns>) =>
  fit.widths.reduce((total, width, i) => (fit.hidden.has(i) ? total : total + width), 0)

describe('表比格子宽时各列怎么让（#2878）', () => {
  it('放得下、或还没量到宽度时原样', () => {
    expect(fitColumns(widths, priorities, 86, 2000, true)).toEqual({ widths, hidden: new Set() })
    expect(fitColumns(widths, priorities, 86, 0, true)).toEqual({ widths, hidden: new Set() })
  })

  it('差的宽名称列让得出来：只缩名称列，别的列一列不收', () => {
    const fit = fitColumns(widths, priorities, 86, 690, true)
    expect(fit.hidden.size).toBe(0)
    expect(fit.widths[0]).toBe(99 - 11)
    expect(fit.widths.slice(1)).toEqual(widths.slice(1))
    expect(sum(fit)).toBe(690)
  })

  it('名称列缩到底还放不下：从优先级低的收起，状态（pin）留着；收完余下的宽还给名称列', () => {
    const fit = fitColumns(widths, priorities, 86, 672, true)
    expect([...fit.hidden]).toEqual([8])
    expect(fit.widths[0]).toBe(99)
    expect(sum(fit)).toBeLessThanOrEqual(672)
    const narrow = fitColumns(widths, priorities, 86, 300, true)
    expect([...narrow.hidden].sort((a, b) => a - b)).toEqual([1, 3, 4, 5, 6, 7, 8])
    expect(sum(narrow)).toBeLessThanOrEqual(300)
  })

  it('至少留名称与主数两列；数字列不缩', () => {
    const fit = fitColumns(widths, priorities, 86, 150, true)
    expect([...fit.hidden].length).toBe(widths.length - 2)
    expect(fit.widths[2]).toBe(103)
    expect(fit.widths[0]).toBe(86)
  })

  it('DataGrid 自己收列的表：这里只缩名称列，不收', () => {
    const fit = fitColumns(widths, priorities, 86, 300, false)
    expect(fit.hidden.size).toBe(0)
    expect(fit.widths[0]).toBe(86)
    expect(fit.widths.slice(1)).toEqual(widths.slice(1))
  })

  it('名称列不能缩（floor 是 null）或本来就比 floor 窄：名称列不动', () => {
    expect(fitColumns(widths, priorities, null, 690, false).widths[0]).toBe(99)
    expect(fitColumns([60, 100], [1, 2], 86, 120, false).widths[0]).toBe(60)
  })
})
