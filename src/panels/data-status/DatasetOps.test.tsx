// SPDX-License-Identifier: AGPL-3.0-only
// 数据集操作（#2860）：按钮一排位置固定、跑着的那个转圈（pending）别的灰着；进度与结果就地写成一句（几天、几行、失败原因）；
// 没有派生数据的不出「重算」；A 股盘中同步写「盘中，收盘后定版」；英文界面里没有汉字。
import { I18nProvider } from '@lingui/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import type { DatasetStatus } from '../../connections/data-status'
import { activateLocale, i18n } from '../../i18n/i18n'
import { messages as english } from './locales/en.po'
import { DatasetOps, type OpsAvailability } from './DatasetOps'
import type { OpState } from './use-dataset-ops'

afterEach(async () => {
  await activateLocale('zh-CN')
})

const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`)
const dataset: DatasetStatus = {
  id: 'ohlcv-1d|600519.XSHG',
  schema: 'ohlcv-1d',
  instrument: '600519.XSHG',
  source: 'ashare',
  calendar: 'cn',
  coverage: { from: day('2026-01-05'), to: day('2026-12-15'), segments: 1 },
  rows: 230,
  derived: [],
  gapCount: 0,
  gapDays: 0,
  gaps: [],
  lastFetch: null,
  outcomes: [],
  outcomesTotal: 0,
  light: 'ok',
}
const open: OpsAvailability = { fetch: null, write: null }

const show = (state?: OpState, extra: Partial<DatasetStatus> = {}, blocked = open) =>
  renderToStaticMarkup(
    <I18nProvider i18n={i18n}>
      <DatasetOps dataset={{ ...dataset, ...extra }} state={state} blocked={blocked} onRun={() => {}} />
    </I18nProvider>,
  )
const textOf = (html: string) => html.replace(/<[^>]*>/g, '')
const button = (html: string, name: string) =>
  html.match(new RegExp(`<button[^>]*>(?:(?!</button>).)*${name}`))?.[0] ?? ''

describe('数据集操作', () => {
  it('四个操作：没有派生数据不出「重算」，有才出', () => {
    expect(textOf(show())).not.toContain('重算')
    expect(textOf(show())).toContain('立即同步')
    expect(textOf(show())).toContain('扩展历史')
    expect(textOf(show())).toContain('清除…')
    expect(textOf(show(undefined, { derived: ['adjusted'] }))).toContain('重算')
  })

  it('扩展历史旁写出补到哪天（默认往前 1 年，TSP 的 365 天）', () => {
    expect(textOf(show())).toContain('从 2025-01-05 起')
  })

  it('进行中：跑着的按钮 aria-busy 不灰，别的灰着；状态行写第几段、写了几行', () => {
    const html = show({ op: 'sync', phase: 'running', progress: { done: 1, total: 3, rows: 28, days: 20 } })
    expect(button(html, '立即同步')).toContain('aria-busy="true"')
    expect(button(html, '立即同步')).not.toMatch(/ disabled=""/)
    expect(button(html, '扩展历史')).toMatch(/ disabled=""/)
    expect(textOf(html)).toContain('第 1 / 3 段 · 已写 28 行')
    expect(html).toContain('role="progressbar"')
  })

  it('A 股盘中同步做完：写补了几天几行，今天写「盘中，收盘后定版」', () => {
    const state: OpState = {
      op: 'sync',
      phase: 'done',
      result: {
        kind: 'sync',
        from: day('2026-12-10'),
        to: day('2026-12-15'),
        chunks: 1,
        rows: 3,
        days: 3,
        confirmed: 0,
        returnedEmpty: 0,
        final: '2026-12-14',
        pending: '2026-12-15',
        upToDate: false,
      },
    }
    const text = textOf(show(state))
    expect(text).toContain('补了 3 个交易日、3 行（2026-12-10 ~ 2026-12-14）')
    expect(text).toContain('2026-12-15 盘中，收盘后定版（15:30）')
  })

  it('失败：写在第几段、上游的原因原文', () => {
    const state: OpState = {
      op: 'extend',
      phase: 'failed',
      progress: { done: 2, total: 14, rows: 40, days: 40 },
      result: {
        kind: 'extend',
        from: day('2025-01-05'),
        to: day('2026-01-05'),
        chunks: 14,
        rows: 40,
        days: 40,
        confirmed: 0,
        returnedEmpty: 0,
        failed: '腾讯行情：上游回了 502',
      },
    }
    const html = show(state)
    expect(html).toContain('data-tone="danger"')
    expect(textOf(html)).toContain('取到第 3 / 14 段失败：腾讯行情：上游回了 502')
    expect(textOf(html)).toContain('失败前已写 40 个交易日、40 行')
  })

  it('不能做时按钮灰着，原因写在下面（不只在悬停里）', () => {
    const html = show(undefined, {}, { fetch: '仓库只读：别的进程持有写入锁', write: '仓库只读：别的进程持有写入锁' })
    expect(button(html, '立即同步')).toMatch(/ disabled=""/)
    expect(textOf(html)).toContain('仓库只读：别的进程持有写入锁')
  })

  it('英文界面里一个汉字都没有', async () => {
    await activateLocale('en')
    i18n.load('en', english)
    const html = show(
      { op: 'sync', phase: 'queued', ahead: 2 },
      { derived: ['adjusted'] },
      { fetch: null, write: null },
    )
    const text = textOf(html)
    expect(text).toContain('Sync now')
    expect(text).toContain('Queued: 2 actions ahead on the same source')
    expect(text).not.toMatch(/[一-鿿]/)
  })
})
