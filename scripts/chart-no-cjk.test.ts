// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_LABELS } from '../packages/chart/src/model/labels'

// 图表包（packages/chart）单独发布、不带翻译表（#1468，规格 #1460）：studies 之外，界面文字要么经 Intl 写，要么经宿主给的 localization.labels，
// 包内默认是英文。所以 model、primitives、view 里除注释外不许有中文；studies 里已经搬完的文件（#1544 起，剩下的由 #1522 的后续票补齐、整目录进）也在这里查。

const ROOT = fileURLToPath(new URL('../packages/chart/src/', import.meta.url))
const DIRS = ['model', 'primitives', 'view']
/** studies 里已经没有中文的文件（逐个列，补齐一个加一个；全部补齐后整个目录进 DIRS）。 */
const STUDY_FILES = [
  'absorption',
  'adx',
  'bars-pattern',
  'big-trades',
  'cluster-statistics',
  'cumulative-daily-volume',
  'daily-lines',
  'delta-strength',
  'delta-turnaround',
  'dynamic-levels',
  'ichimoku',
  'ma-inputs',
  'macd',
  'moving-average-studies',
  'obv',
  'order-flow',
  'pine/catalog',
  'psar',
  'rsi',
  'speed-of-tape',
  'study-kit',
  'study-labels',
  'tradingview-studies',
  'volume',
  'volume-spike-study',
].map((name) => join(ROOT, 'studies', `${name}.ts`))
const CJK = /[㐀-鿿＀-￯　-〿]/

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
}

/** 去掉注释（块注释与行注释；`://` 不算行注释，网址里有）。字符串留着：写死在字符串里的中文正是要抓的。 */
const withoutComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')

describe('图表包没有写死的中文', () => {
  it('model、primitives、view 与搬完的指标文件里除注释与测试外，一个中文字符都没有', () => {
    const files = [
      ...DIRS.flatMap((dir) => walk(join(ROOT, dir))).filter(
        (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
      ),
      ...STUDY_FILES,
    ]
    expect(files.length).toBeGreaterThan(30)
    const hits = files.flatMap((file) =>
      withoutComments(readFileSync(file, 'utf8'))
        .split('\n')
        .map((line, index) => (CJK.test(line) ? `${relative(ROOT, file)}:${index + 1}: ${line.trim()}` : null))
        .filter((hit): hit is string => hit !== null),
    )
    expect(hits).toEqual([])
  })

  it('扫描器认得出中文：字符串里的算，注释里的不算', () => {
    expect(CJK.test(withoutComments("const a = '最高'"))).toBe(true)
    expect(CJK.test(withoutComments('// 最高\nconst a = 1'))).toBe(false)
    expect(CJK.test(withoutComments('/* 最高 */ const a = 1'))).toBe(false)
  })

  it('包内的默认文字都是英文', () => {
    for (const text of Object.values(DEFAULT_LABELS)) expect(text).toMatch(/^[\x20-\x7e]+$/)
  })
})
