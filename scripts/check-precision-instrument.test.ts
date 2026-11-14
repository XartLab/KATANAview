// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { compareCounts, countFindings, lintSource, tabularClasses } from './check-precision-instrument.mjs'

type Options = { kind: 'css' | 'tsx'; numbers: boolean; tabular: Set<string> }
const tsx: Options = { kind: 'tsx', numbers: true, tabular: new Set(['kc-num']) }
const css: Options = { kind: 'css', numbers: false, tabular: new Set() }
const rules = (source: string, options: Options) =>
  lintSource(source, options).map((finding: { rule: string }) => finding.rule)

describe('原始色值', () => {
  it('hex 与颜色函数报出来，token 与相对色不报', () => {
    expect(rules('a { color: #fff; }', css)).toEqual(['raw-color'])
    expect(rules('a { background: rgba(255, 255, 255, 0.05); }', css)).toEqual(['raw-color'])
    expect(rules('a { color: oklch(0.7 0.1 200); }', css)).toEqual(['raw-color'])
    expect(rules("const c = token('--pnl-up', '#5bd36b')", tsx)).toEqual(['raw-color'])
    expect(rules('a { color: var(--ink-100); background: rgb(from var(--bg-100) r g b / 50%); }', css)).toEqual([])
    expect(rules('a { background: rgba(var(--bg-rgb), 0.5); fill: url(#abc); }', css)).toEqual([])
  })

  it('注释里的不算；例外注释放过，缺理由本身算违规', () => {
    expect(rules('/* 旧值 #fff */\na { color: var(--ink-100) }', css)).toEqual([])
    expect(rules('// 见 #1234\nconst a = 1', tsx)).toEqual([])
    expect(rules('/* pi-allow raw-color: 第三方品牌色，无语义 */\na { color: #1da1f2 }', css)).toEqual([])
    expect(rules('a { color: #fff } /* pi-allow raw-color: */', css)).toEqual(['raw-color', 'allow-invalid'])
  })
})

describe('数字格式', () => {
  it('直接 toFixed / toLocaleString 报 adhoc-number-format，范围外的文件不查', () => {
    expect(rules('const a = <b className="kc-num">{x.toFixed(2)}</b>', tsx)).toEqual(['adhoc-number-format'])
    expect(rules('const a = <b className="kc-num">{n.toLocaleString()}</b>', tsx)).toEqual(['adhoc-number-format'])
    expect(rules('const a = x.toFixed(2)', { ...tsx, numbers: false })).toEqual([])
  })

  it('调用了格式化函数却没有 tabular-nums（自己写或带它的类）报 numeric-without-tabular', () => {
    const imp = "import { formatPrice } from '@katanaview/ui/quant/format'\n"
    expect(rules(`${imp}const a = <b>{formatPrice(x)}</b>`, tsx)).toEqual(['numeric-without-tabular'])
    expect(rules(`${imp}const a = <b className="kc-num">{formatPrice(x)}</b>`, tsx)).toEqual([])
    expect(
      rules(`${imp}const a = <b style={{ fontVariantNumeric: 'tabular-nums' }}>{formatPrice(x)}</b>`, tsx),
    ).toEqual([])
    expect(rules(`${imp}const a = <b className="kc-num-x">{formatPrice(x)}</b>`, tsx)).toEqual([
      'numeric-without-tabular',
    ])
  })

  it('从 CSS 里取出带 tabular-nums 的类名', () => {
    const found = tabularClasses('.a, .b:hover { font-variant-numeric: tabular-nums; }\n.c { color: red }')
    expect(found).toEqual(new Set(['a', 'b']))
  })
})

describe('旧账只许减不许增', () => {
  it('多了算新增，少了要降记录', () => {
    const now = countFindings([
      { file: 'a.css', rule: 'raw-color' },
      { file: 'a.css', rule: 'raw-color' },
    ])
    expect(now).toEqual({ 'a.css': { 'raw-color': 2 } })
    expect(compareCounts({ 'a.css': { 'raw-color': 1 } }, now).grown).toHaveLength(1)
    expect(compareCounts({ 'a.css': { 'raw-color': 3 } }, now).shrunk).toHaveLength(1)
    expect(compareCounts(now, now)).toEqual({ grown: [], shrunk: [] })
  })
})
