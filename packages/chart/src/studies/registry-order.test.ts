// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import registrySource from './registry.ts?raw'

// STUDIES 一项一行、按名字的字母序，import 按模块路径排（#1354 A）：让两个 PR 各加一个指标时落在列表的不同位置，
// git 不把它们算成同一块。读源码来查，所以临时打乱一行就会红。

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** STUDIES 数组里的各行（去掉缩进）。 */
function studiesLines(source: string): string[] {
  const start = source.indexOf('export const STUDIES: readonly StudyDef[] = [\n')
  expect(start, '找不到 STUDIES').toBeGreaterThanOrEqual(0)
  const body = source.slice(source.indexOf('\n', start) + 1)
  return body
    .slice(0, body.indexOf('\n]'))
    .split('\n')
    .map((line) => line.trim())
}

describe('指标注册表的排序（读 registry.ts 的源码）', () => {
  it('STUDIES 每项各占一行：单个写名字，一族写 ...名字', () => {
    const lines = studiesLines(registrySource)
    expect(lines.length).toBeGreaterThan(10)
    for (const line of lines) expect(line, line).toMatch(/^(?:\.\.\.)?[A-Z][A-Z0-9_]*,$/)
  })

  it('STUDIES 按名字的字母序排', () => {
    const names = studiesLines(registrySource).map((line) => line.replace(/^\.\.\./, '').replace(/,$/, ''))
    expect(names).toEqual([...names].sort(compare))
  })

  it('import 按模块路径排', () => {
    const paths = [...registrySource.matchAll(/^import [^;]*? from '([^']+)'$/gm)].map((match) => match[1])
    expect(paths.length).toBeGreaterThan(10)
    expect(paths).toEqual([...paths].sort(compare))
  })
})
