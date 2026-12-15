// SPDX-License-Identifier: AGPL-3.0-only
// 点开一行的详情（#2377）：取数结果的句子由界面按语言拼（服务只回 result / rows / reason）。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { DatasetStatus, FetchResult, OutcomeStatus } from '../../connections/data-status'
import { activateLocale, i18n } from '../../i18n/i18n'
import { messages as english } from './locales/en.po'
import { DatasetDetail } from './DatasetDetail'

afterEach(async () => {
  await activateLocale('zh-CN')
})

const DAY = 86_400_000
const outcome = (result: FetchResult, day: number): OutcomeStatus => ({
  at: Date.UTC(2026, 9, 8, 3),
  source: 'sim',
  result,
  from: day * DAY,
  to: (day + 1) * DAY,
  ...(result === 'rows' ? { rows: 3 } : {}),
  ...(result === 'failed' ? { reason: 'timeout' } : {}),
})
const gap = (day: number, lastFetch: DatasetStatus['gaps'][number]['lastFetch']) => ({
  from: day * DAY,
  to: (day + 1) * DAY,
  days: 1,
  months: [{ month: '1970-01', days: 1 }],
  position: 'middle' as const,
  lastFetch,
})
const RESULTS: FetchResult[] = ['rows', 'confirmed-no-data', 'source-returned-empty', 'failed']
const dataset: DatasetStatus = {
  id: 'ohlcv-1d|X',
  schema: 'ohlcv-1d',
  instrument: 'X',
  source: 'sim',
  calendar: '24x7',
  coverage: null,
  rows: 0,
  derived: [],
  gapCount: 3,
  gapDays: 3,
  gaps: [
    gap(10, { kind: 'hit', outcome: outcome('failed', 10) }),
    gap(12, { kind: 'other-segment', outcome: outcome('source-returned-empty', 3) }),
    gap(14, { kind: 'none' }),
  ],
  lastFetch: outcome('rows', 1),
  outcomes: RESULTS.map((result, index) => outcome(result, 20 + index)),
  outcomesTotal: 4,
  light: 'danger',
}

const show = () =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <DatasetDetail dataset={dataset} busy={false} canRefetch notice={null} onRefetch={() => {}} />
    </I18nProvider>,
  )
const textOf = (html: string) => html.replace(/<[^>]*>/g, '')

describe('取数结果的句子', () => {
  it('中文：四种结果各一句，失败的原因照原样放进去', () => {
    const text = textOf(show())
    expect(text).toContain('拿到 3 行')
    expect(text).toContain('确认无数据')
    expect(text).toContain('源返回空')
    expect(text).toContain('请求失败：timeout')
  })

  it('英文界面里一个汉字都没有（取数结果、缺口、记录都翻了）', async () => {
    await activateLocale('en')
    // 面板自己的英文目录直接读进来：不靠合并后的内置目录里有没有它（这里测的是它写全了没有）。
    i18n.load('en', english)
    const text = textOf(show())
    expect(text).toContain('Got 3 rows')
    expect(text).toContain('Request failed: timeout')
    expect(text).not.toMatch(/[一-鿿]/)
  })
})
