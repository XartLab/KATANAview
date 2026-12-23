// SPDX-License-Identifier: AGPL-3.0-only
// 「清洗了什么」小卡（#3034）：上游几行、留下几行；每类原因一行（丢掉 / 改写 / 照留、原因、几行），点开是前几条原样；
// 按日序列的休市日一句；什么都没洗时写清楚。组件渲染成字符串测结构，点开在浏览器里验（e2e/custom-tables.spec.ts）。
import { I18nProvider } from '@lingui/react'
import type { ReactNode } from 'react'
import { renderToStaticMarkup as renderMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { CleanStats } from '../../connections/sources/custom-sources'
import { activateLocale, i18n } from '../../i18n/i18n'
import { CleaningCard } from './CleaningCard'

beforeAll(() => activateLocale('zh-CN'))

const render = (node: ReactNode) => renderMarkup(<I18nProvider i18n={i18n}>{node}</I18nProvider>)

const STATS: CleanStats = {
  input: 11,
  output: 7,
  entries: [
    {
      reason: 'symbol_unrecognized',
      action: 'dropped',
      rows: 3,
      samples: [
        { field: 'symbol', value: 'ABC', row: { code: 'ABC', note: 'x'.repeat(400) } },
        { field: 'symbol', value: '', row: { code: '' } },
      ],
    },
    { reason: 'unit_converted', action: 'rewritten', rows: 7, samples: [] },
  ],
  closedDays: { from: '2026-09-29', to: '2026-10-09', count: 7, holidays: ['2026-10-01', '2026-10-02'] },
}

describe('清洗了什么', () => {
  it('上游几行 → 留下几行；每类原因写动作、原因与行数；原样带列名与值，太长的截断', () => {
    const out = render(<CleaningCard stats={STATS} />)
    expect(out).toContain('上游 11 行')
    expect(out).toContain('留下 7 行')
    expect(out).toContain('（丢了 4 行）')
    expect(out).toMatch(
      /data-action="dropped">丢掉<\/span><span class="kc-clean-reason">代码认不出<\/span><span class="kc-clean-rows">3 行/,
    )
    expect(out).toContain('单位换算')
    expect(out).toContain('列 symbol：<code>ABC</code>')
    expect(out).toContain('…</code>')
    expect(out).toContain('列 symbol：<span class="kc-clean-blank">（空）</span>')
    expect(out).not.toContain('x'.repeat(250))
    expect(out).toContain('2026-09-29 至 2026-10-09 之间有 7 个休市日')
    expect(out).toContain('节假日：2026-10-01 2026-10-02')
  })

  it('什么都没洗：写「每一行都原样对上了」，没有休市日的句子', () => {
    const out = render(<CleaningCard stats={{ input: 2, output: 2, entries: [], closedDays: null }} />)
    expect(out).toContain('没有要清洗的')
    expect(out).not.toContain('休市日')
    expect(out).not.toContain('丢了')
  })
})
