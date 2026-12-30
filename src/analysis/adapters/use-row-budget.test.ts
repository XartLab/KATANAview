// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { cutSections, rowsInView } from './use-row-budget'

const sections = [
  { key: '3板', title: '3板', rows: [1, 2] },
  { key: '2板', title: '2板', rows: [3, 4, 5] },
  { key: '1板', title: '1板', rows: [6, 7, 8, 9] },
]

it('只挂前几行，后面的节连标题一起留空位', () => {
  const { shown, rest } = cutSections(sections, 5)
  expect(shown.map((section) => section.rows)).toEqual([
    [1, 2],
    [3, 4],
  ])
  // 没挂的：2板 1 行，1板 4 行加标题。
  expect(rest).toBe(6)
})

it('够挂就原样，不换行数组', () => {
  const { shown, rest } = cutSections(sections, Number.POSITIVE_INFINITY)
  expect(rest).toBe(0)
  expect(shown.every((section, i) => section === sections[i])).toBe(true)
})

it('滚得越深要挂的越多', () => {
  expect(rowsInView(900, 20)).toBeGreaterThan(rowsInView(400, 20))
  expect(rowsInView(-300, 20)).toBeGreaterThan(0)
})
