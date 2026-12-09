// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { evaluate, parseAddedLines } from './check-skill-receipts.mjs'

const NEW = '2026-12-10T00:00:00Z'
const SHOT = '![点过之后](https://example.com/a.png) 提交 1a2b3c4d'
const panel = (extra: object = {}) => ({
  title: 'feat: 新面板',
  author: 'curry',
  createdAt: NEW,
  files: ['src/panels/quote/QuotePanel.tsx'],
  ...extra,
})

describe('技能回执门禁', () => {
  it('改了界面代码没贴截图与提交号：拦下', () => {
    expect(evaluate(panel({ body: 'break-ui: 压了 8 位小数与 *ST 长名，没溢出' })).join()).toContain('截图')
    expect(
      evaluate(panel({ body: `${SHOT.replace('1a2b3c4d', '')}\nbreak-ui: 压了 8 位小数与 *ST 长名` })).join(),
    ).toContain('截图')
  })

  it('改了数据展示面板没有 break-ui 回执：拦下，给出怎么补', () => {
    const problems = evaluate(panel({ body: SHOT }))
    expect(problems).toHaveLength(1)
    expect(problems[0]).toContain('break-ui:')
  })

  it('截图、break-ui 都有：放行；不适用要给理由', () => {
    expect(evaluate(panel({ body: `${SHOT}\nbreak-ui: 压了 8 位小数、*ST 长名、一万行，没溢出` }))).toEqual([])
    expect(evaluate(panel({ body: `${SHOT}\n- break-ui: 不适用: 只改了列宽常量，不碰数据展示` }))).toEqual([])
    expect(evaluate(panel({ body: `${SHOT}\nbreak-ui: 不适用: 无` })).join()).toContain('占位')
    expect(evaluate(panel({ body: `${SHOT}\nbreak-ui: <压了什么>` })).join()).toContain('占位')
  })

  it('新增动效代码要有 review-animations 回执，Block 不放行', () => {
    const added = new Map([
      ['src/panels/quote/QuotePanel.tsx', '.row { transition: opacity 120ms var(--motion-ease); }'],
    ])
    const base = `${SHOT}\nbreak-ui: 压了最坏数据，没溢出`
    expect(evaluate(panel({ body: base, added })).join()).toContain('review-animations')
    expect(evaluate(panel({ body: `${base}\nreview-animations: Block`, added })).join()).toContain('Block')
    expect(evaluate(panel({ body: `${base}\nreview-animations: Approve`, added }))).toEqual([])
    expect(evaluate(panel({ body: `${base}\nreview-animations: 不适用: 只是改了注释里的词`, added }))).toEqual([])
  })

  it('没改界面、机器人、旧 PR、文档类标题：不要求回执', () => {
    expect(
      evaluate({ title: 'fix: 行情源', author: 'curry', createdAt: NEW, files: ['packages/market/src/wire/a.ts'] }),
    ).toEqual([])
    expect(evaluate(panel({ author: 'renovate[bot]' }))).toEqual([])
    expect(evaluate(panel({ createdAt: '2026-12-09T23:59:59Z' }))).toEqual([])
    expect(evaluate(panel({ title: 'docs: 说明' }))).toEqual([])
    expect(evaluate(panel({ files: ['src/panels/quote/QuotePanel.test.tsx'] }))).toEqual([])
  })

  it('从 diff 里按文件取新增行，不把删除行和文件头算进去', () => {
    const diff = [
      'diff --git a/src/a.css b/src/a.css',
      '--- a/src/a.css',
      '+++ b/src/a.css',
      '@@ -1,1 +1,2 @@',
      '-.old { transition: none; }',
      '+.new { animation: spin 1s; }',
    ].join('\n')
    const added = parseAddedLines(diff)
    expect(added.get('src/a.css')).toBe('.new { animation: spin 1s; }')
  })

  it('CI 的 DCO 任务里真的接了这条检查（撤掉就红）', () => {
    const ci = readFileSync(join(import.meta.dirname, '..', '..', '.github', 'workflows', 'ci.yml'), 'utf8')
    const dco = ci.slice(ci.indexOf('\n  dco:'), ci.indexOf('\n  gate:'))
    expect(dco).toContain('node scripts/ci/check-skill-receipts.mjs')
  })
})
