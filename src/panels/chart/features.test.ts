// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import featuresSource from './features.ts?raw'

// useChartFeatures 里的钩子一行一个、按函数名字母序，import 按模块路径排（#1354 B）：两个 PR 各加一个功能时落在不同行，
// git 不把它们算成同一块。读源码来查，所以临时打乱一行就会红。

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/** useChartFeatures 函数体里的各行（去掉缩进）。 */
function callLines(source: string): string[] {
  const start = source.indexOf('export function useChartFeatures(env: ChartFeatureEnv) {\n')
  expect(start, '找不到 useChartFeatures').toBeGreaterThanOrEqual(0)
  const body = source.slice(source.indexOf('\n', start) + 1)
  return body
    .slice(0, body.indexOf('\n}'))
    .split('\n')
    .map((line) => line.trim())
}

describe('图表功能钩子的排序（读 features.ts 的源码）', () => {
  it('useChartFeatures 每个钩子各占一行：use名字(env)', () => {
    const lines = callLines(featuresSource)
    expect(lines.length).toBeGreaterThan(5)
    for (const line of lines) expect(line, line).toMatch(/^use[A-Z][A-Za-z0-9]*\(env\)$/)
  })

  it('useChartFeatures 按函数名的字母序调', () => {
    const names = callLines(featuresSource).map((line) => line.replace(/\(env\)$/, ''))
    expect(names).toEqual([...names].sort(compare))
  })

  it('import 按模块路径排', () => {
    const paths = [...featuresSource.matchAll(/^import [^;]*? from '([^']+)'$/gm)].map((match) => match[1])
    expect(paths.length).toBeGreaterThan(5)
    expect(paths).toEqual([...paths].sort(compare))
  })
})
