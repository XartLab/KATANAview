// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { TipRun } from '../model/types'
import { placeTip, wrapTipLine } from './hover-tip'

// 悬停牌摆在哪、太宽时怎么折行（primitives/hover-tip.ts）。坐标都是窗格内的 CSS 像素。

const area = { width: 400, height: 300 }
/** 时间轴标记的外框：主图最下面那条 18px 的带里。 */
const mark = { left: 190, top: 284, right: 210, bottom: 298 }
const size = { width: 120, height: 80 }
const overlaps = (
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const boxOf = (at: { left: number; top: number }) => ({
  left: at.left,
  top: at.top,
  right: at.left + size.width,
  bottom: at.top + size.height,
})

describe('placeTip', () => {
  it('没有遮挡：贴在标记上方，水平对着标记中线', () => {
    expect(placeTip(mark, size, area, [])).toEqual({ left: 140, top: 284 - 6 - 80 })
  })

  it('导航按钮组（时间轴上方 12px、高 32px）压着上方那处：挪到按钮组上面，不压按钮组也不压标记', () => {
    const nav = { left: 130, top: 300 - 12 - 32, right: 270, bottom: 300 - 12 }
    const at = placeTip(mark, size, area, [nav])
    expect(overlaps(boxOf(at), nav)).toBe(false)
    expect(overlaps(boxOf(at), mark)).toBe(false)
    expect(at.top).toBe(nav.top - 6 - 80)
  })

  it('遮挡在旁边、不跟牌左右相交：照旧贴在标记上方', () => {
    const away = { left: 300, top: 250, right: 340, bottom: 280 }
    expect(placeTip(mark, size, area, [away]).top).toBe(284 - 6 - 80)
  })

  it('牌比窗格宽时左边至少留 2px（折行由 wrapTipLine 管，这里只保证不往左出格）', () => {
    expect(placeTip(mark, { width: 500, height: 40 }, area, []).left).toBe(2)
  })
})

/** 量宽：每个字 10，tabular 的段里每个字 6。 */
const measure = (run: TipRun) => Array.from(run.text).length * (run.tabular ? 6 : 10)
const text = (row: { runs: TipRun[] }) => row.runs.map((run) => run.text).join('')

describe('wrapTipLine', () => {
  const line: TipRun[] = [
    { text: '11-25 · 1 条 · 行业与题材 · 当日 ' },
    { text: '−1.26%', color: '#f00', tabular: true },
  ]

  it('放得下就是一行，原样不动', () => {
    expect(wrapTipLine(line, 1000, 20, measure)).toEqual([{ runs: line, indent: false }])
  })

  it('放不下时在「 · 」后面断，续行缩进；每行都不超过可用宽（续行扣掉缩进）', () => {
    const rows = wrapTipLine(line, 150, 20, measure)
    expect(rows.length).toBeGreaterThan(1)
    expect(rows[0].indent).toBe(false)
    expect(rows.slice(1).every((row) => row.indent)).toBe(true)
    for (const row of rows)
      expect(row.runs.reduce((sum, run) => sum + measure(run), 0)).toBeLessThanOrEqual(150 - (row.indent ? 20 : 0))
    // 断在分隔符后面，行尾不留空格；字一个不少。
    expect(text(rows[0]).endsWith('·')).toBe(true)
    expect(rows.map(text).join(' ').replace(/\s+/g, '')).toBe(
      line
        .map((run) => run.text)
        .join('')
        .replace(/\s+/g, ''),
    )
  })

  it('tabular 的涨跌数字整段在一行里、颜色跟着，也不跟前面的「当日」分开', () => {
    const rows = wrapTipLine(line, 120, 20, measure)
    const pct = rows.flatMap((row) => row.runs).filter((run) => run.tabular)
    expect(pct).toEqual([{ text: '−1.26%', color: '#f00', tabular: true }])
    expect(text(rows.find((row) => row.runs.some((run) => run.tabular))!)).toBe('当日 −1.26%')
  })

  it('没有分隔符的一长段逐字断，每行至少一个字', () => {
    const rows = wrapTipLine([{ text: '一二三四五六七八九十' }], 35, 0, measure)
    expect(rows.map(text)).toEqual(['一二三', '四五六', '七八九', '十'])
  })
})
